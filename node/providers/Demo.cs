using System.Text.Json;

namespace LiveStatus;

/// <summary>
/// A test with several agents at once, where nobody has to have them: writes the files of made-up sessions into a temporary folder,
/// bit by bit, as the tools themselves would. The same readers follow them as follow the real ones.
/// </summary>
public sealed class Demo : IDisposable
{
    public static readonly TimeSpan Length = TimeSpan.FromSeconds(95);
    readonly string _folder = Directory.CreateTempSubdirectory("live-status-sample-").FullName;
    readonly DateTimeOffset _start;
    readonly Queue<(double At, string Path, Func<string, string> Text)> _due;
    readonly List<(double At, string Path, Func<string, string> Text)> _script = [];

    public IReadOnlyList<Provider> Providers { get; }

    public Demo(DateTimeOffset start)
    {
        _start = start;
        string In(string name) => Path.Combine(_folder, name);
        // Named so that nobody takes them for real ones.
        Providers =
        [
            new("claude", "Claude (sample)", () => true, new ClaudeSource(In("claude")).Find),
            new("codex", "Codex (sample)", () => true, new CodexSource(In("codex")).Find),
            new("copilot", "Copilot (sample)", () => true, new CopilotSource(In("copilot"), []).Find),
            new("gemini", "Gemini (sample)", () => true, new GeminiSource(In("gemini")).Find),
        ];
        Claude();
        Codex($"codex/sessions/{start.LocalDateTime:yyyy'/'MM'/'dd}");
        Copilot();
        Gemini();
        _due = new(_script.OrderBy(x => x.At));
    }

    public bool IsOver(DateTimeOffset now) => now - _start >= Length;

    /// <summary>Writes what has become due.</summary>
    public void Play(DateTimeOffset now)
    {
        while (_due.TryPeek(out var next) && _start.AddSeconds(next.At) <= now)
        {
            _due.Dequeue();
            var path = Path.Combine(_folder, next.Path);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.AppendAllText(path, next.Text(_start.AddSeconds(next.At).UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")) + "\n");
        }
    }

    public void Dispose()
    {
        try { Directory.Delete(_folder, true); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    void Add(double at, string path, Func<string, object> row) => _script.Add((at, path, time => JsonSerializer.Serialize(row(time))));

    // --- Claude: two sessions, one of them with three agents, of which one starts another ---

    void Claude()
    {
        const string shop = "claude/projects/shop/s1", site = "claude/projects/website/s2";
        Prompt(0, shop + ".jsonl", "shop");
        Todo(1, shop + ".jsonl", "Read the code", "Build the parts", "Ask about the colors", "Update the docs");
        Todo(6, shop + ".jsonl", 1, "Read the code", "Build the parts", "Ask about the colors", "Update the docs");
        Agent(8, 44, shop, "a1", "Build the cart", "Write the cart", "Test the cart");
        Agent(9, 38, shop, "a2", "Build the search", "Write the index", "Test the search");
        Agent(10, 52, shop, "a3", "Check the design", "Compare the pages", "List what differs");
        // Started by the first agent.
        Agent(16, 34, shop, "a4", "Look up the prices", "Find the price list", "Read the prices");
        Todo(54, shop + ".jsonl", 2, "Read the code", "Build the parts", "Ask about the colors", "Update the docs");
        Use(56, shop + ".jsonl", "q1", "AskUserQuestion", new { });
        Add(68, shop + ".jsonl", t => new { type = "user", timestamp = t, message = new { role = "user", content = new[] { new { type = "tool_result", tool_use_id = "q1" } } } });
        Todo(69, shop + ".jsonl", 3, "Read the code", "Build the parts", "Ask about the colors", "Update the docs");
        Todo(80, shop + ".jsonl", 4, "Read the code", "Build the parts", "Ask about the colors", "Update the docs");
        End(82, shop + ".jsonl");

        // Two that go on in the background; for those to count, the session has to have a process.
        Add(0, $"claude/sessions/{Environment.ProcessId}.json", _ => new { sessionId = "s1" });
        Behind(3, 74, "b1", "Run the shop for a look at it");
        Behind(7, 40, "b2", "Run all the tests");
        void Behind(double from, double to, string id, string about)
        {
            Use(from, shop + ".jsonl", "bash-" + id, "Bash", new { description = about });
            Add(from, shop + ".jsonl", t => new { type = "user", timestamp = t, toolUseResult = new { backgroundTaskId = id }, message = new { role = "user", content = new[] { new { type = "tool_result", tool_use_id = "bash-" + id } } } });
            Add(to, shop + ".jsonl", timestamp => new { type = "queue-operation", operation = "enqueue", timestamp, content = $"<task-notification>\n<task-id>{id}</task-id>\n<status>completed</status>\n</task-notification>" });
        }

        Prompt(12, site + ".jsonl", "website");
        Todo(13, site + ".jsonl", "Find the broken link", "Fix it");
        Todo(30, site + ".jsonl", 1, "Find the broken link", "Fix it");
        End(48, site + ".jsonl");

        void Agent(double from, double to, string session, string id, string about, params string[] steps)
        {
            var log = $"{session}/subagents/agent-{id}.jsonl";
            Use(from, id == "a4" ? $"{session}/subagents/agent-a1.jsonl" : session + ".jsonl", "start-" + id, "Agent", new { description = about }, id == "a4");
            Add(from, $"{session}/subagents/agent-{id}.meta.json", _ => new { toolUseId = "start-" + id, description = about });
            Prompt(from, log, session[(session.LastIndexOf('/') + 1)..], true);
            Status(from + 2, 5, "reading what is there");
            Status(from + (to - from) * 0.4, 45, $"working on: {steps[0].ToLowerInvariant()}");
            Status(from + (to - from) * 0.8, 85, "looking it all over");
            void Status(double at, int percent, string doing) => Said(at, log, new[] { new { type = "text", text = $"STATUS: {percent} % | {doing}" } }, "tool_use", true);
            List(from + 1, log, 0, steps, true);
            List((from + to) / 2, log, 1, steps, true);
            End(to, log, true);
        }
        void Prompt(double at, string path, string folder, bool side = false) =>
            Add(at, path, t => new { type = "user", isSidechain = side, entrypoint = "cli", cwd = "C:\\sample\\" + folder, timestamp = t, message = new { role = "user", content = "sample" } });
        void Said(double at, string path, object content, string stop, bool side) =>
            Add(at, path, t => new { type = "assistant", isSidechain = side, entrypoint = "cli", timestamp = t, message = new { role = "assistant", model = "claude-opus-5-6", stop_reason = stop, content } });
        void Use(double at, string path, string id, string name, object input, bool side = false) => Said(at, path, new[] { new { type = "tool_use", id, name, input } }, "tool_use", side);
        void End(double at, string path, bool side = false) => Said(at, path, new[] { new { type = "text", text = "sample" } }, "end_turn", side);
        void Todo(double at, string path, params object[] steps)
        {
            var done = steps[0] as int? ?? 0;
            List(at, path, done, steps.OfType<string>().ToArray(), false);
        }
        void List(double at, string path, int done, string[] steps, bool side) =>
            Use(at, path, $"todo-{at}", "TodoWrite", new { todos = steps.Select((content, i) => new { content, status = i < done ? "completed" : i == done ? "in_progress" : "pending" }) }, side);
    }

    // --- Codex: a plan, a call that stays without an answer for a while, and an agent of its own ---

    void Codex(string day)
    {
        string main = day + "/rollout-main.jsonl", agent = day + "/rollout-agent.jsonl";
        Row(3, main, "session_meta", new { id = "main", originator = "codex_vscode", source = "vscode", cwd = @"C:\sample\app" });
        Row(3, main, "event_msg", new { type = "task_started" });
        Row(3, main, "turn_context", new { model = "gpt-sample", cwd = @"C:\sample\app" });
        Plan(4, 0);
        Call(9, "wait", "shell", new { });
        Out(42, "wait");
        Plan(43, 1);
        Row(45, agent, "session_meta", new { id = "agent", originator = "codex_vscode", cwd = @"C:\sample\app", source = new { subagent = new { thread_spawn = new { parent_thread_id = "main", agent_nickname = "Ada" } } } });
        Row(45, agent, "event_msg", new { type = "task_started" });
        Row(62, agent, "event_msg", new { type = "task_complete" });
        Plan(64, 2);
        Row(72, main, "event_msg", new { type = "task_complete" });

        void Row(double at, string path, string type, object payload) => Add(at, path, timestamp => new { timestamp, type, payload });
        void Call(double at, string id, string name, object arguments) =>
            Row(at, main, "response_item", new { type = "function_call", name, call_id = id, arguments = JsonSerializer.Serialize(arguments) });
        void Out(double at, string id) => Row(at, main, "response_item", new { type = "function_call_output", call_id = id });
        void Plan(double at, int done)
        {
            string[] steps = ["Run the tests", "Fix what fails"];
            Call(at, $"plan-{at}", "update_plan", new { plan = steps.Select((step, i) => new { step, status = i < done ? "completed" : i == done ? "in_progress" : "pending" }) });
            Out(at, $"plan-{at}");
        }
    }

    // --- Copilot: an approval, an agent, and an error at the end ---

    void Copilot()
    {
        const string log = "copilot/session-state/s1/events.jsonl";
        _script.Add((5, "copilot/session-state/s1/workspace.yaml", _ => "id: s1\nclient_name: github/cli"));
        Row(5, "session.start", new { selectedModel = "copilot-sample", context = new { cwd = @"C:\sample\api" } });
        Row(5, "user.message", new { });
        Row(6, "assistant.turn_start", new { turnId = "0" });
        Row(20, "permission.requested", new { requestId = "p" });
        Row(30, "permission.completed", new { requestId = "p" });
        Row(31, "subagent.started", new { toolCallId = "s", agentDisplayName = "Reviewer" });
        Row(58, "subagent.completed", new { toolCallId = "s" });
        Row(76, "session.error", new { errorType = "sample" });
        void Row(double at, string type, object data) => Add(at, log, timestamp => new { type, timestamp, data });
    }

    // --- Gemini: a plain turn ---

    void Gemini()
    {
        const string log = "gemini/tmp/sample/chats/session-1.jsonl";
        Add(7, log, timestamp => new { id = "u", type = "user", timestamp });
        Add(10, log, timestamp => new { id = "a", type = "gemini", timestamp, model = "gemini-3-pro", toolCalls = new[] { new { status = "success" } } });
        Add(50, log, timestamp => new { id = "b", type = "gemini", timestamp });
    }
}
