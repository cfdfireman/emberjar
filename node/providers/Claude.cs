using System.Text.Json;
using System.Text.RegularExpressions;

namespace LiveStatus;

/// <summary>
/// A session of Claude Code: ~/.claude/projects/&lt;project&gt;/&lt;session&gt;.jsonl, and its agents in &lt;session&gt;/subagents.
/// Kept of it are the model, the time, whether the turn is over and the names of its steps; what was said is not, but for the line in
/// which an agent tells how far it is.
/// </summary>
public sealed partial class ClaudeReader(bool isAgent) : ISessionReader
{
    // Tools that wait for the person.
    static readonly string[] Asks = ["AskUserQuestion", "ExitPlanMode"];
    // Commands carried out on the spot write rows of the person's, but start no turn.
    static readonly string[] Local = ["<local-command", "<command-", "<bash-"];
    readonly HashSet<string> _open = [];
    Turn _turn = Turn.Done;
    // An agent may end by handing its report in with a tool, and then says nothing more.
    bool _isHandedIn, _isNamed;
    // A command was typed. Some only do something on the spot; for others an answer follows, and that turn began here.
    DateTimeOffset? _typed;

    public Turn Turn => _open.Count > 0 ? Turn.Asking : _turn;
    public string Model { get; private set; } = "";
    public DateTimeOffset? LastAt { get; private set; }
    public bool IsMain => !isAgent;
    public StepList List { get; } = new();
    /// <summary>The calls that started an agent: by them an agent is found beneath the one that started it.</summary>
    public HashSet<string> Started { get; } = [];
    /// <summary>The folder it works in, by its last name.</summary>
    public string Folder { get; private set; } = "";
    /// <summary>What it is at in a few words, for where it keeps no steps.</summary>
    public string Doing { get; private set; } = "";
    /// <summary>A session can go on in another program than it began in: the last one counts.</summary>
    public string App { get; private set; } = "";

    /// <summary>The name the session was given.</summary>
    public string Title { get; private set; } = "";
    public DateTimeOffset? FirstAt { get; private set; }
    /// <summary>When this turn began, and when the person last asked for something. An agent can be woken again long after it was done.</summary>
    public DateTimeOffset? Began { get; private set; }
    public DateTimeOffset? AskedAt { get; private set; }
    /// <summary>How long its turns took.</summary>
    public List<Lap> Took { get; } = [];
    /// <summary>How many letters this turn was asked with.</summary>
    public int Wrote { get; private set; }
    /// <summary>The whole path of that folder, for its road map. It is not shown.</summary>
    public string At { get; private set; } = "";
    public Tokens Used { get; private set; } = new(0, 0);
    // An answer is written in several rows, each with the count of all of it so far.
    (string Id, Tokens Count) _last = ("", new(0, 0));
    /// <summary>What an agent suggested at the end of its report.</summary>
    public List<string> Tips { get; } = [];
    /// <summary>What an agent says of itself: how far it is, since when, and what it is doing.</summary>
    public int? Percent { get; private set; }
    public DateTimeOffset? PercentAt { get; private set; }
    public string Says { get; private set; } = "";
    /// <summary>How often the words of each trade stand in an agent's task.</summary>
    public int[] Hits { get; private set; } = [];
    // Commands by their call, until it is known whether they went on in the background.
    readonly Dictionary<string, string> _commands = [];
    readonly Dictionary<string, (string About, DateTimeOffset? At)> _background = [];
    /// <summary>Commands that go on in the background and have not told their end.</summary>
    public IReadOnlyCollection<(string About, DateTimeOffset? At)> Background => _background.Values;

    readonly Rounds _rounds = new();
    /// <summary>How much of its memory the last answer had before it, with the answer itself.</summary>
    long _size;
    public Warn? Loop => Turn == Turn.Running ? _rounds.Loop() : null;
    public Warn? HangAt(DateTimeOffset now) => Turn == Turn.Running ? _rounds.Hang(now) : null;
    public Warn? Full => Room.Full(_size, Room.Of(Model));

    public WebUse? Web { get; private set; }
    public List<Lookup> Lookups { get; } = [];
    /// <summary>When it last sent something to its AI model, and when that last answered. How much it was stands in no log.</summary>
    public WebUse? Ai { get; private set; }
    readonly HashSet<string> _web = [];

    public bool Wants(string line) => line.Contains("\"type\":\"user\"") || line.Contains("\"type\":\"assistant\"") || line.Contains("-title\"") || line.Contains("task-notification") || line.Contains("compact_boundary");

    [GeneratedRegex(@"<task-id>([^<]+)</task-id>(?:(?!</task-notification>).)*<status>", RegexOptions.Singleline)] private static partial Regex Ended();
    void Over(string said) { if (said.StartsWith("<task-notification>", StringComparison.Ordinal)) foreach (Match m in Ended().Matches(said)) _background.Remove(m.Groups[1].Value); }

    public void Add(JsonElement line)
    {
        var type = line.Text("type");
        if (type is "custom-title" or "ai-title")
        {
            // A name the person gave counts more than one made up for it.
            if (type == "custom-title") (Title, _isNamed) = (StepList.Line(line.Text("customTitle")), true);
            else if (!_isNamed) Title = StepList.Line(line.Text("aiTitle"));
            return;
        }
        if (type == "system" && line.Text("subtype") == "compact_boundary" && line.Get("compactMetadata") is { } cut)
        {
            if (cut.Text("trigger") == "auto") Room.Learn(Model, Json.Later(null, line.Text("timestamp")), cut.Count("preTokens"));
            _size = cut.Count("postTokens");
            return;
        }
        // The end of a background command comes in between, or waits in the queue.
        if (type == "queue-operation") Over(line.Text("content"));
        if (type == "attachment" && line.Get("attachment") is { } attached) Over(attached.Text("prompt"));
        if (type is not ("user" or "assistant") || line.IsTrue("isSidechain") != isAgent) return;
        if (line.IsTrue("isMeta") || line.IsTrue("isCompactSummary") || line.Get("message") is not { } message) return;
        if (Folder == "" && line.Text("cwd") is { Length: > 0 } cwd) (Folder, At) = (Files.NameOf(cwd), cwd);
        App = line.Text("entrypoint") switch
        {
            "claude-desktop" => Apps.Desktop,
            "claude-vscode" => Apps.Code,
            "cli" or "sdk-cli" => Apps.Terminal,
            "" => App,
            _ => "",
        };
        var at = Json.Later(null, line.Text("timestamp"));
        if (type == "assistant") Answered(line, message, at);
        else if (!Asked(line, message, at)) return;
        LastAt = Json.Later(LastAt, line.Text("timestamp"));
        List.Runs(Turn == Turn.Running, at);
        FirstAt ??= at;
    }

    void Answered(JsonElement line, JsonElement message, DateTimeOffset? at)
    {
        if (line.IsTrue("isApiErrorMessage")) { End(Turn.Failed, at); return; }
        if (_typed is { } typed && _turn != Turn.Running && message.Text("model") is { Length: > 0 } by && by[0] != '<')
        {
            (Began, AskedAt, Wrote, Doing, _isHandedIn) = (typed, typed, 0, "", false);
            List.Begin(); _rounds.Begin();
        }
        _typed = null;
        if (message.Text("model") is { Length: > 0 } model && model[0] != '<') (Model, Ai) = (model, WebUse.Answer(Ai ?? WebUse.Ask(null, null, WebUse.Model), at, 0));
        if (message.Get("usage") is { } usage && message.Text("id") is { Length: > 0 } answer)
        {
            var count = new Tokens(usage.Count("input_tokens") + usage.Count("cache_creation_input_tokens"), usage.Count("output_tokens"), usage.Count("cache_read_input_tokens"));
            if (_last.Id == answer) Used = new(Used.In - _last.Count.In, Used.Out - _last.Count.Out, Used.Cached - _last.Count.Cached);
            Used += count;
            if (count.In + count.Cached > 0) _size = count.In + count.Cached + count.Out;
            _last = (answer, count);
        }
        foreach (var part in message.Items("content"))
        {
            if (isAgent) Hear(part.Text("type") == "text" ? part.Text("text") : part.Text("name") == "SubagentHandback" ? part.Get("input")?.Text("message") ?? "" : "");
            if (isAgent && part.Text("type") == "text" && Trades.Progress(part.Text("text")) is { } told)
            {
                if (Percent != told.Percent) (Percent, PercentAt) = (told.Percent, at);
                Says = told.Doing;
            }
            if (part.Text("type") != "tool_use") continue;
            var (tool, id) = (part.Text("name"), part.Text("id"));
            if (tool == "SubagentHandback") _isHandedIn = true;
            else if (Asks.Contains(tool)) _open.Add(id);
            else if (tool is "Agent" or "Task") Started.Add(id);
            else if (part.Get("input") is { } input)
            {
                if (tool is "WebSearch" or "WebFetch") { _web.Add(id); Web = WebUse.Ask(Web, at, tool == "WebSearch" ? WebUse.Search : WebUse.Page); }
                Lookup.Add(Lookups, Lookup.Of(id, at, tool, input));
                List.Called(tool, id, input, at);
                var about = About(tool, input);
                if (about != "") Doing = about;
                // Beside a command stand words that may differ each time; the command is what counts.
                _rounds.Called(id, tool, tool is "Bash" or "PowerShell" ? input.Text("command") : input.GetRawText(), about, at, TimeSpan.FromMilliseconds(Math.Min(input.Count("timeout"), 86_400_000)));
                if (tool is "Bash" or "PowerShell") _commands[id] = Doing;
                else if (tool is "TaskStop" or "KillShell") _background.Remove(input.Text("task_id") is { Length: > 0 } stopped ? stopped : input.Text("shell_id"));
            }
        }
        // While it is still being written there is no reason yet.
        if (message.Text("stop_reason") is not ("" or "tool_use" or "pause_turn") || _isHandedIn) End(Turn.Done, at);
        else _turn = Turn.Running;
    }

    void Hear(string said)
    {
        if (said.Contains("SUGGESTION", StringComparison.OrdinalIgnoreCase) || said.Contains("VORSCHLAG", StringComparison.OrdinalIgnoreCase))
            foreach (var tip in Trades.Tips(said)) if (!Tips.Contains(tip) && Tips.Count < 12) Tips.Add(tip);
    }

    bool Asked(JsonElement line, JsonElement message, DateTimeOffset? at)
    {
        var said = message.Text("content");
        foreach (var part in message.Items("content"))
        {
            if (part.Text("type") == "tool_result")
            {
                _open.Remove(part.Text("tool_use_id"));
                _rounds.Answered(part.Text("tool_use_id"), part.IsTrue("is_error"));
                if (_web.Remove(part.Text("tool_use_id"))) Web = WebUse.Answer(Web, at, SizeOf(part, line.Get("toolUseResult")));
                if (_commands.Remove(part.Text("tool_use_id"), out var command) && line.Get("toolUseResult")?.Text("backgroundTaskId") is { Length: > 0 } task) _background[task] = (command, at);
                List.Answered(part.Text("tool_use_id"), line.Get("toolUseResult"));
            }
            else if (said.Length == 0) said = part.Text("text");
        }
        Over(said);
        if (said.StartsWith("[Request interrupted by user", StringComparison.Ordinal)) { End(Turn.Done, at); return true; }
        if (Local.Any(x => said.StartsWith(x, StringComparison.Ordinal)))
        {
            _typed = said.StartsWith("<command-", StringComparison.Ordinal) ? at : null;
            return false;
        }
        if (said.Length > 0)
        {
            _open.Clear();
            (_isHandedIn, _typed) = (false, null);
            if (isAgent && Hits.Length == 0) Hits = Trades.Count(said);
            if (_turn != Turn.Running) (Began, Wrote, Percent, PercentAt, Says) = (at, said.Length, null, null, "");
            // A turn also starts by itself, when an agent reports, and a message sent into a turn belongs to it.
            if (_turn != Turn.Running && !said.StartsWith("<task-notification", StringComparison.Ordinal)) { List.Begin(); Doing = ""; AskedAt = at; }
            if (!said.StartsWith("<task-notification", StringComparison.Ordinal)) _rounds.Begin();
        }
        _turn = _isHandedIn ? Turn.Done : Turn.Running;
        // What was said, or what a tool brought, goes to the model.
        if (_turn == Turn.Running) Ai = WebUse.Ask(Ai, at, WebUse.Model);
        return true;
    }

    // How much a page was, or else the words that came of it.
    static long SizeOf(JsonElement part, JsonElement? result) =>
        result?.Get("bytes") is { ValueKind: JsonValueKind.Number } n && n.TryGetInt64(out var bytes) && bytes >= 0 ? bytes
        : System.Text.Encoding.UTF8.GetByteCount(part.Text("content")) + part.Items("content").Sum(p => (long)System.Text.Encoding.UTF8.GetByteCount(p.Text("text")));

    void End(Turn how, DateTimeOffset? at)
    {
        if (_turn == Turn.Running && how == Turn.Done && at is { } end) Lap.Add(Took, end - Began, Wrote, end);
        _open.Clear(); _rounds.End(); _turn = how; Doing = "";
    }

    // The words Claude itself puts beside a command, or a file's name. Never the command: it may hold a password.
    static string About(string tool, JsonElement input)
    {
        string File(string verb) => Files.NameOf(input.Text("file_path")) is { Length: > 0 } name ? $"{verb} {name}" : $"{verb} a file";
        return StepList.Line(tool switch
        {
            "Bash" or "PowerShell" => input.Text("description") is { Length: > 0 } said ? said : "Run a command",
            "Read" => File("Read"),
            "Edit" or "MultiEdit" or "NotebookEdit" => File("Edit"),
            "Write" => File("Write"),
            "Grep" or "Glob" => "Search the files",
            "WebSearch" => "Search the web",
            "WebFetch" => "Read a web page",
            _ => "",
        });
    }
}

public sealed class ClaudeSource(string home)
{
    const int Most = 40, Deepest = 3;
    // A session that goes on for a day grows long, and what began in the morning may still be running.
    const long Whole = 1024L * 1024 * 1024;
    readonly LogSet _logs = new();
    readonly Dictionary<string, (DateTime At, string Id)> _sessionOf = [];
    // The chat of the desktop app a session belongs to. The app ends a session's process when it rests, and its chat stays.
    readonly Dictionary<string, string> _chatOf = new(StringComparer.OrdinalIgnoreCase);
    readonly Dictionary<string, (string Call, string About, string Type)> _started = new(StringComparer.OrdinalIgnoreCase);

    readonly Dictionary<string, (string Type, TimeSpan Took)> _took = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Since when a process runs, or null where it is gone.</summary>
    public Func<int, DateTimeOffset?> Since { get; init; } = Host.Since;

    public static string DefaultHome() =>
        Environment.GetEnvironmentVariable("CLAUDE_CONFIG_DIR") is { Length: > 0 } own ? own
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".claude");

    public Card Look(DateTimeOffset now) => Find(now).Card("Claude", now);

    public Found Find(DateTimeOffset now)
    {
        var root = new DirectoryInfo(Path.Combine(home, "projects"));
        if (!root.Exists) return new(Directory.Exists(home), []);
        var (hosts, alive, pids) = Open();
        _wasOpen.UnionWith(alive.Keys);
        var main = new List<FileInfo>();
        // By the log of the session they belong to.
        var agents = new Dictionary<string, List<FileInfo>>(StringComparer.OrdinalIgnoreCase);
        foreach (var project in Files.Dirs(root)) main.AddRange(Files.In(project, "*.jsonl"));
        var newest = main.OrderByDescending(f => f.LastWriteTimeUtc).Take(Most).ToList();
        foreach (var session in newest)
        {
            // Some are deeper, in a folder of the work they belong to.
            var own = AgentsIn(new(Path.Combine(Path.ChangeExtension(session.FullName, null), "subagents")), Deepest)
                .OrderByDescending(f => f.LastWriteTimeUtc).Take(Most).OrderBy(f => f.CreationTimeUtc).ToList();
            if (own.Count > 0) agents[session.FullName] = own;
        }
        // The newest always, others only while they or their agents may still be at something.
        var paths = newest
            .Where((f, i) => i == 0 || now - f.LastWriteTimeUtc < Cards.Unanswered || alive.ContainsKey(IdOf(f.FullName))
                || agents.TryGetValue(f.FullName, out var own) && own.Any(a => now - a.LastWriteTimeUtc < Cards.Quiet)).Select(f => f.FullName).ToList();
        var isAgent = paths.SelectMany(p => agents.GetValueOrDefault(p, [])).Select(f => f.FullName).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var read = _logs.Look([.. paths, .. isAgent], p => new ClaudeReader(isAgent.Contains(p)), Whole)
            .ToDictionary(x => x.Path, x => (ClaudeReader)x.Reader, StringComparer.OrdinalIgnoreCase);
        // How long agents of each type took, as far as their logs are read anyway.
        foreach (var (path, log) in read.Where(x => isAgent.Contains(x.Key) && x.Value.Turn == Turn.Done))
            if (log.LastAt - log.Began is { } took && took > TimeSpan.Zero && StartOf(path).Type is { Length: > 0 } type) _took[path] = (type, took);
        var sessions = paths.Where(p => read.TryGetValue(p, out var r) && r.LastAt is not null)
            .Select(p => Session(p, read[p], agents.GetValueOrDefault(p, []).Select(f => f.FullName).Where(read.ContainsKey).Select(a => (a, read[a])).ToList(), hosts.GetValueOrDefault(IdOf(p), ""), pids.GetValueOrDefault(IdOf(p)), alive.TryGetValue(IdOf(p), out var since) ? since : null, now)).ToList();
        foreach (var gone in _usedBy.Keys.Except(paths, StringComparer.OrdinalIgnoreCase).ToList()) _usedBy.Remove(gone);
        var (limits, limitsAt) = Limits.OfClaude(home);
        return new(true, sessions) { Past = Lap.Last(paths.Where(read.ContainsKey).SelectMany(p => read[p].Took)), Limits = limits, LimitsAt = limitsAt, LimitsHint = limits.Count == 0 ? Limits.Hint(home) : [] };
    }

    static string IdOf(string log) => Path.GetFileNameWithoutExtension(log);
    static IEnumerable<FileInfo> AgentsIn(DirectoryInfo at, int deep) => Files.In(at, "*.jsonl").Concat(deep == 0 ? [] : Files.Dirs(at).SelectMany(d => AgentsIn(d, deep - 1)));
    // What each agent used, also of those that are no longer among the ones looked at: a sum must not fall.
    readonly Dictionary<string, Dictionary<string, Tokens>> _usedBy = new(StringComparer.OrdinalIgnoreCase);
    // The sessions that had a process while this app ran. Gone from it, one asks nobody any more.
    readonly HashSet<string> _wasOpen = new(StringComparer.OrdinalIgnoreCase);

    Told Session(string id, ClaudeReader main, List<(string Path, ClaudeReader Log)> agents, string host, int pid, DateTimeOffset? since, DateTimeOffset now)
    {
        var atWork = agents.Where(a => a.Log.Turn == Turn.Running && now - a.Log.LastAt < Cards.Quiet).ToList();
        // What agents changed in tasks that are not their own, unless it was changed again since.
        var all = agents.Select(a => a.Log).Prepend(main).ToList();
        List<(Mark, string)> StepsOf(ClaudeReader log) => log.List.Steps.Select(s =>
        {
            var (mark, text, at) = (s.Mark, s.Text, s.At);
            if (s.Id is not null)
                foreach (var f in all.Where(x => x != log).SelectMany(x => x.List.Foreign).Where(f => f.Id == s.Id).OrderBy(f => f.At))
                {
                    if (at > f.At) continue;
                    (mark, at) = (f.Mark ?? mark, f.At);
                    if (f.Text.Length > 0) text = f.Text;
                }
            return (mark, text);
        }).ToList();

        var left = atWork.ToList();
        IEnumerable<Sub> Under(ClaudeReader parent, int depth)
        {
            foreach (var a in left.Where(a => parent.Started.Contains(StartOf(a.Path).Call)).ToList())
                if (left.Remove(a)) foreach (var s in Agent(a, depth)) yield return s;
        }
        string NameOf(string path) => StartOf(path).About is { Length: > 0 } about ? about : "Agent";
        // Where no step says so, what it is doing right now.
        IEnumerable<Sub> Now(ClaudeReader log, List<(Mark Mark, string)> of, int depth) =>
            log.Turn == Turn.Running && log.Doing != "" && !of.Any(s => s.Mark == Mark.Now) ? [new(Mark.Now, log.Doing, depth)] : [];
        Pace? PaceOf(ClaudeReader log) => log.Turn == Turn.Running ? log.List.PaceAt(now) : null;
        string TradeOf((string Path, ClaudeReader Log) a) => Trades.Of(StartOf(a.Path).Type, StartOf(a.Path).About, a.Log.Hits);
        // Two of a kind are told apart by a number, counted from the person's last wish on.
        var team = agents.Where(a => atWork.Contains(a) || a.Log.FirstAt >= main.AskedAt).OrderBy(a => a.Log.FirstAt).ToList();
        Crew CrewOf((string Path, ClaudeReader Log) a, List<(Mark Mark, string Text)> own)
        {
            var (log, trade, type) = (a.Log, TradeOf(a), StartOf(a.Path).Type);
            var nr = team.Where(x => TradeOf(x) == trade).ToList().IndexOf(a) + 1;
            var open = own.Count(s => s.Mark == Mark.Open);
            var (left, share) = Trades.Rest(now - log.Began ?? TimeSpan.Zero, log.Percent, log.PercentAt - log.Began,
                Trades.Median(_took.Values.Where(t => t.Type == type).Select(t => t.Took)),
                log.List.PaceAt(now).Due(open) - now, own.Count == 0 ? null : (double)own.Count(s => s.Mark == Mark.Done) / own.Count);
            var doing = new[] { log.Says, own.Find(s => s.Mark == Mark.Now).Text, log.Doing }.FirstOrDefault(x => !string.IsNullOrEmpty(x)) ?? "Just getting started";
            return new(trade, Trades.NameOf(trade) + (nr > 1 ? $" {nr}" : ""), doing)
            {
                Model = log.Model == "" ? "" : Cards.ModelText(log.Model), Task = NameOf(a.Path), Share = share,
                Left = Trades.LeftText(left) + (open > 0 ? $" · {open} pending" : ""),
            };
        }
        IEnumerable<Sub> Agent((string Path, ClaudeReader Log) a, int depth)
        {
            var next = Math.Min(depth + 1, Deepest);
            var own = StepsOf(a.Log);
            // What it does right now stands in its own row.
            yield return new(Mark.Now, $"↳ {NameOf(a.Path)}", depth) { Time = Cards.Span(now - a.Log.Began), Runs = Cards.Secs(now - a.Log.Began), Crew = CrewOf(a, own) };
            foreach (var s in StepList.Few(own, next, Under(a.Log, next).ToList(), Path.GetFileName(a.Path), PaceOf(a.Log))) yield return s;
        }
        var steps = StepsOf(main);
        var beneath = steps.Any(s => s.Item1 == Mark.Now) ? 1 : 0;
        var rows = Under(main, beneath).ToList();
        // Where the one that started it is not known, or has ended.
        while (left.Count > 0) { var a = left[0]; left.RemoveAt(0); rows.AddRange(Agent(a, beneath)); }

        // What goes on beside it, and who has been at work in it: the last one first.
        // A command ends with the program that began it, and then nobody writes its end down.
        var background = since is { } began ? main.Background.Where(b => b.At >= began).OrderBy(b => b.At).ToList() : [];
        var over = agents.Where(a => !atWork.Contains(a)).OrderByDescending(a => a.Log.FirstAt).ToList();
        List<Sub> beside = [];
        if (background.Count > 0) beside.Add(new(Mark.Note, $"Background tasks · {background.Count}"));
        beside.AddRange(background.Select(b => new Sub(Mark.Now, b.About, 1) { Time = Cards.Span(now - b.At), Runs = Cards.Secs(now - b.At) }));
        // What is over is only counted: a click shows it.
        if (over.Count > 0) beside.Add(new(Mark.Done, $"{over.Count} finished agent{(over.Count == 1 ? "" : "s")}") { Key = "agents" });
        beside.AddRange(over.Select(a => new Sub(Mark.Done, NameOf(a.Path) + (a.Log.Turn switch { Turn.Failed => " · error", Turn.Done => "", _ => " · no end told" }), 1)
            { Time = Cards.Span(a.Log.LastAt - a.Log.FirstAt), In = "agents" }));

        // Its process tells the program it runs in, such as a terminal within Android Studio. The desktop app names itself.
        var app = main.App != Apps.Desktop && host != "" ? host : main.App;
        // While its agents work, a session is at work, however long it has said nothing itself.
        var turn = main.Turn is Turn.Done or Turn.Failed && atWork.Count > 0 ? Turn.Running : main.Turn;
        // The desktop app keeps the question of a chat whose process it ended.
        if (turn == Turn.Asking && since is null && app != Apps.Desktop && _wasOpen.Contains(IdOf(id))) turn = Turn.Done;
        // A call without an answer keeps an open session from looking as if it had gone.
        var hang = since is not null ? main.HangAt(now) : null;
        if (hang is not null) turn = Turn.Unsure;
        List<Warn> warns = [.. new[] { hang, main.Loop, main.Full }.OfType<Warn>(), .. atWork.Select(a => a.Log.Loop is { } loop ? loop with { Text = $"{NameOf(a.Path)}: {loop.Text}" } : null).OfType<Warn>()];
        var by = _usedBy.TryGetValue(id, out var had) ? had : _usedBy[id] = new(StringComparer.OrdinalIgnoreCase);
        foreach (var a in agents) by[a.Path] = a.Log.Used;
        var used = by.Values.Aggregate(main.Used, (sum, x) => sum + x);
        var lastAt = atWork.Select(a => a.Log.LastAt).Append(main.LastAt).Max();
        return new(Apps.NameOf(app) is { Length: > 0 } where ? where : "Claude Code", main.Model, turn, lastAt)
        {
            Id = id,
            Subs = StepList.Few(steps, 0, Now(main, steps, 0).Concat(rows).ToList(), pace: PaceOf(main)).Concat(beside).ToList(),
            Background = background.Count,
            Done = steps.Count(s => s.Item1 == Mark.Done),
            Total = steps.Count,
            Pending = steps.Count(s => s.Item1 == Mark.Open),
            // As the panel counts: its steps, and the agents since the person's last wish.
            Bar = new string('d', steps.Count(s => s.Item1 == Mark.Done) + team.Count(a => !atWork.Contains(a) && a.Log.Turn != Turn.Failed)) + new string('x', team.Count(a => a.Log.Turn == Turn.Failed))
                + new string('n', steps.Count(s => s.Item1 == Mark.Now) + atWork.Count) + new string('o', steps.Count(s => s.Item1 == Mark.Open)),
            Due = PaceOf(main) is { } pace && steps.Any(s => s.Item1 != Mark.Done) ? pace.Text(pace.Due(steps.Count(s => s.Item1 == Mark.Open))) : "",
            Began = main.Began,
            Asked = main.Wrote,
            Left = PaceOf(main) is { } rest && steps.Any(s => s.Item1 != Mark.Done) ? rest.Left(steps.Count(s => s.Item1 == Mark.Open)) : "",
            Folder = main.Title.Length > 0 ? main.Title : main.Folder,
            Project = main.Folder,
            Tokens = used.In + used.Out > 0 ? used : null, Web = WebUse.Sum(all.Select(a => a.Web)), Ai = WebUse.Sum(all.Select(a => a.Ai)), Lookups = [.. all.SelectMany(a => a.Lookups)],
            // The last ones, each once.
            Tips = agents.Where(a => a.Log.Turn != Turn.Running || a.Log.Tips.Count > 0).OrderBy(a => a.Log.FirstAt).SelectMany(a => a.Log.Tips.Select(t => (From: $"{Trades.NameOf(TradeOf(a))} · {NameOf(a.Path)}", Text: t))).DistinctBy(t => t.Text).TakeLast(12).ToList(),
            Way = Way.Of(main.At),
            App = app,
            Seat = SeatOf(IdOf(id), app, pid, main.Folder), HasNoSeat = pid == 0,
            Warns = warns,
        };
    }

    Seat? SeatOf(string id, string app, int pid, string folder)
    {
        var link = app == Apps.Desktop ? LiveStatus.Seat.ClaudeApp(_chatOf.GetValueOrDefault(id, "")) : app == Apps.Code ? LiveStatus.Seat.ClaudeInCode(id) : "";
        // One that was closed in a terminal is nowhere to be seen any more.
        return pid > 0 || link != "" ? new(app, pid, folder, link) : null;
    }

    // The sessions that are open now, by the small file each process of Claude Code keeps.
    (Dictionary<string, string> Hosts, Dictionary<string, DateTimeOffset> Alive, Dictionary<string, int> Pids) Open()
    {
        var alive = new Dictionary<string, DateTimeOffset>(StringComparer.OrdinalIgnoreCase);
        var hosts = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var pids = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var file in Files.In(new(Path.Combine(home, "sessions")), "*.json"))
        {
            if (!int.TryParse(Path.GetFileNameWithoutExtension(file.Name), out var pid)) continue;
            try
            {
                if (!_sessionOf.TryGetValue(file.FullName, out var known) || known.At != file.LastWriteTimeUtc)
                {
                    using var doc = JsonDocument.Parse(File.ReadAllText(file.FullName));
                    _sessionOf[file.FullName] = known = (file.LastWriteTimeUtc, doc.RootElement.Text("sessionId"));
                    if (known.Id != "" && doc.RootElement.Text("hostSessionId") is { Length: > 0 } chat) _chatOf[known.Id] = chat;
                }
                // Open twice, the older one may be the one that began it.
                if (known.Id != "" && Since(pid) is { } since && !(alive.TryGetValue(known.Id, out var other) && other < since)) alive[known.Id] = since;
                if (known.Id != "" && Since(pid) is not null) pids[known.Id] = pid;
                if (known.Id != "" && Host.Of(pid) is { Length: > 0 } app) hosts[known.Id] = app;
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { }
        }
        return (hosts, alive, pids);
    }

    // Which call started an agent, its task in a few words, and its type: in a small file beside its log.
    (string Call, string About, string Type) StartOf(string log)
    {
        if (_started.TryGetValue(log, out var known)) return known;
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.ChangeExtension(log, ".meta.json")));
            return _started[log] = (doc.RootElement.Text("toolUseId"), StepList.Line(doc.RootElement.Text("description")), doc.RootElement.Text("agentType"));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return ("", "", ""); }
    }
}

static class Files
{
    public static string Home(params string[] parts) => Path.Combine([Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), .. parts]);
    public static string NameOf(string folder) => Path.GetFileName(folder.TrimEnd('\\', '/'));
    public static IEnumerable<FileInfo> All(DirectoryInfo at, string pattern) =>
        at.EnumerateFiles(pattern, new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true });
    public static IEnumerable<DirectoryInfo> Dirs(DirectoryInfo at)
    {
        try { return at.Exists ? at.GetDirectories() : []; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return []; }
    }
    public static IEnumerable<FileInfo> In(DirectoryInfo at, string pattern)
    {
        try { return at.Exists ? at.GetFiles(pattern) : []; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return []; }
    }
}
