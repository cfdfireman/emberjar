using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace LiveStatus;

/// <summary>
/// For AI tools that can only start a program and not reach a server in one's own network, such as Claude Desktop: they start this one, and it
/// carries their questions to the person's own hub and the answers back, a line for each. Where the hub is and the key come with the tool's entry.
/// </summary>
public static class Bridge
{
    public const string Argument = "--emberjar-mcp", Url = "EMBERJAR_URL", Key = "EMBERJAR_KEY";
    // Reading a page or a search in a large library takes a while.
    static readonly TimeSpan Patience = TimeSpan.FromMinutes(2), Rest = TimeSpan.FromSeconds(5);

    /// <summary>Runs until the tool closes its end. Elsewhere: where the hub is now, if it no longer answers at the address of the entry.</summary>
    public static async Task Run(Stream from, Stream to, string url, string key, Func<string>? elsewhere = null, HttpMessageHandler? via = null, Func<string, Task<bool>>? isOurs = null)
    {
        using var web = new HttpClient(via ?? new SocketsHttpHandler { AllowAutoRedirect = false, ConnectTimeout = TimeSpan.FromSeconds(5) }, via is null) { Timeout = Patience, MaxResponseContentBufferSize = 20_000_000 };
        using var lines = new StreamReader(from, new UTF8Encoding(false));
        using var turn = new SemaphoreSlim(1);
        List<Task> open = [];
        var version = "";
        while (await lines.ReadLineAsync().ConfigureAwait(false) is { } line)
        {
            if (line.Trim() == "") continue;
            open.RemoveAll(t => t.IsCompleted);
            var ask = Carry(line);
            // What follows depends on what was agreed on here.
            if (version == "" && line.Contains("\"initialize\"")) await ask.ConfigureAwait(false);
            else open.Add(ask);
        }
        await Task.WhenAny(Task.WhenAll(open), Task.Delay(Rest)).ConfigureAwait(false);

        async Task Carry(string line)
        {
            string? id = null;
            try
            {
                using var doc = JsonDocument.Parse(line);
                if (doc.RootElement is { ValueKind: JsonValueKind.Object } o && o.Get("method") is not null && o.Get("id") is { } own) id = own.GetRawText();
                foreach (var part in await Ask(line).ConfigureAwait(false))
                {
                    using var said = JsonDocument.Parse(part);
                    if (said.RootElement.Get("result")?.Text("protocolVersion") is { Length: > 0 } v) version = v;
                    // One line, whatever the hub's form was, and otherwise as it came: within a text a line's end is always written as \n.
                    await Say(part.Replace('\r', ' ').Replace('\n', ' ').Trim()).ConfigureAwait(false);
                    id = null;
                }
                if (id is not null) await Fail("The Emberjar server gave no answer.").ConfigureAwait(false);
            }
            catch (JsonException) { await Fail("The Emberjar server answered in an unknown form.").ConfigureAwait(false); }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException) { await Fail(e is HttpRequestException { StatusCode: { } s } ? (int)s is 401 or 403 ? "The Emberjar server does not take this key. Connect this tool again." : $"The Emberjar server answered with an error ({(int)s})." : "The Emberjar server can't be reached.").ConfigureAwait(false); }
            // Whatever else goes wrong here: who asked waits for an answer, and would wait for half an hour.
            catch (Exception) { await Fail("The Emberjar bridge could not pass the answer on.").ConfigureAwait(false); }

            // Something that waits for no answer gets none.
            Task Fail(string why) => id is null ? Task.CompletedTask : Say($"{{\"jsonrpc\":\"2.0\",\"id\":{id},\"error\":{{\"code\":-32000,\"message\":{JsonSerializer.Serialize(why)}}}}}");
        }

        async Task<List<string>> Ask(string line)
        {
            // Somebody else may have the server's address by now: that one gets neither the key nor the question.
            if (isOurs is not null && !await isOurs(url).ConfigureAwait(false) && !Elsewhere()) throw new HttpRequestException();
            try { return await Post(url, line).ConfigureAwait(false); }
            // Not there, no answer to the knock, or only by https from now on.
            catch (Exception e) when (e is HttpRequestException { StatusCode: null or HttpStatusCode.UpgradeRequired } or TaskCanceledException && Elsewhere()) { return await Post(url, line).ConfigureAwait(false); }
        }

        bool Elsewhere()
        {
            if (elsewhere?.Invoke() is not { Length: > 0 } now || now == url) return false;
            url = now;
            return true;
        }

        async Task<List<string>> Post(string at, string line)
        {
            using var ask = new HttpRequestMessage(HttpMethod.Post, at) { Content = new StringContent(line, Encoding.UTF8, "application/json") };
            ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
            ask.Headers.Accept.ParseAdd("application/json, text/event-stream");
            if (version != "") ask.Headers.Add("MCP-Protocol-Version", version);
            using var answer = await web.SendAsync(ask).ConfigureAwait(false);
            var text = await answer.Content.ReadAsStringAsync().ConfigureAwait(false);
            // An error of the protocol itself has a body of its own, which says more.
            if (!answer.IsSuccessStatusCode && !text.Contains("\"jsonrpc\"")) throw new HttpRequestException(null, null, answer.StatusCode);
            if (answer.Content.Headers.ContentType?.MediaType != "text/event-stream") return text.Trim() == "" ? [] : [text];
            return [.. text.Replace("\r\n", "\n").Split("\n\n").Select(e => string.Join("\n", e.Split('\n').Where(l => l.StartsWith("data:", StringComparison.Ordinal)).Select(l => l[5..].TrimStart()))).Where(d => d != "")];
        }

        async Task Say(string text)
        {
            await turn.WaitAsync().ConfigureAwait(false);
            try { await to.WriteAsync(Encoding.UTF8.GetBytes(text + "\n")).ConfigureAwait(false); await to.FlushAsync().ConfigureAwait(false); }
            // The tool is gone.
            catch (IOException) { }
            finally { turn.Release(); }
        }
    }

    /// <summary>As the tool starts it: the address and key from its entry, and the hub's present address from this app's own settings.</summary>
    public static Task Run(Func<string, string?> env) => Run(Console.OpenStandardInput(), Console.OpenStandardOutput(), env(Url) ?? "", env(Key) ?? "", () => Settings.Load().HubUrl is { Length: > 0 } now ? now + "/mcp" : "", null, Once(Settings.Load, new Finder()));

    /// <summary>Whether the server is the person's own, where this computer knows it as one that can prove it. Asked now and then only.</summary>
    public static Func<string, Task<bool>> Once(Func<Settings> load, Finder finder)
    {
        var (seen, at) = ("", DateTimeOffset.MinValue);
        return async url =>
        {
            if (seen == url && (DateTimeOffset.UtcNow - at).Duration() < TimeSpan.FromMinutes(1)) return true;
            var s = load();
            // The server was moved: the address of this tool's entry is no longer the one this computer knows.
            if (s.HubUrl == "" || s.HubProves == "" || url == s.HubUrl + "/mcp" && s.HubProves != s.HubUrl) return true;
            if (!await finder.IsOurs(url.EndsWith("/mcp", StringComparison.Ordinal) ? url[..^4] : url, s.HubToken, default).ConfigureAwait(false)) return false;
            (seen, at) = (url, DateTimeOffset.UtcNow);
            return true;
        };
    }
}
