using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace LiveStatus;

/// <summary>One thing said. N is its place in the conversation, and stays the same however often it is read.</summary>
public sealed record Said(long N, bool IsPerson, DateTimeOffset? At, string Text);

/// <summary>What was read of a conversation: up to where, and whether there is more to read at once.</summary>
public sealed record Piece(string Title, string Project, IReadOnlyList<Said> All, long At, bool IsMore = false);

/// <summary>A conversation as a tool keeps it. Mark changes when something new was said. HasTimes: whether each message tells when.</summary>
public sealed record Talk(string Tool, string Name, string Session, string Mark, DateTimeOffset Changed, DateTimeOffset Begun, bool HasTimes, Func<long, Piece?> Read);

/// <summary>
/// The conversations of the AI tools on this computer, for the history on the person's own hub. Taken is what the person and the AI wrote
/// to each other: no thoughts, no commands, no files, no results, nothing agents said among themselves. Everything is opened for reading only.
/// </summary>
public static partial class Talks
{
    const long Whole = 64 * 1024 * 1024;

    public sealed record Places(string Claude, string Codex, string Gemini, string Copilot, IReadOnlyList<string> Editors, string Cursor, string OpenCode, string Kilo, string Cline, IReadOnlyList<(string Dir, string Source)> Tasks, IReadOnlyList<string> Hermes, string Qwen = "", string Goose = "", string Continue = "", string LmStudio = "", string Ollama = "", string Jan = "", string AnythingLlm = "")
    {
        public static Places Default() => new(ClaudeSource.DefaultHome(), CodexSource.DefaultHome(), GeminiSource.DefaultFolder(), CopilotSource.DefaultHome(), CopilotSource.DefaultEditors(), CursorSource.DefaultHome(),
            OpenCodeSource.DefaultPath(), OpenCodeSource.KiloPath(), ClineSource.DefaultSessions(), ClineSource.DefaultTasks(), HermesSource.DefaultHomes(),
            InHome(".qwen"), Path.Combine(Environment.GetFolderPath(OperatingSystem.IsWindows() ? Environment.SpecialFolder.ApplicationData : Environment.SpecialFolder.LocalApplicationData), OperatingSystem.IsWindows() ? Path.Combine("Block", "goose", "data") : "goose", "sessions", "sessions.db"), InHome(".continue"),
            LmStudioSource.DefaultHome(), OllamaSource.DefaultPath(), JanSource.DefaultData(), Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "anythingllm-desktop", "storage", "anythingllm.db"));
        static string InHome(string name) => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), name);
    }

    /// <summary>All of them, by the ids of the tools as in Tools.All.</summary>
    public static IEnumerable<Talk> All(Places p, IReadOnlyCollection<string> off)
    {
        IEnumerable<(string Id, Func<IEnumerable<Talk>> Of)> all =
        [
            ("claude", () => Claude(p.Claude)), ("codex", () => Codex(p.Codex)), ("gemini", () => Gemini(p.Gemini)), ("copilot", () => Copilot(p.Copilot).Concat(CodeChats(p.Editors))), ("cursor", () => Cursor(p.Cursor)),
            ("opencode", () => OpenCode(p.OpenCode, "opencode", "OpenCode")), ("kilo", () => OpenCode(p.Kilo, "kilo", "Kilo Code")), ("cline", () => Cline(p.Cline, p.Tasks)), ("hermes", () => Hermes(p.Hermes)),
            ("qwen", () => Qwen(p.Qwen)), ("goose", () => Goose(p.Goose)), ("continue", () => Continue(p.Continue)),
            ("lmstudio", () => LmStudio(p.LmStudio)), ("ollama", () => OllamaChats(p.Ollama)), ("jan", () => Jan(p.Jan)), ("anythingllm", () => AnythingLlm(p.AnythingLlm)),
        ];
        return all.Where(a => !off.Contains(a.Id)).SelectMany(a =>
        {
            try { return a.Of().ToList(); }
            // One tool's trouble must not keep the others out.
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException or DllNotFoundException) { return []; }
        });
    }

    // --- logs that only grow, a line for each event: N is where the line begins ---

    /// <summary>What the first lines tell of a conversation. IsOther: an agent's own, which is left out.</summary>
    sealed class Top { public string Title = "", Project = ""; public bool IsOther; }

    static Talk Log(string tool, string name, FileInfo f, string session, Action<Top, JsonElement> top, Func<JsonElement, Top, (bool IsPerson, string Text)?> said, string time, params string[] wants) =>
        new(tool, name, session, $"{f.Length} {f.LastWriteTimeUtc.Ticks}", f.LastWriteTimeUtc, f.CreationTimeUtc, true, from =>
        {
            var about = new Top();
            foreach (var (_, text) in Lines(f.FullName, 0, 512 * 1024).Lines.Take(40)) Parsed(text, e => top(about, e));
            if (about.IsOther) return null;
            List<Said> all = [];
            var (lines, at, isMore) = Lines(f.FullName, from, Piece);
            var title = "";
            foreach (var (n, text) in lines)
            {
                if (wants.Length > 0 && !wants.Any(text.Contains)) continue;
                Parsed(text, e =>
                {
                    var now = new Top();
                    if (said(e, now) is { } s && s.Text.Trim() is { Length: > 0 } words) all.Add(new(n, s.IsPerson, Json.Later(null, e.Text(time)), words));
                    if (now.Title != "") title = now.Title;
                });
            }
            return new(title != "" ? title : from == 0 ? about.Title : "", about.Project, all, at, isMore);
        });

    const int Piece = 16 * 1024 * 1024;

    /// <summary>The whole lines from this place on, about as many as asked for, and where the next begins. A line longer than that is passed over.</summary>
    public static (List<(long N, string Text)> Lines, long At, bool IsMore) Lines(string path, long from, int most)
    {
        List<(long, string)> all = [];
        using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var size = file.Length;
        // It was written anew.
        if (from > size) from = 0;
        file.Position = from;
        var buffer = new byte[(int)Math.Min(most, size - from)];
        var n = file.ReadAtLeast(buffer, buffer.Length, throwOnEndOfStream: false);
        var start = 0;
        for (int end; (end = Array.IndexOf(buffer, (byte)'\n', start, n - start)) >= 0; start = end + 1)
            if (end > start) all.Add((from + start, Encoding.UTF8.GetString(buffer, start, end - start)));
        var at = from + start;
        if (start > 0 || from + n >= size) return (all, at, start > 0 && from + n < size);
        // Not one end of a line in all this: on to the next.
        for (at = from + n; (n = file.Read(buffer)) > 0; at += n)
            if (Array.IndexOf(buffer, (byte)'\n', 0, n) is >= 0 and var end) return (all, at + end + 1, true);
        return (all, from, false);
    }

    static void Parsed(string text, Action<JsonElement> with)
    {
        try { using var doc = JsonDocument.Parse(text); with(doc.RootElement); }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { }
    }

    static IEnumerable<Talk> Claude(string home) => Files.Dirs(new(Path.Combine(home, "projects"))).SelectMany(d => Files.In(d, "*.jsonl")).Select(f => Log("claude", "Claude Code", f, Path.GetFileNameWithoutExtension(f.Name),
        (top, e) => { if (top.Project == "") top.Project = Files.NameOf(e.Text("cwd")); },
        (e, top) =>
        {
            var type = e.Text("type");
            top.Title = type switch { "custom-title" => e.Text("customTitle"), "ai-title" => e.Text("aiTitle"), _ => "" };
            if (type is not ("user" or "assistant") || e.IsTrue("isSidechain") || e.IsTrue("isMeta") || e.IsTrue("isCompactSummary") || e.IsTrue("isApiErrorMessage")) return null;
            var words = Words(e.Get("message")?.Get("content"));
            return type == "user" ? (true, Typed(words)) : (false, words);
        }, "timestamp", "\"user\"", "\"text\"", "-title\""));

    static IEnumerable<Talk> Codex(string home) => Files.Dirs(new(Path.Combine(home, "sessions"))).SelectMany(Files.Dirs).SelectMany(Files.Dirs).SelectMany(d => Files.In(d, "rollout-*.jsonl")).Select(f => Log("codex", "Codex", f, Path.GetFileNameWithoutExtension(f.Name),
        (top, e) =>
        {
            if (e.Text("type") != "session_meta" || top.Project != "" || e.Get("payload") is not { } p) return;
            top.Project = Files.NameOf(p.Text("cwd"));
            top.IsOther = p.Get("source") is { ValueKind: JsonValueKind.Object } from && (from.Get("subagent") is not null || from.Get("internal") is not null);
        },
        (e, _) => e.Text("type") != "event_msg" || e.Get("payload") is not { } p ? null : p.Text("type") switch { "user_message" => (true, Typed(p.Text("message"))), "agent_message" => (false, p.Text("message")), _ => null },
        "timestamp", "user_message", "agent_message"));

    // Its place changed once; both are looked at.
    static IEnumerable<Talk> Qwen(string home) => home == "" ? [] : new[] { "projects", "tmp" }.SelectMany(n => Files.Dirs(new(Path.Combine(home, n)))).SelectMany(d => Files.In(new(Path.Combine(d.FullName, "chats")), "*.jsonl")).Select(f => Log("qwen", "Qwen Code", f, Path.GetFileNameWithoutExtension(f.Name),
        (top, e) => { if (top.Project == "") top.Project = Files.NameOf(e.Text("cwd")); },
        (e, _) => e.IsTrue("isSidechain") || e.Text("type") is not (("user" or "assistant") and var who) ? null : Words(e.Get("message")?.Get("parts") ?? e.Get("message")) is var words && who == "user" ? (true, Typed(words)) : (false, words),
        "timestamp", "\"user\"", "\"assistant\""));

    static IEnumerable<Talk> Copilot(string home) => Files.Dirs(new(Path.Combine(home, "session-state"))).SelectMany(d => Files.In(d, "events.jsonl").Select(f => Log("copilot", "GitHub Copilot", f, d.Name,
        (top, e) => { if (top.Project == "" && e.Get("data") is { } p) top.Project = Files.NameOf(p.Get("context")?.Text("cwd") ?? p.Text("cwd")); },
        (e, _) => e.Get("data") is not { } p || e.Text("agentId") != "" || p.Text("parentToolCallId") != "" ? null : e.Text("type") switch { "user.message" => (true, Typed(p.Text("content"))), "assistant.message" => (false, p.Text("content")), _ => null },
        "timestamp", "user.message", "assistant.message")));

    static IEnumerable<Talk> Gemini(string home)
    {
        foreach (var (dir, name) in new[] { ("antigravity-cli", "Antigravity CLI"), ("antigravity", "Antigravity") })
            foreach (var d in Files.Dirs(new(Path.Combine(home, dir, "brain"))))
                foreach (var f in Files.In(new(Path.Combine(d.FullName, ".system_generated", "logs")), "transcript.jsonl"))
                    yield return Log("gemini", name, f, d.Name, (_, _) => { },
                        (e, _) => e.Text("type") switch { "USER_INPUT" => (true, Typed(e.Text("content"))), "PLANNER_RESPONSE" => (false, e.Text("content")), _ => null }, "created_at", "USER_INPUT", "PLANNER_RESPONSE");
        foreach (var project in Files.Dirs(new(Path.Combine(home, "tmp"))))
            foreach (var f in Files.In(new(Path.Combine(project.FullName, "chats")), "session-*.json*"))
                yield return Doc("gemini", "Gemini CLI", f, Path.GetFileNameWithoutExtension(f.Name), true, () => GeminiCli(f.FullName, Hash().IsMatch(project.Name) ? "" : project.Name));
    }

    // --- documents and logs that change what was there: read whole, N is the message's number ---

    static Talk Doc(string tool, string name, FileInfo f, string session, bool hasTimes, Func<Piece?> read) =>
        new(tool, name, session, $"{f.Length} {f.LastWriteTimeUtc.Ticks}", f.LastWriteTimeUtc, f.CreationTimeUtc, hasTimes, from => f.Length > Whole ? null : Rest(read(), from));

    // The last ones may have grown since they were sent.
    static Piece? Rest(Piece? p, long from) => p is null ? null : p with { All = [.. p.All.Where(m => m.N >= from - 2)], At = p.All.Count == 0 ? 0 : p.All[^1].N + 1 };

    static Piece? GeminiCli(string path, string project)
    {
        var (all, number, isOther, title) = (new SortedDictionary<int, Said>(), new Dictionary<string, int>(), false, "");
        foreach (var line in path.EndsWith(".json", StringComparison.OrdinalIgnoreCase) ? [Text(path)] : Text(path).Split('\n'))
            Parsed(line, e =>
            {
                var about = e.Get("$set") ?? e;
                isOther |= about.Text("kind") == "subagent";
                if (about.Text("summary") is { Length: > 0 } s) title = s;
                foreach (var m in about.Get("messages")?.ValueKind == JsonValueKind.Array ? about.Items("messages") : [e])
                {
                    if (m.Text("type") is not (("user" or "gemini") and var who)) continue;
                    var id = m.Text("id") is { Length: > 0 } own ? own : $"#{number.Count}";
                    if (!number.TryGetValue(id, out var n)) number[id] = n = number.Count;
                    if ((who == "user" ? Typed(Words(m.Get("displayContent") ?? m.Get("content"))) : Words(m.Get("content"))) is { Length: > 0 } words) all[n] = new(n, who == "user", Json.Later(null, m.Text("timestamp")), words);
                }
            });
        return isOther ? null : new(title, project, [.. all.Values], 0);
    }

    static IEnumerable<Talk> Cursor(string home) => Files.Dirs(new(Path.Combine(home, "projects"))).SelectMany(p =>
    {
        var at = new DirectoryInfo(Path.Combine(p.FullName, "agent-transcripts"));
        return Files.In(at, "*.jsonl").Concat(Files.Dirs(at).SelectMany(d => Files.In(d, "*.jsonl"))).Select(f => Doc("cursor", "Cursor", f, Path.GetFileNameWithoutExtension(f.Name), false, () =>
        {
            List<Said> all = [];
            foreach (var line in Text(f.FullName).Split('\n'))
                Parsed(line, e =>
                {
                    if (e.Text("role") is not (("user" or "assistant") and var who)) return;
                    var words = Words(e.Get("message")?.Get("content"));
                    all.Add(new(all.Count, who == "user", null, who == "user" ? Typed(words) : words));
                });
            return new("", CursorSource.FolderOf(p.FullName), [.. all.Where(m => m.Text != "")], 0);
        }));
    });

    static IEnumerable<Talk> Cline(string sessions, IReadOnlyList<(string Dir, string Source)> tasks)
    {
        foreach (var d in Files.Dirs(new(sessions)))
            foreach (var f in Files.In(d, d.Name + ".messages.json"))
                yield return Doc("cline", "Cline", f, d.Name, false, () =>
                {
                    var (title, project) = ("", "");
                    if (Files.In(d, d.Name + ".json").FirstOrDefault() is { } about) Parsed(Text(about.FullName), e => (title, project) = (e.Get("metadata")?.Text("title") ?? "", Files.NameOf(e.Text("cwd"))));
                    List<Said> all = [];
                    Parsed(Text(f.FullName), e =>
                    {
                        foreach (var (n, m) in (e.ValueKind == JsonValueKind.Array ? e.EnumerateArray() : e.Items("messages")).Index())
                            if (m.Text("role") is ("user" or "assistant") and var who && Words(m.Get("content")) is var w && (who == "user" ? Typed(w) : w) is { Length: > 0 } words)
                                all.Add(new(n, who == "user", Ms(m.Get("ts")), words));
                    });
                    return new(title, project, all, 0);
                });
        foreach (var (dir, source) in tasks)
            foreach (var d in Files.Dirs(new(dir)))
                foreach (var f in Files.In(d, "ui_messages.json"))
                    yield return Doc("cline", source.StartsWith("Roo", StringComparison.Ordinal) ? "Roo Code" : "Cline", f, d.Name, true, () =>
                    {
                        List<Said> all = [];
                        Parsed(Text(f.FullName), e =>
                        {
                            if (e.ValueKind != JsonValueKind.Array) return;
                            foreach (var (n, m) in e.EnumerateArray().Index())
                                // The first one is the task, whatever it is called.
                                if (m.Text("say") is ("task" or "text" or "user_feedback" or "completion_result") and var kind && !m.IsTrue("partial") && m.Text("text").Trim() is { Length: > 0 } words)
                                    all.Add(new(n, n == 0 || kind is "task" or "user_feedback", Ms(m.Get("ts")), words));
                        });
                        return new("", "", all, 0);
                    });
    }

    static IEnumerable<Talk> Continue(string home) => home == "" ? [] : Files.In(new(Path.Combine(home, "sessions")), "*.json").Where(f => f.Name != "sessions.json").Select(f => Doc("continue", "Continue", f, Path.GetFileNameWithoutExtension(f.Name), false, () =>
    {
        var (title, project) = ("", "");
        List<Said> all = [];
        Parsed(Text(f.FullName), e =>
        {
            (title, project) = (e.Text("title"), Files.NameOf(Uri.TryCreate(e.Text("workspaceDirectory"), UriKind.Absolute, out var at) ? Uri.UnescapeDataString(at.AbsolutePath) : ""));
            foreach (var (n, item) in e.Items("history").Index())
                if (item.Get("message") is { } m && m.Text("role") is ("user" or "assistant") and var who && Words(m.Get("content")) is var w && (who == "user" ? Typed(w) : w) is { Length: > 0 } words)
                    all.Add(new(n, who == "user", null, words));
        });
        return new(title, project, all, 0);
    }));

    static IEnumerable<Talk> CodeChats(IReadOnlyList<string> editors) => editors.SelectMany(e => Files.Dirs(new(Path.Combine(e, "workspaceStorage"))).Select(d => new DirectoryInfo(Path.Combine(d.FullName, "chatSessions")))
        .Append(new(Path.Combine(e, "globalStorage", "emptyWindowChatSessions")))).SelectMany(d => Files.In(d, "*.jsonl")).Select(f => Doc("copilot", "VS Code chat", f, Path.GetFileNameWithoutExtension(f.Name), true, () => CodeChat(f.FullName)));

    /// <summary>First the whole chat, then changes to it by their path, as VS Code's objectMutationLog.ts writes them.</summary>
    static Piece? CodeChat(string path)
    {
        JsonNode? chat = null;
        foreach (var line in Text(path).Split('\n'))
            try { if (JsonNode.Parse(line) is JsonObject change) chat = Change(chat, change); }
            catch (Exception e) when (e is JsonException or InvalidOperationException or ArgumentException or FormatException) { }
        List<Said> all = [];
        string title = "";
        Parsed(chat?.ToJsonString() ?? "", e =>
        {
            title = e.Text("customTitle");
            foreach (var (n, r) in e.Items("requests").Index())
            {
                if (r.IsTrue("isSystemInitiated") || r.IsTrue("isHidden")) continue;
                var at = Ms(r.Get("timestamp"));
                if ((r.Get("message") is { ValueKind: JsonValueKind.Object } m ? m.Text("text") : r.Text("message")).Trim() is { Length: > 0 } asked) all.Add(new(2 * n, true, at, asked));
                var answer = string.Concat(r.Items("response").Select(x => x.Text("kind") switch { "" => x.Text("value"), "markdownContent" => x.Get("content")?.Text("value") ?? "", _ => "" })).Trim();
                if (answer != "") all.Add(new(2 * n + 1, false, at, answer));
            }
        });
        return new(title, CopilotSource.FolderOf(path), all, 0);
    }

    static JsonNode? Change(JsonNode? chat, JsonObject change)
    {
        var (kind, value) = ((int?)change["kind"], change["v"]?.DeepClone());
        if (kind == 0) return value;
        if (chat is null || change["k"] is not JsonArray { Count: > 0 } path) return chat;
        var at = chat;
        foreach (var key in path.SkipLast(1)) at = Of(at, key!) ?? throw new FormatException();
        var last = path[^1]!;
        switch (kind)
        {
            case 1 when at is JsonArray list: var i = (int)last; while (list.Count <= i) list.Add(null); list[i] = value; break;
            case 1: at[(string)last!] = value; break;
            case 2:
                if (Of(at, last) is not JsonArray to) { to = []; if (at is JsonArray outer) outer[(int)last] = to; else at[(string)last!] = to; }
                if ((int?)change["i"] is { } keep) while (to.Count > keep) to.RemoveAt(to.Count - 1);
                foreach (var more in value as JsonArray ?? []) to.Add(more?.DeepClone());
                break;
            case 3: (at as JsonObject)?.Remove((string)last!); break;
        }
        return chat;
        static JsonNode? Of(JsonNode at, JsonNode key) => at is JsonArray list ? (int)key < list.Count ? list[(int)key] : null : at[(string)key!];
    }

    // --- databases ---

    static string Q(string id) => $"'{id.Replace("'", "''")}'";

    static (string Uri, HashSet<string> Tables)? Open(string path)
    {
        FileInfo db = new(path), log = new(path + "-wal");
        if (!db.Exists) return null;
        var uri = HermesSource.UriOf(path, log.Exists && log.Length > 0 && File.Exists(path + "-shm"));
        return (uri, [.. Sqlite.All(uri, "SELECT name FROM sqlite_master WHERE type = 'table'").Select(r => r[0])]);
    }

    static IEnumerable<Talk> OpenCode(string path, string tool, string name)
    {
        if (Open(path) is not var (uri, tables)) return [];
        var isNew = tables.Contains("session_v2") && tables.Contains("session_message") && tables.Contains("session_part");
        if (!isNew && !(tables.Contains("session") && tables.Contains("message") && tables.Contains("part"))) return [];
        var (sessions, messages) = isNew ? ("session_v2", "session_message") : ("session", "message");
        // In the newer form a person's words stand in the message, an AI's in its parts.
        string Said(string id) => isNew
            ? $"SELECT seq * 1000, 'user', time_created, json_extract(data, '$.text') FROM session_message WHERE session_id = {Q(id)} AND type = 'user' UNION ALL SELECT m.seq * 1000 + p.ordinal + 1, 'assistant', p.time_created, json_extract(p.data, '$.text') FROM session_part p JOIN session_message m ON m.id = p.message_id WHERE p.session_id = {Q(id)} AND p.type = 'text' ORDER BY 1"
            : $"SELECT ROW_NUMBER() OVER (ORDER BY m.time_created, m.id, p.id), json_extract(m.data, '$.role'), m.time_created, json_extract(p.data, '$.text') FROM part p JOIN message m ON m.id = p.message_id WHERE m.session_id = {Q(id)} AND json_extract(p.data, '$.type') = 'text' AND COALESCE(json_extract(p.data, '$.synthetic'), 0) = 0 ORDER BY 1";
        return Sqlite.All(uri, $"SELECT s.id, COALESCE(s.title, ''), s.directory, s.time_created, MAX(s.time_updated, COALESCE((SELECT MAX(m.time_updated) FROM {messages} m WHERE m.session_id = s.id), 0)) AS at FROM {sessions} s WHERE s.parent_id IS NULL ORDER BY at DESC", 5000)
            .Select(r => new Talk(tool, name, r[0], r[4], Ms(r[4]) ?? default, Ms(r[3]) ?? default, true, from => Rest(new(r[1], Files.NameOf(r[2]), Rows(Sqlite.All(uri, Said(r[0]), 100_000), 1), 0), from)));
    }

    static IEnumerable<Talk> Hermes(IReadOnlyList<string> homes)
    {
        foreach (var path in homes.Where(Directory.Exists).SelectMany(h => Files.Dirs(new(Path.Combine(h, "profiles"))).Select(d => d.FullName).Prepend(h)).Select(d => Path.Combine(d, "state.db")))
        {
            if (Open(path) is not var (uri, tables) || !tables.Contains("sessions") || !tables.Contains("messages")) continue;
            // Versions differ in their columns.
            var has = Sqlite.All(uri, "SELECT 's.' || name FROM pragma_table_info('sessions') UNION ALL SELECT 'm.' || name FROM pragma_table_info('messages')").Select(r => r[0]).ToHashSet();
            if (!has.Contains("m.content") || !has.Contains("m.timestamp")) continue;
            foreach (var r in Sqlite.All(uri, $"SELECT s.id, {(has.Contains("s.title") ? "COALESCE(s.title, '')" : "''")}, MIN(m.timestamp), MAX(m.timestamp) AS at, MAX(m.id) FROM sessions s JOIN messages m ON m.session_id = s.id {(has.Contains("s.parent_session_id") ? "WHERE s.parent_session_id IS NULL " : "")}GROUP BY s.id ORDER BY at DESC", 5000))
                yield return new("hermes", "Hermes", r[0], $"{r[3]} {r[4]}", Ms(r[3], 1000) ?? default, Ms(r[2], 1000) ?? default, true, from =>
                    Rest(new(r[1], "", Rows(Sqlite.All(uri, $"SELECT id, role, timestamp, content FROM messages WHERE session_id = {Q(r[0])} AND role IN ('user', 'assistant') AND content <> '' ORDER BY id", 100_000), 1000), 0), from));
        }
    }

    static IEnumerable<Talk> Goose(string path)
    {
        if (path == "" || Open(path) is not var (uri, tables) || !tables.Contains("sessions") || !tables.Contains("messages")) yield break;
        var has = Sqlite.All(uri, "SELECT 's.' || name FROM pragma_table_info('sessions') UNION ALL SELECT 'm.' || name FROM pragma_table_info('messages')").Select(r => r[0]).ToHashSet();
        if (!new[] { "s.id", "s.working_dir", "m.id", "m.role", "m.content_json", "m.created_timestamp" }.All(has.Contains)) yield break;
        var title = has.Contains("s.name") ? "s.name" : has.Contains("s.description") ? "s.description" : "''";
        // Its agents' own talks are left out. A time is in seconds, or in thousandths of them.
        foreach (var r in Sqlite.All(uri, $"SELECT s.id, COALESCE({title}, ''), COALESCE(s.working_dir, ''), MIN(m.created_timestamp), MAX(m.created_timestamp) AS at, MAX(m.id), COUNT(*) FROM sessions s JOIN messages m ON m.session_id = s.id {(has.Contains("s.session_type") ? "WHERE s.session_type NOT IN ('sub_agent', 'hidden')" : "")} GROUP BY s.id ORDER BY at DESC", 5000))
            yield return new("goose", "Goose", r[0], $"{r[4]} {r[5]} {r[6]}", Either(r[4]) ?? default, Either(r[3]) ?? default, true, from =>
                Rest(new(r[1], Files.NameOf(r[2]), Rows(Sqlite.All(uri, $"SELECT id, role, CASE WHEN created_timestamp < 10000000000 THEN created_timestamp * 1000 ELSE created_timestamp END, content_json FROM messages WHERE session_id = {Q(r[0])} AND role IN ('user', 'assistant') ORDER BY id", 100_000), 1), 0), from));
        static DateTimeOffset? Either(string s) => Ms(s, double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var t) && t < 1e10 ? 1000 : 1);
    }

    // --- programs whose models run on this computer ---

    static IEnumerable<Talk> LmStudio(string home) => home == "" ? [] : Local.Chats(home).Select(f => Doc("lmstudio", "LM Studio", f, f.Name.Split('.')[0], false, () =>
    {
        var title = "";
        List<Said> all = [];
        Parsed(Text(f.FullName), e =>
        {
            title = e.Text("name");
            foreach (var (n, m) in e.Items("messages").Index())
            {
                if (Local.Shown(m) is not { } said) continue;
                if (said.Text("role") == "user") { if (Words(said.Get("content")) is { Length: > 0 } typed) all.Add(new(n, true, null, typed)); continue; }
                // Its thoughts, and what tools gave back, are steps of their own.
                var steps = said.Items("steps").Where(s => s.Text("type") == "contentBlock" && s.Get("style")?.Text("type") != "thinking").ToList();
                if (string.Join("\n\n", steps.Select(s => Words(s.Get("content"))).Where(w => w != "")) is { Length: > 0 } words) all.Add(new(n, false, steps.Select(Local.Began).FirstOrDefault(t => t is not null), words));
            }
        });
        return new(title, "", all, 0);
    }));

    static IEnumerable<Talk> OllamaChats(string path)
    {
        if (path == "" || Open(path) is not var (uri, tables) || !tables.Contains("chats") || !tables.Contains("messages")) yield break;
        foreach (var r in Sqlite.All(uri, "SELECT c.id, c.title, strftime('%s', MIN(m.created_at)), strftime('%s', MAX(m.updated_at)) AS at, MAX(m.id) FROM chats c JOIN messages m ON m.chat_id = c.id GROUP BY c.id HAVING SUM(m.stream) = 0 ORDER BY at DESC", 5000))
            yield return new("ollama", "Ollama", r[0], $"{r[3]} {r[4]}", Ms(r[3], 1000) ?? default, Ms(r[2], 1000) ?? default, true, from =>
                Rest(new(r[1], "", Rows(Sqlite.All(uri, $"SELECT id, role, strftime('%s', created_at), content FROM messages WHERE chat_id = {Q(r[0])} AND role IN ('user', 'assistant') AND content <> '' ORDER BY id", 100_000), 1000), 0), from));
    }

    static IEnumerable<Talk> Jan(string data) => data == "" ? [] : Local.Threads(data).Select(f => Doc("jan", "Jan", f, f.Directory!.Name, true, () =>
    {
        var title = "";
        if (Files.In(f.Directory!, "thread.json").FirstOrDefault() is { } about) Parsed(Text(about.FullName), e => title = e.Text("title"));
        List<Said> all = [];
        foreach (var line in Text(f.FullName).Split('\n'))
            Parsed(line, e =>
            {
                if (e.Text("role") is not (("user" or "assistant") and var who)) return;
                // The words of a part stand one level deeper than elsewhere.
                var words = string.Join("\n\n", e.Items("content").Where(p => p.Text("type") == "text").Select(p => p.Get("text") is { ValueKind: JsonValueKind.Object } t ? t.Text("value") : p.Text("text"))).Trim();
                var at = e.Get("created_at") is { ValueKind: JsonValueKind.Number } n && n.TryGetDouble(out var t) ? Ms(t.ToString(CultureInfo.InvariantCulture), t < 1e11 ? 1000 : 1) : null;
                if (words != "") all.Add(new(all.Count, who == "user", at, words));
            });
        return new(title, "", all, 0);
    }));

    /// <summary>A time in a database of AnythingLLM: a number, or, from its older versions, text.</summary>
    public static string MsOf(string column) => $"CASE WHEN typeof({column}) = 'text' THEN strftime('%s', {column}) * 1000 ELSE {column} END";

    static IEnumerable<Talk> AnythingLlm(string path)
    {
        if (path == "" || Open(path) is not var (uri, tables) || !tables.Contains("workspace_chats") || !tables.Contains("workspaces")) yield break;
        // A row holds a question and its answer. Those by way of its programming interface have no thread, and are other programs' own.
        foreach (var r in Sqlite.All(uri, $"SELECT c.workspaceId || '-' || COALESCE(c.thread_id, 0), COALESCE(w.name, ''), MIN({MsOf("c.createdAt")}), MAX({MsOf("c.createdAt")}) AS at, MAX(c.id), COALESCE(c.thread_id, 0), c.workspaceId FROM workspace_chats c JOIN workspaces w ON w.id = c.workspaceId WHERE c.api_session_id IS NULL GROUP BY c.workspaceId, c.thread_id ORDER BY at DESC", 5000))
            yield return new("anythingllm", "AnythingLLM", r[0], $"{r[3]} {r[4]}", Ms(r[3]) ?? default, Ms(r[2]) ?? default, true, from =>
            {
                var rows = Sqlite.All(uri, $"SELECT id, prompt, {MsOf("createdAt")}, CASE WHEN json_valid(response) THEN COALESCE(json_extract(response, '$.text'), '') ELSE '' END FROM workspace_chats WHERE workspaceId = {r[6]} AND COALESCE(thread_id, 0) = {r[5]} AND api_session_id IS NULL ORDER BY id", 100_000);
                return Rest(new("", r[1], [.. rows.SelectMany(x => new Said[] { new(long.Parse(x[0], CultureInfo.InvariantCulture) * 2, true, Ms(x[2]), x[1].Trim()), new(long.Parse(x[0], CultureInfo.InvariantCulture) * 2 + 1, false, Ms(x[2]), x[3].Trim()) }).Where(m => m.Text != "")], 0), from);
            });
    }

    static List<Said> Rows(List<string[]> rows, double unit) => [.. rows.Select(r => (Row: r, Text: Plain(r[3]))).Where(x => x.Text != "" && x.Row[1] is ("user" or "assistant") && long.TryParse(x.Row[0], out _))
        .Select(x => new Said(long.Parse(x.Row[0], CultureInfo.InvariantCulture), x.Row[1] == "user", Ms(x.Row[2], unit), x.Row[1] == "user" ? Typed(x.Text) : x.Text)).Where(m => m.Text != "")];

    // Text with pictures is kept as a list of parts.
    static string Plain(string text)
    {
        if (!text.StartsWith("[{", StringComparison.Ordinal)) return text.Trim();
        var words = text;
        Parsed(text, e => words = Words(e));
        return words.Trim();
    }

    // --- words ---

    static string Text(string path)
    {
        using var file = new StreamReader(new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete), Encoding.UTF8);
        return file.ReadToEnd();
    }

    static DateTimeOffset? Ms(JsonElement? ms) => ms is { ValueKind: JsonValueKind.Number } x && x.TryGetDouble(out var t) && t is > 0 and < 1e14 ? DateTimeOffset.FromUnixTimeMilliseconds((long)t) : null;
    static DateTimeOffset? Ms(string s, double unit = 1) => double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var t) && t * unit is > 0 and < 1e14 and var ms ? DateTimeOffset.FromUnixTimeMilliseconds((long)ms) : null;

    /// <summary>The text in a message, which may be one text, a part or a list of parts.</summary>
    static string Words(JsonElement? content) => content switch
    {
        { ValueKind: JsonValueKind.String } s => s.Words().Trim(),
        { ValueKind: JsonValueKind.Array } list => string.Join("\n\n", list.EnumerateArray().Select(p => Words(p)).Where(w => w != "")),
        { ValueKind: JsonValueKind.Object } p when p.Text("type") is "" or "text" or "input_text" or "output_text" && !p.IsTrue("thought") => p.Text("text").Trim(),
        _ => "",
    };

    [GeneratedRegex("^[0-9a-f]{64}$")] private static partial Regex Hash();
    // What a person typed, where the tool puts it in a frame of its own.
    [GeneratedRegex(@"<(USER_REQUEST|user_query|user_input)\b[^>]*>([\s\S]*?)</\1>")] private static partial Regex Framed();
    // What a tool adds to it: its marks have a - or _ in their names. What the person pasted is theirs.
    [GeneratedRegex(@"<(?!pasted[_-])([a-z]+[-_][\w-]*)\b[^>]*?(?:/>|>[\s\S]*?</\1>)")] private static partial Regex Added();

    /// <summary>What the person wrote, without what the tool put around it.</summary>
    public static string Typed(string text)
    {
        var framed = Framed().Matches(text);
        return Added().Replace(framed.Count > 0 ? string.Join("\n\n", framed.Select(m => m.Groups[2].Value.Trim())) : text, "").Trim();
    }
}
