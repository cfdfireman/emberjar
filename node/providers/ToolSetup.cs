using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace LiveStatus;

/// <summary>
/// Connects the AI tools of this computer with the person's own hub: finds the ones that are here, asks the hub for a key for each, and writes
/// one entry, "emberjar", into each tool's own settings. All else in there stays, a copy of the file as it was is kept beside it, and a
/// file of an unknown form is not touched.
/// </summary>
public static partial class ToolSetup
{
    const string Own = "emberjar", Copy = ".before-emberjar";
    public enum Form { Json, Toml, Yaml }

    /// <summary>A tool's own settings, and how it wants a server told: its address and the key.</summary>
    public sealed record Place(string Id, string Name, string Path, Func<bool> IsThere, Func<string, string, JsonObject> Entry, string In = "mcpServers", Form Form = Form.Json);
    public sealed record Done(string Id, string Name, bool IsGood, string Word);

    static JsonObject Keyed(string key, params (string Name, JsonNode? Value)[] all)
    {
        JsonObject entry = new();
        foreach (var (name, value) in all) entry[name] = value;
        entry["headers"] = new JsonObject { ["Authorization"] = $"Bearer {key}" };
        return entry;
    }

    public static IReadOnlyList<Place> Places() => Places(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), Environment.GetEnvironmentVariable);

    /// <summary>Where each tool keeps them, by its own documentation.</summary>
    public static IReadOnlyList<Place> Places(string home, string apps, Func<string, string?> env)
    {
        string At(params string[] parts) => Path.Combine([home, .. parts]);
        string? Var(string name) => env(name) is { Length: > 0 } x ? x : null;
        // The first that is there, or else the first.
        string One(string folder, params string[] names) => names.Select(n => Path.Combine(folder, n)).FirstOrDefault(File.Exists) ?? Path.Combine(folder, names[0]);
        var claude = Var("CLAUDE_CONFIG_DIR");
        var claudes = Path.Combine(claude ?? home, ".claude.json");
        var codex = Var("CODEX_HOME") ?? At(".codex");
        var gemini = Path.Combine(Var("GEMINI_CLI_HOME") ?? home, ".gemini");
        var copilot = Var("COPILOT_HOME") ?? At(".copilot");
        var cline = Var("CLINE_DATA_DIR") ?? Path.Combine(Var("CLINE_DIR") ?? At(".cline"), "data");
        var hermes = Var("HERMES_HOME") ?? At(".hermes");
        var config = Var("XDG_CONFIG_HOME") ?? At(".config");
        string InCode(string editor, string extension) => Path.Combine(apps, editor, "User", "globalStorage", extension);
        List<Place> all =
        [
            new("claude", "Claude Code", claudes, () => File.Exists(claudes) || Directory.Exists(claude ?? At(".claude")), (url, key) => Keyed(key, ("type", "http"), ("url", url))),
            new("codex", "Codex", Path.Combine(codex, "config.toml"), () => Directory.Exists(codex), (url, key) => Keyed(key, ("url", url)), "mcp_servers", Form.Toml),
            // Its folder is also used by other programs of Google.
            new("gemini", "Gemini CLI", Path.Combine(gemini, "settings.json"), () => File.Exists(Path.Combine(gemini, "settings.json")), (url, key) => Keyed(key, ("httpUrl", url))),
            new("antigravity", "Antigravity", Path.Combine(gemini, "config", "mcp_config.json"), () => Directory.Exists(Path.Combine(gemini, "config")), (url, key) => Keyed(key, ("serverUrl", url))),
            new("copilot", "GitHub Copilot", Path.Combine(copilot, "mcp-config.json"), () => Directory.Exists(copilot), (url, key) => Keyed(key, ("type", "http"), ("url", url), ("tools", new JsonArray("*")))),
            new("cursor", "Cursor", At(".cursor", "mcp.json"), () => Directory.Exists(At(".cursor")), (url, key) => Keyed(key, ("url", url))),
            new("opencode", "OpenCode", One(Path.Combine(config, "opencode"), "opencode.json", "opencode.jsonc"), () => Directory.Exists(Path.Combine(config, "opencode")), (url, key) => Keyed(key, ("type", "remote"), ("url", url)), "mcp"),
            new("kilo", "Kilo Code", One(Path.Combine(config, "kilo"), "kilo.jsonc", "kilo.json"), () => Directory.Exists(Path.Combine(config, "kilo")), (url, key) => Keyed(key, ("type", "remote"), ("url", url)), "mcp"),
        ];
        foreach (var (editor, id, more) in new[] { ("Code", "roo", ""), ("Code - Insiders", "roo-insiders", ", Insiders") })
            all.Add(new(id, "Roo Code" + more, Path.Combine(InCode(editor, "rooveterinaryinc.roo-cline"), "settings", "mcp_settings.json"), () => Directory.Exists(InCode(editor, "rooveterinaryinc.roo-cline")), (url, key) => Keyed(key, ("type", "streamable-http"), ("url", url))));
        // It moved its settings out of VS Code, and takes the old ones along by itself.
        var old = InCode("Code", "saoudrizwan.claude-dev");
        var cl = Directory.Exists(cline) || !Directory.Exists(old) ? cline : old;
        all.Add(new("cline", "Cline", Var("CLINE_MCP_SETTINGS_PATH") ?? Path.Combine(cl, "settings", "cline_mcp_settings.json"), () => Directory.Exists(cl), (url, key) => Keyed(key, ("type", "streamableHttp"), ("url", url))));
        all.Add(new("hermes", "Hermes", Path.Combine(hermes, "config.yaml"), () => File.Exists(Path.Combine(hermes, "config.yaml")), (url, key) => Keyed(key, ("url", url)), "mcp_servers", Form.Yaml));
        return all;
    }

    // --- the files

    /// <summary>What one says of the hub: address and key, both empty where it says nothing.</summary>
    public static (string Url, string Key) Told(Place p) => p.Form == Form.Json ? InJson(p, Root(p, Text(p.Path)), out _) : InText(Block(p, Lines(Text(p.Path)))) ;

    static string? Text(string path) => File.Exists(path) ? File.ReadAllText(path) : null;
    static IOException Unknown(Place p, string why) => new($"{Path.GetFileName(p.Path)} {why}, so nothing was changed. Add it by hand, as the hub's Connect page shows.");

    /// <summary>Writes its own entry, or takes it out where there is no key.</summary>
    public static void Set(Place p, string url, string? key)
    {
        var before = Text(p.Path);
        if (key is null && before is null) return;
        string after;
        if (p.Form == Form.Json)
        {
            var root = Root(p, before);
            InJson(p, root, out var servers);
            if (key is null) { if (servers is null || !servers.Remove(Own)) return; }
            else
            {
                if (servers is null) root[p.In] = servers = new();
                var entry = p.Entry(url, key);
                // The second version of OpenCode has the servers one level deeper, and connects them unless told not to.
                if (p.In == "mcp") entry[servers.Parent == root ? "enabled" : "oauth"] = servers.Parent == root;
                servers[Own] = entry;
            }
            after = root.ToJsonString(HookFile.Nice);
        }
        else
        {
            var lines = Lines(before);
            var (at, count, isIn) = Block(p, lines) is { } b ? (b.At, b.Lines.Length, true) : (lines.Count, 0, false);
            if (key is null && !isIn) return;
            lines.RemoveRange(at, count);
            if (key is not null)
            {
                var entry = p.Form == Form.Toml ? Toml(url, key, isIn || lines.All(l => l.Trim() == "")) : Yaml(p, lines, url, key);
                // In YAML it has to stand among the other servers.
                lines.InsertRange(!isIn && p.Form == Form.Yaml && Head(p, lines) is { } head ? head + 1 : at, entry);
            }
            after = string.Join(before?.Contains("\r\n") == true ? "\r\n" : "\n", lines);
            if (!after.EndsWith('\n')) after += before?.Contains("\r\n") == true ? "\r\n" : "\n";
        }
        Directory.CreateDirectory(Path.GetDirectoryName(p.Path)!);
        HookFile.Save(p.Path, before, after, Copy);
    }

    static JsonObject Root(Place p, string? text)
    {
        try
        {
            var root = string.IsNullOrWhiteSpace(text) ? new() : JsonNode.Parse(text) as JsonObject ?? throw new JsonException();
            // The same name twice in it is noticed only when it is looked into.
            _ = root.Count;
            return root[p.In] is null or JsonObject ? root : throw new JsonException();
        }
        catch (Exception e) when (e is JsonException or ArgumentException) { throw Unknown(p, "has comments or an unknown form"); }
    }

    static (string, string) InJson(Place p, JsonObject root, out JsonObject? servers)
    {
        servers = root[p.In] as JsonObject;
        if (p.In == "mcp" && servers?["servers"] is JsonObject deeper) servers = deeper;
        if (servers?[Own] is not JsonObject own) return ("", "");
        static string Word(JsonNode? n) => n is JsonValue v && v.TryGetValue(out string? s) ? s : "";
        var url = new[] { "url", "httpUrl", "serverUrl" }.Select(n => Word(own[n])).FirstOrDefault(s => s != "") ?? "";
        return (url, Bearer().Match(Word((own["headers"] as JsonObject)?["Authorization"])).Groups[1].Value);
    }

    sealed record Part(int At, string[] Lines);
    static List<string> Lines(string? text) => string.IsNullOrEmpty(text) ? [] : [.. text.Replace("\r\n", "\n").TrimEnd('\n').Split('\n')];
    static (string, string) InText(Part? own)
    {
        var text = string.Join("\n", own?.Lines ?? []);
        return (Address().Match(text).Groups[1].Value, Bearer().Match(text).Groups[1].Value);
    }

    [GeneratedRegex(@"Bearer ([\w-]+)")] private static partial Regex Bearer();
    [GeneratedRegex(@"^\s*""?url""?\s*[:=]\s*[""']?([^""'\s]+)", RegexOptions.Multiline)] private static partial Regex Address();
    [GeneratedRegex(@"^\s*\[\s*mcp_servers\s*\.\s*[""']?emberjar[""']?\s*(\.[^\]]*)?\]")] private static partial Regex TomlOwn();
    // Servers told in one line, or by names with dots, can't be told apart by lines.
    [GeneratedRegex(@"^\s*(\[\s*mcp_servers\s*\]|mcp_servers\s*[.=])")] private static partial Regex TomlOther();
    [GeneratedRegex(@"^mcp_servers\s*:\s*(\{\s*\}|null|~)?\s*(#.*)?$")] private static partial Regex YamlHead();

    /// <summary>The lines of its own entry, or null.</summary>
    static Part? Block(Place p, List<string> lines)
    {
        int at, end;
        if (p.Form == Form.Toml)
        {
            if (lines.Any(l => TomlOther().IsMatch(l) || l.Contains("\"\"\"") || l.Contains("'''"))) throw Unknown(p, "has an unknown form");
            at = lines.FindIndex(l => TomlOwn().IsMatch(l));
            if (at < 0) return null;
            for (end = at + 1; end < lines.Count && (!lines[end].TrimStart().StartsWith('[') || TomlOwn().IsMatch(lines[end])); end++) { }
        }
        else
        {
            if (Head(p, lines) is not { } head) return null;
            var deep = Deep(lines, head);
            at = lines.FindIndex(head + 1, l => Indent(l) == deep && l.Trim() is var t && Regex.IsMatch(t, @"^[""']?emberjar[""']?\s*:"));
            if (at < 0 || lines.Skip(head + 1).Take(at - head - 1).Any(l => !IsNothing(l) && Indent(l) == 0)) return null;
            for (end = at + 1; end < lines.Count && (IsNothing(lines[end]) || Indent(lines[end]) > deep); end++) { }
        }
        // What stands before the next one belongs to that.
        while (end > at + 1 && IsNothing(lines[end - 1])) end--;
        return new(at, [.. lines.Skip(at).Take(end - at)]);
    }

    static bool IsNothing(string line) => line.TrimStart() is "" or ['#', ..];
    static int Indent(string line) => line.Length - line.TrimStart(' ').Length;
    static int Deep(List<string> lines, int head) => lines.Skip(head + 1).FirstOrDefault(l => !IsNothing(l)) is { } first && Indent(first) > 0 ? Indent(first) : 2;
    static int? Head(Place p, List<string> lines)
    {
        var at = lines.FindIndex(l => l.StartsWith("mcp_servers", StringComparison.Ordinal) || l.StartsWith("\"mcp_servers", StringComparison.Ordinal));
        if (lines.Any(l => l.StartsWith('\t') || l.StartsWith('{')) || lines.FindIndex(l => !IsNothing(l) && l[0] != '-') is var first and >= 0 && lines.Skip(first).Any(l => l is "---" or "...")
            || at >= 0 && !YamlHead().IsMatch(lines[at])) throw Unknown(p, "has an unknown form");
        return at < 0 ? null : at;
    }

    static List<string> Toml(string url, string key, bool isTight) => [.. isTight ? [] : new[] { "" }, "[mcp_servers.emberjar]", $"url = \"{url}\"", $"http_headers = {{ \"Authorization\" = \"Bearer {key}\" }}"];
    static List<string> Yaml(Place p, List<string> lines, string url, string key)
    {
        List<string> all = [];
        var deep = 2;
        if (Head(p, lines) is { } head) { deep = Deep(lines, head); if (lines[head].Contains('{') || lines[head].Contains("null") || lines[head].Contains('~')) lines[head] = "mcp_servers:"; }
        else all.Add("mcp_servers:");
        var by = new string(' ', deep);
        return [.. all, $"{by}emberjar:", $"{by}{by}url: \"{url}\"", $"{by}{by}headers:", $"{by}{by}{by}Authorization: \"Bearer {key}\"", $"{by}{by}enabled: true"];
    }

    // --- with the hub

    [GeneratedRegex(@"^ej_[0-9a-f]{12}_[\w-]{32}$")] private static partial Regex KeyForm();

    /// <summary>Connects the tools that are here, or only the named ones, or takes the hub out of them again.</summary>
    public static async Task<List<Done>> Connect(IReadOnlyList<Place> places, Settings settings, IReadOnlyCollection<string>? only = null, bool isOn = true, HttpMessageHandler? via = null)
    {
        List<Done> all = [];
        var url = settings.HubUrl + "/mcp";
        foreach (var p in places.Where(p => (only is null || only.Contains(p.Id)) && p.IsThere()))
            try
            {
                // Read first: a tool whose file can't be changed needs no new key.
                var now = Told(p);
                var isKnown = KeyForm().IsMatch(now.Key);
                if (!isOn)
                {
                    Set(p, "", null);
                    // The key is of no more use. Where the hub does not answer it can still be removed on its page.
                    if (now.Url == url) try { await Ask(settings, p, "", true, via).ConfigureAwait(false); } catch (IOException) { }
                    all.Add(new(p.Id, p.Name, true, now == ("", "") ? "was not connected" : "disconnected"));
                    continue;
                }
                var key = await Ask(settings, p, isKnown ? now.Key : "", false, via).ConfigureAwait(false);
                if (now == (url, key)) { all.Add(new(p.Id, p.Name, true, "is connected already")); continue; }
                Set(p, url, key);
                all.Add(new(p.Id, p.Name, true, "connected"));
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { all.Add(new(p.Id, p.Name, false, e.Message)); }
        return all;
    }

    // The hub gives back the key a tool has already, where that is still good.
    static async Task<string> Ask(Settings settings, Place p, string has, bool isOff, HttpMessageHandler? via)
    {
        using var web = new HttpClient(via ?? new SocketsHttpHandler { AllowAutoRedirect = false }, via is null) { Timeout = TimeSpan.FromSeconds(10), MaxResponseContentBufferSize = 10_000 };
        try
        {
            using var ask = new HttpRequestMessage(HttpMethod.Post, settings.HubUrl + "/api/connect") { Content = new StringContent(JsonSerializer.Serialize(new { tool = p.Id, name = p.Name, key = has, off = isOff }), Encoding.UTF8, "application/json") };
            ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", settings.HubToken);
            using var answer = await web.SendAsync(ask).ConfigureAwait(false);
            if (answer.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Forbidden) throw new IOException("the hub needs version 0.1.7 or newer for this.");
            if (!answer.IsSuccessStatusCode) throw new IOException($"the hub answered with an error ({(int)answer.StatusCode}).");
            using var doc = JsonDocument.Parse(await answer.Content.ReadAsStringAsync().ConfigureAwait(false));
            var key = doc.RootElement.Text("key");
            return isOff || KeyForm().IsMatch(key) ? key : throw new IOException("the hub gave no key.");
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException) { throw new IOException("the hub can't be reached."); }
    }

    /// <summary>In a few words, for the person.</summary>
    public static string Words(IReadOnlyList<Done> all)
    {
        if (all.Count == 0) return "No AI tool was found here.";
        var good = all.Where(d => d.IsGood).GroupBy(d => d.Word).Select(g => $"{string.Join(", ", g.Select(d => d.Name))}: {g.Key}.");
        return string.Join("\n", good.Concat(all.Where(d => !d.IsGood).Select(d => $"{d.Name}: {d.Word}")));
    }
}

/// <summary>Tells the hub which AI tools are here and which of them it is connected with, and does what the person asks for on the hub's page.</summary>
public sealed class Setup(Settings settings, IReadOnlyList<ToolSetup.Place> places, IReadOnlyList<DocsHook.Place> docs, string program, HttpMessageHandler? via = null)
{
    static readonly TimeSpan Often = TimeSpan.FromSeconds(30);
    DateTimeOffset _at;
    object? _state;
    string _did = "";
    IReadOnlyList<ToolSetup.Done> _done = [];

    /// <summary>What was done because the page asked for it.</summary>
    public Action<IReadOnlyList<ToolSetup.Done>> Did { get; set; } = _ => { };

    /// <summary>For the report. The files are looked at now and then only.</summary>
    public object State(DateTimeOffset now)
    {
        if (_state is not null && now - _at < Often) return _state;
        _at = now;
        return _state = new
        {
            may = settings.HubConnects,
            docs = docs.Any(p => p.IsThere()) ? DocsHook.On(docs).Length > 0 : (bool?)null,
            tools = places.Where(p => p.IsThere()).Select(p => new { id = p.Id, name = p.Name, on = IsOn(p) }).ToArray(),
            history = History.Of(settings),
            did = _did,
            done = _done.Select(d => new { id = d.Id, name = d.Name, ok = d.IsGood, word = d.Word }).ToArray(),
        };
    }

    bool IsOn(ToolSetup.Place p)
    {
        try { return ToolSetup.Told(p) is (var url, not "") && url == settings.HubUrl + "/mcp"; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return false; }
    }

    /// <summary>From this computer's own settings window or command line.</summary>
    public async Task<List<ToolSetup.Done>> Connect(IReadOnlyCollection<string>? only = null, bool isOn = true)
    {
        var all = await ToolSetup.Connect(places, settings, only, isOn, via).ConfigureAwait(false);
        _state = null;
        return all;
    }

    /// <summary>What the hub's answer asks for. Tells whether there was something to do.</summary>
    public async Task<bool> Do(JsonElement answer)
    {
        if (answer.Get("setup") is not { ValueKind: JsonValueKind.Object } ask || ask.Text("id") is not { Length: > 0 } id || id == _did) return false;
        List<ToolSetup.Done> all = [];
        if (!settings.HubConnects) all.Add(new("", "This computer", false, "its settings do not let the hub's page change anything here."));
        else
        {
            var isOn = !ask.IsTrue("off");
            all = await Connect(ask.Get("tools") is { ValueKind: JsonValueKind.Array } some ? [.. some.EnumerateArray().Where(t => t.ValueKind == JsonValueKind.String).Select(t => t.GetString()!)] : null, isOn).ConfigureAwait(false);
            if (ask.IsTrue("docs") && docs.Any(p => p.IsThere()))
                try
                {
                    DocsHook.Set(docs, isOn, program);
                    settings.Docs = isOn;
                    settings.Save();
                    all.Add(new("docs", "Docs with each prompt", true, isOn ? $"on in {string.Join(", ", DocsHook.On(docs))}" : "off"));
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException) { all.Add(new("docs", "Docs with each prompt", false, e.Message)); }
        }
        // Less can always be asked for. It is told on this computer too, as what is said here then goes to the hub.
        if (ask.Text("history") is (History.New or History.All or History.Off) and var keep && (settings.HubConnects || keep == History.Off))
        {
            History.Set(settings, keep, DateTimeOffset.UtcNow);
            try { settings.Save(); all.Add(new("history", "Conversation history", true, History.Told(keep))); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { all.Add(new("history", "Conversation history", false, e.Message)); }
        }
        (_did, _done, _state) = (id, all, null);
        Did(all);
        return true;
    }
}
