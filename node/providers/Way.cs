using System.Text.Json;

namespace LiveStatus;

/// <summary>
/// The way to the end of a whole project: what docs/roadmap.json (or, in German, Docs/fahrplan.json) of its folder says. The same as
/// hooks/roadmap.tsx: keep them in step.
/// </summary>
public static class Way
{
    const int Largest = 256 * 1024;
    static readonly string[] Names = ["docs/roadmap.json", "Docs/roadmap.json", "Docs/fahrplan.json"];
    static readonly Dictionary<string, (DateTime At, long Size, IReadOnlyList<Sub> Rows)> Read = new(StringComparer.OrdinalIgnoreCase);
    static readonly Lock Turn = new();

    enum Stand { Open, Running, Review, Done }
    sealed record Stretch(string Name, Stand Stand, (double From, double To)? Hours, List<(string Name, bool IsDone)> Steps)
    {
        public double Share => Stand == Stand.Done ? 1 : Stand == Stand.Running && Steps.Count > 0 ? (double)Steps.Count(s => s.IsDone) / Steps.Count : 0;
    }

    /// <summary>The road map of a project's folder as lines, or none.</summary>
    public static IReadOnlyList<Sub> Of(string folder)
    {
        // Not of a folder in the net, which may be slow or gone.
        if (folder == "" || !Path.IsPathFullyQualified(folder) || folder.StartsWith(@"\\", StringComparison.Ordinal)) return [];
        foreach (var name in Names)
        {
            var file = new FileInfo(Path.Combine(folder, name));
            if (!file.Exists || file.Length > Largest) continue;
            lock (Turn)
            {
                if (Read.TryGetValue(file.FullName, out var known) && known.At == file.LastWriteTimeUtc && known.Size == file.Length) return known.Rows;
                try
                {
                    var rows = Rows(File.ReadAllText(file.FullName));
                    if (Read.Count > 50) Read.Clear();
                    Read[file.FullName] = (file.LastWriteTimeUtc, file.Length, rows);
                    return rows;
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
            }
        }
        return [];
    }

    public static IReadOnlyList<Sub> Rows(string text)
    {
        List<Stretch> all;
        try
        {
            using var doc = JsonDocument.Parse(text);
            var root = doc.RootElement;
            // The keys may be English or German.
            all = Either(root, "phases", "phasen").Take(40).Select(p => new Stretch(Clean(First(p, "name"), 80), StandOf(First(p, "state", "stand")), HoursOf(p),
                Either(p, "steps", "schritte").Take(20).Select(s => (Clean(First(s, "name"), 90), s.IsTrue("done") || s.IsTrue("fertig"))).ToList())).ToList();
        }
        catch (JsonException) { return []; }
        if (all.Count == 0) return [];

        var percent = all.Average(s => s.Share) * 100;
        var (from, to) = (0.0, 0.0);
        foreach (var s in all)
        {
            // A stretch under way counts for the steps it has left, one that waits for approval for nothing.
            if (s.Hours is not { } h || s.Stand is Stand.Done or Stand.Review) continue;
            var share = s.Steps.Count > 0 ? (double)s.Steps.Count(x => !x.IsDone) / s.Steps.Count : 1;
            (from, to) = (from + h.From * share, to + h.To * share);
        }
        List<Sub> rows = [];
        // What waits for the person is to be seen without opening anything.
        if (all.FindIndex(s => s.Stand == Stand.Review) is >= 0 and var at)
        {
            var next = all.Skip(at + 1).FirstOrDefault(s => s.Stand == Stand.Open);
            rows.Add(new(Mark.Now, $"{all[at].Name} waits for your approval") { Copy = $"{all[at].Name} is approved.{(next is null ? "" : $" Go on with: {next.Name}.")}" });
        }
        // 100 % only once all of it is done.
        rows.Add(new(Mark.Note, $"Road map · {(percent < 100 ? Math.Min(99, (int)Math.Round(percent)) : 100)} %") { Key = "way", Time = to > 0 ? $"≈ {Span(from, to)} left" : "" });
        foreach (var s in all)
        {
            rows.Add(new(s.Stand switch { Stand.Done => Mark.Done, Stand.Open => Mark.Open, _ => Mark.Now }, s.Name + (s.Stand == Stand.Review ? " · to approve" : ""), 1)
                { In = "way", Time = s.Hours is { } h && s.Stand is not (Stand.Done or Stand.Review) ? Span(h.From, h.To) : "" });
            if (s.Stand == Stand.Running) rows.AddRange(s.Steps.Select(x => new Sub(x.IsDone ? Mark.Done : Mark.Open, x.Name, 2) { In = "way" }));
        }
        return rows;
    }

    static string Span(double from, double to) => $"{Half(from)}–{Half(to)} h";
    static string Half(double n) => (Math.Round(n * 2, MidpointRounding.AwayFromZero) / 2).ToString("0.#", System.Globalization.CultureInfo.InvariantCulture);
    static IEnumerable<JsonElement> Either(JsonElement e, string one, string other) => e.Get(one)?.ValueKind == JsonValueKind.Array ? e.Items(one) : e.Items(other);
    static string First(JsonElement e, params string[] names) => names.Select(n => e.Text(n)).FirstOrDefault(x => x != "") ?? "";
    static string Clean(string s, int most) => StepList.Line(s) is var line && line.Length > most ? line[..(most - 1)] + "…" : line;
    static Stand StandOf(string s) => s switch { "done" or "fertig" => Stand.Done, "running" or "läuft" => Stand.Running, "review" or "abnahme" => Stand.Review, _ => Stand.Open };
    static (double, double)? HoursOf(JsonElement p)
    {
        var h = Either(p, "hours", "stunden").ToList();
        return h.Count == 2 && h.All(n => n.ValueKind == JsonValueKind.Number) ? (h[0].GetDouble(), h[1].GetDouble()) : null;
    }
}
