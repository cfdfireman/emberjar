using System.Text.Json;
using System.Text.RegularExpressions;

namespace LiveStatus;

// Ported from hooks/others/gemini.ts: keep the two in step when Google changes what it writes.

/// <summary>A transcript of Antigravity: one line for each step.</summary>
public sealed class AntigravityReader : ISessionReader
{
    public Turn Turn { get; private set; } = Turn.Done;
    public string Model { get; private set; } = "";
    public DateTimeOffset? LastAt { get; private set; }
    public bool IsMain { get; private set; }
    bool _isCut;
    Tokens? _used;
    public void Cut() => _isCut = true;
    public Tokens? Used => _isCut ? null : _used;

    public void Add(JsonElement line)
    {
        LastAt = Json.Later(LastAt, line.Text("created_at"));
        if (line.Text("model") is { Length: > 0 } model) Model = model;
        // What came from the cache is not in the input here.
        if (line.Get("input_tokens")?.ValueKind == JsonValueKind.Number || line.Get("output_tokens")?.ValueKind == JsonValueKind.Number)
            _used = (_used ?? new(0, 0)) + new Tokens(line.Count("input_tokens"), line.Count("output_tokens"), line.Count("cache_read_tokens"));
        var status = line.Text("status");
        switch (line.Text("type"))
        {
            case "USER_INPUT":
                IsMain = true;
                Turn = Turn.Running;
                break;
            case "PLANNER_RESPONSE":
                // The model's word without a call is the end of a turn.
                Turn = status is "ERROR" or "INVALID" ? Turn.Failed
                    : line.Items("tool_calls").Any() && status != "CANCELED" ? Turn.Running : Turn.Done;
                break;
            case "GENERIC":
                Turn = status == "CANCELED" ? Turn.Done : Turn.Running;
                break;
        }
    }
}

/// <summary>A session of Gemini CLI.</summary>
public sealed class GeminiCliReader : ISessionReader
{
    public Turn Turn { get; private set; } = Turn.Done;
    public string Model { get; private set; } = "";
    public DateTimeOffset? LastAt { get; private set; }
    public bool IsMain { get; private set; } = true;
    bool _isCut;
    // By message, so that one written twice counts once.
    readonly Dictionary<string, Tokens> _used = [];
    public void Cut() => _isCut = true;
    public WebUse? Web { get; private set; }
    public List<Lookup> Lookups { get; } = [];
    /// <summary>When it last sent something to its AI model, and when that last answered. How much it was stands in no log.</summary>
    public WebUse? Ai { get; private set; }
    // A message is written anew with each answer in it.
    readonly HashSet<string> _asked = [], _got = [];
    public Tokens? Used => _isCut || _used.Count == 0 ? null : _used.Values.Aggregate((x, y) => x + y);

    public void Add(JsonElement line)
    {
        var about = line.Get("$set") ?? line;
        if (about.Text("kind") is { Length: > 0 } kind) IsMain = kind != "subagent";
        if (about.Get("messages")?.ValueKind == JsonValueKind.Array) foreach (var m in about.Items("messages")) Message(m);
        else if (line.Text("type").Length > 0) Message(line);
        LastAt = Json.Later(LastAt, about.Text("lastUpdated"));
    }

    void Message(JsonElement m)
    {
        LastAt = Json.Later(LastAt, m.Text("timestamp"));
        switch (m.Text("type"))
        {
            case "user": Turn = Turn.Running; Ai = WebUse.Ask(Ai, Json.Later(null, m.Text("timestamp")), WebUse.Model); break;
            case "error": Turn = Turn.Failed; break;
            case "gemini":
                if (m.Text("model") is { Length: > 0 } model) Model = model;
                // Here the input holds what came from the cache, and what was thought is not in the output.
                if (m.Get("tokens") is { ValueKind: JsonValueKind.Object } n)
                    _used[m.Text("id") is { Length: > 0 } id ? id : $"{_used.Count}"] = new(Math.Max(0, n.Count("input") - n.Count("cached")) + n.Count("tool"), n.Count("output") + n.Count("thoughts"), n.Count("cached"));
                Ai = WebUse.Answer(Ai ?? WebUse.Ask(null, null, WebUse.Model), Json.Later(null, m.Text("timestamp")), 0);
                var calls = m.Items("toolCalls").ToList();
                foreach (var c in calls)
                {
                    Lookup.Add(Lookups, Lookup.Of(c.Text("id"), Json.Later(Json.Later(null, m.Text("timestamp")), c.Text("timestamp")), c.Text("name"), c.Get("args") ?? c));
                    if (c.Text("name") is not ("google_web_search" or "web_fetch") || c.Text("id") is not { Length: > 0 } call) continue;
                    var at = Json.Later(Json.Later(null, m.Text("timestamp")), c.Text("timestamp"));
                    if (_asked.Add(call)) Web = WebUse.Ask(Web, at, c.Text("name") == "web_fetch" ? WebUse.Page : WebUse.Search);
                    if (c.Text("status") == "success" && _got.Add(call)) Web = WebUse.Answer(Web, at, 0);
                }
                Turn = calls.Count > 0 && !calls.All(c => c.Text("status") == "cancelled") ? Turn.Running : Turn.Done;
                break;
        }
    }
}

public sealed partial class GeminiSource(string folder)
{
    const int Most = 8;
    static readonly (string Dir, string Source)[] Antigravity = [("antigravity-cli", "Antigravity CLI"), ("antigravity", "Antigravity")];
    readonly LogSet _logs = new();

    public static string DefaultFolder() => Path.Combine(
        Environment.GetEnvironmentVariable("GEMINI_CLI_HOME") is { Length: > 0 } own ? own : Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".gemini");

    [GeneratedRegex(@"^([\w-]+)\.(?:db|db-wal|pb)$")] private static partial Regex Conversation();
    [GeneratedRegex(@"^session-.*\.jsonl?$")] private static partial Regex Chat();

    public Card Look(DateTimeOffset now) => Find(now).Card("Gemini", now);
    // Antigravity names the folder after the conversation, its logs all have the same name.
    static string IdOf(string log) => Path.GetFileName(log) == "transcript.jsonl" ? Path.GetFileName(Path.GetFullPath(Path.Combine(log, "..", "..", ".."))) : Path.GetFileNameWithoutExtension(log);

    public Found Find(DateTimeOffset now)
    {
        var root = new DirectoryInfo(folder);
        var logs = new List<(string Path, string Source, DateTime At)>();
        var isThere = File.Exists(Path.Combine(folder, "settings.json")) || Directory.Exists(Path.Combine(folder, "tmp"));
        foreach (var (dir, source) in Antigravity)
        {
            if (!Directory.Exists(Path.Combine(folder, dir))) continue;
            isThere = true;
            // A session's database changes with each step, and one listing tells the times of them all.
            logs.AddRange(Files.In(new(Path.Combine(folder, dir, "conversations")), "*")
                .Select(f => (Id: Conversation().Match(f.Name).Groups[1].Value, f.LastWriteTimeUtc)).Where(x => x.Id.Length > 0)
                .GroupBy(x => x.Id)
                .Select(g => (Path.Combine(folder, dir, "brain", g.Key, ".system_generated", "logs", "transcript.jsonl"), source, g.Max(x => x.LastWriteTimeUtc))));
        }
        foreach (var project in Files.Dirs(new(Path.Combine(root.FullName, "tmp"))))
            logs.AddRange(Files.In(new(Path.Combine(project.FullName, "chats")), "session-*").Where(f => Chat().IsMatch(f.Name)).Select(f => (f.FullName, "Gemini CLI", f.LastWriteTimeUtc)));

        var newest = logs.OrderByDescending(x => x.At).Take(Most).ToDictionary(x => x.Path, x => x.Source);
        var read = _logs.Look(newest.Keys, p => newest[p] == "Gemini CLI" ? new GeminiCliReader() : new AntigravityReader(), 32 * 1024 * 1024)
            .Where(x => x.Reader.LastAt is not null).ToList();
        // Those a person talks in; an agent's own only where there is nothing else.
        var shown = read.Any(x => x.Reader.IsMain) ? read.Where(x => x.Reader.IsMain) : read;
        return new(isThere, shown.Select(x => new Told(newest[x.Path], x.Reader.Model, x.Reader.Turn, x.Reader.LastAt)
            { Id = IdOf(x.Path), App = newest[x.Path] == "Antigravity" ? Apps.Desktop : Apps.Terminal, Seat = newest[x.Path] == "Antigravity" ? new(Apps.Desktop, Exe: "antigravity") : null, Web = (x.Reader as GeminiCliReader)?.Web, Ai = (x.Reader as GeminiCliReader)?.Ai, Lookups = (x.Reader as GeminiCliReader)?.Lookups ?? [], Tokens = x.Reader is GeminiCliReader cli ? cli.Used : (x.Reader as AntigravityReader)?.Used }).ToList());
    }
}
