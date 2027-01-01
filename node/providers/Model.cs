namespace LiveStatus;

/// <summary>Where a tool's newest turn stands, as its own files tell it.</summary>
/// Unsure: a call has had no answer for a while, which is a slow command or an approval the tool does not write down.
public enum Turn { Done, Running, Unsure, Asking, Failed }

/// <summary>What is shown. Ordered by urgency: the tray icon takes the highest.</summary>
public enum State { None, Quiet, Idle, Working, Error, Maybe, Waiting }

/// <summary>
/// Where a session can be seen: the program it runs in, its process where that is known, and an address that opens the very chat. It never leaves this computer.
/// </summary>
public sealed partial record Seat(string App, int Pid = 0, string Folder = "", string Link = "", string Exe = "")
{
    // Made of what stands in a tool's files, so only what is a plain number of a chat gets into an address.
    [System.Text.RegularExpressions.GeneratedRegex(@"\A[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\z")] private static partial System.Text.RegularExpressions.Regex Uuid();
    [System.Text.RegularExpressions.GeneratedRegex(@"\Alocal_[A-Za-z0-9-]{1,64}\z")] private static partial System.Text.RegularExpressions.Regex Local();
    public static string ClaudeApp(string id) => Local().IsMatch(id) ? $"claude://claude.ai/epitaxy/{id}" : "";
    public static string ClaudeInCode(string id) => Uuid().IsMatch(id) ? $"vscode://anthropic.claude-code/open?session={id}" : "";
    public static string CodexApp(string id) => Uuid().IsMatch(id) ? $"codex://threads/{id}" : "";
}

/// <summary>What one session says of itself: never what was said in it, and of its work only the names of the steps.</summary>
public sealed record Told(string Source, string Model, Turn Turn, DateTimeOffset? LastAt)
{
    public IReadOnlyList<Sub> Subs { get; init; } = [];
    public int Done { get; init; }
    public int Total { get; init; }
    /// <summary>Steps that were not begun yet.</summary>
    public int Pending { get; init; }
    /// <summary>A guess at when all of them may be done, as a time of day, or empty where there is nothing to go by.</summary>
    public string Due { get; init; } = "";
    /// <summary>The same as a time that is left. Without steps it is guessed from how long earlier turns took, and is rough.</summary>
    public string Left { get; init; } = "";
    public bool IsRough { get; init; }
    /// <summary>Beside a rough guess: in what time half of such turns were over.</summary>
    public string Range { get; init; } = "";
    /// <summary>How many letters the person wrote for this turn, where its log tells. Never what.</summary>
    public int Asked { get; init; }
    /// <summary>When this turn began, where its log tells.</summary>
    public DateTimeOffset? Began { get; init; }
    /// <summary>Commands that go on in the background, also while it rests.</summary>
    public int Background { get; init; }
    /// <summary>The name of the session, or else of its folder.</summary>
    public string Folder { get; init; } = "";
    /// <summary>The folder, where the session has a name of its own.</summary>
    public string Project { get; init; } = "";
    /// <summary>Which session it is, so that several keep their order.</summary>
    public string Id { get; init; } = "";
    /// <summary>The pieces of the task, as Sub.Bar has them. Empty: one for each step.</summary>
    public string Bar { get; init; } = "";
    public Tokens? Tokens { get; init; }
    /// <summary>What it looked up straight on the internet of late.</summary>
    public IReadOnlyList<Lookup> Lookups { get; init; } = [];
    public WebUse? Web { get; init; }
    /// <summary>When it last sent something to its AI model, and when that last answered. How much it was stands in no log.</summary>
    public WebUse? Ai { get; init; }
    /// <summary>What agents suggested on the way: where it comes from, and the words. It stays on this computer.</summary>
    public IReadOnlyList<(string From, string Text)> Tips { get; init; } = [];
    /// <summary>The road map of its project. It stays to be seen while the session rests.</summary>
    public IReadOnlyList<Sub> Way { get; init; } = [];
    /// <summary>The program it runs in, one of Apps, or empty where that is not known.</summary>
    public string App { get; init; } = "";
    /// <summary>Where it can be seen, or null where nothing tells.</summary>
    public Seat? Seat { get; init; }
    /// <summary>It is known to be open nowhere.</summary>
    public bool HasNoSeat { get; init; }
    /// <summary>That it goes around in circles, hangs, or has nearly filled its memory.</summary>
    public IReadOnlyList<Warn> Warns { get; init; } = [];
}

public sealed record Card(string Name, State State, string Word, string Main, string Source, DateTimeOffset? LastAt)
{
    /// <summary>The lines to be seen, and all there are, with those behind a line that opens.</summary>
    public IReadOnlyList<Sub> Subs { get; init; } = [];
    public IReadOnlyList<Sub> All { get; init; } = [];
    public bool IsThere { get; init; } = true;
    /// <summary>How long the one session at work may still need, or empty.</summary>
    public string Left { get; init; } = "";
    /// <summary>Where the session can be seen that this is about: the most urgent one, or else the newest.</summary>
    public Seat? Seat { get; init; }
    /// <summary>Which tool it is, for its figure.</summary>
    public string Tool { get; init; } = "";
    /// <summary>What it fetched from the internet by itself.</summary>
    public WebUse? Web { get; init; }
    /// <summary>When it last sent something to its AI model, and when that last answered. How much it was stands in no log.</summary>
    public WebUse? Ai { get; init; }
    /// <summary>What it looked up straight on the internet of late.</summary>
    public IReadOnlyList<Lookup> Lookups { get; init; } = [];
    /// <summary>The warnings of its sessions at work, each with the session it is from.</summary>
    public IReadOnlyList<(string Session, Warn Is)> Warns { get; init; } = [];
    /// <summary>How long its turn goes on by now, and how many of its steps are done. Empty where that is not known.</summary>
    public string Going { get; init; } = "";
    public string Steps { get; init; } = "";
    /// <summary>How much of the plan is used.</summary>
    public IReadOnlyList<Limit> Limits { get; init; } = [];
    /// <summary>It looks at rest only because the person put away all there was to see.</summary>
    public bool IsPutAway { get; init; }
    /// <summary>Not a tool, but the row that shows which way data flows.</summary>
    public Flow? Flow { get; init; }
    /// <summary>With it: what all the computers' AI tools cost, or empty.</summary>
    public string Spent { get; init; } = "";
}

public static class Cards
{
    /// <summary>After this long without a sign, an unfinished turn is no longer called working.</summary>
    public static readonly TimeSpan Quiet = TimeSpan.FromMinutes(10);
    /// <summary>A question may stay open for longer, but not for ever: its window may be gone.</summary>
    public static readonly TimeSpan Unanswered = TimeSpan.FromHours(2);

    /// <summary>A call without an answer for this long may be waiting for the person.</summary>
    public static readonly TimeSpan Slow = TimeSpan.FromSeconds(20);
    /// <summary>How long a road map and suggestions are still shown when nothing goes on any more.</summary>
    static readonly TimeSpan Kept = TimeSpan.FromHours(12);
    static readonly TimeSpan Unsettled = TimeSpan.FromMinutes(30);

    /// <summary>A session by its tool and its number, as its lines are named.</summary>
    public static string KeyOf(string tool, Told told) => $"{tool}|{(told.Id != "" ? told.Id : told.Folder)}|";

    public static State StateOf(Told told, DateTimeOffset now)
    {
        var silence = told.LastAt is { } at ? now - at : TimeSpan.MaxValue;
        return told.Turn switch
        {
            Turn.Asking => silence < Unanswered ? State.Waiting : State.Quiet,
            Turn.Unsure => silence < Unsettled ? State.Maybe : State.Quiet,
            Turn.Running => silence < Quiet ? State.Working : State.Quiet,
            // An old error is no news.
            Turn.Failed => silence < Quiet ? State.Error : State.Idle,
            _ => State.Idle,
        };
    }

    /// <summary>One card for all sessions of a tool: the most urgent one that is active, or else the newest.</summary>
    public static Card Of(string name, bool isThere, IReadOnlyList<Told> sessions, DateTimeOffset now, string? problem = null)
    {
        if (sessions.Count == 0)
            return new(name, State.None, "", problem ?? (isThere ? "No session yet" : "Not found on this computer"), "", null) { IsThere = isThere };
        var all = sessions.Select(told => (told, state: StateOf(told, now))).OrderByDescending(x => x.told.LastAt).ToList();
        var active = all.Where(x => x.state >= State.Working).ToList();
        var (shown, state) = active.Count > 0 ? active.MaxBy(x => x.state) : all[0];
        var word = WordOf(state);
        var source = active.Count > 1 ? $"{active.Count} sessions" : shown.Source;
        if (state >= State.Working && active.Count == 1 && shown.Total > 0) word += $" · {shown.Done} of {shown.Total}";
        var listed = all.Where(x => x.state >= State.Working || x.told.Background > 0).ToList();
        if (state < State.Working && all.Sum(x => x.told.Background) is > 0 and var beside) word += $" · {beside} in background";
        // One that has just ended shows what it did.
        List<Sub> subs = [];
        if (listed.Count == 0 && state == State.Idle && now - shown.LastAt < Quiet)
            subs = Block(name, shown with { Subs = shown.Subs.Select(s => s.Mark == Mark.Now ? s with { Mark = Mark.Open } : s).ToList() }, state, false);
        else
            foreach (var x in listed.OrderByDescending(x => x.state is State.Waiting or State.Maybe or State.Idle ? x.state : State.Working)
                .ThenBy(x => x.told.Folder, StringComparer.OrdinalIgnoreCase).ThenBy(x => x.told.Id, StringComparer.Ordinal))
                subs.AddRange(Block(name, x.told, x.state, listed.Count > 1));
        if (subs.Count == 0 && now - shown.LastAt < Kept && (shown.Way.Count > 0 || shown.Tips.Count > 0)) subs = Block(name, shown with { Subs = [] }, state, false);
        // Where a session has no head of its own, the time left and its tokens stand with the tool.
        var left = active.Count == 1 && state == State.Working ? shown.Left : "";
        if (left != "" && !subs.Any(s => s.Mark == Mark.Head)) word += $" · {left}";
        if (shown.Tokens is { } used && active.Count <= 1 && !subs.Any(s => s.Mark == Mark.Head)) source = source == "" ? used.Text : $"{source} · {used.Text}";
        return new(name, state, word, ModelText(shown.Model), source, shown.LastAt) { Left = left, Going = shown.Turn == Turn.Running && shown.Began is { } began ? Span(now - began) : "", Steps = shown.Total > 0 ? $"{shown.Done} of {shown.Total}" : "", Seat = shown.Seat, All = subs, Subs = Fold(subs, new HashSet<string>()), Warns = [.. active.SelectMany(x => x.told.Warns.Select(w => (x.told.Id != "" ? x.told.Id : x.told.Folder, w)))] };
    }

    static string WordOf(State state) => state switch
    {
        State.Waiting => "needs you",
        State.Maybe => "may need you",
        State.Working => "working",
        State.Error => "stopped with an error",
        State.Quiet => "no recent activity",
        _ => "idle",
    };

    // A session beneath its head: its name, and in which project and program it is.
    static List<Sub> Block(string tool, Told told, State state, bool isOneOfMany)
    {
        var whose = KeyOf(tool, told);
        // At rest nothing is in hand.
        var bar = told.Bar != "" ? told.Bar : new string('d', told.Done) + new string('n', Math.Max(0, told.Total - told.Done - told.Pending)) + new string('o', told.Pending);
        if (state < State.Working) bar = bar.Replace('n', 'o');
        var inHand = state >= State.Working && told.Total > 0 ? told.Subs.FirstOrDefault(s => s is { Mark: Mark.Now, Depth: 0, Crew: null } && !s.Text.StartsWith('↳')) : null;
        var warns = state >= State.Working ? told.Warns.Select(w => new Sub(Mark.Warn, w.Text)) : [];
        var subs = warns.Concat(told.Subs).Select(s => ReferenceEquals(s, inHand) ? s with { Share = (double)told.Done / told.Total } : s).Concat(told.Way).Concat(TipsOf(told)).Concat(WebsOf(told)).Select(s => s with { Key = s.Key == "" ? "" : whose + s.Key, In = s.In == "" ? "" : whose + s.In }).ToList();
        if (told.Folder == "" ? !isOneOfMany : subs.Count == 0 && state == State.Idle) return subs;
        var about = string.Join(" · ", new[] { told.Project == told.Folder ? "" : told.Project, told.Source, told.Tokens?.Text ?? "" }.Where(x => x != ""));
        return [new(Mark.Head, told.Folder != "" ? told.Folder : "Session")
            { Seat = told.Seat, Of = whose, CanHide = state != State.Working, Bar = bar, About = about, Due = state < State.Working ? "" : Coming(told), State = state, Time = WordOf(state) + (state >= State.Working && told.Total > 0 ? $" · {told.Done} of {told.Total}" : "") + (bar == "" ? "" : $" · {Percent(bar)} %") }, .. subs];
    }

    static int Percent(string bar) => (int)Math.Round(100.0 * bar.Count(c => c == 'd') / bar.Length, MidpointRounding.AwayFromZero);

    // Closed at first. What is longer than a line goes on in the next, and a click on any of them takes the whole.
    static IEnumerable<Sub> TipsOf(Told told)
    {
        if (told.Tips.Count == 0) yield break;
        yield return new(Mark.Note, $"Suggestions · {told.Tips.Count}") { Key = "tips" };
        foreach (var (from, text) in told.Tips)
        {
            yield return new(Mark.Open, from, 1) { In = "tips", Copy = text };
            foreach (var line in Wrap(text, 54)) yield return new(Mark.Note, line, 2) { In = "tips", Copy = text };
        }
    }

    // What it looked up past the hub: what for, where, why. It opens like the suggestions, and stays here too.
    static IEnumerable<Sub> WebsOf(Told told)
    {
        if (told.Lookups.Count == 0) yield break;
        yield return new(Mark.Note, $"Looked up on the internet · {told.Lookups.Count}") { Key = "webs" };
        foreach (var l in told.Lookups.OrderByDescending(l => l.At).Take(8))
        {
            var lines = Wrap(l.What, 54).Take(3).ToList();
            for (var i = 0; i < lines.Count; i++) yield return new(i == 0 ? Mark.Open : Mark.Note, lines[i], i == 0 ? 1 : 2) { In = "webs", Copy = l.What };
            yield return new(Mark.Note, $"at {l.Where}", 2) { In = "webs", Copy = l.What };
            foreach (var line in l.Why == "" ? [] : Wrap($"because: {l.Why}", 54).Take(3)) yield return new(Mark.Note, line, 2) { In = "webs", Copy = l.What };
        }
    }

    static IEnumerable<string> Wrap(string text, int wide)
    {
        var line = "";
        foreach (var word in text.Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            if (line != "" && line.Length + 1 + word.Length > wide) { yield return line; line = ""; }
            line = line == "" ? word : $"{line} {word}";
        }
        if (line != "") yield return line;
    }

    static string Coming(Told told) => string.Join(" · ", new[] { told.Pending > 0 ? $"{told.Pending} pending" : "", told.Due != "" ? $"done {told.Due}" : told.Left == "" ? "" : told.Left + (told.Range != "" ? $", often {told.Range}" : told.IsRough ? ", rough guess" : "") }.Where(x => x != ""));

    /// <summary>Without the lines behind one that is closed.</summary>
    public static List<Sub> Fold(IReadOnlyList<Sub> all, IReadOnlySet<string> opened) =>
        all.Where(s => s.In == "" || opened.Contains(s.In)).Select(s => s.Key != "" && opened.Contains(s.Key) ? s with { IsOpen = true } : s).ToList();

    /// <summary>A model as a person calls it: claude-opus-5-6 is Opus 5.6.</summary>
    public static string ModelText(string id)
    {
        var bare = id[(id.LastIndexOf('/') + 1)..];
        if (bare.Length == 0) return "Model not known";
        var claude = System.Text.RegularExpressions.Regex.Match(bare, @"^claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?");
        if (claude.Success)
            return $"{Capital(claude.Groups[1].Value)} {claude.Groups[2].Value}{(claude.Groups[3].Success ? "." + claude.Groups[3].Value : "")}";
        return bare.StartsWith("gemini-", StringComparison.OrdinalIgnoreCase) ? string.Join(' ', bare.Split('-').Select(Capital)) : bare;
    }

    /// <summary>How long something took.</summary>
    public static int? Secs(TimeSpan? t) => t is { } s ? Math.Max(0, (int)s.TotalSeconds) : null;
    public static string Span(TimeSpan? t) => t is not { } s ? "" : s.TotalMinutes < 1 ? $"{Math.Max(0, (int)s.TotalSeconds)}s"
        : s.TotalHours < 1 ? $"{s.Minutes}m {s.Seconds}s" : $"{(int)s.TotalHours}h {s.Minutes}m";

    public static string Ago(DateTimeOffset? at, DateTimeOffset now)
    {
        if (at is null) return "";
        var min = (int)Math.Max(0, (now - at.Value).TotalMinutes);
        return min < 1 ? "just now" : min < 60 ? $"{min} min ago" : min < 1440 ? $"{min / 60} h ago" : $"{min / 1440} d ago";
    }

    static string Capital(string s) => s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s[1..];
}
