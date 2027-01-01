using System.Globalization;
using System.Text.Json;

namespace LiveStatus;

/// <summary>A model that runs on this computer. Vram: how much of it lies in the graphics card's memory.</summary>
public sealed record LocalModel(string Name, long Size = 0, long Vram = 0, long Context = 0)
{
    public string Words
    {
        get
        {
            var where = Size <= 0 ? "" : Vram >= Size ? "all on the graphics card" : Vram <= 0 ? "on the processor" : $"{100 * Vram / Size} % on the graphics card";
            return string.Join(", ", new[] { $"{Name} is loaded", Size > 0 ? $"{(Size / 1e9).ToString("0.0", CultureInfo.InvariantCulture)} GB" : "", where, Context > 0 ? $"room for {Context / 1000}k tokens" : "" }.Where(s => s != ""));
        }
    }
}

/// <summary>
/// Ollama on this computer: which models it has, and which are loaded. Asked is only this computer itself, and never to load one. Models of
/// Ollama's cloud are listed too, but do not run here.
/// </summary>
public sealed class Ollama(HttpMessageHandler? via = null, string? address = null)
{
    static readonly TimeSpan Often = TimeSpan.FromSeconds(6), Seldom = TimeSpan.FromMinutes(5);
    readonly HttpClient _web = new(via ?? new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = false }, via is null) { Timeout = TimeSpan.FromSeconds(2), MaxResponseContentBufferSize = 2_000_000 };
    readonly string _at = address ?? AddressOf(Environment.GetEnvironmentVariable("OLLAMA_HOST"));
    DateTimeOffset _next, _nextNames;
    Task _asking = Task.CompletedTask;

    public static Ollama Here { get; } = new();
    public IReadOnlyList<LocalModel> Loaded { get; private set; } = [];
    public IReadOnlySet<string> Names { get; private set; } = new HashSet<string>();
    public bool IsUp { get; private set; }

    /// <summary>OLLAMA_HOST as Ollama reads it. One that listens everywhere is asked here, and one on another computer not at all.</summary>
    public static string AddressOf(string? told)
    {
        var host = (told ?? "").Trim().Trim('"', '\'');
        if (host.StartsWith("http://", StringComparison.OrdinalIgnoreCase)) host = host[7..];
        host = host.TrimEnd('/');
        // In an address such as [::1] colons are not the beginning of a port.
        var colon = host.LastIndexOf(':') is var last && last > host.LastIndexOf(']') ? last : -1;
        var port = colon >= 0 && int.TryParse(host[(colon + 1)..], out var n) && n is > 0 and < 65536 ? n : 11434;
        var name = colon >= 0 ? host[..colon] : host;
        return name is "" or "localhost" or "127.0.0.1" or "0.0.0.0" or "[::1]" or "[::]" ? $"http://{(name == "[::1]" ? name : "127.0.0.1")}:{port}" : "";
    }

    /// <summary>Asks in the background, now and then. What it said last can be read at any time.</summary>
    public Task Look(DateTimeOffset now)
    {
        if (_at == "" || Hub.IsEarly(now, _next, Often) || !_asking.IsCompleted) return _asking;
        _next = now + Often;
        return _asking = Task.Run(() => Ask(now));
    }

    async Task Ask(DateTimeOffset now)
    {
        try
        {
            using (var doc = JsonDocument.Parse(await _web.GetStringAsync(_at + "/api/ps").ConfigureAwait(false)))
                Loaded = [.. doc.RootElement.Items("models").Where(m => m.Text("name") != "").Take(20).Select(m => new LocalModel(m.Text("name"), m.Count("size"), m.Count("size_vram"), m.Count("context_length")))];
            IsUp = true;
            if (Hub.IsEarly(now, _nextNames, Seldom)) return;
            using var all = JsonDocument.Parse(await _web.GetStringAsync(_at + "/api/tags").ConfigureAwait(false));
            Names = all.RootElement.Items("models").Where(m => m.Text("remote_model") == "" && m.Text("remote_host") == "").Select(m => m.Text("name")).Where(n => n != "").ToHashSet(StringComparer.OrdinalIgnoreCase);
            _nextNames = now + Seldom;
        }
        // It does not run just now.
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException) { (Loaded, IsUp) = ([], false); }
    }

    /// <summary>Whether a coding tool that names this model lets it run here.</summary>
    public bool Has(string model) => model != "" && (Names.Contains(model) || Names.Contains(model + ":latest"));
}

/// <summary>Ollama's own chat window. Asked for are the model, the times and whether an answer is being written, never what was said.</summary>
public sealed class OllamaSource(string db, Ollama ollama)
{
    (string Mark, List<Told> Told) _known = ("", []);

    public static string DefaultPath() => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Ollama", "db.sqlite");
    public bool IsThere() => File.Exists(db) || Directory.Exists(Files.Home(".ollama"));

    public Found Find(DateTimeOffset now)
    {
        _ = ollama.Look(now);
        List<Told> told = [];
        string? problem = null;
        try { told = Sessions(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException or DllNotFoundException) { problem = "Its chats can't be read"; }
        return new(IsThere(), told, problem) { LimitsHint = [.. ollama.Loaded.Select(m => new Sub(Mark.Note, m.Words))] };
    }

    List<Told> Sessions()
    {
        FileInfo file = new(db), log = new(db + "-wal");
        if (!file.Exists) return [];
        var mark = $"{file.Length} {file.LastWriteTimeUtc.Ticks} {(log.Exists ? $"{log.Length} {log.LastWriteTimeUtc.Ticks}" : "")}";
        if (_known.Mark == mark) return _known.Told;
        var uri = HermesSource.UriOf(db, log.Exists && log.Length > 0 && File.Exists(db + "-shm"));
        const string last = "SELECT m.role, m.stream, COALESCE(m.model_name, ''), strftime('%s', m.updated_at), m.chat_id, COALESCE(m.model_cloud, 0) FROM messages m WHERE m.id IN (SELECT MAX(id) FROM messages GROUP BY chat_id) ORDER BY m.id DESC";
        var all = Sqlite.All(uri, last, 5).Select(r => new Told("Ollama", r[2], r[0] == "user" || r[1] == "1" ? Turn.Running : Turn.Done, Local.Seconds(r[3])) { Id = r[4] }).ToList();
        _known = (mark, all);
        return all;
    }
}

/// <summary>LM Studio: a file for each chat. Looked at are the model, the times and who spoke last.</summary>
public sealed class LmStudioSource(string home)
{
    const int Most = 4;
    readonly Dictionary<string, (long Mark, Told? Told)> _known = [];
    public static string DefaultHome() => Files.Home(".lmstudio");

    public Found Find(DateTimeOffset now)
    {
        var files = Local.Chats(home).OrderByDescending(f => f.LastWriteTimeUtc).Take(Most).ToList();
        foreach (var gone in _known.Keys.Except(files.Select(f => f.FullName)).ToList()) _known.Remove(gone);
        List<Told> all = [];
        foreach (var f in files)
        {
            if (!_known.TryGetValue(f.FullName, out var had) || had.Mark != f.LastWriteTimeUtc.Ticks) _known[f.FullName] = had = (f.LastWriteTimeUtc.Ticks, Session(f));
            if (had.Told is { } told) all.Add(told);
        }
        return new(Directory.Exists(home), all);
    }

    static Told? Session(FileInfo f)
    {
        try
        {
            using var doc = JsonDocument.Parse(Local.Read(f.FullName));
            var c = doc.RootElement;
            var last = c.Items("messages").LastOrDefault();
            if (last.ValueKind != JsonValueKind.Object) return null;
            var model = c.Get("lastUsedModel")?.Text("identifier") ?? "";
            return new("LM Studio", model, Local.Shown(last)?.Text("role") == "user" ? Turn.Running : Turn.Done, f.LastWriteTimeUtc) { Id = f.Name };
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException) { return null; }
    }
}

/// <summary>Jan: a folder for each chat, with a line for each message.</summary>
public sealed class JanSource(string data)
{
    readonly Dictionary<string, (string Mark, Told? Told)> _known = [];
    public static string DefaultData() => Path.Combine(OperatingSystem.IsWindows() ? Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData) : Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Jan", "data");

    public Found Find(DateTimeOffset now)
    {
        List<Told> all = [];
        var files = Local.Threads(data).OrderByDescending(f => f.LastWriteTimeUtc).Take(4).ToList();
        foreach (var gone in _known.Keys.Except(files.Select(f => f.FullName)).ToList()) _known.Remove(gone);
        foreach (var f in files)
        {
            var mark = $"{f.Length} {f.LastWriteTimeUtc.Ticks}";
            if (!_known.TryGetValue(f.FullName, out var had) || had.Mark != mark)
                try { _known[f.FullName] = had = (mark, Session(f)); }
                // What was known stays, and it is looked at again.
                catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException) { }
            if (had.Told is { } told) all.Add(told);
        }
        return new(Directory.Exists(data), all);
    }

    // Opened so that Jan can still write to it, or do away with it.
    static Told? Session(FileInfo f)
    {
        using var file = new FileStream(f.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var text = new StreamReader(file);
        var last = "{}";
        while (text.ReadLine() is { } line) if (line.Trim() != "") last = line;
        using var doc = JsonDocument.Parse(last);
        return doc.RootElement.Text("role") is ("user" or "assistant") and var who ? new("Jan", "", who == "user" ? Turn.Running : Turn.Done, f.LastWriteTimeUtc) { Id = f.Directory!.Name } : null;
    }
}

/// <summary>What the readers of local AI programs share.</summary>
public static class Local
{
    /// <summary>Those whose models run on this computer, by the ids of the tools and of the providers other tools name.</summary>
    public static bool IsHere(string provider) => provider.ToLowerInvariant() is "ollama" or "lmstudio" or "lm-studio" or "llama.cpp" or "llamacpp" or "llama-server" or "jan" or "localai" or "vllm" or "mlx" or "koboldcpp" or "gpt4all" or "local";

    public static IEnumerable<FileInfo> Chats(string home) => Within(new(Path.Combine(home, "conversations")), 4);
    static IEnumerable<FileInfo> Within(DirectoryInfo folder, int deep) => Files.In(folder, "*.conversation.json").Concat(deep == 0 ? [] : Files.Dirs(folder).SelectMany(d => Within(d, deep - 1)));
    public static IEnumerable<FileInfo> Threads(string data) => Files.Dirs(new(Path.Combine(data, "threads"))).Where(d => !d.Name.StartsWith('.')).SelectMany(d => Files.In(d, "messages.jsonl"));

    /// <summary>A message can have been answered several times: the one that shows.</summary>
    public static JsonElement? Shown(JsonElement message)
    {
        var all = message.Items("versions").ToList();
        return all.Count == 0 ? null : all[(int)Math.Clamp(message.Count("currentlySelected"), 0, all.Count - 1)];
    }

    /// <summary>LM Studio writes when a step began into its name.</summary>
    public static DateTimeOffset? Began(JsonElement step) => long.TryParse(step.Text("stepIdentifier").Split('-')[0], out var ms) && ms is > 1_000_000_000_000 and < 10_000_000_000_000 ? DateTimeOffset.FromUnixTimeMilliseconds(ms) : null;

    public static DateTimeOffset? Seconds(string s) => long.TryParse(s, out var t) && t > 0 ? DateTimeOffset.FromUnixTimeSeconds(t) : null;

    public static byte[] Read(string path)
    {
        using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        if (file.Length > 128 * 1024 * 1024) throw new IOException("too large");
        var all = new byte[file.Length];
        return all[..file.ReadAtLeast(all, all.Length, false)];
    }
}
