using System.Text.Json;

namespace LiveStatus;

/// <summary>How much of a plan is used up, in one of its windows.</summary>
public sealed record Limit(string Name, double Used, DateTimeOffset? Resets, TimeSpan? Window = null);

/// <summary>What a session used. In is without what came from the cache.</summary>
public sealed record Tokens(long In, long Out, long Cached = 0)
{
    public static Tokens operator +(Tokens a, Tokens b) => new(a.In + b.In, a.Out + b.Out, a.Cached + b.Cached);
    public string Text => $"{Short(In)} in, {Short(Out)} out";
    static string Short(long n) => n < 1000 ? $"{n}" : n < 999_500 ? $"{Math.Round(n / 1000.0):0}k" : string.Create(System.Globalization.CultureInfo.InvariantCulture, $"{n / 1e6:0.#}M");
}

/// <summary>The same as limitRows and forecastOf in hooks/draw.ts: keep them in step.</summary>
public static class Limits
{
    /// <summary>Known for longer than this, a value says as of when it is.</summary>
    static readonly TimeSpan Fresh = TimeSpan.FromMinutes(30);

    /// <summary>One row for each, with its bar, and one for whether they last.</summary>
    public static List<Sub> Rows(IReadOnlyList<Limit> limits, DateTimeOffset? at, DateTimeOffset now)
    {
        var rows = limits.Select(l =>
        {
            var isOver = l.Resets <= now;
            var used = isOver ? 0 : Math.Max(0, l.Used);
            // 100 % only once the limit is really reached.
            var percent = used < 100 ? Math.Min(99, (int)Math.Round(used)) : (int)Math.Round(used);
            var note = isOver ? "reset" : l.Resets is { } until ? $"resets in {Until(until - now)}" : "";
            return new Sub(Mark.Note, l.Name) { Gauge = percent, Time = $"{percent} %", About = note };
        }).ToList();
        if (rows.Count == 0) return rows;
        if (now - at > Fresh) rows.Add(new(Mark.Note, $"Limits as of {Cards.Ago(at, now)}"));
        else if (Forecast(limits, now) is { Length: > 0 } last) rows.Add(new(Mark.Note, last));
        return rows;
    }

    /// <summary>Whether they last until they start anew, at the average pace since each began. The first tenth of a window says too little about it.</summary>
    public static string Forecast(IReadOnlyList<Limit> limits, DateTimeOffset now)
    {
        var known = new List<(string Name, TimeSpan Left, double Full)>();
        foreach (var l in limits)
        {
            if (l.Window is not { } whole || l.Resets - now is not { } left || left <= TimeSpan.Zero || l.Used >= 100 || whole - left < whole / 10) continue;
            known.Add((l.Name, left, l.Used > 0 ? (100 - l.Used) * (whole - left).TotalHours / l.Used : double.PositiveInfinity));
        }
        if (known.Count == 0) return "";
        var tight = known.Where(x => x.Full < x.Left.TotalHours).OrderBy(x => x.Full).ToList();
        if (tight.Count > 0) return $"{tight[0].Name}: full in ≈ {Until(TimeSpan.FromHours(tight[0].Full))} at this pace";
        return $"{(known.Count < limits.Count ? string.Join(", ", known.Select(x => x.Name)) + ": lasts" : "Lasts")} until the reset at this pace";
    }

    public static string Until(TimeSpan t)
    {
        var min = Math.Max(1, (int)Math.Ceiling(t.TotalMinutes));
        return min < 60 ? $"{min} min" : min < 1440 ? $"{min / 60} h {min % 60} min" : $"{min / 1440} d {min / 60 % 24} h";
    }

    /// <summary>
    /// Claude Code hands its limits only to what runs within it: the plugin of this repository keeps them in its own store, from 1.15.0 on.
    /// </summary>
    public static (IReadOnlyList<Limit> Limits, DateTimeOffset? At) OfClaude(string home)
    {
        foreach (var file in Files.In(new(Path.Combine(home, "plugins", "store")), "live-status*.json").OrderByDescending(f => f.LastWriteTimeUtc))
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(file.FullName));
                if (doc.RootElement.Get("limits") is not { } kept) continue;
                var all = kept.Items("list").Where(l => l.Get("percentUsed")?.ValueKind == JsonValueKind.Number).Take(6)
                    .Select(l => new Limit(NameOf(l.Text("kind")), l.Get("percentUsed")!.Value.GetDouble(), Json.Later(null, l.Text("resetsAt")), WindowOf(l.Text("kind")))).ToList();
                if (all.Count > 0) return (all, kept.Get("at") is { ValueKind: JsonValueKind.Number } at && at.TryGetInt64(out var ms) ? DateTimeOffset.FromUnixTimeMilliseconds(ms) : null);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or ArgumentOutOfRangeException) { }
        return ([], null);
    }

    static readonly Version Keeps = new(1, 15, 0);

    /// <summary>
    /// Why Claude's limits are not known: a plugin from before it kept them. A click copies what updates it. Nothing where there is no plugin.
    /// </summary>
    public static IReadOnlyList<Sub> Hint(string home, Func<string>? program = null)
    {
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(home, "plugins", "installed_plugins.json")));
            if (doc.RootElement.Get("plugins") is not { ValueKind: JsonValueKind.Object } plugins) return [];
            foreach (var plugin in plugins.EnumerateObject())
            {
                // The name goes into a line for a terminal: only what is a plain name.
                if (System.Text.RegularExpressions.Regex.Match(plugin.Name, @"\Alive-status@([A-Za-z0-9][\w.-]*)\z", System.Text.RegularExpressions.RegexOptions.ECMAScript) is not { Success: true } name) continue;
                var here = plugins.Items(plugin.Name).Select(p => Version.TryParse(p.Text("version"), out var v) ? v : null).Where(v => v is not null).Max();
                if (here is null || here >= Keeps) continue;
                var claude = (program ?? Program)();
                var update = $"{claude} plugin marketplace update {name.Groups[1].Value}; {claude} plugin update {plugin.Name}";
                return [new(Mark.Open, $"Usage limits need the plugin {Keeps}, here is {here}") { Copy = update },
                    new(Mark.Note, "Click to copy the update, then run it in PowerShell", 1) { Copy = update }];
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { }
        return [];
    }

    static string Program() => ProgramIn(Environment.GetEnvironmentVariable("PATH") ?? "", Files.Home(),
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));

    /// <summary>
    /// How a terminal starts Claude Code: by its name, or, where it only came with the desktop app or with VS Code, by the path of the newest one there.
    /// </summary>
    public static string ProgramIn(string path, string home, string roaming, string local)
    {
        const string name = "claude";
        var isKnown = path.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Any(d => new[] { "", ".exe", ".cmd", ".ps1" }.Any(end => File.Exists(Path.Combine(d, name + end))));
        if (isKnown) return name;
        var exe = OperatingSystem.IsWindows() ? name + ".exe" : name;
        // The desktop app from the Microsoft Store has its files in a folder of its own.
        var desktops = Files.Dirs(new(Path.Combine(local, "Packages"))).Where(d => d.Name.StartsWith("Claude_", StringComparison.Ordinal)).Select(d => Path.Combine(d.FullName, "LocalCache", "Roaming")).Prepend(roaming)
            .SelectMany(d => Files.Dirs(new(Path.Combine(d, "Claude", "claude-code")))).SelectMany(d => Files.Dirs(d).Prepend(d));
        var editors = new[] { ".vscode", ".vscode-insiders", ".cursor" }.SelectMany(d => Files.Dirs(new(Path.Combine(home, d, "extensions"))))
            .Where(d => d.Name.StartsWith("anthropic.claude-code-", StringComparison.OrdinalIgnoreCase)).Select(d => new DirectoryInfo(Path.Combine(d.FullName, "resources", "native-binary")));
        var found = desktops.Concat(editors).Append(new(Path.Combine(home, ".local", "bin"))).SelectMany(d => Files.In(d, exe)).MaxBy(f => f.LastWriteTimeUtc);
        return found is null ? name : $"& '{found.FullName.Replace("'", "''")}'";
    }

    static string NameOf(string kind) => kind switch
    {
        "five_hour" => "5 hours",
        "seven_day" => "Week",
        _ when kind.StartsWith("seven_day_", StringComparison.Ordinal) => $"Week, {char.ToUpperInvariant(kind[10..].PadRight(1)[0])}{(kind.Length > 11 ? kind[11..].Replace('_', ' ') : "")}",
        _ => StepList.Line(kind.Replace('_', ' ')),
    };
    static TimeSpan? WindowOf(string kind) => kind == "five_hour" ? TimeSpan.FromHours(5) : kind.StartsWith("seven_day", StringComparison.Ordinal) ? TimeSpan.FromDays(7) : null;

    /// <summary>Codex writes its limits down beside the count of its tokens.</summary>
    public static IReadOnlyList<Limit> OfCodex(JsonElement limits, DateTimeOffset? at)
    {
        List<Limit> all = [];
        foreach (var part in new[] { "primary", "secondary" })
        {
            if (limits.Get(part) is not { ValueKind: JsonValueKind.Object } l || Number(l, "used_percent") is not { } used) continue;
            TimeSpan? window = Number(l, "window_minutes") is > 0 and < 1e6 and var m ? TimeSpan.FromMinutes(m) : null;
            DateTimeOffset? resets = Number(l, "resets_at") is > 0 and < 1e11 and var s ? DateTimeOffset.FromUnixTimeSeconds((long)s)
                : Number(l, "resets_in_seconds") is >= 0 and < 1e8 and var left ? at + TimeSpan.FromSeconds(left) : null;
            all.Add(new(window is not { } w ? part == "primary" ? "Limit" : "Second limit" : w.TotalDays is >= 6.5 and <= 7.5 ? "Week" : w.TotalHours < 48 ? $"{Math.Round(w.TotalHours):0} hours" : $"{Math.Round(w.TotalDays):0} days", used, resets, window));
        }
        return all;
    }

    static double? Number(JsonElement e, string name) => e.Get(name) is { ValueKind: JsonValueKind.Number } n ? n.GetDouble() : null;
}
