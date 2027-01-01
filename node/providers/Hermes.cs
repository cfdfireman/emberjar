using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

namespace LiveStatus;

// Ported from hooks/others/hermes.ts, question.ts and sqlite.ps1: keep them in step when Hermes changes its database.

/// <summary>One question to a SQLite database, by the library that comes with Windows, opened read-only.</summary>
public static class Sqlite
{
    const string Dll = "winsqlite3.dll";
    [DllImport(Dll)] static extern int sqlite3_open_v2(byte[] name, out IntPtr db, int flags, IntPtr vfs);
    [DllImport(Dll)] static extern int sqlite3_busy_timeout(IntPtr db, int ms);
    [DllImport(Dll)] static extern int sqlite3_prepare_v2(IntPtr db, byte[] sql, int bytes, out IntPtr query, IntPtr tail);
    [DllImport(Dll)] static extern int sqlite3_step(IntPtr query);
    [DllImport(Dll)] static extern int sqlite3_column_count(IntPtr query);
    [DllImport(Dll)] static extern IntPtr sqlite3_column_text16(IntPtr query, int i);
    [DllImport(Dll)] static extern int sqlite3_finalize(IntPtr query);
    [DllImport(Dll)] static extern int sqlite3_close_v2(IntPtr db);
    [DllImport(Dll)] static extern IntPtr sqlite3_errmsg16(IntPtr db);
    const int Row = 100, Done = 101, ReadOnly = 1, Uri = 64;

    public static string[]? First(string uri, string sql) => All(uri, sql, 1).FirstOrDefault();

    public static List<string[]> All(string uri, string sql, int most = 1000)
    {
        var rows = new List<string[]>();
        var query = IntPtr.Zero;
        var opened = sqlite3_open_v2(Encoding.UTF8.GetBytes(uri + "\0"), out var db, ReadOnly | Uri, IntPtr.Zero);
        try
        {
            Check(db, opened);
            sqlite3_busy_timeout(db, 500);
            Check(db, sqlite3_prepare_v2(db, Encoding.UTF8.GetBytes(sql + "\0"), -1, out query, IntPtr.Zero));
            while (rows.Count < most)
            {
                var code = sqlite3_step(query);
                if (code == Done) break;
                if (code != Row) Check(db, code);
                rows.Add(Enumerable.Range(0, sqlite3_column_count(query)).Select(i => Marshal.PtrToStringUni(sqlite3_column_text16(query, i)) ?? "").ToArray());
            }
            return rows;
        }
        finally { sqlite3_finalize(query); sqlite3_close_v2(db); }
    }

    static void Check(IntPtr db, int code)
    {
        if (code != 0) throw new InvalidOperationException($"SQLite {code}: {Marshal.PtrToStringUni(sqlite3_errmsg16(db))}");
    }
}

/// <summary>Hermes Agent: the newest session in state.db. Asked for are the model, the times and who spoke last, never what was said.</summary>
public sealed class HermesSource(IReadOnlyList<string> homes)
{
    public const string Columns = "SELECT group_concat(name) FROM pragma_table_info('sessions')";
    static readonly TimeSpan Pause = TimeSpan.FromSeconds(6);
    readonly Dictionary<string, (string Mark, Told? Told, bool IsBad, DateTimeOffset At)> _known = [];

    public static IReadOnlyList<string> DefaultHomes()
    {
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (Environment.GetEnvironmentVariable("HERMES_HOME")?.Trim() is { Length: > 0 } own)
            return [own == "~" || own.StartsWith("~/") || own.StartsWith("~\\") ? home + own[1..] : own];
        return [Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "hermes"), Path.Combine(home, ".hermes")];
    }

    /// <summary>With no log beside it the file alone is the whole database, and nothing may be made next to it.</summary>
    public static string UriOf(string path, bool hasLog)
    {
        var parts = path.Replace('\\', '/').Split('/').Select((x, i) => i == 0 && x.Length == 2 && x[1] == ':' ? x : Uri.EscapeDataString(x));
        return $"file:///{string.Join('/', parts).TrimStart('/')}?mode=ro&{(hasLog ? "readonly_shm=1" : "immutable=1")}";
    }

    /// <summary>Versions of Hermes differ in their columns: what one lacks is left empty.</summary>
    public static string QuestionOf(ICollection<string> columns)
    {
        string Of(string name) => columns.Contains(name) ? $"s.{name}" : "NULL";
        const string spoke = "(SELECT MAX(m.timestamp) FROM messages m WHERE m.session_id = s.id)";
        const string last = "(SELECT m.role FROM messages m WHERE m.session_id = s.id ORDER BY m.id DESC LIMIT 1)";
        return $"SELECT {Of("model")}, COALESCE({Of("last_activity_at")}, {spoke}, s.started_at) AS at, {Of("ended_at")}, {Of("turn_started_at")}, {last}, {Of("input_tokens")}, {Of("output_tokens")}, {Of("cache_read_tokens")} FROM sessions s ORDER BY at DESC LIMIT 1";
    }

    public static Told? ToldIn(string[]? row, bool hasTurns, string source)
    {
        if (row is not [var model, var at, var ended, var turn, var last, var into, var outOf, var cached]) return null;
        if (!double.TryParse(at, NumberStyles.Float, CultureInfo.InvariantCulture, out var seconds) || seconds <= 0) return null;
        // Older versions do not say when a turn began: there the one who spoke last tells whether an answer is still to come.
        var isAtWork = ended == "" && (hasTurns ? turn != "" : last is not ("" or "assistant" or "system"));
        return new(source, model, isAtWork ? Turn.Running : Turn.Done, DateTimeOffset.FromUnixTimeMilliseconds((long)(seconds * 1000)))
            { Tokens = into == "" && outOf == "" ? null : new(Whole(into), Whole(outOf), Whole(cached)) };
        static long Whole(string s) => long.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? Math.Max(0, n) : 0;
    }

    public Card Look(DateTimeOffset now) => Find(now).Card("Hermes", now);

    public Found Find(DateTimeOffset now)
    {
        var isThere = false;
        foreach (var home in homes)
        {
            if (!Directory.Exists(home)) continue;
            isThere |= File.Exists(Path.Combine(home, "config.yaml"));
            var dbs = new[] { (Path: home, Source: "Hermes Agent") }
                .Concat(Files.Dirs(new(Path.Combine(home, "profiles"))).Take(40).Select(d => (d.FullName, d.Name)))
                .Where(x => File.Exists(Path.Combine(x.Item1, "state.db"))).ToList();
            if (dbs.Count == 0) continue;
            var looked = dbs.Select(x => LookAt(Path.Combine(x.Item1, "state.db"), x.Item2, now)).ToList();
            var told = looked.Where(x => x.Told is not null).Select(x => x.Told!).ToList();
            return new(true, told, looked.Any(x => x.IsBad) ? "Its sessions can't be read" : null);
        }
        return new(isThere, []);
    }

    (string Mark, Told? Told, bool IsBad, DateTimeOffset At) LookAt(string path, string source, DateTimeOffset now)
    {
        FileInfo db = new(path), log = new(path + "-wal");
        // Without the index that belongs to the log SQLite would make one: then the file alone has to do.
        var hasLog = log.Exists && log.Length > 0 && File.Exists(path + "-shm");
        var mark = $"{db.Length} {db.LastWriteTimeUtc.Ticks} {(log.Exists ? $"{log.Length} {log.LastWriteTimeUtc.Ticks}" : "")} {hasLog}";
        // While Hermes holds the log open, Windows may not tell that it changed: then it is asked by the clock.
        if (_known.TryGetValue(path, out var known) && (hasLog ? (now - known.At).Duration() < Pause && known.Mark != "" : known.Mark == mark)) return known;
        try
        {
            var uri = UriOf(path, hasLog);
            var columns = Sqlite.First(uri, Columns)?[0].Split(',', StringSplitOptions.RemoveEmptyEntries) ?? [];
            var told = columns.Length == 0 ? null : ToldIn(Sqlite.First(uri, QuestionOf(columns)), columns.Contains("turn_started_at"), source);
            // Of each profile it is the newest one only.
            return _known[path] = (mark, told is null ? null : told with { Id = source }, false, now);
        }
        catch (Exception e) when (e is InvalidOperationException or DllNotFoundException)
        {
            // Asked again next time; what was read before stays.
            return _known[path] = ("", known.Told, known.Told is null, now);
        }
    }
}
