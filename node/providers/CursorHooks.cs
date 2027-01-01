using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace LiveStatus;

/// <summary>
/// Hooks for Cursor, only where the person switched them on: Cursor then runs this app when a prompt is sent and when a turn
/// ends, and it notes the time, the model, the folder and how the turn ended. The prompt is handed over too, but not kept.
/// </summary>
public static class CursorHooks
{
    public const string Argument = "--cursor-hook";
    static readonly string[] Events = ["beforeSubmitPrompt", "stop"];
    public sealed record Note(string Id, bool IsStart, string Status, string Model, string Folder, DateTimeOffset At, bool IsTerminal = false);

    public static string DefaultNotes() => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LiveStatusTray", "cursor");
    static string FileIn(string home) => Path.Combine(home, "hooks.json");
    static bool IsOwn(JsonNode? entry) => entry is JsonObject o && o["command"] is JsonValue v && v.TryGetValue(out string? s) && s.Contains(Argument) && s.Contains("LiveStatusTray");

    public static bool AreOn(string home)
    {
        try { return JsonNode.Parse(File.ReadAllText(FileIn(home)))?["hooks"]?["stop"] is JsonArray all && all.Any(IsOwn); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException) { return false; }
    }

    /// <summary>Adds or takes away its own two entries and leaves all else as it is. A file it does not understand is not touched.</summary>
    public static void Set(string home, bool isOn, string program)
    {
        var path = FileIn(home);
        var text = File.Exists(path) ? File.ReadAllText(path) : null;
        JsonObject root;
        try { root = text is null ? new() : JsonNode.Parse(text, documentOptions: HookFile.Strict) as JsonObject ?? throw new JsonException(); }
        catch (JsonException) { throw new IOException($"{path} is not plain JSON, so nothing was changed."); }
        if (root["hooks"] is not (null or JsonObject)) throw new IOException($"{path} has an unknown form, so nothing was changed.");
        var hooks = root["hooks"] as JsonObject ?? new();
        if (Events.Any(e => hooks[e] is not (null or JsonArray))) throw new IOException($"{path} has an unknown form, so nothing was changed.");
        foreach (var e in Events)
        {
            var all = hooks[e] as JsonArray ?? new();
            foreach (var own in all.Where(IsOwn).ToList()) all.Remove(own);
            // Run through PowerShell, or by the agent for the terminal through Git Bash: both take a path with / in it. One with a
            // space only PowerShell takes, like this.
            if (isOn) all.Add(new JsonObject { ["command"] = $"{(program.Contains(' ') ? $"& \"{program}\"" : program.Replace('\\', '/'))} {Argument}", ["timeout"] = 5 });
            if (all.Count == 0) hooks.Remove(e);
            else if (all.Parent is null) hooks[e] = all;
        }
        if (text is null && !isOn) return;
        root["version"] ??= 1;
        if (hooks.Parent is null) root["hooks"] = hooks;
        if (text is not null && !File.Exists(path + ".before-live-status")) File.WriteAllText(path + ".before-live-status", text);
        var next = path + ".new";
        File.WriteAllText(next, root.ToJsonString(new() { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }));
        File.Move(next, path, overwrite: true);
    }

    /// <summary>Run by Cursor. Whatever goes wrong, the prompt goes on.</summary>
    public static void Run(Stream from, Stream to, string notes, DateTimeOffset now)
    {
        var answer = "{}";
        try
        {
            using var text = new StreamReader(from, Encoding.UTF8);
            using var doc = JsonDocument.Parse(text.ReadToEnd().TrimStart('\uFEFF'));
            var e = doc.RootElement;
            // The agent for the terminal runs the same hooks, but has other names, and tells neither the model nor how a turn ended.
            var isTerminal = e.Get("conversation_id") is null && e.Get("sessionId") is not null;
            var name = e.Text(isTerminal ? "hookEventName" : "hook_event_name").Replace("_", "").ToLowerInvariant();
            var isStart = name is "beforesubmitprompt" or "userpromptsubmit";
            if (isStart) answer = "{\"continue\":true}";
            var id = e.Text(isTerminal ? "sessionId" : "conversation_id");
            if ((isStart || name == "stop") && id.Length is > 0 and <= 100 && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_'))
            {
                Directory.CreateDirectory(notes);
                foreach (var old in new DirectoryInfo(notes).GetFiles("*.json").Where(f => now - f.LastWriteTimeUtc > TimeSpan.FromDays(2))) old.Delete();
                var folder = e.Items("workspace_roots").FirstOrDefault() is { ValueKind: JsonValueKind.String } root ? Files.NameOf(root.GetString()!) : Files.NameOf(e.Text("cwd"));
                File.WriteAllText(Path.Combine(notes, id + ".json"), JsonSerializer.Serialize(new Note(id, isStart, e.Text("status"), e.Text("model") is { Length: > 0 } model ? model : e.Text("modelId"), folder, now, isTerminal)));
            }
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException or JsonException) { }
        to.Write(Encoding.UTF8.GetBytes(answer));
        to.Flush();
    }

    public static Dictionary<string, Note> Read(string notes)
    {
        var all = new Dictionary<string, Note>(StringComparer.OrdinalIgnoreCase);
        foreach (var f in Files.In(new(notes), "*.json"))
            try { if (JsonSerializer.Deserialize<Note>(File.ReadAllText(f.FullName)) is { Id: not null } n) all[n.Id] = n; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { }
        return all;
    }
}
