using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace LiveStatus;

/// <summary>
/// Connects the AI tools of this computer with the person's own hub: finds the ones that are here, asks the hub for a key for each, and writes
/// one entry, "emberjar", into each tool's own settings. All else in there stays, a copy of the file as it was is kept beside it, and a
/// file of an unknown form is not touched.
/// </summary>
public static partial class ToolSetup
{
    const string Own = "emberjar", Copy = ".before-emberjar";
    public enum Form { Json, Toml, Yaml }

    /// <summary>A tool's own settings, and how it wants a server told: its address and the key.</summary>
    public sealed record Place(string Id, string Name, string Path, Func<bool> IsThere, Func<string, string, JsonObject> Entry, string In = "mcpServers", Form Form = Form.Json)
    {
        /// <summary>It starts this program, which carries its questions to the hub.</summary>
        public bool IsCarried { get; init; }
    }
    public sealed record Done(string Id, string Name, bool IsGood, string Word);

    static JsonObject Keyed(string key, params (string Name, JsonNode? Value)[] all)
    {
        JsonObject entry = new();
        foreach (var (name, value) in all) entry[name] = value;
        entry["headers"] = new JsonObject { ["Authorization"] = $"Bearer {key}" };
        return entry;
    }

    static JsonObject Carried(string program, string url, string key) => new()
    {
        ["command"] = program, ["args"] = new JsonArray(Bridge.Argument), ["env"] = new JsonObject { [Bridge.Url] = url, [Bridge.Key] = key },
    };

    static string Folder(Environment.SpecialFolder f) => Environment.GetFolderPath(f);
    public static IReadOnlyList<Place> Places() => Places(Folder(Environment.SpecialFolder.UserProfile), Folder(Environment.SpecialFolder.ApplicationData), Environment.GetEnvironmentVariable, Folder(Environment.SpecialFolder.LocalApplicationData), Environment.ProcessPath!);

    /// <summary>AI tools that are here and can use the hub, but keep their settings where only the person can change them. The hub's page has the steps.</summary>
    public static string[] Others() => Others(Folder(Environment.SpecialFolder.UserProfile), Folder(Environment.SpecialFolder.ApplicationData), Folder(Environment.SpecialFolder.LocalApplicationData));
    public static string[] Others(string home, string apps, string local)
    {
        bool Has(string folder, string name) => Files.Dirs(new(folder)).Any(d => d.Name.StartsWith(name, StringComparison.OrdinalIgnoreCase));
        List<string> all = [];
        if (Has(Path.Combine(apps, "Google"), "AndroidStudio") || Has(Path.Combine(local, "Google"), "AndroidStudio")) all.Add("android-studio");
        // Each of its programs has a folder with its year in the name.
        if (Files.Dirs(new(Path.Combine(apps, "JetBrains"))).Any(d => Regex.IsMatch(d.Name, @"\d{4}\.\d$"))) all.Add("jetbrains");
        if (Directory.Exists(Path.Combine(home, ".continue"))) all.Add("continue");
        if (Has(Path.Combine(local, "Packages"), "OpenAI.ChatGPT")) all.Add("chatgpt");
        return [.. all];
    }

    /// <summary>Where each tool keeps them, by its own documentation.</summary>
    public static IReadOnlyList<Place> Places(string home, string apps, Func<string, string?> env, string local = "", string program = "")
    {
        string At(params string[] parts) => Path.Combine([home, .. parts]);
        string? Var(string name) => env(name) is { Length: > 0 } x ? x : null;
        // The first that is there, or else the first.
        string One(string folder, params string[] names) => names.Select(n => Path.Combine(folder, n)).FirstOrDefault(File.Exists) ?? Path.Combine(folder, names[0]);
        var claude = Var("CLAUDE_CONFIG_DIR");
        var claudes = Path.Combine(claude ?? home, ".claude.json");
        var codex = Var("CODEX_HOME") ?? At(".codex");
        var gemini = Path.Combine(Var("GEMINI_CLI_HOME") ?? home, ".gemini");
        var copilot = Var("COPILOT_HOME") ?? At(".copilot");
        var cline = Var("CLINE_DATA_DIR") ?? Path.Combine(Var("CLINE_DIR") ?? At(".cline"), "data");
        var hermes = Var("HERMES_HOME") ?? At(".hermes");
        var config = Var("XDG_CONFIG_HOME") ?? At(".config");
        string InCode(string editor, string extension) => Path.Combine(apps, editor, "User", "globalStorage", extension);
        List<Place> all =
        [
            new("claude", "Claude Code", claudes, () => File.Exists(claudes) || Directory.Exists(claude ?? At(".claude")), (url, key) => Keyed(key, ("type", "http"), ("url", url))),
            new("codex", "Codex", Path.Combine(codex, "config.toml"), () => Directory.Exists(codex), (url, key) => Keyed(key, ("url", url)), "mcp_servers", Form.Toml),
            // Its folder is also used by other programs of Google.
            new("gemini", "Gemini CLI", Path.Combine(gemini, "settings.json"), () => File.Exists(Path.Combine(gemini, "settings.json")), (url, key) => Keyed(key, ("httpUrl", url))),
            new("antigravity", "Antigravity", Path.Combine(gemini, "config", "mcp_config.json"), () => Directory.Exists(Path.Combine(gemini, "config")), (url, key) => Keyed(key, ("serverUrl", url))),
            new("copilot", "GitHub Copilot", Path.Combine(copilot, "mcp-config.json"), () => Directory.Exists(copilot), (url, key) => Keyed(key, ("type", "http"), ("url", url), ("tools", new JsonArray("*")))),
            new("cursor", "Cursor", At(".cursor", "mcp.json"), () => Directory.Exists(At(".cursor")), (url, key) => Keyed(key, ("url", url))),
            new("opencode", "OpenCode", One(Path.Combine(config, "opencode"), "opencode.json", "opencode.jsonc"), () => Directory.Exists(Path.Combine(config, "opencode")), (url, key) => Keyed(key, ("type", "remote"), ("url", url)), "mcp"),
            new("kilo", "Kilo Code", One(Path.Combine(config, "kilo"), "kilo.jsonc", "kilo.json"), () => Directory.Exists(Path.Combine(config, "kilo")), (url, key) => Keyed(key, ("type", "remote"), ("url", url)), "mcp"),
        ];
        foreach (var (editor, id, more) in new[] { ("Code", "roo", ""), ("Code - Insiders", "roo-insiders", ", Insiders") })
            all.Add(new(id, "Roo Code" + more, Path.Combine(InCode(editor, "rooveterinaryinc.roo-cline"), "settings", "mcp_settings.json"), () => Directory.Exists(InCode(editor, "rooveterinaryinc.roo-cline")), (url, key) => Keyed(key, ("type", "streamable-http"), ("url", url))));
        // It moved its settings out of VS Code, and takes the old ones along by itself.
        var old = InCode("Code", "saoudrizwan.claude-dev");
        var cl = Directory.Exists(cline) || !Directory.Exists(old) ? cline : old;
        all.Add(new("cline", "Cline", Var("CLINE_MCP_SETTINGS_PATH") ?? Path.Combine(cl, "settings", "cline_mcp_settings.json"), () => Directory.Exists(cl), (url, key) => Keyed(key, ("type", "streamableHttp"), ("url", url))));
        all.Add(new("hermes", "Hermes", Path.Combine(hermes, "config.yaml"), () => File.Exists(Path.Combine(hermes, "config.yaml")), (url, key) => Keyed(key, ("url", url)), "mcp_servers", Form.Yaml));

        // From the Microsoft Store it has a folder of its own.
        var desktop = Files.Dirs(new(Path.Combine(local, "Packages"))).Where(d => d.Name.StartsWith("Claude_", StringComparison.Ordinal)).Select(d => Path.Combine(d.FullName, "LocalCache", "Roaming", "Claude")).FirstOrDefault(Directory.Exists) ?? Path.Combine(apps, "Claude");
        Place In(string id, string name, string folder, string file, Func<string, string, JsonObject> entry, string part = "mcpServers", Form form = Form.Json, bool isCarried = false) => new(id, name, Path.Combine(folder, file), () => Directory.Exists(folder), entry, part, form) { IsCarried = isCarried };
        JsonObject Carry(string url, string key) => Carried(program, url, key);
        JsonObject Plain(string url, string key) => Keyed(key, ("url", url));
        var isWindows = OperatingSystem.IsWindows();
        all.AddRange(
        [
            // Its own connections start at its maker's servers, which can't reach a hub at home.
            In("claude-desktop", "Claude Desktop", desktop, "claude_desktop_config.json", Carry, isCarried: true),
            In("zed", "Zed", isWindows ? Path.Combine(apps, "Zed") : Path.Combine(config, "zed"), "settings.json", Plain, "context_servers"),
            In("goose", "Goose", isWindows ? Path.Combine(apps, "Block", "goose", "config") : Path.Combine(config, "goose"), "config.yaml", Plain, "extensions", Form.Yaml),
            In("junie", "Junie CLI", At(".junie"), Path.Combine("mcp", "mcp.json"), Plain),
            In("qwen", "Qwen Code", At(".qwen"), "settings.json", (url, key) => Keyed(key, ("httpUrl", url))),
            In("droid", "Factory Droid", At(".factory"), "mcp.json", (url, key) => Keyed(key, ("type", "http"), ("url", url))),
            // It takes an address without https only on the same computer.
            In("kiro", "Kiro", At(".kiro"), Path.Combine("settings", "mcp.json"), Carry, isCarried: true),
            In("devin", "Devin Desktop (Windsurf)", Path.Combine(isWindows ? apps : config, "devin"), "mcp_config.json", (url, key) => Keyed(key, ("url", url), ("transport", "http"))),
            In("amp", "Amp", Path.Combine(config, "amp"), "settings.json", Plain, "amp.mcpServers"),
            In("warp", "Warp", At(".warp"), ".mcp.json", Plain),
            // Programs whose models run on this computer.
            In("lmstudio", "LM Studio", At(".lmstudio"), "mcp.json", Plain),
            In("jan", "Jan", Path.Combine(isWindows ? apps : Var("XDG_DATA_HOME") ?? At(".local", "share"), "Jan", "data"), "mcp_config.json", (url, key) => Keyed(key, ("type", "http"), ("url", url), ("command", ""), ("args", new JsonArray()), ("env", new JsonObject()), ("active", true))),
            In("anythingllm", "AnythingLLM", Path.Combine(isWindows ? apps : config, "anythingllm-desktop", "storage"), Path.Combine("plugins", "anythingllm_mcp_servers.json"), (url, key) => Keyed(key, ("type", "streamable"), ("url", url))),
        ]);
        return all;
    }

    // --- the files

    /// <summary>What one says of the hub: address and key, both empty where it says nothing.</summary>
    public static (string Url, string Key) Told(Place p) => p.Form == Form.Json ? InJson(p, Root(p, Text(p.Path)), out _) : InText(Block(p, Lines(Text(p.Path)))) ;

    static string? Text(string path) => File.Exists(path) ? File.ReadAllText(path) : null;
    static IOException Unknown(Place p, string why) => new($"{Path.GetFileName(p.Path)} {why}, so nothing was changed. Add it by hand, as your server's Connect page shows.");

    // Where a tool has an address, by whichever name, and what it can have been switched off with.
    static readonly string[] Addresses = ["url", "httpUrl", "serverUrl"], Switches = ["enabled", "active", "disabled"];

    /// <summary>In an entry that is there already only the address, the key and what else belongs to them are set: what the person allowed or switched off in it stays.</summary>
    static JsonObject Into(JsonObject had, JsonObject entry, bool isMoved)
    {
        foreach (var name in Addresses.Where(n => !entry.ContainsKey(n))) had.Remove(name);
        if (!entry.ContainsKey("command")) foreach (var name in new[] { "command", "args", "env" }) had.Remove(name);
        // Connecting it anew is a wish to have it on.
        if (!isMoved) had.Remove("disabled");
        foreach (var (name, value) in entry.ToList())
        {
            if (isMoved && Switches.Contains(name) && had.ContainsKey(name)) continue;
            if (value is JsonObject more && had[name] is JsonObject own) foreach (var (n, v) in more.ToList()) own[n] = v?.DeepClone();
            else had[name] = value?.DeepClone();
        }
        return had;
    }

    /// <summary>Writes its own entry, or takes it out where there is no key. Moved: only the address is another one, and one that was switched off stays so.</summary>
    public static void Set(Place p, string url, string? key, bool isMoved = false)
    {
        var before = Text(p.Path);
        if (key is null && before is null) return;
        string after;
        if (p.Form == Form.Json)
        {
            var root = Root(p, before);
            InJson(p, root, out var servers);
            if (key is null) { if (servers is null || !servers.Remove(Own)) return; }
            else
            {
                if (servers is null) root[p.In] = servers = new();
                var entry = p.Entry(url, key);
                // The second version of OpenCode has the servers one level deeper, and connects them unless told not to.
                if (p.In == "mcp") entry[servers.Parent == root ? "enabled" : "oauth"] = servers.Parent == root;
                if (servers[Own] is JsonObject had) Into(had, entry, isMoved); else servers[Own] = entry;
            }
            after = root.ToJsonString(HookFile.Nice);
        }
        else
        {
            var lines = Lines(before);
            var own = Block(p, lines);
            var (at, count, isIn) = own is { } b ? (b.At, b.Lines.Length, true) : (lines.Count, 0, false);
            if (key is null && !isIn) return;
            lines.RemoveRange(at, count);
            if (key is not null && InText(own) is ({ Length: > 0 } oldUrl, { Length: > 0 } oldKey))
                lines.InsertRange(at, own!.Lines.Select(l => l.Replace(oldUrl, url).Replace(oldKey, key)).Select(l => isMoved ? l : SwitchedOff().Replace(l, "$1true")));
            else if (key is not null)
            {
                var entry = p.Form == Form.Toml ? Toml(url, key, isIn || lines.All(l => l.Trim() == "")) : Yaml(p, lines, url, key);
                // In YAML it has to stand among the other servers.
                lines.InsertRange(!isIn && p.Form == Form.Yaml && Head(p, lines) is { } head ? head + 1 : at, entry);
            }
            after = string.Join(before?.Contains("\r\n") == true ? "\r\n" : "\n", lines);
            if (!after.EndsWith('\n')) after += before?.Contains("\r\n") == true ? "\r\n" : "\n";
        }
        Directory.CreateDirectory(Path.GetDirectoryName(p.Path)!);
        HookFile.Save(p.Path, before, after, Copy);
    }

    static JsonObject Root(Place p, string? text)
    {
        try
        {
            var root = string.IsNullOrWhiteSpace(text) ? new() : JsonNode.Parse(text, documentOptions: HookFile.Strict) as JsonObject ?? throw new JsonException();
            return root[p.In] is null or JsonObject ? root : throw new JsonException();
        }
        catch (Exception e) when (e is JsonException or ArgumentException) { throw Unknown(p, "has comments or an unknown form"); }
    }

    static (string, string) InJson(Place p, JsonObject root, out JsonObject? servers)
    {
        servers = root[p.In] as JsonObject;
        if (p.In == "mcp" && servers?["servers"] is JsonObject deeper) servers = deeper;
        if (servers?[Own] is not JsonObject own) return ("", "");
        static string Word(JsonNode? n) => n is JsonValue v && v.TryGetValue(out string? s) ? s : "";
        var url = new[] { "url", "httpUrl", "serverUrl" }.Select(n => Word(own[n])).FirstOrDefault(s => s != "") ?? "";
        if (own["env"] is JsonObject env && Word(env[Bridge.Url]) is { Length: > 0 } carried) return (carried, Word(env[Bridge.Key]));
        return (url, Bearer().Match(Word((own["headers"] as JsonObject)?["Authorization"])).Groups[1].Value);
    }

    sealed record Part(int At, string[] Lines);
    static List<string> Lines(string? text) => string.IsNullOrEmpty(text) ? [] : [.. text.Replace("\r\n", "\n").TrimEnd('\n').Split('\n')];
    static (string, string) InText(Part? own)
    {
        var text = string.Join("\n", own?.Lines ?? []);
        return (Address().Match(text).Groups[1].Value, Bearer().Match(text).Groups[1].Value);
    }

    [GeneratedRegex(@"^(\s*enabled\s*[:=]\s*)false\b")] private static partial Regex SwitchedOff();
    [GeneratedRegex(@"Bearer ([\w-]+)")] private static partial Regex Bearer();
    [GeneratedRegex(@"^\s*""?ur[li]""?\s*[:=]\s*[""']?([^""'\s]+)", RegexOptions.Multiline)] private static partial Regex Address();
    [GeneratedRegex(@"^\s*\[\s*mcp_servers\s*\.\s*[""']?emberjar[""']?\s*(\.[^\]]*)?\]")] private static partial Regex TomlOwn();
    // Servers told in one line, or by names with dots, can't be told apart by lines.
    [GeneratedRegex(@"^\s*(\[\s*mcp_servers\s*\]|mcp_servers\s*[.=])")] private static partial Regex TomlOther();
    [GeneratedRegex(@"^\w+\s*:\s*(\{\s*\}|null|~)?\s*(#.*)?$")] private static partial Regex YamlHead();

    /// <summary>The lines of its own entry, or null.</summary>
    static Part? Block(Place p, List<string> lines)
    {
        int at, end;
        if (p.Form == Form.Toml)
        {
            if (lines.Any(l => TomlOther().IsMatch(l) || l.Contains("\"\"\"") || l.Contains("'''"))) throw Unknown(p, "has an unknown form");
            at = lines.FindIndex(l => TomlOwn().IsMatch(l));
            if (at < 0) return null;
            for (end = at + 1; end < lines.Count && (!lines[end].TrimStart().StartsWith('[') || TomlOwn().IsMatch(lines[end])); end++) { }
        }
        else
        {
            if (Head(p, lines) is not { } head) return null;
            var deep = Deep(lines, head);
            at = lines.FindIndex(head + 1, l => Indent(l) == deep && l.Trim() is var t && Regex.IsMatch(t, @"^[""']?emberjar[""']?\s*:"));
            if (at < 0 || lines.Skip(head + 1).Take(at - head - 1).Any(l => !IsNothing(l) && Indent(l) == 0)) return null;
            for (end = at + 1; end < lines.Count && (IsNothing(lines[end]) || Indent(lines[end]) > deep); end++) { }
        }
        // What stands before the next one belongs to that.
        while (end > at + 1 && IsNothing(lines[end - 1])) end--;
        return new(at, [.. lines.Skip(at).Take(end - at)]);
    }

    static bool IsNothing(string line) => line.TrimStart() is "" or ['#', ..];
    static int Indent(string line) => line.Length - line.TrimStart(' ').Length;
    static int Deep(List<string> lines, int head) => lines.Skip(head + 1).FirstOrDefault(l => !IsNothing(l)) is { } first && Indent(first) > 0 ? Indent(first) : 2;
    static int? Head(Place p, List<string> lines)
    {
        var at = lines.FindIndex(l => l.StartsWith(p.In, StringComparison.Ordinal) || l.StartsWith($"\"{p.In}", StringComparison.Ordinal));
        if (lines.Any(l => l.StartsWith('\t') || l.StartsWith('{')) || lines.FindIndex(l => !IsNothing(l) && l[0] != '-') is var first and >= 0 && lines.Skip(first).Any(l => l is "---" or "...")
            || at >= 0 && !YamlHead().IsMatch(lines[at])) throw Unknown(p, "has an unknown form");
        return at < 0 ? null : at;
    }

    static List<string> Toml(string url, string key, bool isTight) => [.. isTight ? [] : new[] { "" }, "[mcp_servers.emberjar]", $"url = \"{url}\"", $"http_headers = {{ \"Authorization\" = \"Bearer {key}\" }}"];
    static List<string> Yaml(Place p, List<string> lines, string url, string key)
    {
        List<string> all = [];
        var deep = 2;
        if (Head(p, lines) is { } head) { deep = Deep(lines, head); if (lines[head].Contains('{') || lines[head].Contains("null") || lines[head].Contains('~')) lines[head] = $"{p.In}:"; }
        else all.Add($"{p.In}:");
        var by = new string(' ', deep);
        // Goose has other names for the same.
        string[] about = p.Id == "goose" ? [$"{by}{by}name: emberjar", $"{by}{by}type: streamable_http", $"{by}{by}timeout: 300", $"{by}{by}uri: \"{url}\""] : [$"{by}{by}url: \"{url}\""];
        return [.. all, $"{by}emberjar:", .. about, $"{by}{by}headers:", $"{by}{by}{by}Authorization: \"Bearer {key}\"", $"{by}{by}enabled: true"];
    }

    // --- with the hub

    [GeneratedRegex(@"^ej_[0-9a-f]{12}_[\w-]{32}$")] private static partial Regex KeyForm();

    /// <summary>Connects the tools that are here, or only the named ones, or takes the hub out of them again.</summary>
    public static async Task<List<Done>> Connect(IReadOnlyList<Place> places, Settings settings, IReadOnlyCollection<string>? only = null, bool isOn = true, HttpMessageHandler? via = null)
    {
        List<Done> all = [];
        var url = settings.HubUrl + "/mcp";
        foreach (var p in places.Where(p => (only is null || only.Contains(p.Id)) && p.IsThere()))
            try
            {
                // Read first: a tool whose file can't be changed needs no new key.
                var now = Told(p);
                var isKnown = KeyForm().IsMatch(now.Key);
                if (!isOn)
                {
                    Set(p, "", null);
                    // The key is of no more use. Where the hub does not answer it can still be removed on its page.
                    if (now.Url == url) try { await Ask(settings, p, "", true, via).ConfigureAwait(false); } catch (IOException) { }
                    all.Add(new(p.Id, p.Name, true, now == ("", "") ? "was not connected" : "disconnected"));
                    continue;
                }
                var key = await Ask(settings, p, isKnown ? now.Key : "", false, via).ConfigureAwait(false);
                if (now == (url, key) && !IsAstray(p)) { all.Add(new(p.Id, p.Name, true, "is connected already")); continue; }
                Set(p, url, key);
                all.Add(new(p.Id, p.Name, true, "connected"));
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { all.Add(new(p.Id, p.Name, false, e.Message)); }
        return all;
    }

    // The program it starts is no longer the one that runs now.
    static bool IsAstray(Place p) => p.IsCarried && Root(p, Text(p.Path))[p.In]?[Own]?["command"] is JsonValue v && v.TryGetValue(out string? s) && s != p.Entry("", "")["command"]!.GetValue<string>();

    /// <summary>The hub has another address now, or this program another place: the entries that name the old one are set right. The keys stay.</summary>
    public static void Follow(IReadOnlyList<Place> places, string from, string to)
    {
        foreach (var p in places)
            try { if (Told(p) is (var url, { Length: > 0 } key) && url == from + "/mcp" && (from != to || IsAstray(p))) Set(p, to + "/mcp", key, isMoved: true); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    // The hub gives back the key a tool has already, where that is still good.
    static async Task<string> Ask(Settings settings, Place p, string has, bool isOff, HttpMessageHandler? via)
    {
        using var web = new HttpClient(via ?? new SocketsHttpHandler { AllowAutoRedirect = false }, via is null) { Timeout = TimeSpan.FromSeconds(10), MaxResponseContentBufferSize = 10_000 };
        try
        {
            using var ask = new HttpRequestMessage(HttpMethod.Post, settings.HubUrl + "/api/connect") { Content = new StringContent(JsonSerializer.Serialize(new { tool = p.Id, name = p.Name, key = has, off = isOff }), Encoding.UTF8, "application/json") };
            ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", settings.HubToken);
            using var answer = await web.SendAsync(ask).ConfigureAwait(false);
            if (answer.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Forbidden) throw new IOException("your server needs version 0.1.7 or newer for this.");
            if (!answer.IsSuccessStatusCode) throw new IOException($"your server answered with an error ({(int)answer.StatusCode}).");
            using var doc = JsonDocument.Parse(await answer.Content.ReadAsStringAsync().ConfigureAwait(false));
            var key = doc.RootElement.Text("key");
            return isOff || KeyForm().IsMatch(key) ? key : throw new IOException("your server gave no key.");
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException) { throw new IOException("your server can't be reached."); }
    }

    /// <summary>In a few words, for the person.</summary>
    public static string Words(IReadOnlyList<Done> all)
    {
        if (all.Count == 0) return "No AI tool was found here.";
        var good = all.Where(d => d.IsGood).GroupBy(d => d.Word).Select(g => $"{string.Join(", ", g.Select(d => d.Name))}: {g.Key}.");
        return string.Join("\n", good.Concat(all.Where(d => !d.IsGood).Select(d => $"{d.Name}: {d.Word}")));
    }
}

/// <summary>Tells the hub which AI tools are here and which of them it is connected with, and does what the person asks for on the hub's page.</summary>
public sealed class Setup(Settings settings, IReadOnlyList<ToolSetup.Place> places, IReadOnlyList<DocsHook.Place> docs, string program, HttpMessageHandler? via = null, IReadOnlyList<Advice.Place>? advice = null, string[]? others = null)
{
    static readonly TimeSpan Often = TimeSpan.FromSeconds(30), Now = TimeSpan.FromMinutes(1);
    readonly IReadOnlyList<Advice.Place> _advice = advice ?? [];
    readonly Lock _turn = new();
    DateTimeOffset _keptAt;
    DateTimeOffset _at;
    object? _state;
    string _did = "";
    IReadOnlyList<ToolSetup.Done> _done = [];

    /// <summary>What was done because the page asked for it.</summary>
    public Action<IReadOnlyList<ToolSetup.Done>> Did { get; set; } = _ => { };

    /// <summary>For the report. The files are looked at now and then only.</summary>
    public object State(DateTimeOffset now)
    {
        if (_state is not null && now - _at < Often) return _state;
        _at = now;
        return _state = new
        {
            may = settings.HubConnects,
            docs = docs.Any(p => p.IsThere()) ? DocsHook.On(docs).Length > 0 : (bool?)null,
            tools = places.Where(p => p.IsThere()).Select(p => new { id = p.Id, name = p.Name, on = IsOn(p), first = _advice.FirstOrDefault(a => a.Id == p.Id) is { } a ? Advice.IsOn(a) : (bool?)null }).ToArray(),
            first = settings.First != false,
            others = others ?? [],
            history = History.Of(settings),
            did = _did,
            done = _done.Select(d => new { id = d.Id, name = d.Name, ok = d.IsGood, word = d.Word }).ToArray(),
        };
    }

    bool IsOn(ToolSetup.Place p)
    {
        try { return ToolSetup.Told(p) is (var url, not "") && url == settings.HubUrl + "/mcp"; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return false; }
    }

    /// <summary>From this computer's own settings window or command line.</summary>
    public async Task<List<ToolSetup.Done>> Connect(IReadOnlyCollection<string>? only = null, bool isOn = true)
    {
        var all = await ToolSetup.Connect(places, settings, only, isOn, via).ConfigureAwait(false);
        // Said only where something went wrong: it belongs to being connected.
        all.AddRange(Advise(isAsked: false).Where(d => !d.IsGood));
        return all;
    }

    // Only a tool that has the hub is told to look there.
    string[] Connected() => settings.HubUrl == "" ? [] : [.. places.Where(p => p.IsThere() && IsOn(p)).Select(p => p.Id)];

    /// <summary>Tells the connected tools to look in the hub first, where the person did not switch that off, and takes it out of all others.</summary>
    public List<ToolSetup.Done> Advise(bool isAsked = true)
    {
        lock (_turn)
        {
            var ids = settings.First != false ? Connected() : [];
            // Lines a person took out by hand stay out, unless it is asked for anew.
            var all = Advice.Set(_advice, isAsked ? ids : [.. ids.Where(id => !settings.Advised.Contains(id) || _advice.Any(a => a.Id == id && Advice.IsOn(a)))]);
            (settings.Advised, _state) = (ids, null);
            try { settings.Save(); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
            return all;
        }
    }

    /// <summary>The person's choice, from the settings window, the command line or the hub's page.</summary>
    public List<ToolSetup.Done> LookFirst(bool isOn)
    {
        settings.First = isOn;
        return Advise();
    }

    /// <summary>Now and then while the hub answers: a tool connected since, also by hand, is told too. Each only once, so that lines a person took out stay out.</summary>
    public void Keep(DateTimeOffset now)
    {
        if (now - _keptAt < Now || _advice.Count == 0) return;
        _keptAt = now;
        if (settings.First == false || Connected() is var ids && ids.All(settings.Advised.Contains)) return;
        var isFirst = settings.First is null;
        settings.First = true;
        var added = ids.Except(settings.Advised).ToList();
        var all = Advise(isAsked: false).Where(d => d.IsGood && added.Contains(d.Id)).ToList();
        if (all.Count > 0) Told(all, isFirst);
    }

    /// <summary>These tools were just told by themselves, and whether it is the first time.</summary>
    public Action<IReadOnlyList<ToolSetup.Done>, bool> Told { get; set; } = (_, _) => { };

    /// <summary>The hub got another address.</summary>
    public void Follow(string from, string to) { ToolSetup.Follow(places, from, to); _state = null; }

    /// <summary>What the hub's answer asks for. Tells whether there was something to do.</summary>
    public async Task<bool> Do(JsonElement answer)
    {
        if (answer.Get("setup") is not { ValueKind: JsonValueKind.Object } ask || ask.Text("id") is not { Length: > 0 } id || id == _did) return false;
        List<ToolSetup.Done> all = [];
        if (!settings.HubConnects) all.Add(new("", "This computer", false, "its settings do not let your server's page change anything here."));
        else
        {
            var isOn = !ask.IsTrue("off");
            var first = ask.Get("first")?.ValueKind switch { JsonValueKind.True => true, JsonValueKind.False => false, _ => (bool?)null };
            if (first is not null) settings.First = first;
            all = await Connect(ask.Get("tools") is { ValueKind: JsonValueKind.Array } some ? [.. some.EnumerateArray().Where(t => t.ValueKind == JsonValueKind.String).Select(t => t.GetString()!)] : null, isOn).ConfigureAwait(false);
            if (ask.IsTrue("docs") && docs.Any(p => p.IsThere()))
                try
                {
                    DocsHook.Set(docs, isOn, program);
                    settings.Docs = isOn;
                    settings.Save();
                    all.Add(new("docs", "Docs with each prompt", true, isOn ? $"on in {string.Join(", ", DocsHook.On(docs))}" : "off"));
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException) { all.Add(new("docs", "Docs with each prompt", false, e.Message)); }
        }
        if (settings.HubConnects && ask.Get("first") is { ValueKind: JsonValueKind.True or JsonValueKind.False } look)
            all.Add(new("first", "Look in Emberjar first", true, look.ValueKind == JsonValueKind.True ? _advice.Where(Advice.IsOn).Select(a => a.Name).ToArray() is { Length: > 0 } told ? $"on in {string.Join(", ", told)}" : "on, for each tool once it is connected" : "off"));
        // Less can always be asked for. It is told on this computer too, as what is said here then goes to the hub.
        if (ask.Text("history") is (History.New or History.All or History.Off) and var keep && (settings.HubConnects || keep == History.Off))
        {
            History.Set(settings, keep, DateTimeOffset.UtcNow);
            try { settings.Save(); all.Add(new("history", "Conversation history", true, History.Told(keep))); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { all.Add(new("history", "Conversation history", false, e.Message)); }
        }
        (_did, _done, _state) = (id, all, null);
        Did(all);
        return true;
    }
}
