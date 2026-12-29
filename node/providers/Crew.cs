using System.Text.RegularExpressions;

namespace LiveStatus;

/// <summary>An agent at work, as the panel shows it: its trade, what it does right now, how long it may still need and how far it is.</summary>
public sealed record Crew(string Trade, string Name, string Doing)
{
    public string Model { get; init; } = "";
    /// <summary>What it was asked to do, in a few words.</summary>
    public string Task { get; init; } = "";
    public string Left { get; init; } = "";
    /// <summary>From 0 to 1, or null where nothing is known to go by.</summary>
    public double? Share { get; init; }
}

/// <summary>
/// What an agent is and how it gets on: the same as roleOf, progressIn and restOf of the panel (hooks/agents.ts), so that both say the same.
/// </summary>
public static partial class Trades
{
    public const string Any = "allround";
    static readonly (string Trade, string Name, string Words)[] All =
    [
        ("spiel", "Game developer", "game|spiel|unreal|blueprint|unity|godot|roblox|gameplay|npc"),
        ("grafik", "Graphic artist", "grafik|graphic|logo|icon|svg|illustr|zeichn|textur|sprite|foto|draw|picture|bild(?!schirm)|image"),
        ("ton", "Sound engineer", @"ton\b|töne|audio|sound|musik|music|klang|klänge|geräusch|sprachaufnahme"),
        ("design", "Designer", @"design|ui\b|ux\b|css|layout|farb|colou?r|animation|styl|oberfläche|frontend"),
        ("test", "Tester", "test|review|prüf|verif|audit|check|valid|sicherheit|security|qualität"),
        ("plan", "Planner", "plan|architek|konzept|strateg|roadmap"),
        ("daten", "Data analyst", @"daten|data\b|csv|excel|sql|statisti|auswert|chart|diagramm|tabelle|table"),
        ("text", "Writer", @"doku|docs?\b|readme|text|übersetz|translat|bericht|zusammenfass|summar|artikel|changelog"),
        ("technik", "Technician", @"deploy|server|install|build|docker|git\b|setup|konfig|config|pipeline|hook"),
        ("suche", "Researcher", @"such|search|find|recherch|research|explor|web|fetch|quelle|lies|read\b|untersuch|investigat"),
        ("code", "Programmer", @"implement|refactor|code|bug|fix|feature|funktion|function|programmier|skript|script|api\b|modul"),
        (Any, "Assistant", ""),
    ];
    static readonly Regex[] Words = [.. All.Where(t => t.Words != "").Select(t => new Regex($@"(?<!\p{{L}})(?:{t.Words})", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))];
    static readonly Dictionary<string, string> Types = new() { ["Explore"] = "suche", ["web-fetch"] = "suche", ["claude-code-guide"] = "suche", ["Plan"] = "plan", ["statusline-setup"] = "technik" };

    public static IEnumerable<string> Names => All.Select(t => t.Trade);
    public static string NameOf(string trade) => All.First(t => t.Trade == trade).Name;

    /// <summary>How often the words of each trade stand in the beginning of a task. Only these numbers are kept of it.</summary>
    public static int[] Count(string task)
    {
        // What the panel adds to a task says nothing about it.
        var end = task.IndexOf("(Added by the user's own live-status panel", StringComparison.Ordinal);
        var start = task[..Math.Min(end < 0 ? task.Length : end, 800)];
        return [.. Words.Select(w => w.Count(start))];
    }

    /// <summary>Its type where that says it, else the words of its task, the short title counting most.</summary>
    public static string Of(string type, string about, int[] inTask)
    {
        if (Types.TryGetValue(type, out var known)) return known;
        var (best, most) = (Any, 0);
        for (var i = 0; i < Words.Length; i++)
        {
            var score = Words[i].Count($"{type} {about}") * 4 + Math.Min(3, i < inTask.Length ? inTask[i] : 0);
            if (score > most) (best, most) = (All[i].Trade, score);
        }
        return best;
    }

    [GeneratedRegex(@"^[^\p{L}\n]*STATUS[^\p{L}\d\n]*(\d{1,3})\s*%[ \t]*[|:–—-]?[ \t]*(.*)$", RegexOptions.Multiline)] private static partial Regex Told();

    /// <summary>The newest line in which an agent says how far it is. Nothing else of what it writes is looked at.</summary>
    public static (int Percent, string Doing)? Progress(string said) =>
        Told().Matches(said).LastOrDefault() is { } m ? (Math.Min(99, int.Parse(m.Groups[1].Value)), StepList.Line(m.Groups[2].Value.Replace("*", "").Replace("`", ""))) : null;

    [GeneratedRegex(@"^[^\p{L}\n]*(?:\p{L}*VORSCHLAG|(?:improvement )?SUGGESTION)(?:[ \t]*\d+)?[*`]*[ \t]*:(.*)$", RegexOptions.Multiline | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)] private static partial Regex Tip();

    /// <summary>The lines in which an agent suggests something, as the panel asks it to at the end of its report.</summary>
    public static IEnumerable<string> Tips(string said) => Tip().Matches(said)
        .Select(m => string.Join(' ', m.Groups[1].Value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).Trim('*', '`', ' '))
        .Where(x => x != "").Take(5).Select(x => x.Length > 400 ? x[..399] + "…" : x);

    /// <summary>
    /// An estimate. An agent's own percentage, from 20 % on, is carried forward at the pace so far; early on, how long agents of its
    /// type usually took counts for more. With neither, its own steps may tell.
    /// </summary>
    public static (TimeSpan? Left, double? Share) Rest(TimeSpan spent, int? percent, TimeSpan? toldAfter, TimeSpan? typical, TimeSpan? bySteps = null, double? stepsDone = null)
    {
        var share = (percent ?? 0) / 100.0;
        TimeSpan? own = share >= 0.2 && toldAfter is { } told ? told / share : null;
        var total = own is { } o && typical is { } t ? o * share + t * (1 - share) : own ?? typical;
        if (total is not { } whole || whole <= TimeSpan.Zero) return (bySteps, percent is null ? stepsDone : share);
        return (whole - spent, Math.Max(share, Math.Min(0.95, spent / whole)));
    }

    public static string LeftText(TimeSpan? left) => left switch
    {
        null => "time left unknown",
        { TotalSeconds: <= 0 } => "takes longer than estimated",
        { TotalSeconds: < 10 } => "almost done",
        { TotalSeconds: < 90 } s => $"≈ {Math.Round(s.TotalSeconds / 10) * 10} s left",
        { TotalMinutes: < 90 } m => $"≈ {Math.Round(m.TotalMinutes, MidpointRounding.AwayFromZero)} min left",
        { } h => $"≈ {Math.Round(h.TotalHours, MidpointRounding.AwayFromZero)} h left",
    };

    public static TimeSpan? Median(IEnumerable<TimeSpan> all)
    {
        var sorted = all.Order().ToList();
        return sorted.Count == 0 ? null : sorted[sorted.Count / 2];
    }
}
