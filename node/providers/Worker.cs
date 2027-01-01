using System.ComponentModel;
using System.Diagnostics;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace LiveStatus;

/// <summary>A task the hub would like to have done here. Text is all that the tool is told, apart from the code of its claim.</summary>
public sealed record Job(string Run, string Task, string Tool, string Project, string Title, string Text);
/// <summary>What the person is asked: may this tool do this, in a copy of this folder? Unsaved is how many files there are not committed.</summary>
public sealed record Order(Job Is, string Name, string Folder, int Unsaved);
/// <summary>Who allowed it, in words for the record. Null: nobody did.</summary>
public sealed record Leave(string? How);

/// <summary>An AI tool that can be started on a task. How it is started is written here and nowhere else: the hub has no say in it.</summary>
public sealed record Agent(string Id, string Name, string Program, string[] Args, Func<JsonElement, Agent.Note?> Read)
{
    /// <summary>One line of its output: what it said, what it has cost so far, or that it failed although it ended well. IsMore: this goes on with what it said last.</summary>
    public sealed record Note(string Said = "", double? Cost = null, bool IsBad = false, bool IsMore = false);
    /// <summary>More for its command line, known only when it is started.</summary>
    public Func<string[]> More { get; init; } = () => [];
    /// <summary>How the text reaches it.</summary>
    public Func<string, string> Wrap { get; init; } = text => text;
    /// <summary>Other places where its program may be.</summary>
    public string[] Else { get; init; } = [];
    /// <summary>The program that is needed for it, where its name does not tell.</summary>
    public string Needs { get; init; } = "";
    /// <summary>Few people can still use it, so it is offered only where it is there.</summary>
    public bool IsRare { get; init; }

    // None of these skips a tool's own checks. Edits go into the copy only, and the one thing allowed beyond them is to report on the task.
    public static IReadOnlyList<Agent> All { get; } =
    [
        // code.claude.com/docs/en/headless: what would need a yes is denied, as nobody is there to say it.
        new("claude", "Claude Code", "claude", ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits", "--permission-prompts", "none", "--allowedTools", "mcp__emberjar__update_task"], Claude),
        // developers.openai.com/codex/noninteractive: it writes only into its folder and has no network.
        new("codex", "Codex", "codex", ["exec", "--json", "--color", "never", "--sandbox", "workspace-write", "-c", "approval_policy=never", "-c", "mcp_servers.emberjar.tools.update_task.approval_mode=approve", "-"], Codex),
        // geminicli.com/docs/cli/headless: it may edit, and what would need a yes is denied. Without trust in the folder, which nobody can be asked about, it would not begin.
        new("gemini", "Gemini CLI", "gemini", ["--output-format", "stream-json", "--approval-mode", "auto_edit", "--skip-trust", "--allowed-tools", "mcp_emberjar_update_task"], Gemini)
        {
            // It went into Antigravity. Since June 18, 2026 it works only with a company's licence or a paid key (developers.googleblog.com).
            IsRare = true,
        },
        // antigravity.google/docs/cli/headless: it may edit, and its commands run in its sandbox, without the network. Where there is no such sandbox, they are denied.
        new("antigravity", "Antigravity", "agy", ["--input-format", "stream-json", "--output-format", "stream-json", "--mode", "accept-edits", "--sandbox", "--disable-slash-commands"], Antigravity)
        {
            More = () => ["--settings", OfAntigravity(Files.Home(".gemini", "antigravity-cli", "settings.json"))],
            // Unlike the others it ends at the first thing that is denied.
            Wrap = text => JsonSerializer.Serialize(new { @event = "user", message = new { content = $"{text}\n\n{Alone}" } }) + "\n",
            // Its installer's folder, and the copy that Android Studio brings along.
            Else = [Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "agy", "bin", "agy.exe"), Files.Home(".android", "studio", "agent", "binaries", "antigravity-acp", "windows-x86_64", "cli_windows_x64.exe")],
            Needs = "agy",
        },
    ];

    static Note? Claude(JsonElement e) => e.Text("type") switch
    {
        "assistant" when e.TryGetProperty("message", out var m) && m.ValueKind == JsonValueKind.Object && m.TryGetProperty("content", out var all) && all.ValueKind == JsonValueKind.Array
            => new(string.Join('\n', all.EnumerateArray().Where(c => c.ValueKind == JsonValueKind.Object && c.Text("type") == "text").Select(c => c.Text("text")))),
        "result" => new(Is(e, "is_error") ? e.Text("result") ?? "" : "", e.TryGetProperty("total_cost_usd", out var cost) && cost.ValueKind == JsonValueKind.Number ? cost.GetDouble() : null, Is(e, "is_error")),
        _ => null,
    };
    static Note? Codex(JsonElement e) => e.Text("type") switch
    {
        "item.completed" when e.TryGetProperty("item", out var i) && i.ValueKind == JsonValueKind.Object && i.Text("type") == "agent_message" => new(i.Text("text") ?? ""),
        // What stands in these is not documented, so all of it is kept.
        "turn.failed" => new(e.GetRawText(), null, true),
        "error" => new(e.GetRawText()),
        _ => null,
    };
    static Note? Gemini(JsonElement e) => e.Text("type") switch
    {
        "message" when e.Text("role") == "assistant" => new(e.Text("content") ?? "", IsMore: Is(e, "delta")),
        // What it says after this is something new.
        "tool_use" => new("\n", IsMore: true),
        "error" => new(e.Text("message") ?? ""),
        "result" when e.Text("status") == "error" => new(e.TryGetProperty("error", out var bad) && bad.ValueKind == JsonValueKind.Object ? bad.Text("message") ?? "" : "", null, true),
        _ => null,
    };
    static Note? Antigravity(JsonElement e)
    {
        if (e.Text("event") is not { } kind || !e.TryGetProperty(kind, out var x) || x.ValueKind != JsonValueKind.Object) return null;
        if (kind == "step_update") return x.Text("step_type") == "agent_response" ? new((x.Text("text_delta") ?? "") + (x.Text("state") == "DONE" ? "\n" : ""), IsMore: true) : null;
        if (kind != "result") return null;
        if (x.Text("status") != "SUCCESS") return new(x.Text("error") is { Length: > 0 } error ? error : $"It ended with: {x.Text("status")}", null, true);
        // It calls this a success.
        if (string.IsNullOrWhiteSpace(x.Text("response")) && x.TryGetProperty("denied_actions", out var no) && no.ValueKind == JsonValueKind.Array && no.GetArrayLength() > 0)
            return new($"It ended because it wanted something that nobody was there to allow: {string.Join(", ", no.EnumerateArray().Select(n => n.ValueKind == JsonValueKind.Object ? n.Text("action") : null).OfType<string>().Distinct())}", null, true);
        return null;
    }
    const string Alone = "What is not allowed here ends your work at once, so do not ask for it. Work only in this folder. Commands run in a sandbox without the network: do not ask to run one outside of it, also not when one fails. Of Emberjar's functions you can use these: update_task, search_docs, find_skill, read_skill.";
    static readonly string[] Ours = ["mcp(emberjar/update_task)", "mcp(emberjar/search_docs)", "mcp(emberjar/find_skill)", "mcp(emberjar/read_skill)"];
    /// <summary>Settings for one run, which are never saved. The person's own rules stand beside these: what they forbid stays forbidden.</summary>
    public static string OfAntigravity(string path)
    {
        var all = new Dictionary<string, object> { ["toolPermission"] = "proceed-in-sandbox", ["enableTerminalSandbox"] = true, ["allowNonWorkspaceAccess"] = false };
        var rules = new Dictionary<string, string[]> { ["allow"] = Ours, ["ask"] = [], ["deny"] = [] };
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(path), new() { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });
            if (doc.RootElement.TryGetProperty("permissions", out var own)) foreach (var name in rules.Keys) if (own.TryGetProperty(name, out var these)) rules[name] = [.. rules[name], .. these.EnumerateArray().Select(t => t.GetString()!)];
        }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { }
        // They are there and can not be read: then nothing is laid over them.
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException) { return JsonSerializer.Serialize(all); }
        all["permissions"] = rules;
        return JsonSerializer.Serialize(all);
    }
    static bool Is(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;

    /// <summary>The file of its program, or null where it is not installed.</summary>
    public string? Where() => Path.IsPathFullyQualified(Program) ? File.Exists(Program) ? Program : null : Find(Program, Places()) ?? Else.FirstOrDefault(File.Exists);
    static IEnumerable<string> Places() => new[] { EnvironmentVariableTarget.Machine, EnvironmentVariableTarget.User, EnvironmentVariableTarget.Process }
        .SelectMany(t => (Environment.GetEnvironmentVariable("PATH", t) ?? "").Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)).Select(Environment.ExpandEnvironmentVariables)
        // A service on Linux is not told where a person keeps programs.
        .Concat([Files.Home(".local", "bin"), Files.Home(".npm-global", "bin"), "/usr/local/bin"]);
    public static string? Find(string program, IEnumerable<string> places)
    {
        string[] ends = OperatingSystem.IsWindows() ? [".exe", ".cmd"] : [""];
        return places.Where(Path.IsPathFullyQualified).SelectMany(p => ends.Select(e => Path.Combine(p, program + e))).FirstOrDefault(File.Exists);
    }
}

/// <summary>A program with all that it starts, so that they can be ended together.</summary>
public sealed class Crowd : IDisposable
{
    readonly IntPtr _job;
    public Process First { get; }

    Crowd(Process first, IntPtr job) => (First, _job) = (first, job);

    public static Crowd Start(ProcessStartInfo how)
    {
        if (OperatingSystem.IsWindows())
        {
            var job = CreateJobObjectW(0, null);
            // When this app ends, however that comes, Windows ends all in there.
            var limits = new Limits { Flags = 0x2000 };
            if (job == 0 || !SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf<Limits>())) { var e = new Win32Exception(); CloseHandle(job); throw e; }
            Process? p = null;
            try { p = Process.Start(how)!; if (!AssignProcessToJobObject(job, p.Handle) && !p.HasExited) throw new Win32Exception(); return new(p, job); }
            catch (Exception e) when (e is Win32Exception or InvalidOperationException) { if (p is not null) { Kill(p); p.Dispose(); } CloseHandle(job); throw; }
        }
        // With a session of its own its number is also that of its group.
        how.ArgumentList.Insert(0, how.FileName);
        how.FileName = "setsid";
        return new(Process.Start(how)!, 0);
    }

    /// <summary>Ends all of them. On Linux they get a moment to do so by themselves.</summary>
    public void End()
    {
        if (OperatingSystem.IsWindows()) { Kill(First); TerminateJobObject(_job, 1); }
        // In its very first moment it has no group yet.
        else { EndGroup(First.Id); Kill(First); }
    }
    static void EndGroup(int id)
    {
        if (kill(-id, 15) != 0) return;
        for (var i = 0; i < 20 && kill(-id, 0) == 0; i++) Thread.Sleep(100);
        kill(-id, 9);
    }
    /// <summary>One that this app started before it was started anew itself. The number alone is not enough: it is given out again.</summary>
    public static void EndOld(int pid, DateTimeOffset since)
    {
        if (Host.Since(pid) is not { } at || (at - since).Duration() > TimeSpan.FromSeconds(2)) return;
        if (!OperatingSystem.IsWindows()) { EndGroup(pid); return; }
        try { using var p = Process.GetProcessById(pid); Kill(p); } catch (ArgumentException) { }
    }
    static void Kill(Process p) { try { p.Kill(true); } catch (Exception e) when (e is InvalidOperationException or Win32Exception or AggregateException or NotSupportedException) { } }
    public void Dispose() { First.Dispose(); if (_job != 0) CloseHandle(_job); }

    // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, of which only the flags are used.
    [StructLayout(LayoutKind.Sequential)]
    struct Limits { public long A, B; public uint Flags; public nuint C, D; public uint E; public nuint F; public uint G, H; public ulong I, J, K, L, M, N; public nuint O, P, Q, R; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObjectW(IntPtr access, string? name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int what, ref Limits limits, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("libc")] static extern int kill(int pid, int signal);
}

/// <summary>Git, for the copies the tools work in. No hook runs, and once a tool was there, git is told outright where its own files are: a tool could have changed both.</summary>
public static class Git
{
    public sealed record Said(int Code, string Out, string Error);
    static readonly TimeSpan Patience = TimeSpan.FromMinutes(5);
    // A folder that can not be there: in one that merely is not, a tool could put a hook, which would then run outside of its own limits.
    public static readonly string NoHooks = OperatingSystem.IsWindows() ? @"C:\<none>" : "/dev/null";

    public static async Task<Said> Ask(string folder, string[] args, string? input = null)
    {
        var how = new ProcessStartInfo("git") { WorkingDirectory = folder, UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8, StandardInputEncoding = new UTF8Encoding(false) };
        foreach (var a in (string[])["-c", $"core.hooksPath={NoHooks}", "-c", "core.fsmonitor=false", "-c", "commit.gpgsign=false", .. args]) how.ArgumentList.Add(a);
        foreach (var name in how.Environment.Keys.Where(k => k.StartsWith("GIT_", StringComparison.OrdinalIgnoreCase)).ToArray()) how.Environment.Remove(name);
        how.Environment["GIT_TERMINAL_PROMPT"] = "0";
        try
        {
            using var p = Process.Start(how)!;
            using var stop = new CancellationTokenSource(Patience);
            var (said, error) = (p.StandardOutput.ReadToEndAsync(stop.Token), p.StandardError.ReadToEndAsync(stop.Token));
            try { await p.StandardInput.WriteAsync(input).ConfigureAwait(false); p.StandardInput.Close(); } catch (IOException) { }
            try { await p.WaitForExitAsync(stop.Token).ConfigureAwait(false); return new(p.ExitCode, (await said.ConfigureAwait(false)).Trim(), (await error.ConfigureAwait(false)).Trim()); }
            catch (OperationCanceledException) { p.Kill(true); return new(-1, "", "Git took too long."); }
        }
        catch (Win32Exception) { return new(-1, "", "Git was not found on this computer."); }
    }

    /// <summary>What is wrong with a folder that tasks shall be done in, or null.</summary>
    public static async Task<string?> Problem(string folder)
    {
        if (!Path.IsPathFullyQualified(folder) || !Directory.Exists(folder)) return "That folder does not exist.";
        if (await Ask(folder, ["rev-parse", "--show-prefix"]).ConfigureAwait(false) is not { Code: 0 } top) return $"Git can't use that folder. A project needs git, so that each task gets a copy of its own.";
        if (top.Out != "") return "That is a folder within a project. Choose the project's own folder.";
        return (await Ask(folder, ["rev-parse", "--verify", "HEAD"]).ConfigureAwait(false)).Code == 0 ? null : "Nothing is committed in that project yet.";
    }
    public static async Task<int> Unsaved(string folder) => (await Ask(folder, ["status", "--porcelain"]).ConfigureAwait(false)).Out.Split('\n', StringSplitOptions.RemoveEmptyEntries).Length;
}

/// <summary>
/// Starts AI tools on tasks of the person's hub, each in a copy of the project of its own. The hub only says which task. Whether anything is
/// started, which tools, in which projects and how many, is set on this computer, and a hub without https gets nothing done at all.
/// </summary>
public sealed partial class Worker(Settings settings, string root, Func<Order, CancellationToken, Task<Leave>>? ask = null, HttpMessageHandler? via = null, IReadOnlyList<Agent>? agents = null)
{
    /// <summary>What is known of a run and must outlast this app: it is told to the hub once that can be reached.</summary>
    public sealed class Kept
    {
        public string Run { get; set; } = "";
        public string Task { get; set; } = "";
        public string Base { get; set; } = "";
        public int Pid { get; set; }
        public DateTimeOffset Since { get; set; }
        public bool IsOver { get; set; }
        public bool IsLost { get; set; }
        public int? Exit { get; set; }
        public int Commits { get; set; }
        public double Cost { get; set; }
        public string Tail { get; set; } = "";
    }
    /// <summary>A copy of a project, for one task.</summary>
    public sealed record Copy(string Task, string Repo, string Tree, string GitDir);
    public sealed class Book { public List<Kept> Runs { get; set; } = []; public List<Copy> Copies { get; set; } = []; }

    static readonly TimeSpan Often = TimeSpan.FromSeconds(5), Tell = TimeSpan.FromSeconds(10), Tidy = TimeSpan.FromMinutes(10);
    const int Said = 3500;
    const long Largest = 50 << 20;
    readonly HttpClient _web = new(via ?? new SocketsHttpHandler { AllowAutoRedirect = false }, via is null) { Timeout = TimeSpan.FromSeconds(15), MaxResponseContentBufferSize = 4_000_000 };
    readonly IReadOnlyList<Agent> _agents = agents ?? Agent.All;
    readonly Lock _turn = new();
    readonly SemaphoreSlim _git = new(1);
    readonly Dictionary<string, Crowd> _going = [];
    readonly Dictionary<string, CancellationTokenSource> _asking = [];
    // Of those the ones that have a place among as many as may go on at once.
    readonly HashSet<string> _seated = [];
    readonly Book _book = Load(root);
    bool _isNew = true;
    volatile bool _isWoken = true;
    DateTimeOffset _askedAt, _toldAt, _tidiedAt = DateTimeOffset.UtcNow;

    public static string DefaultRoot() => Path.Combine(Path.GetDirectoryName(Settings.Path)!, "tasks");
    [GeneratedRegex("^[0-9a-f]{16}$")] private static partial Regex Id();
    public static string BranchOf(string task) => $"emberjar/{task}";

    bool IsReady => settings.Runs && settings.HubToken != "" && settings.HubUrl.StartsWith("https://", StringComparison.Ordinal);
    /// <summary>What may be started, for the hub's page. Null: nothing.</summary>
    public object? Offer() => !IsReady || Tools() is not { Length: > 0 } tools || settings.RunFolders.Length == 0 ? null
        : new { on = true, tools = tools.Select(a => a.Id), projects = settings.RunFolders.Select(Files.NameOf), most = settings.RunMost };
    Agent[] Tools() => [.. _agents.Where(a => settings.RunTools.Contains(a.Id) && a.Where() is not null)];
    /// <summary>Why a folder can't be one of those that tasks are done in, or null.</summary>
    public static async Task<string?> CanAdd(string[] folders, string folder) =>
        // The hub knows a project by the name of its folder only.
        folders.FirstOrDefault(f => Files.NameOf(f).Equals(Files.NameOf(folder), StringComparison.OrdinalIgnoreCase)) is { } same ? same == folder ? "That project is there already." : $"There is a project of this name already: {same}"
            : await Git.Problem(folder).ConfigureAwait(false);
    /// <summary>The hub has something to tell.</summary>
    public void Wake() => _isWoken = true;
    public int Going { get { lock (_turn) return _going.Count; } }
    /// <summary>A tool works on a task, or the person is asked about one.</summary>
    public bool IsBusy => Going + Asking > 0;

    public async Task Run(CancellationToken stop)
    {
        try { await Hub.Always(() => Look(DateTimeOffset.UtcNow, stop), TimeSpan.FromSeconds(1), stop).ConfigureAwait(false); }
        finally { EndAll(); }
    }
    void EndAll()
    {
        lock (_turn) { foreach (var c in _going.Values) c.End(); foreach (var a in _asking.Values) a.Cancel(); }
    }

    /// <summary>One look at how all stands. Called once a second.</summary>
    public async Task Look(DateTimeOffset now, CancellationToken stop)
    {
        if (_isNew) { _isNew = false; await Recover().ConfigureAwait(false); }
        // Switched off, nothing goes on. What became of it is still told.
        if (!settings.Runs) EndAll();
        if (settings.HubToken == "" || !settings.HubUrl.StartsWith("https://", StringComparison.Ordinal)) return;
        Kept[] over, going;
        lock (_turn) (over, going) = ([.. _book.Runs.Where(r => r.IsOver)], [.. _book.Runs.Where(r => !r.IsOver)]);
        var isBusy = over.Length + going.Length > 0 || Asking > 0;
        if ((now - _askedAt).Duration() < Often || !_isWoken && !isBusy && (now - _tidiedAt).Duration() < Tidy) return;
        (_askedAt, _isWoken) = (now, false);
        JsonElement? all = null;
        foreach (var r in over)
        {
            var said = await Post(new { run = r.Run, @do = "end", exit = r.Exit, commits = r.Commits, cost = r.Cost, tail = r.Tail, @base = r.Base, lost = r.IsLost }, stop).ConfigureAwait(false);
            if (said is null) return;
            all = said.Value.Body;
            // Also where the hub does not know it any more: there is nobody left to tell.
            lock (_turn) { _book.Runs.Remove(r); Save(); }
        }
        if (now - _toldAt >= Tell)
        {
            _toldAt = now;
            foreach (var r in going) if (await Post(new { run = r.Run, @do = "say", cost = r.Cost, tail = r.Tail, @base = r.Base }, stop).ConfigureAwait(false) is { IsGood: true } said) all = said.Body;
        }
        if (now - _tidiedAt >= Tidy) { _tidiedAt = now; await TidyUp(stop).ConfigureAwait(false); }
        all = all is { } a && a.TryGetProperty("runs", out _) ? all : (await Post(null, stop).ConfigureAwait(false))?.Body;
        if (all is { } list && list.TryGetProperty("runs", out var runs) && runs.ValueKind == JsonValueKind.Array) await Heed([.. runs.EnumerateArray()], stop).ConfigureAwait(false);
    }
    int Asking { get { lock (_turn) return _asking.Count; } }

    async Task Heed(JsonElement[] runs, CancellationToken stop)
    {
        string[] asked = [.. runs.Where(r => r.Text("state") == "asked").Select(r => r.Text("id") ?? "")];
        // The person stopped it on the page, or it waited too long.
        lock (_turn) foreach (var (id, a) in _asking) if (!asked.Contains(id)) a.Cancel();
        foreach (var r in runs)
        {
            if (r.Text("id") is not { } id || !Id().IsMatch(id)) continue;
            bool isKnown;
            lock (_turn) isKnown = _asking.ContainsKey(id) || _book.Runs.Any(k => k.Run == id);
            if (r.Text("state") == "asked")
            {
                if (isKnown || r.Text("task") is not { } task || !Id().IsMatch(task) || r.Text("text") is not { Length: > 0 } text) continue;
                var gone = CancellationTokenSource.CreateLinkedTokenSource(stop);
                lock (_turn) _asking[id] = gone;
                _ = Task.Run(() => Consider(new(id, task, r.Text("tool") ?? "", r.Text("project") ?? "", r.Text("title") ?? "", text), gone), stop);
            }
            // The hub believes in one that this computer knows nothing of.
            else if (!isKnown) await Post(new { run = id, @do = "end", lost = true }, stop).ConfigureAwait(false);
            else if (r.TryGetProperty("stop", out var s) && s.ValueKind == JsonValueKind.True) lock (_turn) if (_going.TryGetValue(id, out var c)) c.End();
        }
    }

    // --- one task

    async Task Consider(Job job, CancellationTokenSource gone)
    {
        try
        {
            var why = await Try(job, gone.Token).ConfigureAwait(false);
            if (why is not null) await Post(new { run = job.Run, @do = "refuse", why }, CancellationToken.None).ConfigureAwait(false);
        }
        catch (OperationCanceledException) { }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or Win32Exception or InvalidOperationException) { await Post(new { run = job.Run, @do = "refuse", why = $"It could not be started: {e.Message}" }, CancellationToken.None).ConfigureAwait(false); }
        finally { lock (_turn) { _asking.Remove(job.Run); _seated.Remove(job.Run); } gone.Dispose(); }
    }

    /// <summary>Tells why it is not done, or null where it was begun.</summary>
    async Task<string?> Try(Job job, CancellationToken stop)
    {
        // By the rules of this computer, whatever the hub thinks they are.
        if (!IsReady) return "Starting tools for tasks is switched off on this computer.";
        if (Tools().FirstOrDefault(a => a.Id == job.Tool) is not { } agent) return "This tool may not be started on this computer, or is not installed.";
        if (settings.RunFolders.FirstOrDefault(f => Files.NameOf(f).Equals(job.Project, StringComparison.OrdinalIgnoreCase)) is not { } folder) return "This project is not allowed on this computer.";
        lock (_turn)
        {
            if (_book.Runs.Where(r => !r.IsOver).Select(r => r.Run).Union(_seated).Count() >= settings.RunMost) return "This computer is busy with as many tasks as it may do at once.";
            _seated.Add(job.Run);
        }
        if (await Git.Problem(folder).ConfigureAwait(false) is { } problem) return problem;
        var unsaved = await Git.Unsaved(folder).ConfigureAwait(false);
        var how = "allowed in advance on this computer";
        if (ask is not null)
        {
            if ((await ask(new(job, agent.Name, folder, unsaved), stop).ConfigureAwait(false)).How is not { } said) { stop.ThrowIfCancellationRequested(); return "The person at this computer said no."; }
            how = said;
        }
        stop.ThrowIfCancellationRequested();
        // It may have been switched off while the question was open.
        if (!IsReady) return "Starting tools for tasks is switched off on this computer.";
        var (copy, wrong) = await Prepare(job, folder).ConfigureAwait(false);
        if (copy is null) return wrong;
        var before = (await Git.Ask(copy.Tree, [.. In(copy), "rev-parse", "HEAD"]).ConfigureAwait(false)).Out;
        var got = await Post(new { run = job.Run, @do = "take", approved = how, ran = $"{agent.Program} {string.Join(' ', agent.Args)}{(agent.More().Length > 0 ? ", with your own rules for permissions" : "")}{(unsaved > 0 ? $" ({unsaved} changed files in the folder were not committed, so it does not see them)" : "")}" }, stop).ConfigureAwait(false);
        // Somebody else was quicker, or the hub is gone. Then it lets go of it by itself.
        if (got is not { IsGood: true } || got.Value.Body.Text("text") is not { } text) return null;
        var kept = new Kept { Run = job.Run, Task = job.Task, Base = before };
        if (!text.StartsWith(job.Text, StringComparison.Ordinal)) { (kept.IsOver, kept.Tail) = (true, "Your server sent another text than the one that was allowed, so nothing was started."); lock (_turn) { _book.Runs.Add(kept); Save(); } return null; }
        Begin(kept, copy, agent, text, job.Title);
        return null;
    }

    static string[] In(Copy c) => [$"--git-dir={c.GitDir}", $"--work-tree={c.Tree}"];

    /// <summary>A copy of the project as it was last committed, or the one an earlier try at this task left.</summary>
    async Task<(Copy? Copy, string Wrong)> Prepare(Job job, string folder)
    {
        await _git.WaitAsync().ConfigureAwait(false);
        try
        {
            Copy? had;
            lock (_turn) had = _book.Copies.FirstOrDefault(c => c.Task == job.Task);
            if (had is not null && Directory.Exists(had.Tree)) return had.Repo != folder ? (null, "Another folder has a copy for this task already.") : await Turned(had, job.Tool).ConfigureAwait(false) ? (null, Odd) : (had, "");
            var tree = Path.Combine(root, job.Task, Files.NameOf(folder));
            Directory.CreateDirectory(Path.GetDirectoryName(tree)!);
            var branch = BranchOf(job.Task);
            // Copies that are gone from the disk would still hold their branches.
            await Git.Ask(folder, ["worktree", "prune"]).ConfigureAwait(false);
            var isThere = (await Git.Ask(folder, ["rev-parse", "--verify", "--quiet", $"refs/heads/{branch}"]).ConfigureAwait(false)).Code == 0;
            var made = await Git.Ask(folder, isThere ? ["worktree", "add", tree, branch] : ["worktree", "add", "-b", branch, tree, "HEAD"]).ConfigureAwait(false);
            if (made.Code != 0) return (null, $"Git could not make a copy of the project: {made.Error}");
            var copy = new Copy(job.Task, folder, tree, (await Git.Ask(tree, ["rev-parse", "--absolute-git-dir"]).ConfigureAwait(false)).Out);
            lock (_turn) { _book.Copies.RemoveAll(c => c.Task == job.Task); _book.Copies.Add(copy); Save(); }
            return isThere && await Turned(copy, job.Tool).ConfigureAwait(false) ? (null, Odd) : (copy, "");
        }
        finally { _git.Release(); }
    }

    const string Odd = "An earlier try at this task changed what AI tools do in this project (.claude, .mcp.json, .codex, .gemini, .agents, .env or .git), so no other tool is started on it. Look at its branch first.";
    /// <summary>Whether an earlier tool left something there that the next one would run or obey by itself, outside of its own checks.</summary>
    static async Task<bool> Turned(Copy c, string tool)
    {
        string[] these = ["--", .. new[] { ".claude", ".mcp.json", ".codex", ".gemini", ".agents", ".agent", "_agents", "_agent" }.Select(n => ":(icase)" + n)];
        // Gemini CLI takes from it also where it sends what it is told.
        if (tool == "gemini") these = [.. these, ":(icase).env"];
        try { if (File.ReadAllText(Path.Combine(c.Tree, ".git")).Trim() is var way && (!way.StartsWith("gitdir: ", StringComparison.Ordinal) || Path.GetFullPath(way["gitdir: ".Length..]) != Path.GetFullPath(c.GitDir))) return true; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return true; }
        var head = (await Git.Ask(c.Repo, ["rev-parse", "HEAD"]).ConfigureAwait(false)).Out;
        // Committed, and also what git was told to overlook.
        return await Git.Ask(c.Repo, ["diff", "--name-only", $"{head}...refs/heads/{BranchOf(c.Task)}", .. these]).ConfigureAwait(false) is not { Code: 0, Out: "" }
            || await Git.Ask(c.Repo, [.. In(c), "status", "--porcelain", "--ignored", .. these]).ConfigureAwait(false) is not { Code: 0, Out: "" };
    }

    string LogOf(string run) => Path.Combine(root, "logs", run + ".jsonl");

    void Begin(Kept kept, Copy copy, Agent agent, string text, string title)
    {
        var how = new ProcessStartInfo(agent.Where()!) { WorkingDirectory = copy.Tree, UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8, StandardInputEncoding = new UTF8Encoding(false) };
        foreach (var a in (string[])[.. agent.Args, .. agent.More()]) how.ArgumentList.Add(a);
        // This app may itself have been started from within an AI tool, and the new one is not part of that.
        foreach (var name in how.Environment.Keys.Where(k => k.StartsWith("CLAUDECODE", StringComparison.OrdinalIgnoreCase) || k.StartsWith("CLAUDE_CODE_", StringComparison.OrdinalIgnoreCase) || k.StartsWith("GIT_", StringComparison.OrdinalIgnoreCase)).ToArray()) how.Environment.Remove(name);
        Directory.CreateDirectory(Path.Combine(root, "logs"));
        lock (_turn)
        {
            _book.Runs.Add(kept);
            try
            {
                var crowd = Crowd.Start(how);
                _going[kept.Run] = crowd;
                (kept.Pid, kept.Since) = (crowd.First.Id, Host.Since(crowd.First.Id) ?? DateTimeOffset.UtcNow);
                _ = Task.Run(() => Follow(kept, copy, agent, crowd, text, title));
            }
            catch (Exception e) when (e is Win32Exception or InvalidOperationException) { (kept.IsOver, kept.Tail) = (true, $"{agent.Name} could not be started: {e.Message}"); }
            Save();
        }
    }

    async Task Follow(Kept kept, Copy copy, Agent agent, Crowd crowd, string text, string title)
    {
        var (isBad, errors) = (false, "");
        try
        {
            using var log = new StreamWriter(LogOf(kept.Run), true);
            var size = 0L;
            // All of it stays here. The hub gets the last of what the tool said.
            void Note(string line) { lock (log) if ((size += line.Length) < Largest) { log.WriteLine(line); log.Flush(); } }
            async Task Hear()
            {
                while (await crowd.First.StandardOutput.ReadLineAsync().ConfigureAwait(false) is { } line)
                {
                    Note(line);
                    try
                    {
                        using var doc = JsonDocument.Parse(line);
                        if (doc.RootElement.ValueKind != JsonValueKind.Object || agent.Read(doc.RootElement) is not { } n) continue;
                        lock (_turn) { if (n.Said != "") kept.Tail = n.IsMore ? n.Said == "\n" && (kept.Tail == "" || kept.Tail.EndsWith('\n')) ? kept.Tail : End(kept.Tail + n.Said) : Last($"{kept.Tail}\n{n.Said}"); if (n.Cost is { } cost) kept.Cost = cost; isBad |= n.IsBad; }
                    }
                    catch (JsonException) { errors = Last($"{errors}\n{line}"); }
                }
            }
            async Task HearErrors() { while (await crowd.First.StandardError.ReadLineAsync().ConfigureAwait(false) is { } line) { Note(line); errors = Last($"{errors}\n{line}"); } }
            var both = Task.WhenAll(Hear(), HearErrors());
            try { await crowd.First.StandardInput.WriteAsync(agent.Wrap(text)).ConfigureAwait(false); crowd.First.StandardInput.Close(); } catch (IOException) { }
            await crowd.First.WaitForExitAsync().ConfigureAwait(false);
            // Something it left running may hold its output open. It ends with the tool.
            await Task.WhenAny(both, Task.Delay(2000)).ConfigureAwait(false);
            crowd.End();
            await Task.WhenAny(both, Task.Delay(2000)).ConfigureAwait(false);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ObjectDisposedException) { errors = Last($"{errors}\n{e.Message}"); crowd.End(); }
        int? exit = null;
        try { crowd.First.WaitForExit(5000); exit = crowd.First.ExitCode; } catch (InvalidOperationException) { }
        lock (_turn) kept.Tail = Last(errors != "" && (exit != 0 || isBad) ? $"{kept.Tail}\n{errors}" : kept.Tail);
        await Close(kept, copy, $"{title}\n\nBy {agent.Name}, started by Emberjar.\n").ConfigureAwait(false);
        lock (_turn) { (kept.Exit, kept.IsOver) = (isBad && exit == 0 ? 1 : exit, true); _going.Remove(kept.Run); Save(); }
        crowd.Dispose();
    }
    static string Last(string s) => End(s.Trim());
    static string End(string s) => s.Length <= Said ? s : s[^Said..];

    /// <summary>Commits what the tool left in its copy, as it may not do that itself, and counts what there is.</summary>
    async Task Close(Kept kept, Copy copy, string message)
    {
        await _git.WaitAsync().ConfigureAwait(false);
        try
        {
            async Task<Git.Said> Ask(string[] args, string? input = null) => await Git.Ask(copy.Repo, [.. In(copy), .. args], input).ConfigureAwait(false);
            if ((await Ask(["status", "--porcelain"]).ConfigureAwait(false)).Out != "")
            {
                // Not everybody has told git who they are.
                string[] who = (await Ask(["config", "user.email"]).ConfigureAwait(false)).Out != "" ? [] : ["-c", "user.name=Emberjar", "-c", "user.email=emberjar@localhost"];
                await Ask(["add", "--all"]).ConfigureAwait(false);
                if (await Ask([.. who, "commit", "--quiet", "--file=-"], message).ConfigureAwait(false) is { Code: not 0 } bad) lock (_turn) kept.Tail = Last($"{kept.Tail}\nIts changes could not be committed and are still in {copy.Tree}: {bad.Error}");
            }
            if (int.TryParse((await Ask(["rev-list", "--count", $"{kept.Base}..refs/heads/{BranchOf(copy.Task)}"]).ConfigureAwait(false)).Out, out var n)) lock (_turn) kept.Commits = n;
        }
        finally { _git.Release(); }
    }

    // --- after a start of this app, and at the end of a task

    /// <summary>What was going when this app ended. Its tool is gone or is ended now, and its work is kept.</summary>
    async Task Recover()
    {
        foreach (var r in _book.Runs.Where(r => !r.IsOver).ToArray())
        {
            Crowd.EndOld(r.Pid, r.Since);
            if (_book.Copies.FirstOrDefault(c => c.Task == r.Task) is { } copy && Directory.Exists(copy.Tree)) await Close(r, copy, "Work that was broken off\n\nStarted by Emberjar.\n").ConfigureAwait(false);
            lock (_turn) { (r.IsOver, r.IsLost) = (true, true); Save(); }
        }
    }

    /// <summary>Copies whose task is done or dropped go, unless something in them is not committed. The branch always stays.</summary>
    public async Task TidyUp(CancellationToken stop)
    {
        Copy[] idle;
        lock (_turn) idle = [.. _book.Copies.Where(c => _book.Runs.All(r => r.Task != c.Task))];
        if (idle.Length == 0 || await Post(new { @do = "over", tasks = idle.Select(c => c.Task) }, stop).ConfigureAwait(false) is not { IsGood: true } said || !said.Body.TryGetProperty("over", out var over) || over.ValueKind != JsonValueKind.Array) return;
        var ids = over.EnumerateArray().Select(o => o.ValueKind == JsonValueKind.String ? o.GetString() : null).ToHashSet();
        foreach (var c in idle.Where(c => ids.Contains(c.Task)))
        {
            await _git.WaitAsync(stop).ConfigureAwait(false);
            try
            {
                if (Directory.Exists(c.Tree) && (await Git.Ask(c.Repo, [.. In(c), "status", "--porcelain"]).ConfigureAwait(false) is not { Code: 0, Out: "" } || (await Git.Ask(c.Repo, ["worktree", "remove", c.Tree]).ConfigureAwait(false)).Code != 0)) continue;
                lock (_turn) { _book.Copies.Remove(c); Save(); }
                // Only where nothing else lies in it.
                Directory.Delete(Path.GetDirectoryName(c.Tree)!);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
            finally { _git.Release(); }
        }
    }

    // --- the hub, and the disk

    /// <summary>Asks, or tells something. Null where the hub can't be reached or has a problem of its own: then it is tried again.</summary>
    async Task<(bool IsGood, JsonElement Body)?> Post(object? what, CancellationToken stop)
    {
        var (url, token) = (settings.HubUrl, settings.HubToken);
        if (!url.StartsWith("https://", StringComparison.Ordinal)) return null;
        try
        {
            using var message = new HttpRequestMessage(what is null ? HttpMethod.Get : HttpMethod.Post, url + "/api/runs") { Content = what is null ? null : new StringContent(JsonSerializer.Serialize(what), Encoding.UTF8, "application/json") };
            message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using var answer = await _web.SendAsync(message, stop).ConfigureAwait(false);
            // 400: it was understood and refused. Anything else may be different the next time.
            if (!answer.IsSuccessStatusCode && (int)answer.StatusCode != 400) return null;
            using var doc = JsonDocument.Parse(await answer.Content.ReadAsStringAsync(stop).ConfigureAwait(false));
            return doc.RootElement.ValueKind == JsonValueKind.Object ? (answer.IsSuccessStatusCode, doc.RootElement.Clone()) : null;
        }
        catch (Exception e) when (e is HttpRequestException or JsonException or TaskCanceledException && !stop.IsCancellationRequested) { return null; }
    }

    static Book Load(string root)
    {
        try { return JsonSerializer.Deserialize<Book>(File.ReadAllText(Path.Combine(root, "runs.json"))) ?? new(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return new(); }
    }
    // Written beside it first: half a file would forget all copies.
    void Save()
    {
        try
        {
            Directory.CreateDirectory(root);
            var at = Path.Combine(root, "runs.json");
            File.WriteAllText(at + ".new", JsonSerializer.Serialize(_book));
            File.Move(at + ".new", at, true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}
