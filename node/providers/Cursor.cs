using System.Text;
using System.Text.Json;

namespace LiveStatus;

/// <summary>
/// Cursor, the editor and its agent for the terminal: ~/.cursor/projects/&lt;folder&gt;/agent-transcripts. They name neither the
/// model nor an open approval. The next prompt takes the end of the last turn away again, so the end is always read anew.
/// </summary>
public sealed class CursorSource(string home, string? notes = null)
{
    const int Piece = 256 * 1024, Most = 10;
    readonly Dictionary<string, (long Size, DateTime At, Told Told)> _known = new(StringComparer.OrdinalIgnoreCase);

    public static string DefaultHome() => Files.Home(".cursor");

    public Card Look(DateTimeOffset now) => Find(now).Card("Cursor", now);

    public Found Find(DateTimeOffset now)
    {
        var projects = new DirectoryInfo(Path.Combine(home, "projects"));
        if (!projects.Exists) return new(Directory.Exists(home), []);
        var logs = Files.Dirs(projects).SelectMany(p =>
        {
            var all = new DirectoryInfo(Path.Combine(p.FullName, "agent-transcripts"));
            return Files.In(all, "*.jsonl").Concat(Files.Dirs(all).SelectMany(d => Files.In(d, "*.jsonl"))).Select(f => (Log: f, Project: p.FullName));
        }).OrderByDescending(x => x.Log.LastWriteTimeUtc).Take(Most).ToList();
        foreach (var gone in _known.Keys.Except(logs.Select(x => x.Log.FullName), StringComparer.OrdinalIgnoreCase).ToList()) _known.Remove(gone);
        var told = new List<Told>();
        var hooks = notes is null || !CursorHooks.AreOn(home) ? [] : CursorHooks.Read(notes);
        foreach (var (log, project) in logs)
        {
            try
            {
                if (!_known.TryGetValue(log.FullName, out var k) || k.Size != log.Length || k.At != log.LastWriteTimeUtc)
                    _known[log.FullName] = k = (log.Length, log.LastWriteTimeUtc, Read(log, FolderOf(project)));
                told.Add(hooks.Remove(Path.GetFileNameWithoutExtension(log.Name), out var note) ? With(k.Told, note) : k.Told);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
        // Those that keep no transcript.
        told.AddRange(hooks.Values.Select(n => With(new(n.IsTerminal ? "Terminal" : "Cursor", "", Turn.Done, null) { Folder = n.Folder, App = n.IsTerminal ? Apps.Terminal : Apps.Cursor }, n)));
        return new(true, told);
    }

    /// <summary>What a hook told counts, unless the transcript went on after it: the hooks are not run everywhere.</summary>
    static Told With(Told told, CursorHooks.Note note)
    {
        told = told with { Model = note.Model == "" ? told.Model : note.Model, Folder = told.Folder == "" ? note.Folder : told.Folder };
        if (note.IsStart ? told.LastAt > note.At : told.LastAt > note.At + TimeSpan.FromSeconds(10)) return told;
        return told with { Turn = note.IsStart ? Turn.Running : note.Status == "error" ? Turn.Failed : Turn.Done, LastAt = note.At };
    }

    static Told Read(FileInfo log, string folder)
    {
        using var file = new FileStream(log.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var isTorn = file.Length > Piece;
        if (isTorn) file.Position = file.Length - Piece;
        using var text = new StreamReader(file, Encoding.UTF8);
        if (isTorn) text.ReadLine();
        var (turn, list) = (Turn.Done, new StepList());
        List<(string Id, string Text, string Status)> todos = [];
        while (text.ReadLine() is { } raw)
        {
            try
            {
                using var doc = JsonDocument.Parse(raw);
                var line = doc.RootElement;
                if (line.Text("type") == "turn_ended") { turn = line.Text("status") == "error" ? Turn.Failed : Turn.Done; continue; }
                if (line.Text("role") == "user") { if (turn != Turn.Running) list.Begin(); turn = Turn.Running; }
                if (line.Text("role") != "assistant") continue;
                turn = Turn.Running;
                foreach (var part in line.Get("message")?.Items("content") ?? [])
                {
                    if (part.Text("type") != "tool_use") continue;
                    if (part.Text("name") == "AskQuestion") turn = Turn.Asking;
                    if (part.Text("name") == "TodoWrite" && part.Get("input") is { } input)
                    {
                        // Told are all of them, or with merge only those that changed.
                        if (!input.IsTrue("merge")) todos.Clear();
                        foreach (var t in input.Items("todos"))
                        {
                            var (id, said, status) = (t.Text("id"), t.Text("content"), t.Text("status"));
                            if (id != "" && todos.FindIndex(x => x.Id == id) is >= 0 and var at) todos[at] = (id, said == "" ? todos[at].Text : said, status == "" ? todos[at].Status : status);
                            else if (said != "") todos.Add((id, said, status));
                        }
                        list.Put(JsonSerializer.SerializeToElement(todos.Select(t => new { content = t.Text, status = t.Status })).EnumerateArray(), "content");
                    }
                }
            }
            catch (Exception e) when (e is JsonException or InvalidOperationException) { }
        }
        var steps = list.Steps.Select(s => (s.Mark, s.Text)).ToList();
        return new("Cursor", "", turn, log.LastWriteTimeUtc)
        { Id = Path.GetFileNameWithoutExtension(log.Name), Subs = StepList.Few(steps, 0, []).ToList(), Done = steps.Count(s => s.Mark == Mark.Done), Total = steps.Count, Pending = steps.Count(s => s.Mark == Mark.Open), Folder = folder, App = Apps.Cursor };
    }

    // The folder's own name is cut short and cannot be read back.
    internal static string FolderOf(string project)
    {
        try { using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(project, ".workspace-trusted"))); return Files.NameOf(doc.RootElement.Text("workspacePath")); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return ""; }
    }
}
