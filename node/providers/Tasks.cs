using System.Text.Json;

namespace LiveStatus;

public enum Mark { Open, Now, Done, Note, Head }

/// <summary>A line beneath a tool: one of its steps, or an agent at work.</summary>
public sealed record Sub(Mark Mark, string Text, int Depth = 0)
{
    /// <summary>What stands at the right: how long it took, or has taken so far.</summary>
    public string Time { get; init; } = "";
    /// <summary>A line that opens and closes others: those that are In it.</summary>
    public string Key { get; init; } = "";
    public string In { get; init; } = "";
    public bool IsOpen { get; init; }
    /// <summary>For the head of a session: its project and program, and its state.</summary>
    public string About { get; init; } = "";
    public State State { get; init; }
    public string Sign => Mark switch { Mark.Done => "✓", Mark.Now => "●", Mark.Open => "○", _ => "" };
}

public sealed class Step
{
    public string? Id;
    public string Text = "";
    public Mark Mark;
    public DateTimeOffset? At;
}

/// <summary>
/// The steps a session, or an agent, keeps: by the task tools, the todo tool or the desktop app's list. The same as the
/// panel's planFrom and hooks/tasks.ts. Only their names are kept, and only while the app runs.
/// </summary>
public sealed class StepList
{
    const int Most = 40;
    readonly Dictionary<string, string> _asked = [];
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
                Put(input.Items("todos"), "content");
                break;
            case "mcp__ccd_turn__wrap_up":
                foreach (var s in Steps) s.Mark = Mark.Done;
                break;
            case "mcp__ccd_turn__update_plan":
                if (input.Get("items")?.ValueKind == JsonValueKind.Array) { Put(input.Items("items"), "content"); break; }
                if (input.IsTrue("advance"))
                {
                    if (Steps.Find(s => s.Mark == Mark.Now) is { } now) now.Mark = Mark.Done;
                    if (Steps.Find(s => s.Mark == Mark.Open) is { } next) next.Mark = Mark.Now;
                }
                foreach (var n in input.Items("done")) if (At(n) is { } done) done.Mark = Mark.Done;
                if (input.Get("start") is { } start && At(start) is { } started) started.Mark = Mark.Now;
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
        if (status != "") { step.Mark = MarkOf(status); step.At = at; }
        if (input.Text("subject") is { Length: > 0 } text) step.Text = Line(text);
    }

    Step? At(JsonElement n) => n.ValueKind == JsonValueKind.Number && n.TryGetInt32(out var i) && i >= 1 && i <= Steps.Count ? Steps[i - 1] : null;
    /// <summary>A list that is always given whole.</summary>
    public void Put(IEnumerable<JsonElement> items, string text) =>
        Steps = items.Take(Most).Select(x => new Step { Text = Line(x.Text(text)), Mark = MarkOf(x.Text("status")) }).ToList();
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
    public static IEnumerable<Sub> Few(IReadOnlyList<(Mark Mark, string Text)> steps, int depth, IEnumerable<Sub> atWork, string whose = "")
    {
        var (before, after) = (whose + "/done", whose + "/open");
        var done = steps.Where(s => s.Mark == Mark.Done).ToList();
        var next = steps.Where(s => s.Mark == Mark.Open).ToList();
        if (done.Count > 0)
        {
            yield return new(Mark.Done, $"{done.Count} step{(done.Count == 1 ? "" : "s")} done", depth) { Key = before };
            foreach (var s in done) yield return new(Mark.Done, s.Text, depth + 1) { In = before };
        }
        foreach (var s in steps.Where(s => s.Mark == Mark.Now)) yield return new(Mark.Now, s.Text, depth);
        foreach (var s in atWork) yield return s;
        foreach (var s in next.Take(next.Count > 3 ? 2 : 3)) yield return new(Mark.Open, s.Text, depth);
        if (next.Count <= 3) yield break;
        yield return new(Mark.Open, $"{next.Count - 2} more open", depth) { Key = after };
        foreach (var s in next.Skip(2)) yield return new(Mark.Open, s.Text, depth) { In = after };
    }
}
