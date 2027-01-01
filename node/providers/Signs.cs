using System.Text.RegularExpressions;

namespace LiveStatus;

/// <summary>Something about a session its person may want to know before it costs time or money: what kind it is, and in words.</summary>
public sealed record Warn(string Kind, string Text)
{
    public const string Loop = "loop", Hang = "hang", Full = "full";
    /// <summary>For a notification: the tool's name goes before it.</summary>
    public string News => Kind switch { Loop => "may be going around in circles", Hang => "may be stuck", _ => "has nearly filled its memory" };
}

/// <summary>
/// The calls of a session, to see whether it goes around in circles or hangs. Of a call only its tool and a fingerprint are kept, never
/// what it was: that may hold a password.
/// </summary>
public sealed partial class Rounds
{
    /// <summary>So many times the same call one after the other, or the same two in turns; and so many times failed among the last ones.</summary>
    const int Same = 5, Pairs = 4, Fails = 4, Recent = 12;
    /// <summary>A call that has no answer for this long hangs, waits for the person, or is a very long one.</summary>
    public static readonly TimeSpan Long = TimeSpan.FromMinutes(10);

    sealed class Call { public int Print; public string About = ""; public DateTimeOffset? At; public TimeSpan Long; public bool HasFailed; }
    readonly List<Call> _last = [];
    readonly Dictionary<string, Call> _open = [];

    // Who waits asks the same again and again, and a list of steps is no work.
    [GeneratedRegex(@"wait|poll|status|sleep|stdin|output$|computer|browser|screenshot|^task|todo|_plan$|wrap_up|monitor|schedule|advance", RegexOptions.IgnoreCase)] private static partial Regex Waits();
    [GeneratedRegex(@"\b(?:sleep|timeout|watch)\s+\d|Start-Sleep", RegexOptions.IgnoreCase)] private static partial Regex Pauses();

    /// <summary>The person wished for something: what was before does not count any more.</summary>
    public void Begin() { _last.Clear(); _open.Clear(); }
    /// <summary>The turn is over.</summary>
    public void End() => _open.Clear();

    /// <summary>`may` is how long the call itself is allowed to take.</summary>
    public void Called(string id, string tool, string input, string about, DateTimeOffset? at, TimeSpan may = default)
    {
        var call = new Call { Print = HashCode.Combine(tool, input), About = about != "" ? about : StepList.Line(tool), At = at, Long = may + TimeSpan.FromMinutes(1) > Long ? may + TimeSpan.FromMinutes(1) : Long };
        if (id != "") _open[id] = call;
        if (Waits().IsMatch(tool) || Pauses().IsMatch(input)) return;
        _last.Add(call);
        if (_last.Count > Recent) _last.RemoveAt(0);
    }

    public void Answered(string id, bool hasFailed = false) { if (_open.Remove(id, out var call)) call.HasFailed = hasFailed; }

    public Warn? Loop()
    {
        if (_last.Count == 0) return null;
        var last = _last[^1];
        var times = _last.AsEnumerable().Reverse().TakeWhile(c => c.Print == last.Print).Count();
        if (times >= Same) return new(Warn.Loop, $"{times}{(times == Recent ? " or more" : "")} times the same step: {last.About}");
        // Since it last went well.
        var fails = _last.AsEnumerable().Reverse().Where(c => c.Print == last.Print).SkipWhile(c => _open.ContainsValue(c)).TakeWhile(c => c.HasFailed).Count();
        if (fails >= Fails) return new(Warn.Loop, $"Failed {fails} times: {last.About}");
        if (_last.Count >= 2 * Pairs && _last[^2].Print != last.Print && Enumerable.Range(1, 2 * Pairs - 2).All(i => _last[^i].Print == _last[^(i + 2)].Print))
            return new(Warn.Loop, $"Two steps in turns, {Pairs} times: {_last[^2].About}, {last.About}");
        return null;
    }

    /// <summary>The oldest call that has been without an answer for too long.</summary>
    public Warn? Hang(DateTimeOffset now) => _open.Values.Where(c => now - c.At >= c.Long).MinBy(c => c.At) is { } c
        ? new(Warn.Hang, $"No answer for {(int)(now - c.At!.Value).TotalMinutes} min: {c.About}") : null;
}

/// <summary>
/// How full a session's memory, its context, is. Codex writes down how much there is. Claude Code does not, but it notes how much there was each
/// time it had to shorten a conversation by itself: from then on it is known for that model on this computer. Before, nothing is claimed.
/// </summary>
public static class Room
{
    const double Nearly = .85;
    const int Most = 5;
    static readonly Dictionary<string, List<(DateTimeOffset At, long Size)>> Known = [];

    public static void Learn(string model, DateTimeOffset? at, long size)
    {
        if (model == "" || at is not { } when || size < 10_000) return;
        lock (Known)
        {
            var all = Known.TryGetValue(model, out var had) ? had : Known[model] = [];
            if (all.Contains((when, size))) return;
            all.Add((when, size)); all.Sort();
            if (all.Count > Most) all.RemoveAt(0);
        }
    }

    /// <summary>The least of the last ones, as it differs a little from time to time, or 0 where none is known.</summary>
    public static long Of(string model) { lock (Known) return Known.TryGetValue(model, out var all) ? all.Min(x => x.Size) : 0; }
    public static void Forget() { lock (Known) Known.Clear(); }

    public static Warn? Full(long used, long size)
    {
        // One that holds clearly more than others of this name did has a larger memory, such as the one of a million tokens: how full that is nobody tells.
        if (size <= 0 || used < size * Nearly || used > size * 1.1) return null;
        return new(Warn.Full, used >= size ? "Memory full: older parts are about to be shortened" : $"Memory {(int)(100.0 * used / size)} % full: a good time to hand over or start anew");
    }
}
