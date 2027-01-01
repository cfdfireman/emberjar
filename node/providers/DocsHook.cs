using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace LiveStatus;

/// <summary>
/// Docs and earlier conversations for each prompt, on by itself once this computer's own hub has answered, unless the person switched it off: Claude Code, Codex and Gemini CLI then run this app when a prompt is sent.
/// It hands the prompt to the person's own hub, with the names of the packages in it that the project uses, and gives back the
/// passages found there. Nothing of the prompt is kept here or there. Whatever goes wrong, the prompt goes on without them.
/// </summary>
public static partial class DocsHook
{
    public const string Argument = "--emberjar-docs";
    static readonly TimeSpan Patience = TimeSpan.FromSeconds(8);
    const int Largest = 1024 * 1024, Most = 60, Highest = 6;

    /// <summary>A tool's file of hooks, what it calls the moment a prompt is sent, and its own measure of ten seconds.</summary>
    public sealed record Place(string Name, string Path, string Event, int Patience, Func<bool> IsThere, Form Form = Form.Shell, string Argument = DocsHook.Argument);

    /// <summary>How a tool starts it. It matters only for a path with a space: PowerShell needs a sign before the quotes, and Claude Code may use either shell on Windows, but can also do without one. Alone: always without one, and should it fail, the tool goes on as if there were none.</summary>
    public enum Form { Shell, PowerShell, Direct, Alone }

    public static IReadOnlyList<Place> Places() =>
    [
        In("Claude Code", ClaudeSource.DefaultHome(), "settings.json", "UserPromptSubmit", 10, Form.Direct),
        In("Codex", CodexSource.DefaultHome(), "hooks.json", "UserPromptSubmit", 10),
        // Its folder is also used by other programs of Google.
        In("Gemini CLI", GeminiSource.DefaultFolder(), "settings.json", "BeforeAgent", 10_000, OperatingSystem.IsWindows() ? Form.PowerShell : Form.Shell, true),
    ];
    static Place In(string name, string home, string file, string on, int patience, Form form = Form.Shell, bool needsFile = false)
    {
        var path = System.IO.Path.Combine(home, file);
        return new(name, path, on, patience, () => needsFile ? File.Exists(path) : Directory.Exists(home), form);
    }

    // The entry as text, where it is one of this app's.
    static string? CommandOf(JsonNode? hook, string argument) => hook is JsonObject o && (Has(o["command"], argument) || o["args"] is JsonArray args && args.Any(a => Has(a, argument))) ? o.ToJsonString() : null;
    static bool Has(JsonNode? part, string argument) => part is JsonValue v && v.TryGetValue(out string? s) && s.Contains(argument);
    static IEnumerable<string> Own(JsonObject hooks, Place p) => hooks[p.Event] is JsonArray all ? all.OfType<JsonObject>().SelectMany(g => g["hooks"] as JsonArray ?? []).Select(h => CommandOf(h, p.Argument)).OfType<string>() : [];

    // All shells take a path with / in it, and one with a space only in quotes.
    static JsonObject Entry(string program, Place p)
    {
        var path = program.Replace('\\', '/');
        JsonObject entry = new() { ["type"] = "command" };
        if (path.Contains(' ') && p.Form == Form.Direct || p.Form == Form.Alone) (entry["command"], entry["args"]) = (path, new JsonArray(p.Argument));
        else entry["command"] = $"{(!path.Contains(' ') ? path : p.Form == Form.PowerShell ? $"& \"{path}\"" : $"\"{path}\"")} {p.Argument}";
        entry["timeout"] = p.Patience;
        if (p.Form == Form.Alone) entry["onFailure"] = "continue";
        return entry;
    }

    /// <summary>The tools it is on for.</summary>
    public static string[] On(IReadOnlyList<Place> places) => [.. places.Where(p =>
    {
        try { return Own(HookFile.Read(p.Path).Hooks, p).Any(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return false; }
    }).Select(p => p.Name)];

    /// <summary>Adds or takes away its own entry in each tool that is set up here, and leaves all else as it is.</summary>
    public static void Set(IReadOnlyList<Place> places, bool isOn, string program)
    {
        List<string> problems = [];
        foreach (var p in places.Where(p => isOn ? p.IsThere() : File.Exists(p.Path)))
            try
            {
                var file = HookFile.Read(p.Path);
                var own = Own(file.Hooks, p).ToList();
                if (isOn ? own is [var one] && one == Entry(program, p).ToJsonString() : own.Count == 0) continue;
                if (file.Hooks[p.Event] is not (null or JsonArray)) throw new IOException($"{p.Path} has an unknown form, so nothing was changed.");
                var all = file.Hooks[p.Event] as JsonArray ?? new();
                foreach (var group in all.OfType<JsonObject>().ToList())
                {
                    if (group["hooks"] is not JsonArray hooks || !hooks.Any(h => CommandOf(h, p.Argument) is not null)) continue;
                    foreach (var h in hooks.Where(h => CommandOf(h, p.Argument) is not null).ToList()) hooks.Remove(h);
                    if (hooks.Count == 0) all.Remove(group);
                }
                if (isOn) all.Add(new JsonObject { ["hooks"] = new JsonArray(Entry(program, p)) });
                if (all.Count == 0) file.Hooks.Remove(p.Event);
                else if (all.Parent is null) file.Hooks[p.Event] = all;
                HookFile.Write(p.Path, file);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { problems.Add($"{p.Name}: {e.Message}"); }
        if (problems.Count > 0) throw new IOException(string.Join("\n", problems));
    }

    /// <summary>
    /// Switches it on, once, when the hub has answered and the person has not chosen yet. Gives back the tools it is now on for, to tell the
    /// person, or none where there was nothing to do.
    /// </summary>
    public static string[] ByDefault(Settings settings, bool isConnected, IReadOnlyList<Place> places, string program)
    {
        if (!isConnected || settings.Docs is not null || settings.HubUrl == "") return [];
        var before = On(places);
        // Not tried again and again where a file can't be written: the settings window says why.
        settings.Docs = true;
        try { settings.Save(); Set(places, true, program); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        return [.. On(places).Except(before)];
    }

    /// <summary>Once this app took the place of the other one, or was moved, the entries have to name it.</summary>
    public static void Follow(IReadOnlyList<Place> places, string program)
    {
        try { if (On(places) is { Length: > 0 } on) Set([.. places.Where(p => on.Contains(p.Name))], true, program); }
        catch (IOException) { }
    }

    /// <summary>Run by the tool. Its answer is always one that lets the prompt go on.</summary>
    public static async Task Run(Stream from, Stream to, Settings settings, HttpMessageHandler? via = null)
    {
        JsonObject answer = new();
        try
        {
            using var text = new StreamReader(from, Encoding.UTF8);
            using var doc = JsonDocument.Parse((await text.ReadToEndAsync().ConfigureAwait(false)).TrimStart('\uFEFF'));
            var (e, on) = (doc.RootElement, doc.RootElement.Text("hook_event_name"));
            var prompt = e.Text("prompt").Trim();
            // A command of the tool itself, or a turn that began by itself.
            if (settings is { HubUrl: not "", HubToken: not "" } && on is "UserPromptSubmit" or "BeforeAgent" && prompt != "" && prompt[0] is not ('/' or '<'))
                if (await Ask(prompt, e.Text("cwd"), e.Text("session_id"), settings, via).ConfigureAwait(false) is { Length: > 0 } found)
                    answer["hookSpecificOutput"] = new JsonObject { ["hookEventName"] = on, ["additionalContext"] = found };
        }
        catch (Exception x) when (x is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException or HttpRequestException or OperationCanceledException) { }
        await to.WriteAsync(Encoding.UTF8.GetBytes(answer.ToJsonString())).ConfigureAwait(false);
        await to.FlushAsync().ConfigureAwait(false);
    }

    internal static async Task<string> Ask(string prompt, string folder, string session, Settings settings, HttpMessageHandler? via)
    {
        // What is said here is for the person's own server only, not for a device that has its address now.
        if (settings.HubProves == settings.HubUrl && !await new Finder(via).IsOurs(settings.HubUrl, settings.HubToken, default).ConfigureAwait(false)) return "";
        using var web = new HttpClient(via ?? new SocketsHttpHandler { AllowAutoRedirect = false, ConnectTimeout = TimeSpan.FromSeconds(2) }, via is null) { Timeout = Patience, MaxResponseContentBufferSize = 100_000 };
        // What a person pastes can be long; its beginning says what it is about.
        if (prompt.Length > 8000) prompt = prompt[..8000];
        var body = JsonSerializer.Serialize(new { prompt, session, project = ProjectOf(folder), past = settings.History, deps = DepsOf(folder).Where(d => IsIn(d.Name, prompt)).Take(Most).Select(d => new { name = d.Name, kind = d.Kind, version = d.Version }) });
        using var ask = new HttpRequestMessage(HttpMethod.Post, settings.HubUrl + "/api/lookup") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", settings.HubToken);
        using var answer = await web.SendAsync(ask).ConfigureAwait(false);
        if (!answer.IsSuccessStatusCode) return "";
        using var doc = JsonDocument.Parse(await answer.Content.ReadAsStringAsync().ConfigureAwait(false));
        return doc.RootElement.Text("text");
    }

    // Only packages the prompt may be about leave this computer; the hub looks closer.
    static bool IsIn(string name, string prompt)
    {
        var last = name[(name.LastIndexOf('/') + 1)..];
        var bare = JsEnd().Replace(last, "");
        return Flat(prompt).Contains(Flat(bare == "" ? last : bare), StringComparison.Ordinal);
        static string Flat(string s) => string.Concat(s.Where(char.IsLetterOrDigit)).ToLowerInvariant();
    }

    /// <summary>The names a project goes by: of the folder, and of the one its repository begins in. Work left for it is found by them.</summary>
    public static string[] ProjectOf(string folder)
    {
        if (folder == "" || !Path.IsPathFullyQualified(folder) || folder.StartsWith(@"\\", StringComparison.Ordinal)) return [];
        List<string> names = [Files.NameOf(folder)];
        var at = new DirectoryInfo(folder);
        for (var up = 0; up < Highest && at is not null; up++, at = at.Parent) if (Path.Exists(Path.Combine(at.FullName, ".git"))) { names.Add(at.Name); break; }
        return [.. names.Where(n => n != "").Distinct()];
    }

    public sealed record Dep(string Name, string Kind, string Version);

    /// <summary>What the project in this folder, or around it, uses. Packages that come from elsewhere than a registry are left out: their names are nobody's business.</summary>
    public static List<Dep> DepsOf(string folder)
    {
        List<Dep> all = [];
        if (folder == "" || !Path.IsPathFullyQualified(folder) || folder.StartsWith(@"\\", StringComparison.Ordinal)) return all;
        var at = new DirectoryInfo(folder);
        for (var up = 0; up < Highest && at is not null; up++, at = at.Parent)
        {
            if (Text("package.json") is { } package) all.AddRange(InPackage(package));
            foreach (var f in Files.In(at, "requirements*.txt").Take(5)) if (Text(f.Name) is { } list) all.AddRange(list.Split('\n').Select(InRequirement).OfType<Dep>());
            if (Text("pyproject.toml") is { } project) all.AddRange(InProject(project));
            if (Path.Exists(Path.Combine(at.FullName, ".git"))) break;
        }
        // The nearest one counts.
        return [.. all.DistinctBy(d => d.Kind + d.Name.ToLowerInvariant())];

        string? Text(string name)
        {
            var file = new FileInfo(Path.Combine(at!.FullName, name));
            try { return file.Exists && file.Length < Largest ? File.ReadAllText(file.FullName) : null; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return null; }
        }
    }

    [GeneratedRegex(@"[.-]?js$", RegexOptions.IgnoreCase)] private static partial Regex JsEnd();
    [GeneratedRegex(@"\d+(\.\d+)*")] private static partial Regex Number();
    [GeneratedRegex(@"^\s*([A-Za-z0-9][\w.-]*)\s*(?:\[[^\]]*\])?\s*([=<>~!^(;,].*)?$")] private static partial Regex Requirement();
    [GeneratedRegex(@"^\s*""?([A-Za-z0-9][\w.-]*)""?\s*=\s*(.+)$")] private static partial Regex Line();
    [GeneratedRegex(@"[""']([^""']+)[""']")] private static partial Regex Quoted();

    static string VersionIn(string s) => Number().Match(s).Value;

    static IEnumerable<Dep> InPackage(string json)
    {
        JsonDocument doc;
        try { doc = JsonDocument.Parse(json, new() { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip }); }
        catch (JsonException) { yield break; }
        using (doc)
            foreach (var part in new[] { "dependencies", "devDependencies", "peerDependencies" })
            {
                if (doc.RootElement.Get(part) is not { ValueKind: JsonValueKind.Object } list) continue;
                foreach (var d in list.EnumerateObject())
                {
                    var from = d.Value.ValueKind == JsonValueKind.String ? d.Value.GetString()! : "";
                    // file:, link:, workspace:, an address or owner/repo.
                    if (from.Contains(':') || from.Contains('/')) continue;
                    yield return new(d.Name, "npm", VersionIn(from));
                }
            }
    }

    static Dep? InRequirement(string line)
    {
        var bare = line.Split('#')[0].TrimEnd();
        return Requirement().Match(bare) is { Success: true } m ? new(m.Groups[1].Value, "pypi", VersionIn(m.Groups[2].Value.Split(';')[0])) : null;
    }

    static IEnumerable<Dep> InProject(string toml)
    {
        var (part, isList) = ("", false);
        foreach (var raw in toml.Split('\n'))
        {
            var line = raw.Trim();
            if (!isList && line.StartsWith('[')) { part = line.Trim('[', ']', ' '); continue; }
            var isPoetry = part.StartsWith("tool.poetry", StringComparison.Ordinal) && part.EndsWith("dependencies", StringComparison.Ordinal);
            if (isPoetry)
            {
                if (Line().Match(line) is { Success: true } e && e.Groups[1].Value != "python" && !e.Groups[2].Value.Contains("path") && !e.Groups[2].Value.Contains("git")) yield return new(e.Groups[1].Value, "pypi", VersionIn(e.Groups[2].Value));
                continue;
            }
            var isGroup = part is "project.optional-dependencies" or "dependency-groups";
            if (!isList)
            {
                if (!(isGroup || part == "project" && line.StartsWith("dependencies", StringComparison.Ordinal)) || line.IndexOf('=') is var eq && eq < 0) continue;
                line = line[(line.IndexOf('=') + 1)..];
                isList = true;
            }
            foreach (Match q in Quoted().Matches(line)) if (InRequirement(q.Groups[1].Value) is { } d) yield return d;
            if (line.EndsWith(']')) isList = false;
        }
    }
}

/// <summary>A tool's own file of hooks, changed as little as can be. One it does not understand is not touched.</summary>
public static class HookFile
{
    public sealed record Content(JsonObject Root, JsonObject Hooks, string? Before);

    /// <summary>The same name twice, at any depth, would else be noticed only once it is looked into.</summary>
    public static readonly JsonDocumentOptions Strict = new() { AllowDuplicateProperties = false };

    public static Content Read(string path)
    {
        var text = File.Exists(path) ? File.ReadAllText(path) : null;
        JsonObject root;
        try { root = string.IsNullOrWhiteSpace(text) ? new() : JsonNode.Parse(text, documentOptions: HookFile.Strict) as JsonObject ?? throw new JsonException(); }
        catch (JsonException) { throw new IOException($"{path} is not plain JSON, so nothing was changed."); }
        if (root["hooks"] is null or JsonObject) return new(root, root["hooks"] as JsonObject ?? new(), text);
        throw new IOException($"{path} has an unknown form, so nothing was changed.");
    }

    public static readonly JsonSerializerOptions Nice = new() { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static void Write(string path, Content file)
    {
        if (file.Hooks.Parent is null && file.Hooks.Count > 0) file.Root["hooks"] = file.Hooks;
        else if (file.Hooks.Count == 0) file.Root.Remove("hooks");
        Save(path, file.Before, file.Root.ToJsonString(Nice), ".before-live-status");
    }

    /// <summary>Puts the text in place at one stroke, and keeps a copy of the file as it was before the first change.</summary>
    public static void Save(string path, string? before, string text, string copy)
    {
        // Copied as a file, so that who may read it stays the same: there may be keys in it.
        if (before is not null && !File.Exists(path + copy)) File.Copy(path, path + copy);
        // One that is a link to a file elsewhere stays a link.
        var to = before is null ? path : File.ResolveLinkTarget(path, true)?.FullName ?? path;
        File.WriteAllText(to + ".new", "");
        // Before anything is in it: there may be keys.
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(to + ".new", before is null ? UnixFileMode.UserRead | UnixFileMode.UserWrite : File.GetUnixFileMode(to));
        File.WriteAllText(to + ".new", text);
        File.Move(to + ".new", to, overwrite: true);
    }
}
