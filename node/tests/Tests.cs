// dotnet run --project node/tests     The provider code has its own tests in Claude-Live-Status; these are for what is added here.
using System.Net;
using System.Text.Json;
using LiveStatus;

if (args is ["agent", var deed, ..]) return WorkerTests.Child(deed);
// Never the settings of the person at this computer, nor the files of their AI tools: a trial leaves both alone.
var scratch = Directory.CreateTempSubdirectory("emberjar-node-tests-").FullName;
Environment.SetEnvironmentVariable("LIVE_STATUS_SETTINGS", Path.Combine(scratch, "settings.json"));
if (Settings.IsOwn || !Settings.Path.StartsWith(scratch)) throw new Exception("these tests would touch real settings");

int passed = 0, failed = 0;
void Same<T>(T want, T got, string what = "") { if (!Equals(want, got)) throw new Exception($"{what} wanted <{want}>, got <{got}>"); }
void Test(string name, Action act)
{
    try { act(); passed++; Console.WriteLine($"ok    {name}"); }
    catch (Exception e) { failed++; Console.WriteLine($"FAIL  {name}\n      {e.Message}"); }
}
var said = new List<string>();
var saves = 0;
IReadOnlyList<Provider> one = [new("claude", "Claude", () => true, now => new(true, [new("Terminal", "claude-opus-5-6", Turn.Running, now) { Folder = "Shop" }]))];
int Run(Settings s, FakeWeb? web, int ms, params string[] args)
{
    said.Clear();
    using var stop = new CancellationTokenSource(ms);
    return Node.Start(args, s, one, said.Add, () => saves++, stop.Token, web).GetAwaiter().GetResult();
}

Test("not paired: it says how, and does not go on", () =>
{
    Same(3, Run(new(), null, 5000));
    Same(true, said[0].Contains("Add a computer"));
});
Test("pairing keeps the key, and a wrong code changes nothing", () =>
{
    var s = new Settings();
    Same(1, Run(s, new() { Code = HttpStatusCode.Forbidden }, 5000, "--pair", "jar", "x"));
    Same(("", 0), (s.HubToken, saves));
    Same(0, Run(s, new() { Answer = "{\"token\":\"t\"}" }, 5000, "--pair", "jar:8420", "x"));
    Same(("t", 1, "Paired with http://jar:8420"), (s.HubToken, saves, said[0]));
});
Test("paired: it sends what the tools do until it is stopped, also after an update", () =>
{
    foreach (var args in new string[][] { [], [Updater.Argument] })
    {
        var web = new FakeWeb();
        Same(0, Run(new() { HubUrl = "http://jar", HubToken = "t" }, web, 1500, args));
        using var doc = JsonDocument.Parse(web.Bodies[0]);
        var tool = doc.RootElement.GetProperty("tools")[0];
        Same(("claude", "working"), (tool.GetProperty("id").GetString(), tool.GetProperty("state").GetString()));
    }
});
Test("a tool that is switched off is not looked at", () =>
{
    Same(0, Run(new() { OffTools = ["claude"] }, null, 5000, "once"));
    Same(true, said[0].EndsWith("\"tools\":[]}"));
});
Test("docs for each prompt: on and off by a word, and only where this computer is paired", () =>
{
    var home = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N")); Directory.CreateDirectory(home);
    try
    {
        DocsHook.Place[] places = [new("Codex", Path.Combine(home, "hooks.json"), "UserPromptSubmit", 10, () => true)];
        int Docs(string word, Settings s, params DocsHook.Place[] at) { said.Clear(); return Node.Start(["docs", word], s, one, said.Add, () => { }, default, null, at).GetAwaiter().GetResult(); }
        var paired = new Settings { HubUrl = "http://jar", HubToken = "t" };
        Same((3, false), (Docs("on", new(), places), File.Exists(places[0].Path)));
        Same((0, true), (Docs("on", paired, places), said[0].Contains("in: Codex. In Codex, type /hooks")));
        Same(1, DocsHook.On(places).Length);
        Same((0, "Docs are not looked up for prompts any more."), (Docs("off", new(), places), said[0]));
        Same(0, DocsHook.On(places).Length);
        Same((0, true), (Docs("on", paired, places[0] with { IsThere = () => false }), said[0].StartsWith("Neither")));
        File.WriteAllText(places[0].Path, "no");
        Same((1, true), (Docs("on", paired, places), said[0].Contains("nothing was changed")));
        Same(2, Docs("what", paired, places));
    }
    finally { Directory.Delete(home, true); }
});
Test("AI tools: connected and taken out again by a word, and only where this computer is paired", () =>
{
    var home = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N")); Directory.CreateDirectory(home);
    try
    {
        var file = Path.Combine(home, "mcp.json"); var key = $"ej_{new string('a', 12)}_{new string('b', 32)}";
        ToolSetup.Place[] places = [ToolSetup.Places().Single(p => p.Id == "cursor") with { Path = file, IsThere = () => true }];
        int Go(string word, Settings s) { said.Clear(); return Node.Start(["tools", word], s, one, said.Add, () => { }, default, new FakeWeb { Answer = $"{{\"key\":\"{key}\"}}" }, null, places, []).GetAwaiter().GetResult(); }
        var paired = new Settings { HubUrl = "http://jar", HubToken = "t" };
        Same((3, false), (Go("on", new()), File.Exists(file)));
        Same((0, "Cursor: connected."), (Go("on", paired), said[0])); Same(("http://jar/mcp", key), ToolSetup.Told(places[0]));
        Same((0, "Cursor: disconnected."), (Go("off", paired), said[0]));
        File.WriteAllText(file, "no"); Same((1, true), (Go("on", paired), said[0].Contains("nothing was changed")));
        Same(2, Go("what", paired));
    }
    finally { Directory.Delete(home, true); }
});
Test("look first: the connected tools are told and untold by a word", () =>
{
    var home = Directory.CreateDirectory(Path.Combine(scratch, "first")).FullName; Directory.CreateDirectory(Path.Combine(home, ".claude")); Directory.CreateDirectory(Path.Combine(home, ".codex"));
    var tools = ToolSetup.Places(home, Path.Combine(home, "apps"), _ => null); var advice = Advice.Places(home, Path.Combine(home, "apps"), _ => null); var s = new Settings();
    int Go(params string[] args) { said.Clear(); return Node.Start(args, s, one, said.Add, () => saves++, default, new FakeWeb { Answer = $"{{\"key\":\"ej_{new string('a', 12)}_{new string('b', 32)}\"}}" }, null, tools, advice).GetAwaiter().GetResult(); }
    Same(3, Go("first", "on")); (s.HubUrl, s.HubToken) = ("http://jar", "t");
    Same((0, true), (Go("first", "on"), said[0].StartsWith("No connected AI tool"))); Same(0, Go("tools", "on")); Same((0, "Told to look in Emberjar first: Claude Code, Codex."), (Go("first", "on"), said[0]));
    Same((0, "No AI tool is told to look in Emberjar first any more.", false), (Go("first", "off"), said[0], s.First)); Go("tools", "on"); Same(false, advice.Any(Advice.IsOn), "off stays off");
    File.WriteAllBytes(Path.Combine(home, ".codex", "AGENTS.md"), [0xff]); Same((1, true), (Go("first", "on"), said[0].Contains("UTF-8"))); Same(2, Go("first", "what"));
    // The one that runs follows what was typed.
    var runs = new Settings { HubToken = "t" }; Node.Heed(runs, new() { HubToken = "t", First = false, Advised = ["codex"] }); Same((false, 1), (runs.First, runs.Advised.Length));
});
Test("conversation history: on, with earlier ones and off by a word, and only where this computer is paired", () =>
{
    var s = new Settings(); Same((3, false), (Run(s, null, 5000, "history", "on"), s.History)); Same(0, Run(s, null, 5000, "history", "off"));
    (s.HubUrl, s.HubToken) = ("http://jar", "t"); var before = saves;
    Same((0, "new", true, before + 1), (Run(s, null, 5000, "history", "on"), History.Of(s), said[0].StartsWith("Conversations are sent to your server from now on. The program"), saves));
    Same((0, "all"), (Run(s, null, 5000, "history", "all"), History.Of(s))); Same((0, "off", true), (Run(s, null, 5000, "history", "off"), History.Of(s), said[0].Contains("stays on your server"))); Same(2, Run(s, null, 5000, "history", "what"));
    // The one that runs follows what was typed.
    var at = DateTimeOffset.UtcNow; Settings File(string what, string token = "t") { var f = new Settings { HubToken = token }; History.Set(f, what, at); return f; }
    Node.Heed(s, File("new")); Same(("new", at), (History.Of(s), s.HistoryFrom)); at = at.AddDays(1); Node.Heed(s, File("new")); Same(at, s.HistoryFrom); Node.Heed(s, File("off", "")); Node.Heed(s, File("off", "other")); Same("new", History.Of(s)); Node.Heed(s, File("all")); Same("all", History.Of(s)); Node.Heed(s, File("off")); Same("off", History.Of(s));
});
Test("costs: counting tokens is on until it is switched off by a word", () =>
{
    var s = new Settings { HubToken = "t" }; var before = saves; Same(true, s.Costs);
    Same((0, false, true, before + 1), (Run(s, null, 5000, "costs", "off"), s.Costs, said[0].StartsWith("Tokens are not counted"), saves)); Same((0, true, true), (Run(s, null, 5000, "costs", "on"), s.Costs, said[0].StartsWith("Tokens are counted"))); Same(2, Run(s, null, 5000, "costs", "what"));
    // The one that runs follows what was typed.
    Node.Heed(s, new() { HubToken = "t", Costs = false }); Same(false, s.Costs); Node.Heed(s, new() { HubToken = "other" }); Same(false, s.Costs);
});
Test("tools on tasks: switched on by a word, for named projects and tools, and only with https", () =>
{
    var s = new Settings(); var at = Path.Combine(scratch, "shop"); Directory.CreateDirectory(at); int Go(params string[] a) => Run(s, null, 30_000, ["runs", .. a]); Same((3, false), (Go("on", at, "claude"), s.Runs));
    (s.HubUrl, s.HubToken) = ("http://jar", "t"); Same((3, true), (Go("on", at, "claude"), said[0].Contains("https"))); s.HubUrl = "https://jar";
    Same((1, true), (Go("on", at, "cursor"), said[0].Contains("These can: claude, codex, gemini, antigravity")));
    // In place of the real tools, which need not be installed where this is tested.
    var bin = Directory.CreateDirectory(Path.Combine(scratch, "bin")).FullName; File.WriteAllText(Path.Combine(bin, OperatingSystem.IsWindows() ? "claude.exe" : "claude"), ""); foreach (var n in OperatingSystem.IsWindows() ? new[] { "gemini.cmd", "agy.exe" } : ["gemini", "agy"]) File.WriteAllText(Path.Combine(bin, n), ""); var path = Environment.GetEnvironmentVariable("PATH"); Environment.SetEnvironmentVariable("PATH", bin + Path.PathSeparator + path);
    try
    {
        Same((1, true, false), (Go("on", at, "claude"), said[0].StartsWith("Git can't"), s.Runs)); foreach (var a in new[] { new[] { "init", "-q" }, ["-c", "user.name=T", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"] }) Same(0, Git.Ask(at, a).Result.Code);
        var before = saves; Same((0, true, at, "claude", before + 1), (Go("on", at + Path.DirectorySeparatorChar, "claude"), s.Runs, s.RunFolders.Single(), s.RunTools.Single(), saves)); Same(true, said[0].Contains("without asking at this computer") && said[0].Contains(at)); Same((0, 1), (Go("on", at, "claude"), s.RunFolders.Length));
        Same((0, "claude gemini antigravity"), (Go("on", at, "gemini", "antigravity"), string.Join(' ', s.RunTools)));
    }
    finally { Environment.SetEnvironmentVariable("PATH", path); }
    Same(2, Go("on", at)); Same(2, Go("what")); Same(1, Go("forget", scratch)); Same((0, 0), (Go("forget", at), s.RunFolders.Length)); Same((0, false), (Go("off"), s.Runs));
    // The one that runs follows what was typed, but nothing said for another hub.
    var runs = new Settings { HubToken = "t" }; Node.Heed(runs, new() { HubToken = "t", Runs = true, RunFolders = [at], RunTools = ["codex"], RunMost = 2 }); Same((true, at, "codex", 2), (runs.Runs, runs.RunFolders.Single(), runs.RunTools.Single(), runs.RunMost)); Node.Heed(runs, new() { HubToken = "other" }); Same(true, runs.Runs); Node.Heed(runs, new() { HubToken = "t" }); Same(false, runs.Runs);
});
WorkerTests.All(Test);
Test("version and usage", () =>
{
    Same((0, Updater.Current.ToString()), (Run(new(), null, 5000, "--version"), said[0]));
    Same(2, Run(new(), null, 5000, "what"));
});
Test("SQLite is found under the name it has on each system", () =>
{
    Same(("libsqlite3.so.0", "winsqlite3.dll", "kernel32.dll"), (Node.LibraryOf("winsqlite3.dll", true), Node.LibraryOf("winsqlite3.dll", false), Node.LibraryOf("kernel32.dll", true)));
    Node.UseSqlite();
    var db = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"));
    File.WriteAllBytes(db, []);
    Same("1", Sqlite.First(HermesSource.UriOf(db, false), "SELECT 1")![0]);
    File.Delete(db);
});
Test("only this program's own releases count as an update", () =>
{
    string Of(string tag, string file, string repo) => Updater.Pick(JsonSerializer.SerializeToElement(new[] { new { tag_name = tag, assets = new[] { new { name = file, browser_download_url = $"https://github.com/{repo}/releases/download/{tag}/{file}", digest = "sha256:" + new string('a', 64) } } } }), new(0, 1, 0), "", Node.Releases)?.Version.ToString() ?? "-";
    Same("0.2.0", Of("v0.2.0", Node.Asset, "cfdfireman/emberjar"));
    Same("-", Of("v0.1.0", Node.Asset, "cfdfireman/emberjar"), "not newer");
    Same("-", Of("v0.2.0", Node.Asset, "somebody/else"));
    Same("-", Of("v0.2.0", "other", "cfdfireman/emberjar"));
    Same("-", Of("tray-v0.2.0", Node.Asset, "cfdfireman/emberjar"));
});
Console.WriteLine($"\n{passed} passed, {failed} failed");
return failed == 0 ? 0 : 1;

sealed class FakeWeb : HttpMessageHandler
{
    public List<string> Bodies { get; } = [];
    public HttpStatusCode Code { get; set; } = HttpStatusCode.OK;
    public string Answer { get; set; } = "";
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage ask, CancellationToken stop)
    {
        Bodies.Add(await ask.Content!.ReadAsStringAsync(stop));
        return new(Code) { Content = new StringContent(Answer) };
    }
}
