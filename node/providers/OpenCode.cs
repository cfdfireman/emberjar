using System.Globalization;
using System.Text.Json;

namespace LiveStatus;

/// <summary>
/// OpenCode, and Kilo Code, which is built on it: one SQLite database for all sessions. Never asked for are titles and texts;
/// neither writes down that it waits for a permission, so a tool that runs for a while only may be waiting.
/// </summary>
public sealed class OpenCodeSource(string path, string name)
{
    static readonly TimeSpan Pause = TimeSpan.FromSeconds(4);
    (string Mark, Found Found, DateTimeOffset At)? _known;

    static string Data() => Environment.GetEnvironmentVariable("XDG_DATA_HOME") is { Length: > 0 } own ? own : Files.Home(".local", "share");
    public static string DefaultPath() => Environment.GetEnvironmentVariable("OPENCODE_DB") is { Length: > 0 } own && Path.IsPathRooted(own) ? own : Path.Combine(Data(), "opencode", "opencode.db");
    public static string KiloPath() => Path.Combine(Data(), "kilo", "kilo.db");

    public Card Look(DateTimeOffset now) => Find(now).Card(name, now);

    public Found Find(DateTimeOffset now)
    {
        FileInfo db = new(path), log = new(path + "-wal");
        if (!db.Exists) return new(Directory.Exists(Path.GetDirectoryName(path)), []);
        var hasLog = log.Exists && log.Length > 0 && File.Exists(path + "-shm");
        var mark = $"{db.Length} {db.LastWriteTimeUtc.Ticks} {hasLog}";
        if (_known is { } k && (hasLog ? now - k.At < Pause && now >= k.At : k.Mark == mark)) return k.Found;
        Found found;
        try { found = Read(HermesSource.UriOf(path, hasLog), now); }
        catch (Exception e) when (e is InvalidOperationException or DllNotFoundException) { return _known?.Found ?? new(true, [], "Its sessions can't be read"); }
        _known = (mark, found, now);
        return found;
    }

    Found Read(string uri, DateTimeOffset now)
    {
        var tables = Sqlite.All(uri, "SELECT name FROM sqlite_master WHERE type = 'table'").Select(r => r[0]).ToHashSet();
        return new(true, tables.Contains("session_v2") ? Newer(uri, tables, now) : tables.Contains("session") && tables.Contains("message") ? Older(uri, tables, now) : []);
    }

    const int Most = 12;
    static long Before(DateTimeOffset now) => (now - Cards.Slow).ToUnixTimeMilliseconds();
    static string Q(string id) => $"'{id.Replace("'", "''")}'";

    List<Told> Newer(string uri, HashSet<string> tables, DateTimeOffset now)
    {
        var rows = Sqlite.All(uri, $"""
            SELECT id, COALESCE(parent_id, ''), directory, model, COALESCE(time_busy, 0), COALESCE(time_idle, -1), idle_outcome, COALESCE(agent, ''),
            MAX(COALESCE(time_busy, 0), COALESCE(time_idle, 0), COALESCE(time_updated, 0)) AS at FROM session_v2 WHERE time_archived IS NULL ORDER BY at DESC LIMIT {Most}
            """);
        var all = rows.Select(r =>
        {
            var isBusy = Number(r[4]) > Number(r[5]);
            var (at, todo, isAsking, isSlow) = (Number(r[8]), new List<(Mark, string)>(), false, false);
            if (isBusy && tables.Contains("session_part"))
            {
                // Beginning and end alone would let a long turn look gone.
                at = Math.Max(at, Number(Sqlite.First(uri, $"SELECT COALESCE(MAX(time_updated), 0) FROM session_part WHERE session_id = {Q(r[0])}")?[0] ?? "0"));
                const string tool = "json_extract(data, '$.name') = ";
                var list = Sqlite.First(uri, $"SELECT json_extract(data, '$.state.input.todos') FROM session_part WHERE session_id = {Q(r[0])} AND type = 'tool' AND {tool}'todowrite' ORDER BY time_updated DESC LIMIT 1");
                todo = TodosIn(list?[0] ?? "");
                isAsking = Sqlite.First(uri, $"SELECT 1 FROM session_part WHERE session_id = {Q(r[0])} AND type = 'tool' AND {tool}'question' AND json_extract(data, '$.state.status') = 'running' LIMIT 1") is not null;
                isSlow = Sqlite.First(uri, $"SELECT 1 FROM session_part WHERE session_id = {Q(r[0])} AND type = 'tool' AND json_extract(data, '$.name') NOT IN ('question', 'task', 'subagent') AND json_extract(data, '$.state.status') = 'running' AND time_updated < {Before(now)} LIMIT 1") is not null;
            }
            return new One(r[0], r[1], r[2], ModelIn(r[3]), isAsking ? Turn.Asking : isSlow ? Turn.Unsure : isBusy ? Turn.Running : r[6] == "failed" ? Turn.Failed : Turn.Done, at, r[7], todo);
        }).ToList();
        return Sessions(all);
    }

    List<Told> Older(string uri, HashSet<string> tables, DateTimeOffset now)
    {
        var rows = Sqlite.All(uri, $"""
            SELECT s.id, COALESCE(s.parent_id, ''), s.directory, s.time_updated,
            (SELECT json_object('role', json_extract(m.data, '$.role'), 'model', json_extract(m.data, '$.modelID'), 'done', json_extract(m.data, '$.time.completed'), 'failed', json_type(m.data, '$.error'), 'at', m.time_updated)
             FROM message m WHERE m.session_id = s.id ORDER BY m.time_created DESC, m.id DESC LIMIT 1)
            FROM session s ORDER BY s.time_updated DESC LIMIT {Most}
            """);
        var all = rows.Select(r =>
        {
            using var last = JsonDocument.Parse(r[4] == "" ? "{}" : r[4]);
            var m = last.RootElement;
            var turn = m.Text("role") switch
            {
                "user" => Turn.Running,
                "assistant" => m.Text("failed") is not ("" or "null") ? Turn.Failed : m.Get("done")?.ValueKind == JsonValueKind.Number ? Turn.Done : Turn.Running,
                _ => Turn.Done,
            };
            // Its parts are kept apart; there a call is told by its state.
            if (turn == Turn.Running && tables.Contains("part"))
            {
                const string open = "json_extract(data, '$.type') = 'tool' AND json_extract(data, '$.state.status') = 'running' AND json_extract(data, '$.tool')";
                if (Sqlite.First(uri, $"SELECT 1 FROM part WHERE session_id = {Q(r[0])} AND {open} = 'question' LIMIT 1") is not null) turn = Turn.Asking;
                else if (Sqlite.First(uri, $"SELECT 1 FROM part WHERE session_id = {Q(r[0])} AND {open} <> 'task' AND time_updated < {Before(now)} LIMIT 1") is not null) turn = Turn.Unsure;
            }
            var todo = turn is Turn.Running or Turn.Unsure or Turn.Asking && tables.Contains("todo")
                ? Sqlite.All(uri, $"SELECT status, content FROM todo WHERE session_id = {Q(r[0])} ORDER BY position LIMIT 40").Where(t => t[0] != "cancelled").Select(t => (StepList.MarkOf(t[0]), StepList.Line(t[1]))).ToList() : [];
            var at = Math.Max(Number(r[3]), m.Get("at") is { ValueKind: JsonValueKind.Number } x ? x.GetDouble() : 0);
            return new One(r[0], r[1], r[2], m.Text("model"), turn, at, "", todo);
        }).ToList();
        return Sessions(all);
    }

    sealed record One(string Id, string Parent, string Folder, string Model, Turn Turn, double At, string Agent, List<(Mark Mark, string Text)> Steps);

    List<Told> Sessions(List<One> all) => all.Where(s => s.Parent == "" || all.All(p => p.Id != s.Parent)).Select(s =>
    {
        var agents = all.Where(a => a.Parent == s.Id && a.Turn is Turn.Running or Turn.Asking or Turn.Unsure).ToList();
        // What an agent asks, the person is asked.
        var turn = s.Turn is not (Turn.Running or Turn.Unsure) ? s.Turn : agents.Any(a => a.Turn == Turn.Asking) ? Turn.Asking : agents.Any(a => a.Turn == Turn.Unsure) ? Turn.Unsure : s.Turn;
        var beneath = s.Steps.Any(x => x.Mark == Mark.Now) ? 1 : 0;
        var own = agents.SelectMany(a => StepList.Few(a.Steps, beneath + 1, [], a.Id).Prepend(new(Mark.Now, $"↳ {(a.Agent == "" ? "Agent" : StepList.Line(a.Agent))}", beneath)));
        return new Told(name, s.Model, turn, DateTimeOffset.FromUnixTimeMilliseconds((long)agents.Select(a => a.At).Append(s.At).Max()))
        {
            Id = s.Id, Subs = StepList.Few(s.Steps, 0, own).ToList(), Done = s.Steps.Count(x => x.Mark == Mark.Done), Total = s.Steps.Count, Pending = s.Steps.Count(x => x.Mark == Mark.Open), Folder = Files.NameOf(s.Folder),
        };
    }).ToList();

    static double Number(string s) => double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var n) && n < 1e14 ? n : 0;

    static string ModelIn(string json)
    {
        try { using var doc = JsonDocument.Parse(json); return doc.RootElement.Text("id"); }
        catch (JsonException) { return ""; }
    }

    static List<(Mark, string)> TodosIn(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.ValueKind != JsonValueKind.Array ? [] : doc.RootElement.EnumerateArray().Take(40).Where(t => t.Text("status") != "cancelled")
                .Select(t => (StepList.MarkOf(t.Text("status")), StepList.Line(t.Text("content")))).ToList();
        }
        catch (JsonException) { return []; }
    }
}
