using System.Text.Json;
using System.Text.RegularExpressions;

namespace LiveStatus;

/// <summary>A session of GitHub Copilot's agent, in the terminal, its own app or VS Code: ~/.copilot/session-state/&lt;id&gt;/events.jsonl.</summary>
public sealed class CopilotReader : ISessionReader
{
    readonly HashSet<string> _permissions = [], _questions = [];
    readonly Dictionary<string, string> _agents = [];
    Turn _turn = Turn.Done;

    public Turn Turn => _turn is Turn.Failed ? _turn : _permissions.Count + _questions.Count > 0 ? Turn.Asking : _agents.Count > 0 ? Turn.Running : _turn;
    public string Model { get; private set; } = "";
    public DateTimeOffset? LastAt { get; private set; }
    public bool IsMain => true;
    public string Folder { get; private set; } = "";
    /// <summary>One request can take several rounds: the end of a round may be followed by the next at once.</summary>
    public bool IsBetween { get; private set; }
    public IEnumerable<string> Agents => _agents.Values;

    public void Add(JsonElement line)
    {
        if (line.Get("data") is not { } d) return;
        LastAt = Json.Later(LastAt, line.Text("timestamp"));
        var isMain = line.Text("agentId") == "" && d.Text("parentToolCallId") == "";
        var type = line.Text("type");
        if (isMain) IsBetween = type == "assistant.turn_end" || IsBetween && !type.StartsWith("session.") && type != "abort";
        switch (type)
        {
            case "session.start" or "session.resume" or "session.context_changed":
                if (d.Text("selectedModel") is { Length: > 0 } selected) Model = selected;
                if ((d.Get("context")?.Text("cwd") ?? d.Text("cwd")) is { Length: > 0 } cwd) Folder = Files.NameOf(cwd);
                if (type == "session.resume") End(Turn.Done);
                break;
            case "session.model_change": Model = d.Text("newModel"); break;
            case "user.message" when isMain: End(Turn.Running); break;
            case "assistant.turn_start" when isMain:
                if (d.Text("model") is { Length: > 0 } model) Model = model;
                _turn = Turn.Running;
                break;
            case "assistant.turn_end" when isMain: if (_turn == Turn.Running) _turn = Turn.Done; break;
            case "tool.execution_start": if (d.Text("toolName") == "ask_user") _questions.Add(d.Text("toolCallId")); break;
            case "tool.execution_complete": _questions.Remove(d.Text("toolCallId")); break;
            case "permission.requested": if (!d.IsTrue("resolvedByHook")) _permissions.Add(d.Text("requestId")); break;
            case "permission.completed": _permissions.Remove(d.Text("requestId")); break;
            case "subagent.started": _agents[d.Text("toolCallId")] = StepList.Line(d.Text("agentDisplayName") is { Length: > 0 } name ? name : "Agent"); break;
            case "subagent.completed" or "subagent.failed": _agents.Remove(d.Text("toolCallId")); break;
            case "session.error" when isMain: End(Turn.Failed); break;
            case "abort" when isMain: End(Turn.Done); break;
            case "session.shutdown": End(d.Text("shutdownType") == "error" ? Turn.Failed : Turn.Done); break;
        }
    }

    void End(Turn how) { _permissions.Clear(); _questions.Clear(); _agents.Clear(); _turn = how; }
}

/// <summary>
/// A chat in VS Code's own panel: first the whole of it, then changes to it by their path. Only the state, model, time and steps
/// of its requests are kept. VS Code saves it about once a minute.
/// </summary>
public sealed class CodeChatReader : ISessionReader
{
    sealed class Request { public int State = 1; public string Model = ""; public bool IsFailed; public DateTimeOffset? At; public StepList List = new(); }
    readonly List<Request> _all = [];
    Request? Last => _all.Count > 0 ? _all[^1] : null;

    public Turn Turn => Last is not { } r ? Turn.Done : r.State switch { 0 => Turn.Running, 4 => Turn.Asking, 3 => Turn.Failed, 1 when r.IsFailed => Turn.Failed, _ => Turn.Done };
    public string Model => Last?.Model ?? "";
    public DateTimeOffset? LastAt => Last?.At;
    public bool IsMain => true;
    public StepList List => Last?.List ?? new();

    public void Add(JsonElement line)
    {
        if (line.Get("kind") is not { ValueKind: JsonValueKind.Number } kind) return;
        var v = line.Get("v") ?? default;
        var path = line.Items("k").ToList();
        switch (kind.GetInt32())
        {
            case 0: _all.Clear(); Append(v.Items("requests")); return;
            case 1 or 3 when path.Count == 1 && Is(path[0], "requests"): _all.Clear(); Append(Each(v)); return;
            case 2 when path.Count == 1 && Is(path[0], "requests"):
                if (line.Get("i") is { ValueKind: JsonValueKind.Number } i && i.GetInt32() is >= 0 and var from && from < _all.Count) _all.RemoveRange(from, _all.Count - from);
                Append(Each(v));
                return;
        }
        if (path.Count < 2 || !Is(path[0], "requests") || path[1].ValueKind != JsonValueKind.Number || path[1].GetInt32() is not (>= 0 and var n) || n >= _all.Count) return;
        if (path.Count == 2) { _all[n] = Read(v); return; }
        var r = _all[n];
        switch (path[2].ValueKind == JsonValueKind.String ? path[2].GetString() : "")
        {
            case "modelState" when path.Count == 3: State(r, v); break;
            case "modelState" when Is(path[3], "value"): if (v.ValueKind == JsonValueKind.Number) r.State = v.GetInt32(); break;
            case "modelId": if (v.ValueKind == JsonValueKind.String) r.Model = v.GetString()!; break;
            case "result" when path.Count == 3: r.IsFailed = HasFailed(v); break;
            case "response": Todos(r, v); break;
        }
    }

    static bool Is(JsonElement e, string name) => e.ValueKind == JsonValueKind.String && e.GetString() == name;
    static IEnumerable<JsonElement> Each(JsonElement v) => v.ValueKind == JsonValueKind.Array ? v.EnumerateArray() : [];
    void Append(IEnumerable<JsonElement> requests) { foreach (var r in requests) _all.Add(Read(r)); }

    static Request Read(JsonElement e)
    {
        var r = new Request { Model = e.Text("modelId"), IsFailed = e.Get("result") is { } result && HasFailed(result), At = Time(e.Get("timestamp")) };
        if (e.Get("modelState") is { } state) State(r, state);
        foreach (var part in e.Items("response")) Todos(r, part);
        return r;
    }
    static void State(Request r, JsonElement state)
    {
        if (state.Get("value") is { ValueKind: JsonValueKind.Number } value) r.State = value.GetInt32();
        if (Time(state.Get("completedAt")) is { } at) r.At = at;
    }
    static bool HasFailed(JsonElement result) => result.Get("errorDetails") is { ValueKind: JsonValueKind.Object } error && error.Text("code") != "canceled";
    static DateTimeOffset? Time(JsonElement? ms) => ms is { ValueKind: JsonValueKind.Number } x && x.TryGetInt64(out var t) && t is > 0 and < 100_000_000_000_000 ? DateTimeOffset.FromUnixTimeMilliseconds(t) : null;
    static void Todos(Request r, JsonElement part)
    {
        foreach (var p in part.ValueKind == JsonValueKind.Array ? part.EnumerateArray() : Enumerable.Repeat(part, 1))
            if (p.Get("toolSpecificData") is { } data && data.Text("kind") == "todoList") r.List.Put(data.Items("todoList"), "title");
    }
}

public sealed partial class CopilotSource(string home, IReadOnlyList<string> editors)
{
    const int Most = 12;
    static readonly TimeSpan Between = TimeSpan.FromSeconds(4), Saved = TimeSpan.FromMinutes(3);
    readonly LogSet _logs = new(), _chats = new();

    public static string DefaultHome() => Environment.GetEnvironmentVariable("COPILOT_HOME") is { Length: > 0 } own ? own : Files.Home(".copilot");
    /// <summary>VS Code's folders for a person's data.</summary>
    public static IReadOnlyList<string> DefaultEditors() =>
        [.. new[] { "Code", "Code - Insiders" }.Select(x => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), x, "User"))];

    [GeneratedRegex(@"^(last_)?client_name:\s*[""']?([\w/-]+)", RegexOptions.Multiline)] private static partial Regex Client();
    [GeneratedRegex(@"^inuse\.(\d+)\.lock$")] private static partial Regex Lock();

    public Card Look(DateTimeOffset now) => Find(now).Card("Copilot", now);
    public bool IsThere() => Directory.Exists(home) || editors.Any(e => Directory.Exists(Path.Combine(e, "globalStorage", "github.copilot-chat")));
    public Found Find(DateTimeOffset now) => new(IsThere(), [.. Agents(now), .. Chats(now)]);

    IEnumerable<Told> Agents(DateTimeOffset now)
    {
        var logs = Files.Dirs(new(Path.Combine(home, "session-state"))).Select(d => new FileInfo(Path.Combine(d.FullName, "events.jsonl"))).Where(f => f.Exists)
            .OrderByDescending(f => f.LastWriteTimeUtc).Take(Most).Select(f => f.FullName).ToList();
        foreach (var (path, reader) in _logs.Look(logs, _ => new CopilotReader(), 32 * 1024 * 1024))
        {
            var r = (CopilotReader)reader;
            if (r.LastAt is null) continue;
            var turn = r.Turn == Turn.Done && r.IsBetween && now - r.LastAt < Between ? Turn.Running : r.Turn;
            var pids = Files.In(new(Path.GetDirectoryName(path)!), "inuse.*.lock").Select(f => Lock().Match(f.Name)).Where(m => m.Success).Select(m => int.TryParse(m.Groups[1].Value, out var id) ? id : 0).ToList();
            var alive = pids.Where(Host.IsAlive).ToList();
            // Its process is gone, so nothing is at work or waits any more.
            if (turn is Turn.Running or Turn.Asking && pids.Count > 0 && alive.Count == 0) turn = Turn.Done;
            var app = AppOf(Path.GetDirectoryName(path)!);
            if (app == Apps.Terminal && alive.Select(Host.Of).FirstOrDefault(x => x != "") is { } host) app = host;
            yield return new(app == "" ? "Copilot" : Apps.NameOf(app), r.Model, turn, r.LastAt)
            { Id = Files.NameOf(Path.GetDirectoryName(path)!), App = app, Folder = r.Folder, Subs = r.Agents.Select(a => new Sub(Mark.Now, $"↳ {a}")).ToList() };
        }
    }

    static string AppOf(string session)
    {
        try
        {
            var names = Client().Matches(File.ReadAllText(Path.Combine(session, "workspace.yaml"))).ToList();
            return (names.Find(m => m.Groups[1].Success) ?? names.FirstOrDefault())?.Groups[2].Value switch
            {
                "github/cli" => Apps.Terminal,
                "github/autopilot" => Apps.Desktop,
                "vscode" or "vscode-agent-host" => Apps.Code,
                _ => "",
            };
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return ""; }
    }

    IEnumerable<Told> Chats(DateTimeOffset now)
    {
        var files = editors.SelectMany(e => Files.Dirs(new(Path.Combine(e, "workspaceStorage"))).Select(d => new DirectoryInfo(Path.Combine(d.FullName, "chatSessions")))
            .Append(new(Path.Combine(e, "globalStorage", "emptyWindowChatSessions")))).SelectMany(d => Files.In(d, "*.jsonl"))
            .OrderByDescending(f => f.LastWriteTimeUtc).Take(Most).ToDictionary(f => f.FullName, f => f);
        foreach (var (path, reader) in _chats.Look(files.Keys, _ => new CodeChatReader(), 256 * 1024 * 1024))
        {
            var r = (CodeChatReader)reader;
            if (r.LastAt is null) continue;
            DateTimeOffset saved = files[path].LastWriteTimeUtc;
            // What was open when it was last saved is no news for long.
            var isOpen = r.Turn is Turn.Running or Turn.Asking;
            var turn = isOpen && now - saved > Saved ? Turn.Done : r.Turn;
            var steps = r.List.Steps.Select(s => (s.Mark, s.Text)).ToList();
            yield return new("VS Code chat, delayed", r.Model, turn, isOpen ? saved : r.LastAt)
            { Id = Path.GetFileNameWithoutExtension(path), App = Apps.Code, Folder = FolderOf(path), Subs = StepList.Few(steps, 0, []).ToList(), Done = steps.Count(s => s.Mark == Mark.Done), Total = steps.Count, Pending = steps.Count(s => s.Mark == Mark.Open) };
        }
    }

    internal static string FolderOf(string chat)
    {
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(Path.GetDirectoryName(chat)!, "..", "workspace.json")));
            return Files.NameOf(Uri.UnescapeDataString(doc.RootElement.Text("folder")));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return ""; }
    }
}
