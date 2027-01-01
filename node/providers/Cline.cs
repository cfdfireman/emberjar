using System.Text;
using System.Text.Json;

namespace LiveStatus;

/// <summary>
/// Cline: a small file for each session tells its status. Versions before that, and Roo Code, keep a list of messages in VS
/// Code's own storage, of which only the kind of the last one is looked at.
/// </summary>
public sealed class ClineSource(string sessions, IReadOnlyList<(string Dir, string Source)> tasks)
{
    const int Most = 10;
    static readonly TimeSpan Settled = TimeSpan.FromSeconds(3);

    public static string DefaultSessions()
    {
        string? Own(string name) => Environment.GetEnvironmentVariable(name) is { Length: > 0 } x ? x : null;
        return Own("CLINE_SESSION_DATA_DIR") ?? Path.Combine(Own("CLINE_DATA_DIR") ?? Path.Combine(Own("CLINE_DIR") ?? Files.Home(".cline"), "data"), "sessions");
    }

    public static IReadOnlyList<(string Dir, string Source)> DefaultTasks() =>
        [.. from editor in new[] { "Code", "Code - Insiders" }
            from x in new[] { ("saoudrizwan.claude-dev", "VS Code"), ("rooveterinaryinc.roo-cline", "Roo in VS Code") }
            select (Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), editor, "User", "globalStorage", x.Item1, "tasks"), x.Item2)];

    public Card Look(DateTimeOffset now) => Find(now).Card("Cline", now);
    public bool IsThere() => Directory.Exists(sessions) || tasks.Any(t => Directory.Exists(t.Dir));

    public Found Find(DateTimeOffset now)
    {
        var told = new List<Told>();
        foreach (var file in Files.Dirs(new(sessions)).Select(d => new FileInfo(Path.Combine(d.FullName, d.Name + ".json"))).Where(f => f.Exists).OrderByDescending(f => f.LastWriteTimeUtc).Take(Most))
            if (Session(file) is { } s) told.Add(s);
        foreach (var (dir, source) in tasks)
            foreach (var file in Files.Dirs(new(dir)).OrderByDescending(d => d.LastWriteTimeUtc).Take(Most).Select(d => new FileInfo(Path.Combine(d.FullName, "ui_messages.json"))).Where(f => f.Exists))
                if (Kind(file) is { } kind)
                    told.Add(new(source, "", TurnOf(kind, now - file.LastWriteTimeUtc >= Settled), file.LastWriteTimeUtc) { Id = file.Directory!.Name, App = Apps.Code });
        return new(IsThere(), told);
    }

    static Told? Session(FileInfo file)
    {
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(file.FullName));
            var s = doc.RootElement;
            var pid = s.Get("pid") is { ValueKind: JsonValueKind.Number } n && n.TryGetInt32(out var id) ? id : 0;
            var turn = s.Text("status") switch { "running" => pid > 0 && !Host.IsAlive(pid) ? Turn.Failed : Turn.Running, "failed" => Turn.Failed, _ => Turn.Done };
            var app = pid > 0 ? Host.Of(pid) : "";
            if (app == "" && s.Text("source") == "cli") app = Apps.Terminal;
            var messages = new FileInfo(Path.Combine(file.DirectoryName!, Path.GetFileNameWithoutExtension(file.Name) + ".messages.json"));
            var at = messages.Exists && messages.LastWriteTimeUtc > file.LastWriteTimeUtc ? messages.LastWriteTimeUtc : file.LastWriteTimeUtc;
            return new(app == "" ? "Cline" : Apps.NameOf(app), s.Text("model"), turn, at) { Id = Path.GetFileNameWithoutExtension(file.Name), Folder = Files.NameOf(s.Text("cwd")), App = app };
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }

    /// <summary>What it asks counts once it stood for a moment: what is allowed beforehand is asked and answered at once.</summary>
    public static Turn TurnOf(string kind, bool isSettled) => kind switch
    {
        "completion_result" or "resume_completed_task" or "resume_task" or "" => Turn.Done,
        "api_req_failed" or "mistake_limit_reached" => Turn.Failed,
        "say" or "command_output" => Turn.Running,
        _ => isSettled ? Turn.Asking : Turn.Running,
    };

    /// <summary>The kind of the last message, from the end of the file. Within texts quotation marks are written \", so that the beginning of a message cannot be mistaken.</summary>
    static string? Kind(FileInfo file)
    {
        try
        {
            using var stream = new FileStream(file.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            foreach (var piece in new[] { 64 * 1024L, 4 * 1024 * 1024 })
            {
                stream.Position = Math.Max(0, stream.Length - piece);
                using var reader = new StreamReader(stream, Encoding.UTF8, false, 4096, leaveOpen: true);
                var text = reader.ReadToEnd();
                var at = text.LastIndexOf("{\"ts\":", StringComparison.Ordinal);
                if (at < 0) continue;
                using var doc = JsonDocument.Parse(text[at..].TrimEnd().TrimEnd(']').TrimEnd());
                var m = doc.RootElement;
                return m.Text("type") == "ask" && !m.IsTrue("partial") ? m.Text("ask") : "say";
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { }
        return null;
    }
}
