using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace LiveStatus;

/// <summary>
/// Sends what was said with the AI tools here to the person's own hub, where they switched that on, so that all their tools can search it.
/// What looks like a password or key is taken out before. It is remembered for each conversation how far it was sent.
/// </summary>
public sealed class History(Settings settings, Func<IEnumerable<Talk>> talks, string kept, Func<bool> isConnected, HttpMessageHandler? via = null, Finder? finder = null)
{
    public const string New = "new", All = "all", Off = "off";
    public static string DefaultKept => Path.ChangeExtension(Settings.Path, ".history.json");
    public static readonly TimeSpan Every = TimeSpan.FromSeconds(20);
    const int Longest = 20_000, Batch = 400_000, Seen = 200_000;

    // The same list as in the hub's history.mjs. What stands in the first group stays.
    static readonly Regex[] Secrets = [.. new[]
    {
        """()-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)""",
        """()\b(?:sk|pk|rk)[-_](?=[\w-]*\d)[\w-]{16,}""",
        """()\b(?:gh[pousr]_|github_pat_|glpat-|xox[abeoprs]-|ej_|hf_|npm_|pypi-|AIza|ya29\.|AKIA|ASIA)(?=[\w.-]*\d)[\w.-]{12,}""",
        """()\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]+)?""",
        """(\b(?:Bearer|Basic)\s+)(?=[\w+/.=~-]*\d)[\w+/.=~-]{16,}""",
        """(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@]{0,100}:)[^\s/@]+(?=@)""",
        """(\b[\w-]{0,40}(?:password|passwd|passwort|passphrase|secret|token|api[-_ ]?key|access[-_ ]?key)["']?\s*(?::=|=>|[:=])\s*["'`]?)[^\s"'`,;]{6,}""",
        """(\b(?:password|passwort|passphrase|secret|token|api[-_ ]?key)\s+(?:is|ist)\s+["'`]?)(?=[^\s]*\d)[^\s"'`,;]{6,}""",
    }.Select(s => new Regex(s, RegexOptions.IgnoreCase | RegexOptions.ECMAScript))];

    /// <summary>Takes out what looks like a password or key. It knows the common forms, not every one.</summary>
    public static string Mask(string text) => Secrets.Aggregate(text, (t, s) => s.Replace(t, "$1[secret]"));

    /// <summary>What was sent, for one hub and from one time on. Sent: by conversation, its mark and how far.</summary>
    sealed class State { public string Hub { get; set; } = ""; public DateTimeOffset? From { get; set; } public Dictionary<string, Point> Sent { get; set; } = []; }
    // Floor: what stood there before it was switched on, where the messages themselves tell no time.
    sealed record Point(string Mark, long At, long Floor = 0);

    static readonly JsonSerializerOptions Plain = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    readonly HttpClient _web = new(via ?? new SocketsHttpHandler { AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5) }, via is null) { Timeout = TimeSpan.FromSeconds(30), MaxResponseContentBufferSize = 100_000 };
    readonly Finder _finder = finder ?? new(via);
    State? _state;

    /// <summary>How it stands, for the settings.</summary>
    public string Word { get; private set; } = "";

    public static string Of(Settings s) => !s.History ? Off : s.HistoryFrom is null ? All : New;

    public static string Told(string what) => what switch { New => "sent to your server from now on", All => "sent to your server, also earlier ones", _ => "not sent any more" };

    /// <summary>From now on, also what was said before, or nothing more. The caller saves.</summary>
    public static void Set(Settings s, string what, DateTimeOffset now)
    {
        if (Of(s) == what) return;
        // In this order, and read in the other one: at no moment may it look as if earlier ones were wanted too.
        if (what == Off) s.History = false;
        Interlocked.MemoryBarrier();
        s.HistoryFrom = what == New ? now : null;
        Interlocked.MemoryBarrier();
        s.History = what != Off;
    }

    public async Task Run(CancellationToken stop)
    {
        try { for (; ; await Task.Delay(Every, stop).ConfigureAwait(false)) await Look(stop).ConfigureAwait(false); }
        catch (OperationCanceledException) { }
    }

    /// <summary>Sends what is new. Returns how many messages that were.</summary>
    public async Task<int> Look(CancellationToken stop)
    {
        if (!settings.History) { Word = ""; return 0; }
        Interlocked.MemoryBarrier();
        var (url, token, from) = (settings.HubUrl, settings.HubToken, settings.HistoryFrom);
        if (url == "" || token == "" || !isConnected()) { Word = "Waits for your server."; return 0; }
        var state = _state ??= Load();
        // The key belongs to one hub. Another one, or another beginning: all anew.
        var hub = token.Split('_') is [_, var id, ..] ? id : "?";
        if (state.Hub != hub || state.From != from) _state = state = new() { Hub = hub, From = from };
        var (count, isProven, there) = (0, false, new HashSet<string>());
        try
        {
            foreach (var t in talks().OrderByDescending(t => t.Changed))
            {
                var key = $"{t.Tool}|{t.Name}|{t.Session}";
                there.Add(key);
                var had = state.Sent.GetValueOrDefault(key);
                if (had?.Mark == t.Mark || had is null && t.HasTimes && from is { } since && t.Changed < since) continue;
                for (var (at, isMore, floor) = (had?.At ?? 0, true, had?.Floor ?? 0); isMore;)
                {
                    stop.ThrowIfCancellationRequested();
                    if (!IsStill(url, token, from)) return count;
                    Piece? piece;
                    // One that can't be read now is looked at again next time.
                    try { piece = t.Read(at); }
                    catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException) { break; }
                    // Without times nobody can tell what in it is new: from here on it is.
                    var isOld = had is null && at == 0 && !t.HasTimes && from is { } began && t.Begun < began;
                    if (isOld && piece is not null) floor = piece.At;
                    var all = piece is null || isOld ? [] : piece.All.Where(m => m.N >= floor && (from is null || (m.At is { } said ? said >= from : !t.HasTimes || t.Begun >= from))).ToList();
                    if (all.Count > 0 || piece is { Title: not "" } && !isOld)
                    {
                        // What was said goes only to the hub this computer was paired with, not to who may have its address now.
                        if (!isProven && !(isProven = await _finder.IsOurs(url, token, stop).ConfigureAwait(false))) { Word = "The server at that address could not prove that it is yours, so nothing is sent."; return count; }
                        if (!await Send(url, token, t, piece!, all, stop).ConfigureAwait(false)) return count;
                        count += all.Count;
                    }
                    (at, isMore) = (piece?.At ?? 0, piece is { IsMore: true });
                    state.Sent[key] = new(isMore ? "" : t.Mark, at, floor);
                    Save(state);
                }
            }
            Word = "Up to date.";
            foreach (var gone in state.Sent.Keys.Except(there).ToList()) state.Sent.Remove(gone);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !stop.IsCancellationRequested) { Word = "Your server can't be reached. It is tried again."; }
        return count;
    }

    // It may have been switched off while it was at work.
    bool IsStill(string url, string token, DateTimeOffset? from) => settings.History && settings.HubUrl == url && settings.HubToken == token && settings.HistoryFrom == from;

    async Task<bool> Send(string url, string token, Talk t, Piece piece, List<Said> all, CancellationToken stop)
    {
        for (var i = 0; i == 0 || i < all.Count;)
        {
            List<object> some = [];
            for (var size = 0; i < all.Count && size < Batch && some.Count < 1000; i++)
            {
                var text = Mask(Cut(all[i].Text, Seen));
                size += Math.Min(text.Length, Longest);
                some.Add(new { n = all[i].N, role = all[i].IsPerson ? "user" : "assistant", at = (all[i].At ?? t.Changed).ToUnixTimeMilliseconds(), text = Cut(text, Longest) });
            }
            Word = $"Sending {t.Name}: {(piece.Project == "" ? "a conversation" : piece.Project)}";
            var body = JsonSerializer.Serialize(new { v = 1, talks = new[] { new { tool = t.Tool, name = t.Name, session = t.Session, title = Mask(Cut(piece.Title, 300)), project = piece.Project, messages = some } } }, Plain);
            using var ask = new HttpRequestMessage(HttpMethod.Post, url + "/api/history") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
            ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using var answer = await _web.SendAsync(ask, stop).ConfigureAwait(false);
            if (!answer.IsSuccessStatusCode)
            {
                Word = answer.StatusCode == HttpStatusCode.NotFound ? "Your server is too old to keep a history. It updates by itself." : $"Your server answered with an error ({(int)answer.StatusCode}).";
                return false;
            }
            if (all.Count == 0) break;
        }
        return true;
    }

    // Never in the middle of a sign of two halves, which would be no text.
    static string Cut(string s, int most) => s.Length <= most ? s : s[..(char.IsHighSurrogate(s[most - 1]) ? most - 1 : most)];

    State Load()
    {
        try { return JsonSerializer.Deserialize<State>(File.ReadAllText(kept)) is { Hub: not null, Sent: not null } s ? s : new(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return new(); }
    }

    void Save(State state)
    {
        // Lost, it is only sent again.
        try { File.WriteAllText(kept + ".new", JsonSerializer.Serialize(state)); File.Move(kept + ".new", kept, true); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}
