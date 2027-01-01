using System.Text.Json;

namespace LiveStatus;

public enum Mark { Open, Now, Done, Note, Head, Warn }

/// <summary>A line beneath a tool: one of its steps, or an agent at work.</summary>
public sealed record Sub(Mark Mark, string Text, int Depth = 0)
{
    /// <summary>What stands at the right: how long it took, or has taken so far.</summary>
    public string Time { get; init; } = "";
    /// <summary>For one at work: how many seconds of that it has taken so far.</summary>
    public int? Runs { get; init; }
    /// <summary>A line that opens and closes others: those that are In it.</summary>
    public string Key { get; init; } = "";
    public string In { get; init; } = "";
    public bool IsOpen { get; init; }
    /// <summary>For the head of a session: its project and program, and its state.</summary>
    public string About { get; init; } = "";
    /// <summary>For the head of a session: how many steps are still to come, and about when it may be done.</summary>
    public string Due { get; init; } = "";
    public State State { get; init; }
    /// <summary>For a limit of the plan: how much of it is used, in percent. What stands beside it is About.</summary>
    public int? Gauge { get; init; }
    /// <summary>For the head of a session: a piece for each step and agent of the task, d done, x failed, n at work, o still to come.</summary>
    public string Bar { get; init; } = "";
    /// <summary>For the step in hand: how much of the list is done, from 0 to 1.</summary>
    public double? Share { get; init; }
    /// <summary>What a click on it puts on the clipboard.</summary>
    public string Copy { get; init; } = "";
    /// <summary>For the head of a session: which one it is, and whether it can be put away until something new happens in it.</summary>
    public string Of { get; init; } = "";
    public bool CanHide { get; init; }
    /// <summary>For the head of a session: where a click on it leads.</summary>
    public Seat? Seat { get; init; }
    /// <summary>For an agent at work: all that is known of how it gets on.</summary>
    public Crew? Crew { get; init; }
    public string Sign => Mark switch { Mark.Done => "✓", Mark.Now => "●", Mark.Open => "○", Mark.Warn => "!", _ => "" };
}

public sealed class Step
{
    public string? Id;
    public string Text = "";
    public Mark Mark;
    public DateTimeOffset? At;
    /// <summary>When it was begun, for one at work. The time the session rested is added, so that it does not count.</summary>
    public DateTimeOffset? Since;
}

/// <summary>
/// How fast a session gets on: how long its steps took on average, where that is known, and how long the one at work has
/// taken. By it is guessed when the others may be done, as if they were all alike.
/// </summary>
public sealed record Pace(TimeSpan? Each, TimeSpan? Spent, DateTimeOffset Now)
{
    /// <summary>When the one at work and this many after it may be done, or null where nothing is known to go by.</summary>
    public DateTimeOffset? Due(int after)
    {
        if (Each is not { } each) return null;
        // One that takes longer than the others is not done at any moment: it gets a quarter more of what it had.
        var left = Spent is { } spent ? TimeSpan.FromTicks(Math.Max((each - spent).Ticks, spent.Ticks / 4)) : TimeSpan.Zero;
        return Now + left + each * after;
    }

    /// <summary>The same as a time that is left, or empty.</summary>
    public string Left(int after) => Due(after) is { } due ? Trades.LeftText(due - Now) : "";

    /// <summary>A guess as a time of day, no finer than it is good for. Short of a minute it is not worth a word.</summary>
    public string Text(DateTimeOffset? due)
    {
        if (due is not { } at) return "";
        var grain = (at - Now).TotalMinutes switch { < 10 => 1, < 90 => 5, _ => 15 };
        var ticks = TimeSpan.FromMinutes(grain).Ticks;
        var local = at.ToLocalTime().DateTime;
        local = new((local.Ticks + ticks - 1) / ticks * ticks);
        return "~" + (local.Date == Now.ToLocalTime().Date ? "" : $"{local:ddd} ") + local.ToString("t");
    }
}

/// <summary>A turn that is over: how long it took, how many letters the person had written for it, and when it ended. Of what was written only the length is kept.</summary>
public readonly record struct Lap(TimeSpan Took, int Asked = 0, DateTimeOffset At = default)
{
    public static readonly TimeSpan Shortest = TimeSpan.FromSeconds(5);
    public const int Most = 200;
    /// <summary>Adds it to the last ones, unless it was too short to tell anything.</summary>
    public static void Add(List<Lap> all, TimeSpan? took, int asked, DateTimeOffset at)
    {
        if (took is not { } t || t < Shortest) return;
        all.Add(new(t, asked, at));
        if (all.Count > Most) all.RemoveAt(0);
    }
    public static IReadOnlyList<Lap> Last(IEnumerable<Lap> all) => [.. all.OrderBy(l => l.At).TakeLast(Most)];
}

/// <summary>
/// How long a tool's turns take, for a guess where no steps tell: of the turns that went on for as long as this one already does, half were over
/// within that time. Turns that began with about as many words count for more. The same project, the same session or as many calls made the guess no
/// better on the 527 real turns this was measured with, so they are not asked. It is often off by a factor of three: hence the range beside it, in which
/// half of them ended.
/// </summary>
public sealed class Turns
{
    const int Enough = 8, ForRange = 5;
    // As turns went on a developer's computer; they count until there are enough of its own.
    static readonly Lap[] Usual = [.. new[] { 20, 45, 90, 150, 240, 420, 720, 1200 }.Select(s => new Lap(TimeSpan.FromSeconds(s)))];
    readonly Dictionary<string, DateTimeOffset> _since = [];
    readonly List<Lap> _took = [];
    /// <summary>What the last guess went by.</summary>
    public IReadOnlyList<Lap> Past { get; private set; } = [];

    public static (TimeSpan Left, (TimeSpan From, TimeSpan To)? Range) Left(IReadOnlyList<Lap> past, TimeSpan spent, int asked = 0)
    {
        var longer = (past.Count >= Enough ? past : past.Concat(Usual)).Where(l => l.Took > spent).OrderBy(l => l.Took).Select(l => (l.Took, Weight: Like(l.Asked, asked))).ToList();
        // Hardly any was as long: then half as long again.
        if (longer.Count < 2) return (TimeSpan.FromTicks(Math.Max(spent.Ticks / 2, TimeSpan.FromSeconds(20).Ticks)), null);
        return (At(0.5), past.Count >= Enough && longer.Count >= ForRange ? (At(0.25), At(0.75)) : null);

        TimeSpan At(double share)
        {
            var (sum, upTo) = (0.0, longer.Sum(l => l.Weight) * share);
            foreach (var (took, weight) in longer) if ((sum += weight) > upTo + 1e-9) return took - spent;
            return longer[^1].Took - spent;
        }
    }

    // How much two prompts are alike by their length: twice as long counts a quarter. Where a length is not known, all count the same.
    static double Like(int a, int b)
    {
        if (a <= 0 || b <= 0) return 1;
        var ratio = (Math.Min(a, b) + 20.0) / (Math.Max(a, b) + 20.0);
        return ratio * ratio;
    }

    /// <summary>A range in words: 1–12 min, or 40 s–3 min. Empty where both ends are the same.</summary>
    public static string InWords(TimeSpan from, TimeSpan to)
    {
        var ((a, unit), (b, other)) = (Of(from), Of(to));
        return unit == other ? a == b ? "" : $"{a}–{b} {unit}" : $"{a} {unit}–{b} {other}";
        static (double, string) Of(TimeSpan t) => t.TotalSeconds < 90 ? (Math.Max(10, Math.Round(t.TotalSeconds / 10) * 10), "s")
            : t.TotalMinutes < 90 ? (Math.Round(t.TotalMinutes, MidpointRounding.AwayFromZero), "min") : (Math.Round(t.TotalHours, MidpointRounding.AwayFromZero), "h");
    }

    /// <summary>
    /// How good the guesses would have been for the turns that are over, each guessed from the ones before it alone: at its start, and after one and five
    /// minutes. Close is the share between half and double the real time, Within the share that ended in the range. Null where there are too few.
    /// </summary>
    public static (int Turns, double Close, double Within)? Check(IReadOnlyList<Lap> all)
    {
        var (turns, guesses, close, ranges, within) = (0, 0, 0, 0, 0);
        for (var i = Enough; i < all.Count; i++)
        {
            turns++;
            var before = all.Take(i).ToList();
            foreach (var spent in new[] { 0, 60, 300 }.Select(s => TimeSpan.FromSeconds(s)).TakeWhile(s => all[i].Took > s + Lap.Shortest))
            {
                var (left, range) = Left(before, spent, all[i].Asked);
                var real = all[i].Took - spent;
                guesses++;
                if (left >= real / 2 && left <= real * 2) close++;
                if (range is not { } r) continue;
                ranges++;
                if (real >= r.From && real <= r.To) within++;
            }
        }
        return turns < 20 || ranges == 0 ? null : (turns, (double)close / guesses, (double)within / ranges);
    }

    /// <summary>The sessions of one look, each at work with a guess. `past` is what the tool's own logs tell of earlier turns.</summary>
    public IReadOnlyList<Told> Guess(IReadOnlyList<Told> sessions, IReadOnlyList<Lap> past, DateTimeOffset now)
    {
        Past = past.Count > 0 ? past : [.. _took];
        return [.. sessions.Select(t =>
        {
            var key = t.Id != "" ? t.Id : $"{t.App}|{t.Folder}|{t.Source}";
            // A question to the person does not end it.
            if (t.Turn is Turn.Asking or Turn.Unsure) return t;
            if (t.Turn != Turn.Running)
            {
                if (_since.Remove(key, out var from) && t.Turn == Turn.Done) Lap.Add(_took, now - from, t.Asked, now);
                return t;
            }
            if (!_since.TryGetValue(key, out var since)) _since[key] = since = now;
            t = t with { Began = t.Began ?? since };
            if (t.Left != "") return t;
            var (left, range) = Left(past.Count > 0 ? past : _took, now - t.Began!.Value, t.Asked);
            return t with { Left = Trades.LeftText(left), IsRough = true, Range = range is { } r ? InWords(r.From, r.To) : "" };
        })];
    }
}

/// <summary>
/// The steps a session, or an agent, keeps: by the task tools, the todo tool or the desktop app's list. The same as the
/// panel's planFrom and hooks/tasks.ts. Only their names are kept, and only while the app runs.
/// </summary>
public sealed class StepList
{
    const int Most = 40, Known = 12;
    readonly Dictionary<string, string> _asked = [];
    // How long the last ones took, over all turns. Ticked off together with another is no measure.
    readonly List<TimeSpan> _took = [];
    static readonly TimeSpan Shortest = TimeSpan.FromSeconds(3);
    DateTimeOffset? _restedAt;
    public List<Step> Steps { get; private set; } = [];
    /// <summary>Changes to tasks somebody else made: all agents of a session write to one list.</summary>
    public List<(string Id, Mark? Mark, string Text, DateTimeOffset? At)> Foreign { get; } = [];

    public void Called(string tool, string callId, JsonElement input, DateTimeOffset? at)
    {
        switch (tool)
        {
            case "TaskCreate":
                _asked[callId] = Line(input.Text("subject"));
                break;
            case "TaskUpdate":
                Change(input, at);
                break;
            case "TodoWrite":
                Put(input.Items("todos"), "content", at);
                break;
            case "mcp__ccd_turn__wrap_up":
                foreach (var s in Steps) Turn(s, Mark.Done, at);
                break;
            case "mcp__ccd_turn__update_plan":
                if (input.Get("items")?.ValueKind == JsonValueKind.Array) { Put(input.Items("items"), "content", at); break; }
                if (input.IsTrue("advance"))
                {
                    if (Steps.Find(s => s.Mark == Mark.Now) is { } now) Turn(now, Mark.Done, at);
                    if (Steps.Find(s => s.Mark == Mark.Open) is { } next) Turn(next, Mark.Now, at);
                }
                foreach (var n in input.Items("done")) if (At(n) is { } done) Turn(done, Mark.Done, at);
                if (input.Get("start") is { } start && At(start) is { } started) Turn(started, Mark.Now, at);
                break;
        }
    }

    /// <summary>A new task has its number only in the answer.</summary>
    public void Answered(string callId, JsonElement? result)
    {
        if (!_asked.Remove(callId, out var text) || result?.Get("task") is not { } task) return;
        var id = Id(task.Get("id"));
        if (id is null) return;
        Steps.RemoveAll(s => s.Id == id);
        Steps.Add(new() { Id = id, Text = text.Length > 0 ? text : Line(task.Text("subject")) });
        if (Steps.Count > Most) Steps.RemoveAt(0);
    }

    /// <summary>The person's next message: what is done goes, what is left stays.</summary>
    public void Begin()
    {
        Steps.RemoveAll(s => s.Mark == Mark.Done);
        Foreign.Clear();
    }

    void Change(JsonElement input, DateTimeOffset? at)
    {
        if (Id(input.Get("taskId")) is not { } id) return;
        var status = input.Text("status");
        if (Steps.Find(s => s.Id == id) is not { } step)
        {
            if (status != "deleted") Foreign.Add((id, status == "" ? null : MarkOf(status), Line(input.Text("subject")), at));
            return;
        }
        if (status == "deleted") { Steps.Remove(step); return; }
        if (status != "") { Turn(step, MarkOf(status), at); step.At = at; }
        if (input.Text("subject") is { Length: > 0 } text) step.Text = Line(text);
    }

    Step? At(JsonElement n) => n.ValueKind == JsonValueKind.Number && n.TryGetInt32(out var i) && i >= 1 && i <= Steps.Count ? Steps[i - 1] : null;
    /// <summary>A list that is always given whole. A step is known again by its words.</summary>
    public void Put(IEnumerable<JsonElement> items, string text, DateTimeOffset? at = null)
    {
        var before = Steps.ToList();
        Steps = items.Take(Most).Select(x =>
        {
            var line = Line(x.Text(text));
            var step = before.Find(s => s.Text == line) is { } old && before.Remove(old) ? old : new Step { Text = line };
            Turn(step, MarkOf(x.Text("status")), at);
            return step;
        }).ToList();
    }

    void Turn(Step step, Mark to, DateTimeOffset? at)
    {
        if (to == step.Mark) return;
        if (to == Mark.Done && at - step.Since is { } took && took >= Shortest)
        {
            _took.Add(took);
            if (_took.Count > Known) _took.RemoveAt(0);
        }
        step.Since = to == Mark.Now ? at : null;
        step.Mark = to;
    }

    /// <summary>Told after every line: whether the session is at work. While it rests, or waits for the person, no step's time runs.</summary>
    public void Runs(bool isAtWork, DateTimeOffset? at)
    {
        if (!isAtWork) { _restedAt ??= at; return; }
        if (at - _restedAt is { } rest && rest > TimeSpan.Zero) foreach (var s in Steps) s.Since += rest;
        _restedAt = null;
    }

    /// <summary>From the first finished step on there is something to go by.</summary>
    public Pace PaceAt(DateTimeOffset now) => new(_took.Count == 0 ? null : TimeSpan.FromTicks((long)_took.Average(t => t.Ticks)),
        now - Steps.Where(s => s.Mark == Mark.Now).Min(s => s.Since) is { } spent && spent > TimeSpan.Zero ? spent : null, now);
    public static Mark MarkOf(string status) => status switch { "completed" => Mark.Done, "in_progress" or "in-progress" => Mark.Now, _ => Mark.Open };
    static string? Id(JsonElement? e) => e?.ValueKind switch { JsonValueKind.String => e.Value.GetString(), JsonValueKind.Number => e.Value.GetRawText(), _ => null };
    public static string Line(string s)
    {
        var line = string.Join(' ', s.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        line = new string(line.Where(c => !char.IsControl(c)).ToArray());
        return line.Length > 120 ? line[..119] + "…" : line;
    }

    /// <summary>In a few lines: those done are only counted, and of those to come the next two show.</summary>
    /// The others are there too, behind the line that counts them; `whose` tells the lists of one session apart.
    public static IEnumerable<Sub> Few(IReadOnlyList<(Mark Mark, string Text)> steps, int depth, IEnumerable<Sub> atWork, string whose = "", Pace? pace = null)
    {
        var (before, after) = (whose + "/done", whose + "/open");
        var done = steps.Where(s => s.Mark == Mark.Done).ToList();
        var next = steps.Where(s => s.Mark == Mark.Open).ToList();
        if (done.Count > 0)
        {
            yield return new(Mark.Done, $"{done.Count} step{(done.Count == 1 ? "" : "s")} done", depth) { Key = before };
            foreach (var s in done) yield return new(Mark.Done, s.Text, depth + 1) { In = before };
        }
        foreach (var s in steps.Where(s => s.Mark == Mark.Now)) yield return new(Mark.Now, s.Text, depth) { Time = string.Join(" · ", new[] { Cards.Span(pace?.Spent), pace?.Left(0) }.Where(x => !string.IsNullOrEmpty(x))), Runs = Cards.Secs(pace?.Spent) };
        foreach (var s in atWork) yield return s;
        // Each of those to come with a guess at when it may be done.
        string Due(int i) => pace?.Text(pace.Due(i + 1)) ?? "";
        for (var i = 0; i < Math.Min(next.Count, next.Count > 3 ? 2 : 3); i++) yield return new(Mark.Open, next[i].Text, depth) { Time = Due(i) };
        if (next.Count <= 3) yield break;
        yield return new(Mark.Open, $"{next.Count - 2} more open", depth) { Key = after };
        for (var i = 2; i < next.Count; i++) yield return new(Mark.Open, next[i].Text, depth) { In = after, Time = Due(i) };
    }
}
