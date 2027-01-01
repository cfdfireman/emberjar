namespace LiveStatus;

/// <summary>What was found of one tool: whether it is set up here, and its sessions.</summary>
public sealed record Found(bool IsThere, IReadOnlyList<Told> Sessions, string? Problem = null)
{
    /// <summary>How much of the plan is used, as of when.</summary>
    public IReadOnlyList<Limit> Limits { get; init; } = [];
    public DateTimeOffset? LimitsAt { get; init; }

    /// <summary>How long earlier turns took, the last one last, where the logs tell.</summary>
    public IReadOnlyList<Lap> Past { get; init; } = [];

    /// <summary>What stands in their place while they are not known.</summary>
    public IReadOnlyList<Sub> LimitsHint { get; init; } = [];

    public Card Card(string name, DateTimeOffset now)
    {
        // Where a tool's files name no process, the program it runs in may still lead to its window.
        var sessions = Sessions.Select(s => s.Seat is null && s.App is not ("" or Apps.Desktop) && !s.HasNoSeat ? s with { Seat = new(s.App, 0, s.Folder) } : s).ToList();
        var card = Cards.Of(name, IsThere, sessions, now, Problem) with { Limits = Limits, Web = WebUse.Sum(Sessions.Select(s => s.Web)), Ai = WebUse.Sum(Sessions.Select(s => s.Ai)), Lookups = Lookup.Recent(Sessions.SelectMany(s => s.Lookups), now) };
        var rows = LiveStatus.Limits.Rows(Limits, LimitsAt, now);
        if (rows.Count == 0) rows = [.. LimitsHint];
        return rows.Count == 0 ? card : card with { All = [.. rows, .. card.All], Subs = [.. rows, .. card.Subs] };
    }
}

/// <summary>An AI tool that can be watched. Nothing of it is read while it is switched off.</summary>
public sealed record Provider(string Id, string Name, Func<bool> IsThere, Func<DateTimeOffset, Found> Find);

/// <summary>The programs an AI tool runs in.</summary>
public static class Apps
{
    public const string Desktop = "desktop", Terminal = "terminal", Code = "vscode", Studio = "studio", JetBrains = "jetbrains", Cursor = "cursor";
    public static readonly (string Id, string Name)[] All =
        [(Desktop, "Desktop apps"), (Terminal, "Terminal"), (Code, "VS Code"), (Studio, "Android Studio"), (JetBrains, "JetBrains IDEs"), (Cursor, "Cursor")];
    public static string NameOf(string id) => id == Desktop ? "Desktop app" : All.FirstOrDefault(a => a.Id == id).Name ?? "";
}
