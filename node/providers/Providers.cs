namespace LiveStatus;

/// <summary>What was found of one tool: whether it is set up here, and its sessions.</summary>
public sealed record Found(bool IsThere, IReadOnlyList<Told> Sessions, string? Problem = null)
{
    public Card Card(string name, DateTimeOffset now) => Cards.Of(name, IsThere, Sessions, now, Problem);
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
