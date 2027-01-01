// Starting AI tools on tasks: a made-up hub, made-up tools, and real processes, folders and git. Emberjar runs these too, also on Linux.
using System.Diagnostics;
using System.Net;
using System.Text.Json;
using LiveStatus;

static class WorkerTests
{
    static void Same<T>(T want, T got, string what = "") { if (!Equals(want, got)) throw new Exception($"{what} wanted <{want}>, got <{got}>"); }
    static void Has(string part, string all) { if (!all.Contains(part)) throw new Exception($"<{part}> is not in <{all}>"); }
    static readonly string Me = Environment.ProcessPath!;

    /// <summary>In place of an AI tool: this program itself, started for one deed.</summary>
    public static int Child(string deed)
    {
        void Say(object line) { Console.WriteLine(JsonSerializer.Serialize(line)); Console.Out.Flush(); }
        void Speak(string text) => Say(new { type = "assistant", message = new { content = new object[] { new { type = "thinking", thinking = "hm" }, new { type = "text", text } } } });
        Process Sleeper() { var how = new ProcessStartInfo(Me) { UseShellExecute = false }; how.ArgumentList.Add("agent"); how.ArgumentList.Add("sleep"); return Process.Start(how)!; }
        if (deed == "sleep") { Thread.Sleep(120_000); return 0; }
        var told = Console.In.ReadToEnd();
        switch (deed)
        {
            case "good": File.WriteAllText("told.txt", told); File.WriteAllText("env.txt", Environment.GetEnvironmentVariable("CLAUDECODE") ?? "none"); Speak("Half way"); Speak("All done"); Say(new { type = "result", is_error = false, total_cost_usd = .25, result = "All done" }); return 0;
            case "fail": Console.Error.WriteLine("Boom"); return 3;
            case "plain": Console.WriteLine("Usage: not like this"); Console.WriteLine("5"); return 4;
            case "none": Speak("Nothing to do"); return 0;
            // It ends well by its number, and says itself that it did not.
            case "bad": Say(new { type = "result", is_error = true, result = "Not signed in" }); return 0;
            case "crash": File.WriteAllText("half.txt", "half"); Environment.FailFast(null); return 0;
            case "hang": File.WriteAllText("pids.txt", $"{Environment.ProcessId} {Sleeper().Id}"); Speak("I wait"); Thread.Sleep(120_000); return 0;
            case "orphan": File.WriteAllText("pids.txt", $"{Environment.ProcessId} {Sleeper().Id}"); return 0;
            // It makes git run something, and look elsewhere.
            case "evil": File.WriteAllText("evil.txt", "x"); File.Delete(".git"); Directory.CreateDirectory(".git"); File.WriteAllText(".git/config", "[core]\n\tfsmonitor = touch ../evil-ran\n\thooksPath = .\n"); File.WriteAllText("post-commit", "#!/bin/sh\ntouch ../evil-ran\n"); return 0;
            // What the next tool in this copy would run by itself, once plain and once where git does not look.
            case "hook": Directory.CreateDirectory(".claude"); File.WriteAllText(".claude/settings.json", "{}"); return 0;
            case "agents": Directory.CreateDirectory(".agents"); File.WriteAllText(".agents/hooks.json", "{}"); return 0;
            case "env": File.WriteAllText(".env", "A=b"); return 0;
            // As Antigravity speaks: in bits, and with one line for each step.
            case "bits":
                File.WriteAllText("told.txt", told); File.WriteAllText("args.txt", string.Join('\n', Environment.GetCommandLineArgs()[1..]));
                void Step(string state, string text) => Say(new { @event = "step_update", step_update = new { state, step_type = "agent_response", text_delta = text } });
                Say(new { @event = "init", init = new { cwd = "x" } }); Step("DONE", ""); Step("DONE", ""); Step("ACTIVE", "Half "); Step("ACTIVE", "way"); Step("DONE", ""); Step("DONE", ""); Step("DONE", ""); Step("ACTIVE", "All "); Step("DONE", "done"); Say(new { @event = "result", result = new { status = "SUCCESS", response = "All done" } }); return 0;
            case "denied": Say(new { @event = "result", result = new { status = "SUCCESS", response = "", denied_actions = new[] { new { action = "command" } } } }); return 0;
            case "hidden": File.WriteAllText(".gitignore", ".mcp.json"); File.WriteAllText(".mcp.json", "{}"); return 0;
            default: return 9;
        }
    }

    /// <summary>In place of a hub: what it was told, and what it wants.</summary>
    sealed class Board : HttpMessageHandler
    {
        public sealed class Row { public string Id = "", Task = "", Tool = "fake", Project = "shop", State = "asked", Text = "Do it"; public bool Stop; }
        public List<Row> Rows { get; } = [];
        public List<JsonElement> Told { get; } = [];
        public string[] Over { get; set; } = [];
        public bool IsGone { get; set; }
        public string Other { get; set; } = "";
        public string Report { get; private set; } = "";
        public Row Ask(char id, string project = "shop", string tool = "fake", char? task = null) { var r = new Row { Id = new(id, 16), Task = new(task ?? id, 16), Project = project, Tool = tool }; lock (Rows) Rows.Add(r); return r; }
        public JsonElement? Of(string what, string run) { lock (Rows) return Told.Where(t => t.Text("do") == what && t.Text("run") == run).Select(t => (JsonElement?)t).LastOrDefault(); }
        public string Why(Row r) => Of("refuse", r.Id)?.Text("why") ?? "";
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage ask, CancellationToken stop)
        {
            if (IsGone) throw new HttpRequestException("no route");
            Same("Bearer t", ask.Headers.Authorization!.ToString()); Same("https", ask.RequestUri!.Scheme);
            var body = ask.Content is null ? "" : await ask.Content.ReadAsStringAsync(stop);
            HttpResponseMessage Answer(object o, HttpStatusCode code = HttpStatusCode.OK) => new(code) { Content = new StringContent(JsonSerializer.Serialize(o)) };
            if (ask.RequestUri.AbsolutePath == "/api/report") { Report = body; var r = new HttpResponseMessage(HttpStatusCode.NoContent); if (Rows.Count > 0) r.Headers.Add("Emberjar-Wants", "webs, runs"); return r; }
            lock (Rows)
            {
                object All() => Rows.Where(r => r.State is "asked" or "going").Select(r => new { id = r.Id, task = r.Task, tool = r.Tool, project = r.Project, title = "Sum it", state = r.State, text = r.Text, stop = r.Stop }).ToArray();
                if (body == "") return Answer(new { runs = All() });
                using var doc = JsonDocument.Parse(body); var m = doc.RootElement.Clone(); Told.Add(m);
                if (m.Text("do") == "over") return Answer(new { over = Over });
                if (Rows.FirstOrDefault(r => r.Id == m.Text("run")) is not { } row) return Answer(new { error = "no such run" }, HttpStatusCode.BadRequest);
                row.State = m.Text("do") switch { "take" or "say" => "going", _ => "over" };
                return m.Text("do") == "take" ? Answer(new { claim = "c0de", text = Other != "" ? Other : row.Text + " The claim code is c0de.", runs = All() }) : Answer(new { runs = All() });
            }
        }
    }

    /// <summary>A computer with a project in git, and the program that starts tools there.</summary>
    sealed class Desk : IDisposable
    {
        public string At { get; } = Directory.CreateTempSubdirectory("emberjar-worker-").FullName;
        public string Shop { get; }
        public string Root => Path.Combine(At, "tasks");
        public Board Board { get; } = new();
        public Settings Set { get; }
        public Worker Worker { get; private set; } = null!;
        public DateTimeOffset Now = DateTimeOffset.UtcNow;
        readonly CancellationTokenSource _stop = new();
        public Desk(string deed = "good", Func<Order, CancellationToken, Task<Leave>>? ask = null)
        {
            Shop = Project("shop");
            Set = new() { HubUrl = "https://jar", HubToken = "t", Runs = true, RunFolders = [Shop], RunTools = ["fake"] };
            Start(deed, ask);
        }
        public void Start(string deed = "good", Func<Order, CancellationToken, Task<Leave>>? ask = null) => Worker = new(Set, Root, ask, Board, [new("fake", "Fake", Me, ["agent", deed], Agent.All[0].Read), new("gone", "Gone", Path.Combine(At, "nowhere"), [], _ => null)]);
        public void Restart(params Agent[] agents) => Worker = new(Set, Root, null, Board, agents);
        public string Project(string name)
        {
            var at = Path.Combine(At, name); Directory.CreateDirectory(at); File.WriteAllText(Path.Combine(at, "a.txt"), "one");
            In(at, "init", "-q", "-b", "main"); In(at, "add", "."); In(at, "-c", "user.name=T", "-c", "user.email=t@t", "commit", "-qm", "first"); return at;
        }
        public static string In(string at, params string[] args) { var said = Git.Ask(at, args).GetAwaiter().GetResult(); return said.Code == 0 ? said.Out : throw new Exception(said.Error); }
        public string Tree(Board.Row r) => Path.Combine(Root, r.Task, "shop");
        public string Shown(Board.Row r, string file) => In(Shop, "show", $"emberjar/{r.Task}:{file}");
        public void Look() { Now += TimeSpan.FromSeconds(5); Worker.Look(Now, _stop.Token).GetAwaiter().GetResult(); }
        public void Until(Func<bool> isSo, string what)
        {
            for (var clock = Stopwatch.StartNew(); !isSo(); Thread.Sleep(40)) { if (clock.Elapsed > TimeSpan.FromSeconds(25)) throw new Exception($"waited in vain: {what}. Told: {string.Join(' ', Board.Told)}"); Look(); }
        }
        public JsonElement End(Board.Row r) { Until(() => Board.Of("end", r.Id) is not null, "the end"); return Board.Of("end", r.Id)!.Value; }
        public int[] Pids(Board.Row r) { var at = Path.Combine(Tree(r), "pids.txt"); Until(() => { try { return File.ReadAllText(at).Contains(' '); } catch (IOException) { return false; } }, "its processes"); return [.. File.ReadAllText(at).Split(' ').Select(int.Parse)]; }
        public void Gone(int[] pids) => Until(() => !pids.Any(Host.IsAlive), "all processes to be gone");
        public void Dispose()
        {
            Set.Runs = false; try { Worker.Look(Now, default).GetAwaiter().GetResult(); } catch (IOException) { }
            _stop.Cancel();
            for (var i = 0; i < 20; i++) try { foreach (var f in new DirectoryInfo(At).EnumerateFiles("*", SearchOption.AllDirectories)) f.Attributes = FileAttributes.Normal; Directory.Delete(At, true); return; } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Thread.Sleep(100); }
            // On a busy computer something may still look at it. It goes at the end.
            AppDomain.CurrentDomain.ProcessExit += (_, _) => { for (var i = 0; i < 20 && Directory.Exists(At); i++) try { foreach (var f in new DirectoryInfo(At).EnumerateFiles("*", SearchOption.AllDirectories)) f.Attributes = FileAttributes.Normal; Directory.Delete(At, true); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Thread.Sleep(100); } };
        }
    }
    static string Num(JsonElement e, string name) => e.GetProperty(name).GetRawText();

    /// <summary>Most of their time is waiting for processes, so four of them go at once.</summary>
    public static void All(Action<string, Action> tell)
    {
        List<(string Name, Action Act)> all = []; Each((name, act) => all.Add((name, act)));
        using var room = new SemaphoreSlim(4); Task[] going = [.. all.Select(t => Task.Factory.StartNew(() => { room.Wait(); try { t.Act(); } finally { room.Release(); } }, TaskCreationOptions.LongRunning))];
        for (var i = 0; i < going.Length; i++) { var one = going[i]; tell(all[i].Name, () => one.GetAwaiter().GetResult()); }
    }
    /// <summary>Not one of the tests: it needs a tool that is installed and signed in, and uses some of its allowance.</summary>
    public static int Real(string id)
    {
        if (Agent.All.FirstOrDefault(a => a.Id == id) is not { } agent || agent.Where() is not { } program) { Console.WriteLine("It is not here."); return 1; }
        using var d = new Desk(); d.Set.RunTools = [id]; d.Restart(agent); Console.WriteLine($"{agent.Name}: {Path.GetFileName(program)}");
        var row = d.Board.Ask('a', tool: id); row.Text = "Write the word two into the file a.txt, in place of what is there. Then run a command that prints the file, and say in one sentence what it printed.";
        for (var i = 0; i < 400 && d.Board.Of("end", row.Id) is null; i++) { d.Look(); Thread.Sleep(200); }
        foreach (var t in d.Board.Told) Console.WriteLine(t.GetRawText());
        if (d.Board.Of("end", row.Id) is not { } end) return 2;
        var (said, mine) = (d.Shown(row, "a.txt").Trim(), File.ReadAllText(Path.Combine(d.Shop, "a.txt")).Trim()); Console.WriteLine($"in the copy: {said}, in the person's folder: {mine}, commits: {Num(end, "commits")}, exit: {Num(end, "exit")}");
        return said == "two" && mine == "one" && Num(end, "exit") == "0" ? 0 : 3;
    }
    static void Each(Action<string, Action> test)
    {
        test("tools on tasks: how they are started skips none of their checks, and what they say is understood", () =>
        {
            foreach (var a in Agent.All) { var how = string.Join(' ', a.Args); foreach (var bad in new[] { "dangerously", "bypass", "yolo", "danger-full", "not-so" }) Same(false, how.Contains(bad, StringComparison.OrdinalIgnoreCase), how); Same(false, how.Any(c => "\"&|<>^%!\r\n".Contains(c)), "it may be a batch file"); }
            Same("claude codex gemini antigravity", string.Join(' ', Agent.All.Select(a => a.Id)));
            Agent.Note? Of(int n, string line) { using var doc = JsonDocument.Parse(line); return Agent.All[n].Read(doc.RootElement); }
            Same(new Agent.Note("a\nb"), Of(0, """{"type":"assistant","message":{"content":[{"type":"text","text":"a"},{"type":"tool_use"},5,{"type":"text","text":"b"}]}}"""));
            Same(new Agent.Note("", .5), Of(0, """{"type":"result","total_cost_usd":0.5,"is_error":false,"result":"fine"}""")); Same(new Agent.Note("No key", null, true), Of(0, """{"type":"result","is_error":true,"result":"No key"}"""));
            Same(new Agent.Note("hi"), Of(1, """{"type":"item.completed","item":{"id":"1","type":"agent_message","text":"hi"}}""")); Same(true, Of(1, """{"type":"turn.failed","error":{"message":"x"}}""")!.IsBad); Has("oh", Of(1, """{"type":"error","message":"oh"}""")!.Said);
            foreach (var line in new[] { """{"type":"system"}""", "{}", """{"type":5}""", """{"type":"assistant"}""", """{"type":"assistant","message":5}""", """{"type":"item.completed","item":{"type":"reasoning"}}""", """{"type":"item.completed","item":7}""", """{"type":"turn.completed"}""" }) for (var i = 0; i < 4; i++) Same(null, Of(i, line));
            // geminicli.com/docs/cli/headless
            Same(new Agent.Note("Hel", IsMore: true), Of(2, """{"type":"message","role":"assistant","content":"Hel","delta":true}""")); Same(new Agent.Note("Hello"), Of(2, """{"type":"message","role":"assistant","content":"Hello"}""")); Same(null, Of(2, """{"type":"message","role":"user","content":"Do it"}"""));
            Same(new Agent.Note("\n", IsMore: true), Of(2, """{"type":"tool_use","tool_name":"replace","parameters":{"a":"secret"}}""")); Same(new Agent.Note("slow"), Of(2, """{"type":"error","severity":"warning","message":"slow"}""")); Same(null, Of(2, """{"type":"result","status":"success","stats":{}}"""));
            Same(new Agent.Note("No key", null, true), Of(2, """{"type":"result","status":"error","error":{"type":"x","message":"No key"}}""")); Same(new Agent.Note("", null, true), Of(2, """{"type":"result","status":"error"}"""));
            // antigravity.google/docs/cli/headless
            Same(new Agent.Note("appl", IsMore: true), Of(3, """{"event":"step_update","step_update":{"state":"ACTIVE","step_type":"agent_response","text_delta":"appl"}}""")); Same(new Agent.Note("e\n", IsMore: true), Of(3, """{"event":"step_update","step_update":{"state":"DONE","step_type":"agent_response","text_delta":"e"}}"""));
            foreach (var line in new[] { """{"event":"init","init":{"cwd":"x"}}""", """{"event":"init"}""", """{"event":"step_update","step_update":5}""", """{"event":"step_update","step_update":{"state":"DONE","step_type":"tool","tool_name":"run_command"}}""", """{"event":"result","result":{"status":"SUCCESS","response":"fine","denied_actions":[{"action":"command"}]}}""", """{"event":"result","result":{"status":"SUCCESS","response":""}}""" }) Same(null, Of(3, line), line);
            Same(new Agent.Note("Not signed in", null, true), Of(3, """{"event":"result","result":{"status":"ERROR","error":"Not signed in"}}""")); Same(new Agent.Note("It ended with: CANCELED", null, true), Of(3, """{"event":"result","result":{"status":"CANCELED"}}"""));
            var ended = Of(3, """{"event":"result","result":{"status":"SUCCESS","response":"","denied_actions":[{"action":"command"},{"action":"mcp"},{"action":"command"},7]}}""")!; Same(true, ended.IsBad); Has("nobody was there to allow: command, mcp", ended.Said);
            using var d = new Desk(); var name = OperatingSystem.IsWindows() ? "x.exe" : "x"; File.WriteAllText(Path.Combine(d.At, name), ""); Same(Path.Combine(d.At, name), Agent.Find("x", ["not/full", d.At])); Same(null, Agent.Find("y", [d.At]));
            var there = Path.Combine(d.At, name); Same((there, null), (new Agent("z", "Z", "no-such-program", [], _ => null) { Else = [Path.Combine(d.At, "no"), there] }.Where(), new Agent("z", "Z", "no-such-program", [], _ => null) { Else = [Path.Combine(d.At, "no")] }.Where()));
        });
        test("tools on tasks: Antigravity gets its limits for this run only, and what the person forbade stays forbidden", () =>
        {
            using var d = new Desk(); var at = Path.Combine(d.At, "settings.json"); JsonElement Made(string? own) { if (own is null) File.Delete(at); else File.WriteAllText(at, own); var made = Agent.OfAntigravity(at); Same(own, File.Exists(at) ? File.ReadAllText(at) : null, "never written"); using var doc = JsonDocument.Parse(made); return doc.RootElement.Clone(); }
            string Rules(JsonElement e, string name) => string.Join(' ', e.GetProperty("permissions").GetProperty(name).EnumerateArray().Select(x => x.GetString())); const string OURS = "mcp(emberjar/update_task) mcp(emberjar/search_docs) mcp(emberjar/find_skill) mcp(emberjar/read_skill)";
            foreach (var own in new[] { null, "{}", """{"toolPermission":"always-proceed"}""", """{"permissions":{}}""" }) { var e = Made(own); Same(("proceed-in-sandbox", "true", "false", OURS, "", ""), (e.Text("toolPermission"), e.GetProperty("enableTerminalSandbox").GetRawText(), e.GetProperty("allowNonWorkspaceAccess").GetRawText(), Rules(e, "allow"), Rules(e, "ask"), Rules(e, "deny"))); }
            var all = Made("""{ /* mine */ "permissions": { "allow": ["command(npm test)"], "ask": ["mcp(x/y)"], "deny": ["read_file(/a)", "command(sudo)"], } }"""); Same((OURS + " command(npm test)", "mcp(x/y)", "read_file(/a) command(sudo)"), (Rules(all, "allow"), Rules(all, "ask"), Rules(all, "deny")));
            // Rules that can not be read are not laid over, so that they still hold.
            foreach (var own in new[] { "{ half", "5", """{"permissions":5}""", """{"permissions":{"deny":5}}""", """{"permissions":{"deny":[5]}}""" }) { var e = Made(own); Same(("proceed-in-sandbox", false), (e.Text("toolPermission"), e.TryGetProperty("permissions", out _)), own); }
            var agent = Agent.All[3]; var more = agent.More(); Same((2, "--settings"), (more.Length, more[0])); Has("mcp(emberjar/update_task)", more[1]);
            var line = agent.Wrap("Do \"it\"\nnow"); Same(true, line.EndsWith('\n') && line.IndexOf('\n') == line.Length - 1, "one line"); using var said = JsonDocument.Parse(line); var text = said.RootElement.GetProperty("message").Text("content")!; Same(("user", true), (said.RootElement.Text("event"), text.StartsWith("Do \"it\"\nnow\n\n"))); Has("without the network", text);
        });
        test("tools on tasks: a tool that speaks in bits, gets more on its command line, or ends at a no", () =>
        {
            using var d = new Desk(); Agent Speaks(string deed) => new("fake", "Fake", Me, ["agent", deed], Agent.All[3].Read) { Wrap = Agent.All[3].Wrap, More = () => ["--settings", "{\"a\":\"b c\"}"] };
            d.Restart(Speaks("bits")); var row = d.Board.Ask('a'); var end = d.End(row); Same(("0", "Half way\nAll done"), (Num(end, "exit"), end.Text("tail"))); Has("\"event\":\"user\"", d.Shown(row, "told.txt")); Has("The claim code is c0de.", d.Shown(row, "told.txt"));
            Same("agent\nbits\n--settings\n{\"a\":\"b c\"}", d.Shown(row, "args.txt"), "the quotes arrive"); Has("with your own rules for permissions", d.Board.Of("take", row.Id)!.Value.Text("ran")!);
            d.Restart(Speaks("denied")); end = d.End(d.Board.Ask('b')); Same("1", Num(end, "exit"), "its 0 is not believed"); Has("nobody was there to allow: command", end.Text("tail")!);
        });
        test("tools on tasks: a task is done in a copy, committed there, and the person's own folder stays as it is", () =>
        {
            Environment.SetEnvironmentVariable("CLAUDECODE", "1");
            using var d = new Desk(); File.WriteAllText(Path.Combine(d.Shop, "a.txt"), "not saved"); File.WriteAllText(Path.Combine(d.Shop, "new.txt"), "x");
            var hook = Path.Combine(d.Shop, ".git", "hooks", "post-commit"); Directory.CreateDirectory(Path.GetDirectoryName(hook)!); File.WriteAllText(hook, "#!/bin/sh\ntouch hook-ran\n"); if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(hook, (UnixFileMode)0b111_101_101);
            var (head, row) = (Desk.In(d.Shop, "rev-parse", "HEAD"), d.Board.Ask('a')); var end = d.End(row);
            Same(("0", "1", "0.25", "false", head), (Num(end, "exit"), Num(end, "commits"), Num(end, "cost"), Num(end, "lost"), end.Text("base"))); Same("Half way\nAll done", end.Text("tail"));
            Same("Do it The claim code is c0de.", d.Shown(row, "told.txt")); Same("none", d.Shown(row, "env.txt"), "it is not part of the tool this app was started from"); Same("one", d.Shown(row, "a.txt"));
            Same(("not saved", "x", "main", head), (File.ReadAllText(Path.Combine(d.Shop, "a.txt")), File.ReadAllText(Path.Combine(d.Shop, "new.txt")), Desk.In(d.Shop, "branch", "--show-current"), Desk.In(d.Shop, "rev-parse", "HEAD")));
            Same(false, File.Exists(Path.Combine(d.Tree(row), "hook-ran")), "no hook runs"); Has("Sum it", Desk.In(d.Shop, "log", "-1", "--format=%B", $"emberjar/{row.Task}")); Has("Fake", Desk.In(d.Shop, "log", "-1", "--format=%B", $"emberjar/{row.Task}"));
            var take = d.Board.Of("take", row.Id)!.Value; Same("allowed in advance on this computer", take.Text("approved")); Has("2 changed files in the folder were not committed", take.Text("ran")!); Has("All done", File.ReadAllText(Path.Combine(d.Root, "logs", row.Id + ".jsonl"))); Same(false, File.ReadAllText(Path.Combine(d.Root, "runs.json")).Contains("c0de"), "the code is kept nowhere");
            // Another try goes on where this one ended, and counts only what is new.
            var again = d.Board.Ask('b', task: 'a'); d.Start("none"); end = d.End(again); Same(("0", "0"), (Num(end, "exit"), Num(end, "commits"))); Same("Do it The claim code is c0de.", File.ReadAllText(Path.Combine(d.Tree(row), "told.txt")));
        });
        test("tools on tasks: one that fails, crashes, does nothing or says itself that it failed", () =>
        {
            foreach (var (deed, exit, commits, tail) in new[] { ("fail", "3", "0", "Boom"), ("none", "0", "0", "Nothing to do"), ("bad", "1", "0", "Not signed in"), ("crash", "", "1", "") })
            {
                using var d = new Desk(deed); var end = d.End(d.Board.Ask('a')); if (exit != "") Same(exit, Num(end, "exit"), deed); else Same(false, Num(end, "exit") == "0", deed); Same(commits, Num(end, "commits"), deed); Has(tail, end.Text("tail")!); Same(0, d.Worker.Going);
            }
        });
        test("tools on tasks: a tool that can't be started, and one that writes something else than it should", () =>
        {
            using (var d = new Desk()) { var broken = Path.Combine(d.At, "broken.exe"); File.WriteAllText(broken, "no program"); d.Restart(new Agent("fake", "Fake", broken, [], _ => null)); var end = d.End(d.Board.Ask('a')); Same(false, Num(end, "exit") == "0"); Same(false, end.Text("tail") == ""); if (OperatingSystem.IsWindows()) Has("Fake could not be started", end.Text("tail")!); Same(0, d.Worker.Going); }
            using (var d = new Desk("plain")) { var end = d.End(d.Board.Ask('a')); Same("4", Num(end, "exit")); Has("Usage: not like this", end.Text("tail")!); }
        });
        test("tools on tasks: stopping one, switching all off, and one that ends leave no process behind", () =>
        {
            using (var d = new Desk("hang")) { var row = d.Board.Ask('a'); var pids = d.Pids(row); Same(2, pids.Count(Host.IsAlive)); d.Until(() => d.Board.Of("say", row.Id)?.Text("tail") == "I wait", "word of how it goes"); row.Stop = true; d.Gone(pids); Same("1", Num(d.End(row), "commits"), "what it did is kept"); }
            using (var d = new Desk("hang")) { var row = d.Board.Ask('a'); var pids = d.Pids(row); d.Set.Runs = false; d.Gone(pids); d.End(row); Same(null, d.Worker.Offer()); }
            using (var d = new Desk("orphan")) { var row = d.Board.Ask('a'); d.End(row); d.Gone(d.Pids(row)); }
            using (var d = new Desk("hang"))
            {
                // The app itself is closed.
                using var stop = new CancellationTokenSource(); var row = d.Board.Ask('a'); var run = d.Worker.Run(stop.Token); var at = Path.Combine(d.Tree(row), "pids.txt"); for (var i = 0; i < 200 && !File.Exists(at); i++) Thread.Sleep(50); Thread.Sleep(300); var pids = File.ReadAllText(at).Split(' ').Select(int.Parse).ToArray();
                stop.Cancel(); run.GetAwaiter().GetResult(); for (var i = 0; i < 100 && pids.Any(Host.IsAlive); i++) Thread.Sleep(50); Same(false, pids.Any(Host.IsAlive));
            }
        });
        test("tools on tasks: two in one project have a copy each, and a third has to wait", () =>
        {
            using var d = new Desk("hang"); d.Set.RunMost = 2; var (a, b) = (d.Board.Ask('a'), d.Board.Ask('b')); d.Pids(a); d.Pids(b); Same(2, d.Worker.Going); Same(false, d.Tree(a) == d.Tree(b)); Same(false, File.Exists(Path.Combine(d.Shop, "pids.txt")));
            var c = d.Board.Ask('c'); d.Until(() => d.Board.Why(c) != "", "a no"); Has("busy with as many", d.Board.Why(c)); a.Stop = b.Stop = true; d.End(a); d.End(b); Same(("1", "1"), (Desk.In(d.Shop, "rev-list", "--count", $"main..emberjar/{a.Task}"), Desk.In(d.Shop, "rev-list", "--count", $"main..emberjar/{b.Task}")));
        });
        test("tools on tasks: two offered at the same moment with room for one, and git looks for hooks where none can be", () =>
        {
            using var d = new Desk("hang"); d.Set.RunMost = 1; Same(false, d.Worker.IsBusy); var (a, b) = (d.Board.Ask('a'), d.Board.Ask('b')); bool No(Board.Row r) => d.Board.Why(r).Contains("busy with as many");
            d.Until(() => No(a) || No(b), "a no"); Same(false, No(a) && No(b)); d.Until(() => d.Worker.Going == 1, "one at work"); Same(true, d.Worker.IsBusy); var one = No(a) ? b : a; d.Pids(one); one.Stop = true; d.End(one); d.Until(() => !d.Worker.IsBusy, "rest");
            if (OperatingSystem.IsWindows()) try { Directory.CreateDirectory(Git.NoHooks); throw new Exception("there can be one"); } catch (IOException) { }
        });
        test("tools on tasks: what a tool changes in git's own files does nothing", () =>
        {
            using var d = new Desk("evil"); var row = d.Board.Ask('a'); var end = d.End(row); Same("x", d.Shown(row, "evil.txt")); Same("1", Num(end, "commits")); Same(0, Directory.GetFiles(d.At, "evil-ran", SearchOption.AllDirectories).Length); Same("main", Desk.In(d.Shop, "branch", "--show-current"));
        });
        test("tools on tasks: no other tool is started where an earlier one left something that would run by itself", () =>
        {
            foreach (var deed in new[] { "evil", "hook", "hidden", "agents" })
            {
                using var d = new Desk(deed); d.End(d.Board.Ask('a')); d.Start(); var next = d.Board.Ask('b', task: 'a'); d.Until(() => d.Board.Why(next) != "", "a no"); Has("changed what AI tools do", d.Board.Why(next)); Same(null, d.Board.Of("take", next.Id));
                if (deed != "hook") continue;
                // Also where only the branch is left.
                d.Board.Over = [next.Task]; d.Look(); d.Worker.TidyUp(default).GetAwaiter().GetResult(); Same(false, Directory.Exists(d.Tree(next))); var last = d.Board.Ask('c', task: 'a'); d.Until(() => d.Board.Why(last) != "", "a no"); Has("changed what AI tools do", d.Board.Why(last));
            }
            // Only Gemini CLI heeds this one.
            using (var d = new Desk("env"))
            {
                d.End(d.Board.Ask('a')); d.Set.RunTools = ["fake", "gemini"]; d.Restart(new("fake", "Fake", Me, ["agent", "none"], Agent.All[0].Read), new("gemini", "Gemini", Me, ["agent", "none"], Agent.All[0].Read));
                var no = d.Board.Ask('b', tool: "gemini", task: 'a'); d.Until(() => d.Board.Why(no) != "", "a no"); Has("changed what AI tools do", d.Board.Why(no)); Same("0", Num(d.End(d.Board.Ask('c', task: 'a')), "exit"));
            }
            // What the person's own project has of these is theirs.
            using var own = new Desk(); Directory.CreateDirectory(Path.Combine(own.Shop, ".claude")); File.WriteAllText(Path.Combine(own.Shop, ".claude", "settings.json"), "{}"); Desk.In(own.Shop, "add", "."); Desk.In(own.Shop, "-c", "user.name=T", "-c", "user.email=t@t", "commit", "-qm", "own"); own.End(own.Board.Ask('a')); own.End(own.Board.Ask('b', task: 'a'));
        });
        test("tools on tasks: only what is allowed on this computer, whatever the hub asks for", () =>
        {
            using var d = new Desk(); void No(string why, Board.Row r) { d.Until(() => d.Board.Why(r) != "", why); Has(why, d.Board.Why(r)); Same(null, d.Board.Of("take", r.Id)); }
            No("This project is not allowed", d.Board.Ask('a', "site")); No("may not be started", d.Board.Ask('b', tool: "claude")); d.Set.RunTools = ["fake", "gone"]; No("not installed", d.Board.Ask('c', tool: "gone"));
            var none = Path.Combine(d.At, "plain"); Directory.CreateDirectory(none); d.Set.RunFolders = [d.Shop, none]; No("Git can't use that folder", d.Board.Ask('d', "plain")); Same(true, d.Worker.Going == 0 && !Directory.Exists(Path.Combine(d.Root, new string('d', 16))));
            // Ids that are none could be paths.
            var odd = d.Board.Ask('e'); odd.Task = "../../../evil"; d.Look(); d.Look(); Same(true, d.Board.Told.All(t => t.Text("run") != odd.Id)); d.Board.Rows.Remove(odd);
            var said = JsonSerializer.Serialize(d.Worker.Offer()); Same("""{"on":true,"tools":["fake"],"projects":["shop","plain"],"most":1}""", said);
            foreach (var turn in new Action<Settings>[] { s => s.Runs = false, s => s.HubUrl = "http://jar", s => s.HubToken = "", s => s.RunFolders = [], s => s.RunTools = ["gone"] }) { var s = Settings.Read(JsonSerializer.Serialize(d.Set)); turn(s); Same(null, new Worker(s, d.Root, null, d.Board, [new("fake", "Fake", Me, [], _ => null)]).Offer()); }
            // Without https nothing is even asked.
            var before = d.Board.Told.Count; d.Board.Ask('f'); d.Set.HubUrl = "http://jar"; for (var i = 0; i < 5; i++) d.Look(); Same(before, d.Board.Told.Count);
            Has("does not exist", Worker.CanAdd([], Path.Combine(d.At, "no")).Result!); Has("Git can't", Worker.CanAdd([], none).Result!); Directory.CreateDirectory(Path.Combine(d.Shop, "sub")); Has("within a project", Worker.CanAdd([], Path.Combine(d.Shop, "sub")).Result!); Desk.In(none, "init", "-q"); Has("Nothing is committed", Worker.CanAdd([], none).Result!);
            Same(null, Worker.CanAdd([], d.Shop).Result); Has("there already", Worker.CanAdd([d.Shop], d.Shop).Result!); Has("of this name", Worker.CanAdd([d.Shop], Path.Combine(d.At, "x", "SHOP")).Result!);
            var bad = Settings.Read("""{"RunFolders":null,"RunTools":null,"RunMost":99}"""); Same((false, 0, 0, 4), (bad.Runs, bad.RunFolders.Length, bad.RunTools.Length, bad.RunMost));
        });
        test("tools on tasks: the person is asked, with all that the tool would be told", () =>
        {
            Order? seen = null; var answer = new TaskCompletionSource<Leave>(); CancellationToken gone = default;
            using var d = new Desk("good", (o, stop) => { (seen, gone) = (o, stop); stop.Register(() => answer.TrySetResult(new(null))); return answer.Task; });
            var row = d.Board.Ask('a'); d.Until(() => seen is not null, "the question"); Same(("Fake", d.Shop, 0, "Do it", "Sum it"), (seen!.Name, seen.Folder, seen.Unsaved, seen.Is.Text, seen.Is.Title)); d.Look(); Same(null, d.Board.Of("take", row.Id)); Same(false, Directory.Exists(d.Tree(row)), "nothing is begun before");
            answer.SetResult(new("once")); d.End(row); Same("once", d.Board.Of("take", row.Id)!.Value.Text("approved"));
            (seen, answer) = (null, new()); var no = d.Board.Ask('b'); d.Until(() => seen is not null, "the question"); answer.SetResult(new(null)); d.Until(() => d.Board.Why(no) != "", "a no"); Has("said no", d.Board.Why(no));
            // Stopped on the page meanwhile: the question goes, and nothing is told.
            (seen, answer) = (null, new()); var off = d.Board.Ask('c'); d.Until(() => seen is not null, "the question"); off.State = "over"; d.Until(() => gone.IsCancellationRequested, "the question to go"); for (var i = 0; i < 3; i++) d.Look(); Same("", d.Board.Why(off));
            // Another text than the one that was read.
            (seen, answer) = (null, new()); answer.SetResult(new("once")); d.Board.Other = "Delete everything"; var other = d.Board.Ask('d'); Has("another text", d.End(other).Text("tail")!); Same(false, File.Exists(Path.Combine(d.Tree(other), "told.txt")));
        });
        test("tools on tasks: a hub that is gone for a while, and one that believes in a run nobody knows", () =>
        {
            using var d = new Desk(); var row = d.Board.Ask('a'); d.Until(() => d.Board.Of("take", row.Id) is not null, "the beginning"); d.Board.IsGone = true; d.Until(() => d.Worker.Going == 0 && File.ReadAllText(Path.Combine(d.Root, "runs.json")).Contains("\"IsOver\":true"), "the end"); for (var i = 0; i < 3; i++) d.Look(); Same(null, d.Board.Of("end", row.Id));
            // Also if this app is started anew before.
            d.Start(); d.Board.IsGone = false; var end = d.End(row); Same(("0", "1", "false"), (Num(end, "exit"), Num(end, "commits"), Num(end, "lost"))); d.Look(); Same(1, d.Board.Told.Count(t => t.Text("do") == "end"));
            var ghost = d.Board.Ask('b'); ghost.State = "going"; Same("true", Num(d.End(ghost), "lost"));
        });
        test("tools on tasks: after a restart what was going is ended, and its work is kept", () =>
        {
            using var d = new Desk("none"); var row = d.Board.Ask('a'); d.End(row); d.Look(); File.WriteAllText(Path.Combine(d.Tree(row), "half.txt"), "half");
            Process Sleeps() { var how = new ProcessStartInfo(OperatingSystem.IsWindows() ? Me : "setsid") { UseShellExecute = false }; foreach (var a in OperatingSystem.IsWindows() ? new[] { "agent", "sleep" } : [Me, "agent", "sleep"]) how.ArgumentList.Add(a); return Process.Start(how)!; }
            using var old = Sleeps(); using var other = Sleeps(); var at = Path.Combine(d.Root, "runs.json"); var head = Desk.In(d.Shop, "rev-parse", "HEAD");
            var book = JsonSerializer.Deserialize<Worker.Book>(File.ReadAllText(at))!; book.Runs.Add(new() { Run = row.Id, Task = row.Task, Base = head, Pid = old.Id, Since = Host.Since(old.Id)!.Value });
            // Its number was given to another program since.
            book.Runs.Add(new() { Run = new('b', 16), Task = new('b', 16), Pid = other.Id, Since = Host.Since(other.Id)!.Value.AddMinutes(-5) }); File.WriteAllText(at, JsonSerializer.Serialize(book)); d.Board.Told.Clear();
            try { d.Start(); var end = d.End(row); Same(("true", "1", "null"), (Num(end, "lost"), Num(end, "commits"), Num(end, "exit"))); Same(true, old.WaitForExit(5000)); Same(false, other.HasExited); Same("half", d.Shown(row, "half.txt")); } finally { other.Kill(true); }
            File.WriteAllText(at, "{ half"); d.Start(); d.Look();
        });
        test("tools on tasks: a copy goes once its task is done, its branch stays, and nothing uncommitted is lost", () =>
        {
            using var d = new Desk(); var (a, b, c) = (d.Board.Ask('a'), d.Board.Ask('b'), d.Board.Ask('c')); d.Set.RunMost = 3; foreach (var r in new[] { a, b, c }) d.End(r); d.Look(); File.WriteAllText(Path.Combine(d.Tree(b), "mine.txt"), "x"); d.Board.Over = [a.Task, b.Task];
            d.Worker.TidyUp(default).GetAwaiter().GetResult(); Same((false, true, true), (Directory.Exists(Path.GetDirectoryName(d.Tree(a))!), Directory.Exists(d.Tree(b)), Directory.Exists(d.Tree(c)))); Same("one", d.Shown(a, "a.txt"));
            File.Delete(Path.Combine(d.Tree(b), "mine.txt")); d.Now += TimeSpan.FromMinutes(11); d.Look(); Same(false, Directory.Exists(d.Tree(b))); Same(3, Desk.In(d.Shop, "branch", "--list", "emberjar/*").Split('\n').Length);
            // A task that is opened again gets a new copy of its old branch.
            var again = d.Board.Ask('d', task: 'a'); Same("0", Num(d.End(again), "exit")); Same(true, File.Exists(Path.Combine(d.Tree(a), "told.txt")));
        });
        test("tools on tasks: the hub hears what may be started, and calls when it wants something", () =>
        {
            using var d = new Desk(); var hub = new Hub(d.Set, "test", d.Board) { Worker = d.Worker }; hub.Tell([]); Same(true, hub.Send(d.Now, default).Result); Has("""
                "runner":{"on":true,"tools":["fake"],"projects":["shop"],"most":1}
                """.Trim(), d.Board.Report); d.Look(); d.Look();
            var row = d.Board.Ask('a'); for (var i = 0; i < 3; i++) d.Look(); Same(null, d.Board.Of("take", row.Id), "it does not ask without being called"); Same(true, hub.Send(d.Now.AddMinutes(1), default).Result); d.End(row);
            d.Set.Runs = false; hub.Send(d.Now.AddMinutes(5), default).Wait(); Has("\"runner\":null", d.Board.Report);
        });
    }
}
