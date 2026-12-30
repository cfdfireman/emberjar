using System.Text.Json;

namespace LiveStatus;

/// <summary>What a tool fetched from the internet by itself, by its own log: when it last asked and got an answer, and how much came. Never what it asked for.</summary>
public sealed record WebUse(DateTimeOffset? AskedAt, DateTimeOffset? GotAt, long Bytes, string What)
{
    public const string Search = "web search", Page = "web page", Model = "AI model";
    public static WebUse operator +(WebUse a, WebUse b) => new(Later(a.AskedAt, b.AskedAt), Later(a.GotAt, b.GotAt), a.Bytes + b.Bytes, (a.AskedAt ?? DateTimeOffset.MinValue) >= (b.AskedAt ?? DateTimeOffset.MinValue) ? a.What : b.What);
    public static WebUse? Sum(IEnumerable<WebUse?> all) => all.OfType<WebUse>().Aggregate((WebUse?)null, (sum, x) => sum is null ? x : sum + x);
    public static WebUse Ask(WebUse? before, DateTimeOffset? at, string what) => new(Later(before?.AskedAt, at), before?.GotAt, before?.Bytes ?? 0, what);
    public static WebUse Answer(WebUse? before, DateTimeOffset? at, long bytes) => new(before?.AskedAt, Later(before?.GotAt, at), (before?.Bytes ?? 0) + bytes, before?.What ?? Page);
    static DateTimeOffset? Later(DateTimeOffset? a, DateTimeOffset? b) => a is null || b > a ? b : a;
}

/// <summary>One way data went last: net between the internet and the hub, pc between the hub and this computer, web between the internet and this computer.</summary>
public sealed record Lane(string Link, bool IsDown, string What, DateTimeOffset At);

/// <summary>Which way data flows between the internet, the hub and this computer. Down is towards this computer.</summary>
public sealed record Flow(IReadOnlyList<Lane> Lanes, bool HasHub)
{
    public const string Net = "net", Pc = "pc", Web = "web";
    const string Status = "live status";
    static readonly TimeSpan Fresh = TimeSpan.FromSeconds(5), Told = TimeSpan.FromSeconds(15), Kept = TimeSpan.FromMinutes(10);

    public bool IsOn(string link, bool isDown, DateTimeOffset now) => Lanes.Any(l => l.Link == link && l.IsDown == isDown && IsNow(l, now));
    /// <summary>A line is in color now, so its dots have to run.</summary>
    public bool IsMoving(DateTimeOffset now) => Lanes.Any(l => IsNow(l, now));
    /// <summary>Nothing but this computer's own reports of how it is.</summary>
    public bool IsRoutine(string link, bool isDown, DateTimeOffset now) => Lanes.Where(l => l.Link == link && l.IsDown == isDown && IsNow(l, now)).ToList() is { Count: > 0 } all && all.TrueForAll(l => l.What == Status);
    static bool IsTalk(Lane l) => l.What.EndsWith(", " + WebUse.Model, StringComparison.Ordinal);
    static bool IsNow(Lane l, DateTimeOffset now) => now - l.At < Fresh;

    /// <summary>The newest in words. That this computer tells how it is goes on all the time, so it gives way to all else. A tool at work talks with its
    /// AI model all the time too, so docs or a web page of the last seconds come before that.</summary>
    public (string Text, string When) Words(DateTimeOffset now)
    {
        if (Lanes.OrderBy(l => l.What == Status).ThenBy(l => IsTalk(l) || now - l.At >= Told).ThenByDescending(l => l.At).ThenByDescending(l => l.IsDown).FirstOrDefault() is not { } l) return ("No data yet", "");
        var (far, near) = l.Link switch { Net => ("Internet", "Emberjar"), Pc => ("Emberjar", "this PC"), _ => ("Internet", "this PC") };
        return ($"{(l.IsDown ? far : near)} → {(l.IsDown ? near : far)}: {(l.What == Status ? "status report" : l.What)}", IsNow(l, now) ? "now" : Cards.Ago(l.At, now));
    }

    /// <summary>What the hub told, with ages, as its clock may be another.</summary>
    public static IReadOnlyList<Lane> Read(JsonElement said, DateTimeOffset now) =>
        [.. said.Items("lanes").Where(l => l.Text("link") is Net or Pc && l.Text("way") is "down" or "up" && l.Get("ago") is { ValueKind: JsonValueKind.Number }).Take(12)
            .Select(l => new Lane(l.Text("link"), l.Text("way") == "down", StepList.Line(l.Text("what")), now - TimeSpan.FromMilliseconds(Math.Clamp(l.Get("ago")!.Value.GetDouble(), 0, 1e11))))];

    /// <summary>The row over the tools, or none: without a hub it shows only while a tool uses the internet.</summary>
    public static Card? Row(bool hasHub, IReadOnlyList<Lane> hub, IReadOnlyList<Card> cards, DateTimeOffset now, Spent? spent = null)
    {
        List<Lane> all = hasHub ? [.. hub] : [];
        foreach (var c in cards)
        {
            foreach (var web in new[] { c.Web, c.Ai }.OfType<WebUse>())
            {
                if (web.AskedAt is { } asked) all.Add(new(Web, false, $"{c.Name}, {web.What}", asked));
                if (web.GotAt is { } got) all.Add(new(Web, true, $"{c.Name}, {web.What}", got));
            }
        }
        if (!hasHub && !all.Any(l => now - l.At < Kept)) return null;
        var flow = new Flow(all, hasHub);
        var (text, when) = flow.Words(now);
        return new("Data", State.None, when == "" ? text : $"{text}, {when}", "", "", null) { Flow = flow, Spent = spent?.Words ?? "" };
    }
}
