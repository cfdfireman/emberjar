using System.Text.Json;

namespace LiveStatus;

/// <summary>
/// A session of OpenAI Codex: ~/.codex/sessions/yyyy/mm/dd/rollout-*.jsonl. Codex does not write down that it waits for an
/// approval: a question asked with its own tool is certain, a call without an answer only may be one.
/// </summary>
public sealed class CodexReader : ISessionReader
{
    readonly HashSet<string> _asked = [];
    readonly Dictionary<string, DateTimeOffset> _open = [];
    bool _neverAsks;
    Turn _turn = Turn.Done;
    // An end was told, or a beginning: from then on nothing is guessed.
    bool _isOver;

    public Turn Turn => _turn == Turn.Running && _asked.Count > 0 ? Turn.Asking : _turn;
    /// <summary>Codex keeps an approval it waits for to itself: a call without an answer for a while may be one.</summary>
    public Turn TurnAt(DateTimeOffset now) => Turn == Turn.Running && !_neverAsks && _open.Values.Any(at => now - at > Cards.Slow) ? Turn.Unsure : Turn;
    public string Model { get; private set; } = "";
    public DateTimeOffset? LastAt { get; private set; }
    public bool IsMain { get; private set; } = true;
    public StepList List { get; } = new();
    public string Id { get; private set; } = "";
    public string Parent { get; private set; } = "";
    public string Role { get; private set; } = "";
    public string Folder { get; private set; } = "";
    public string App { get; private set; } = "";
    /// <summary>The whole path of its folder, for its road map. It is not shown.</summary>
    public string At { get; private set; } = "";
    public Tokens? Used { get; private set; }
    /// <summary>When this turn began, how many letters it was asked with, and how long the earlier ones took.</summary>
    public DateTimeOffset? Began { get; private set; }
    public int Wrote { get; private set; }
    public List<Lap> Took { get; } = [];
    readonly Rounds _rounds = new();
    (long Used, long Size) _room;
    public IEnumerable<Warn> WarnsAt(DateTimeOffset now) => _turn != Turn.Running ? [] : new[] { _neverAsks || Turn == Turn.Running ? _rounds.Hang(now) : null, _rounds.Loop(), Room.Full(_room.Used, _room.Size) }.OfType<Warn>();
    public WebUse? Web { get; private set; }
    public List<Lookup> Lookups { get; } = [];
    /// <summary>When it last sent something to its AI model, and when that last answered. How much it was stands in no log.</summary>
    public WebUse? Ai { get; private set; }
    public IReadOnlyList<Limit> Limits { get; private set; } = [];
    public DateTimeOffset? LimitsAt { get; private set; }
    public string Source { get; private set; } = "Codex";

    // Of a very long log only the end is read, and who it is stands in its first line.
    public bool IsCut { get; private set; }
    public void Cut() => IsCut = true;
    public void Head(string path)
    {
        if (!IsCut || Id != "") return;
        using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var text = new StreamReader(file);
        if (text.ReadLine() is not { } line) return;
        using var doc = JsonDocument.Parse(line);
        if (doc.RootElement is var first && first.Text("type") == "session_meta" && first.Get("payload") is { } p) { var (folder, at) = (Folder, At); Meta(p); if (folder != "") (Folder, At) = (folder, at); }
    }

    public bool Wants(string line) => line.Contains("\"session_meta\"") || line.Contains("\"turn_context\"") || line.Contains("\"event_msg\"") || line.Contains("_call\"") || line.Contains("_call_output\"");

    public void Add(JsonElement line)
    {
        if (line.Get("payload") is not { } p) return;
        LastAt = Json.Later(LastAt, line.Text("timestamp"));
        var at = Json.Later(null, line.Text("timestamp"));
        switch (line.Text("type"))
        {
            // A session made from another one repeats that one's beginning: the first is its own.
            case "session_meta" when Id == "": Meta(p); break;
            case "turn_context":
                if (p.Text("model") is { Length: > 0 } model) Model = model;
                _neverAsks = p.Text("approval_policy") == "never";
                if (p.Text("cwd") is { Length: > 0 } cwd) (Folder, At) = (Files.NameOf(cwd), cwd);
                break;
            case "event_msg": Event(p, at); break;
            case "response_item": Item(p, at); break;
        }
        List.Runs(Turn == Turn.Running, at);
    }

    void Meta(JsonElement p)
    {
        Id = p.Text("id");
        (Folder, At) = (Files.NameOf(p.Text("cwd")), p.Text("cwd"));
        (App, Source) = Where(p.Text("originator"));
        if (p.Get("source") is not { ValueKind: JsonValueKind.Object } from) return;
        if (from.Get("subagent") is null && from.Get("internal") is null) return;
        IsMain = false;
        var spawn = from.Get("subagent")?.Get("thread_spawn");
        Parent = spawn?.Text("parent_thread_id") is { Length: > 0 } parent ? parent : p.Text("parent_thread_id");
        Role = spawn?.Text("agent_nickname") is { Length: > 0 } name ? name : spawn?.Text("agent_role") ?? "";
    }

    public static (string App, string Source) Where(string originator)
    {
        var o = originator.ToLowerInvariant();
        var app = o.Contains("vscode") ? Apps.Code : o.Contains("desktop") ? Apps.Desktop : o.Contains("android") ? Apps.Studio
            : o.Contains("jetbrains") || o.Contains("intellij") ? Apps.JetBrains : o is "codex-tui" or "codex_cli_rs" or "codex_exec" ? Apps.Terminal : "";
        return (app, app != "" ? Apps.NameOf(app) : originator != "" ? StepList.Line(originator) : "Codex");
    }

    void Event(JsonElement p, DateTimeOffset? at)
    {
        switch (p.Text("type"))
        {
            case "token_count":
                // Here the input holds what came from the cache.
                if (p.Get("info")?.Get("total_token_usage") is { ValueKind: JsonValueKind.Object } sum)
                    Used = new(Math.Max(0, sum.Count("input_tokens") - sum.Count("cached_input_tokens")), sum.Count("output_tokens"), sum.Count("cached_input_tokens"));
                // Codex shortens a conversation before all of it is used.
                if (p.Get("info") is { ValueKind: JsonValueKind.Object } info && info.Get("last_token_usage") is { ValueKind: JsonValueKind.Object } last) _room = (last.Count("total_tokens"), info.Count("model_context_window"));
                if (p.Get("rate_limits") is { } limits && LiveStatus.Limits.OfCodex(limits, at) is { Count: > 0 } known) (Limits, LimitsAt) = (known, at);
                break;
            case "task_started" or "turn_started": Clear(); if (_turn != Turn.Running) { List.Begin(); (Began, Wrote) = (at, 0); } _rounds.Begin(); (_turn, _isOver) = (Turn.Running, true); break;
            case "task_complete" or "turn_complete":
                Clear();
                var isFailed = p.Get("error") is { ValueKind: not JsonValueKind.Null };
                if (_turn == Turn.Running && !isFailed && at is { } end) Lap.Add(Took, end - Began, Wrote, end);
                (_turn, _isOver) = (isFailed ? Turn.Failed : Turn.Done, true);
                break;
            // The first one of a turn; more can be sent into it.
            case "user_message" when Wrote == 0: Wrote = p.Text("message").Length; break;
            case "turn_aborted": Clear(); (_turn, _isOver) = (Turn.Done, true); break;
        }
    }

    void Clear() { _asked.Clear(); _open.Clear(); _rounds.End(); }

    void Item(JsonElement p, DateTimeOffset? at)
    {
        var (id, type, name) = (p.Text("call_id"), p.Text("type"), p.Text("name"));
        // Written down once it is over, without a word on how much came.
        if (type == "web_search_call") Lookup.Add(Lookups, Lookup.Of(p.Text("id"), at, "web_search", p.Get("action") ?? p));
        if (type == "web_search_call") Web = WebUse.Answer(WebUse.Ask(Web, at, WebUse.Search), at, 0);
        if (type.EndsWith("_call_output") || type == "message" && p.Text("role") == "user") Ai = WebUse.Ask(Ai, at, WebUse.Model);
        else if (type is "reasoning" or "function_call" or "custom_tool_call" || type == "message" && p.Text("role") == "assistant") Ai = WebUse.Answer(Ai ?? WebUse.Ask(null, null, WebUse.Model), at, 0);
        // Where its beginning was not read: it is at work, whenever it began.
        if (IsCut && !_isOver) _turn = Turn.Running;
        if (id == "") return;
        if (type.EndsWith("_call_output")) { _asked.Remove(id); _open.Remove(id); _rounds.Answered(id); return; }
        if (type is not ("function_call" or "custom_tool_call")) return;
        if (name == "request_user_input") _asked.Add(id);
        // Waiting for its own agents or commands is no waiting for the person.
        else if (at is { } time && !name.StartsWith("wait"))
        {
            _open[id] = time;
            _rounds.Called(id, name, p.Text("arguments") is { Length: > 0 } given ? given : p.Text("input"), name is "shell" or "exec_command" or "local_shell" or "shell_command" ? "Run a command" : "", time);
        }
        // Only calls that may hold an address or a program that fetches are worth reading.
        if (name != "update_plan" && p.Text("arguments") is not { Length: > 0 and < 100_000 }) return;
        try { using var plan = JsonDocument.Parse(p.Text("arguments")); if (name != "update_plan") Lookup.Add(Lookups, Lookup.Of(id, at, name, plan.RootElement)); else List.Put(plan.RootElement.Items("plan"), "step", at); }
        catch (JsonException) { }
    }
}

public sealed class CodexSource(string home)
{
    const int Most = 30, Newest = 300;
    /// <summary>A longer log is read only at its end.</summary>
    public long Whole { get; init; } = 32 * 1024 * 1024;
    static readonly TimeSpan Between = TimeSpan.FromSeconds(30);
    readonly LogSet _logs = new();
    List<string> _all = [];
    DateTimeOffset _listed;

    public static string DefaultHome() => Environment.GetEnvironmentVariable("CODEX_HOME") is { Length: > 0 } own ? own : Files.Home(".codex");

    public Card Look(DateTimeOffset now) => Find(now).Card("Codex", now);

    public Found Find(DateTimeOffset now)
    {
        var root = new DirectoryInfo(Path.Combine(home, "sessions"));
        if (!root.Exists) return new(Directory.Exists(home), []);
        // A session taken up again stays in the folder of its first day, so now and then all are listed; today's always.
        if (now - _listed >= Between || now < _listed)
        {
            _all = Files.All(root, "rollout-*.jsonl").OrderByDescending(f => f.LastWriteTimeUtc).Take(Newest).Select(f => f.FullName).ToList();
            _listed = now;
        }
        var today = new[] { now.LocalDateTime, now.LocalDateTime.AddDays(-1) }
            .SelectMany(d => Files.In(new(Path.Combine(root.FullName, $"{d:yyyy}", $"{d:MM}", $"{d:dd}")), "rollout-*.jsonl")).Select(f => f.FullName);
        // A listing does not tell the time of a file still held open, the file itself does.
        var newest = _all.Union(today, StringComparer.OrdinalIgnoreCase).Select(p => new FileInfo(p)).Where(f => f.Exists)
            .OrderByDescending(f => f.LastWriteTimeUtc).Take(Most).Where((f, i) => i == 0 || now - f.LastWriteTimeUtc < Cards.Unanswered).Select(f => f.FullName).ToList();
        var read = _logs.Look(newest, _ => new CodexReader(), Whole).Select(x => Known(x.Path, (CodexReader)x.Reader)).Where(r => r.LastAt is not null).ToList();
        var agents = read.Where(r => !r.IsMain && (r.Turn == Turn.Running && now - r.LastAt < Cards.Quiet || r.Turn == Turn.Asking && now - r.LastAt < Cards.Unanswered)).ToList();
        var main = read.Where(r => r.IsMain).ToList();
        var newestLimits = read.Where(r => r.Limits.Count > 0).MaxBy(r => r.LimitsAt);
        return new(true, main.Select(r => Session(r, agents, now)).ToList()) { Past = Lap.Last(main.SelectMany(r => r.Took)), Limits = newestLimits?.Limits ?? [], LimitsAt = newestLimits?.LimitsAt };
    }

    static CodexReader Known(string path, CodexReader r)
    {
        try { r.Head(path); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException) { }
        return r;
    }

    static Told Session(CodexReader r, List<CodexReader> agents, DateTimeOffset now)
    {
        var steps = r.List.Steps.Select(s => (s.Mark, s.Text)).ToList();
        var (beneath, open) = (steps.Any(s => s.Mark == Mark.Now) ? 1 : 0, steps.Count(s => s.Mark == Mark.Open));
        var pace = r.Turn == Turn.Running ? r.List.PaceAt(now) : null;
        var own = Under(r.Id, beneath).ToList();
        var turn = r.Turn is Turn.Done or Turn.Failed && own.Count > 0 ? Turn.Running : r.TurnAt(now);
        // What an agent asks, the person is asked.
        var asks = Beneath(r.Id, 0).Select(a => a.TurnAt(now)).ToList();
        if (turn is Turn.Running or Turn.Unsure) turn = asks.Contains(Turn.Asking) ? Turn.Asking : asks.Contains(Turn.Unsure) ? Turn.Unsure : turn;
        var last = agents.Where(a => a.Parent == r.Id).Select(a => a.LastAt).Append(r.LastAt).Max();
        return new(r.Source, r.Model, turn, last)
        {
            Seat = new(r.App, 0, r.Folder, r.App == Apps.Desktop ? Seat.CodexApp(r.Id) : "", r.App is Apps.Terminal or "" ? "codex" : ""),
            Began = r.Began, Asked = r.Wrote,
            Id = r.Id, Subs = StepList.Few(steps, 0, own, pace: pace).ToList(), Done = steps.Count(s => s.Mark == Mark.Done), Total = steps.Count, Folder = r.Folder, App = r.App,
            Pending = open, Due = pace is not null && steps.Any(s => s.Mark != Mark.Done) ? pace.Text(pace.Due(open)) : "",
            Left = pace is not null && steps.Any(s => s.Mark != Mark.Done) ? pace.Left(open) : "",
            Tokens = r.Used, Web = WebUse.Sum(agents.Where(a => a.Parent == r.Id).Select(a => a.Web).Append(r.Web)), Ai = WebUse.Sum(agents.Where(a => a.Parent == r.Id).Select(a => a.Ai).Append(r.Ai)), Lookups = [.. agents.Where(a => a.Parent == r.Id).Append(r).SelectMany(a => a.Lookups)], Way = Way.Of(r.At), Warns = [.. r.WarnsAt(now)],
        };

        IEnumerable<CodexReader> Beneath(string id, int depth) => id == "" || depth > 3 ? [] : agents.Where(a => a.Parent == id).SelectMany(a => Beneath(a.Id, depth + 1).Prepend(a));
        IEnumerable<Sub> Under(string id, int depth)
        {
            if (id == "" || depth > 3) yield break;
            foreach (var a in agents.Where(a => a.Parent == id))
            {
                yield return new(Mark.Now, $"↳ {(a.Role.Length > 0 ? StepList.Line(a.Role) : "Agent")}", depth);
                foreach (var s in StepList.Few(a.List.Steps.Select(s => (s.Mark, s.Text)).ToList(), depth + 1, Under(a.Id, depth + 1).ToList(), a.Id, a.List.PaceAt(now))) yield return s;
            }
        }
    }
}
