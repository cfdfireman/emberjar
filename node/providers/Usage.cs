using System.Globalization;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace LiveStatus;

/// <summary>Tokens by the price they have. In are those that were neither read from nor written to the cache.</summary>
public readonly record struct Count(long In, long Read, long Write, long WriteLong, long Out)
{
    public static Count operator +(Count a, Count b) => new(a.In + b.In, a.Read + b.Read, a.Write + b.Write, a.WriteLong + b.WriteLong, a.Out + b.Out);
    public static Count operator -(Count a, Count b) => new(a.In - b.In, a.Read - b.Read, a.Write - b.Write, a.WriteLong - b.WriteLong, a.Out - b.Out);
    public static Count Max(Count a, Count b) => new(Math.Max(a.In, b.In), Math.Max(a.Read, b.Read), Math.Max(a.Write, b.Write), Math.Max(a.WriteLong, b.WriteLong), Math.Max(a.Out, b.Out));
    public bool IsNone => this == default;
    /// <summary>All that was sent, which decides whether a request counts as a long one.</summary>
    public long Sent => In + Read + Write + WriteLong;
}

/// <summary>What was used of one model in one session on one day. Kind: what changes the price: "here" where the tool says that the model runs on this computer, "fast", "us", and how long the requests were.</summary>
public sealed record UseKey(string Tool, string Session, string Day, string Model, string Kind, string Project);

/// <summary>
/// Counts the tokens the AI tools write down for each answer, for what it costs. Read are numbers, the model, the time and the project's name,
/// never what was said. Logs that only grow are read on from where the last look ended.
/// </summary>
public sealed class Usage(Talks.Places places, Func<string, bool> isLocal, Func<IReadOnlyCollection<string>> off)
{
    public static readonly TimeSpan Back = TimeSpan.FromDays(31);
    sealed class Log { public long At; public string Model = "", Project = ""; public Count Total; public DateTimeOffset? Begun; }
    sealed record Answer(UseKey Key, Count Count);
    readonly Dictionary<string, Log> _logs = [];
    readonly Dictionary<string, string> _marks = [];
    // An answer is written down in several lines, and again where a session goes on in another file: by its id it counts once.
    readonly Dictionary<UInt128, Answer> _answers = [];
    readonly Dictionary<UseKey, Count> _all = [];
    readonly HashSet<UseKey> _new = [];

    /// <summary>Whether it cost nothing: by what the tool wrote down, or because a model of that name is in this computer's own Ollama, which may be known only later.</summary>
    public bool IsLocal(UseKey key) => key.Kind.StartsWith("here", StringComparison.Ordinal) || isLocal(key.Model);

    /// <summary>What has changed since it was last taken.</summary>
    public IReadOnlyList<(UseKey Key, Count Count)> Take()
    {
        var all = _new.Select(k => (k, _all[k])).ToList();
        _new.Clear();
        return all;
    }
    public IReadOnlyList<(UseKey Key, Count Count)> Everything() => [.. _all.Select(x => (x.Key, x.Value))];
    /// <summary>These did not arrive.</summary>
    public void Again(IEnumerable<UseKey> keys) => _new.UnionWith(keys);

    DateTimeOffset _sweptAt;
    /// <summary>How many answers are known, for the tests.</summary>
    public int Known => _answers.Count;
    // What is older than what is looked at can't come again.
    void Sweep(DateTimeOffset now, DateTimeOffset since)
    {
        if ((now - _sweptAt).Duration() < TimeSpan.FromDays(1)) return;
        _sweptAt = now;
        var first = DayOf(since - TimeSpan.FromDays(1));
        foreach (var (print, a) in _answers) if (string.CompareOrdinal(a.Key.Day, first) < 0) _answers.Remove(print);
        foreach (var path in _logs.Keys.Concat(_marks.Keys).Where(p => !File.Exists(p)).ToList()) { _logs.Remove(path); _marks.Remove(path); }
    }

    public void Look(DateTimeOffset now, CancellationToken stop = default)
    {
        var since = now - Back;
        Sweep(now, since);
        IEnumerable<(string Id, Action Do)> all =
        [
            ("claude", () => Claude(since, stop)), ("codex", () => Codex(since, stop)), ("gemini", () => Gemini(since)), ("qwen", () => Qwen(since, stop)),
            ("opencode", () => OpenCode(places.OpenCode, "opencode", since)), ("kilo", () => OpenCode(places.Kilo, "kilo", since)), ("hermes", () => Hermes(since)),
            ("lmstudio", () => LmStudio(since)), ("anythingllm", () => AnythingLlm(since)),
        ];
        foreach (var (id, act) in all)
        {
            stop.ThrowIfCancellationRequested();
            if (off().Contains(id)) continue;
            // One tool's trouble must not keep the others out.
            try { act(); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException or DllNotFoundException or JsonException) { }
        }
    }

    void Add(string id, UseKey key, Count count)
    {
        if (count.IsNone || key.Model == "") return;
        var print = Print($"{key.Tool}|{id}");
        if (_answers.TryGetValue(print, out var had))
        {
            // It is told as often as it grows. Each number only goes up.
            var most = Count.Max(had.Count, count);
            if (most == had.Count) return;
            _answers[print] = had with { Count = most };
            (key, count) = (had.Key, most - had.Count);
        }
        else _answers[print] = new(key, count);
        _all[key] = _all.GetValueOrDefault(key) + count;
        _new.Add(key);
    }

    static UInt128 Print(string s) => BitConverter.ToUInt128(SHA256.HashData(Encoding.UTF8.GetBytes(s)));
    static string Short(string s) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(s)))[..16].ToLowerInvariant();
    static string DayOf(DateTimeOffset at) => at.ToLocalTime().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>Makers take more for a long request, each from another length on.</summary>
    static string KindOf(Count c, string more = "")
    {
        var length = c.Sent > 272_000 ? "272k" : c.Sent > 200_000 ? "200k" : c.Sent > 100_000 ? "100k" : "";
        return string.Join(" ", new[] { more, length }.Where(s => s != ""));
    }

    UseKey Key(string tool, string session, DateTimeOffset at, string model, string project, Count c, string more = "", bool here = false) =>
        new(tool, Short(session), DayOf(at), model, KindOf(c, here ? ("here " + more).Trim() : more), project);

    // --- logs that only grow ---

    /// <summary>Each new whole line that has one of these words in it, as bytes: most of a log is of no use here, and is not even made into text.</summary>
    void Lines(FileInfo f, CancellationToken stop, Action<Log, JsonElement> with, params byte[][] words)
    {
        if (!_logs.TryGetValue(f.FullName, out var log)) _logs[f.FullName] = log = new();
        if (f.Length == log.At) return;
        // It was written anew. What it had counts on.
        if (f.Length < log.At) (log.At, log.Total) = (0, default);
        using var file = new FileStream(f.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1);
        file.Position = log.At;
        var buffer = new byte[1 << 20];
        for (var have = 0; ;)
        {
            stop.ThrowIfCancellationRequested();
            var n = file.Read(buffer, have, buffer.Length - have);
            if (n == 0) return;
            have += n;
            var start = 0;
            for (int end; (end = buffer.AsSpan(start, have - start).IndexOf((byte)'\n')) >= 0; start += end + 1)
            {
                var line = buffer.AsMemory(start, end);
                if (!words.Any(w => line.Span.IndexOf(w) >= 0)) continue;
                try { using var doc = JsonDocument.Parse(line); with(log, doc.RootElement); }
                catch (Exception e) when (e is JsonException or InvalidOperationException) { }
            }
            log.At += start;
            buffer.AsSpan(start, have - start).CopyTo(buffer);
            have -= start;
            // A single line longer than all this: more room for it.
            if (have == buffer.Length) Array.Resize(ref buffer, buffer.Length * 2);
        }
    }

    static IEnumerable<FileInfo> Fresh(IEnumerable<FileInfo> files, DateTimeOffset since) => files.Where(f => f.LastWriteTimeUtc >= since.UtcDateTime).OrderBy(f => f.CreationTimeUtc);

    void Claude(DateTimeOffset since, CancellationToken stop)
    {
        if (places.Claude == "") return;
        // Agents have files of their own, in a folder named as the session.
        var files = Files.Dirs(new(Path.Combine(places.Claude, "projects"))).SelectMany(p => Files.In(p, "*.jsonl").Concat(Files.Dirs(p).SelectMany(s => Files.Dirs(s).Where(a => a.Name == "subagents").SelectMany(a => Files.In(a, "*.jsonl").Concat(Files.Dirs(a).SelectMany(d => Files.In(d, "*.jsonl").Concat(Files.Dirs(d).SelectMany(x => Files.In(x, "*.jsonl")))))))));
        foreach (var f in Fresh(files, since))
            Lines(f, stop, (log, e) =>
            {
                if (Files.NameOf(e.Text("cwd")) is { Length: > 0 } at && log.Project == "") log.Project = at;
                if (e.Text("type") != "assistant" || e.Get("message") is not { ValueKind: JsonValueKind.Object } m || m.Get("usage") is not { ValueKind: JsonValueKind.Object } u || Json.Later(null, e.Text("timestamp")) is not { } when || when < since) return;
                var model = m.Text("model");
                if (model is "" or "<synthetic>") return;
                var made = u.Get("cache_creation") is { ValueKind: JsonValueKind.Object } c ? (Short: c.Count("ephemeral_5m_input_tokens"), Long: c.Count("ephemeral_1h_input_tokens")) : (0, 0);
                if (made.Short + made.Long == 0) made.Short = u.Count("cache_creation_input_tokens");
                Count count = new(u.Count("input_tokens"), u.Count("cache_read_input_tokens"), made.Short, made.Long, u.Count("output_tokens"));
                var more = string.Join(" ", new[] { u.Text("speed") == "fast" ? "fast" : "", u.Text("inference_geo") == "us" ? "us" : "" }.Where(s => s != ""));
                Add($"{m.Text("id")}|{e.Text("requestId")}", Key("claude", e.Text("sessionId") is { Length: > 0 } s ? s : f.Name, when, model, log.Project, count, more), count);
            }, "\"usage\""u8.ToArray());
    }

    void Codex(DateTimeOffset since, CancellationToken stop)
    {
        if (places.Codex == "") return;
        IEnumerable<FileInfo> In(DirectoryInfo d, int deep) => Files.In(d, "rollout-*.jsonl").Concat(deep == 0 ? [] : Files.Dirs(d).SelectMany(x => In(x, deep - 1)));
        foreach (var f in Fresh(In(new(Path.Combine(places.Codex, "sessions")), 3).Concat(In(new(Path.Combine(places.Codex, "archived_sessions")), 3)), since))
            Lines(f, stop, (log, e) =>
            {
                if (e.Get("payload") is not { ValueKind: JsonValueKind.Object } p) return;
                var when = Json.Later(null, e.Text("timestamp"));
                switch (e.Text("type"))
                {
                    case "session_meta": log.Begun ??= when; if (log.Project == "") log.Project = Files.NameOf(p.Text("cwd")); return;
                    case "turn_context": if (p.Text("model") is { Length: > 0 } model) log.Model = model; return;
                }
                if (p.Text("type") != "token_count" || p.Get("info") is not { ValueKind: JsonValueKind.Object } info || info.Get("total_token_usage") is not { ValueKind: JsonValueKind.Object } total || when is not { } at) return;
                static Count Of(JsonElement t) => new(Math.Max(0, t.Count("input_tokens") - t.Count("cached_input_tokens")), t.Count("cached_input_tokens"), 0, 0, t.Count("output_tokens"));
                var (now, before) = (Of(total), log.Total);
                log.Total = now;
                // A session that goes on from another one begins with a copy of what was in that.
                if (at < since || log.Begun is { } begun && at < begun) return;
                var step = now - before;
                if (step.In < 0 || step.Read < 0 || step.Out < 0) step = info.Get("last_token_usage") is { ValueKind: JsonValueKind.Object } last ? Of(last) : default;
                // An agent's file begins with the sum of the one it came from.
                else if (before.IsNone && info.Get("last_token_usage") is { ValueKind: JsonValueKind.Object } first && Of(first) is var one && one.Sent + one.Out < step.Sent + step.Out) step = one;
                Add($"{f.Name}|{now.Sent}|{now.Out}", Key("codex", f.Name, at, log.Model, log.Project, step), step);
            }, "\"token_count\""u8.ToArray(), "\"turn_context\""u8.ToArray(), "\"session_meta\""u8.ToArray());
    }

    void Qwen(DateTimeOffset since, CancellationToken stop)
    {
        if (places.Qwen == "") return;
        foreach (var f in Fresh(new[] { "projects", "tmp" }.SelectMany(n => Files.Dirs(new(Path.Combine(places.Qwen, n)))).SelectMany(p => Files.Dirs(p).Where(d => d.Name == "chats")).SelectMany(d => Files.In(d, "*.jsonl")), since))
            Lines(f, stop, (log, e) =>
            {
                if (e.Get("usageMetadata") is not { ValueKind: JsonValueKind.Object } u || Json.Later(null, e.Text("timestamp")) is not { } at || at < since) return;
                var read = u.Count("cachedContentTokenCount");
                Count count = new(Math.Max(0, u.Count("promptTokenCount") - read), read, 0, 0, u.Count("candidatesTokenCount") + u.Count("thoughtsTokenCount"));
                Add($"{f.Name}|{e.Text("uuid")}", Key("qwen", f.Name, at, e.Text("model"), Files.NameOf(e.Text("cwd")), count), count);
            }, "\"usageMetadata\""u8.ToArray());
    }

    // --- files that are written anew ---

    /// <summary>Reads what has changed. Only what could be read counts as known: else the last answers in it would never be counted.</summary>
    void IfNew(string path, string mark, Action read)
    {
        if (_marks.GetValueOrDefault(path) == mark) return;
        try { read(); }
        // It will not get better by reading it again.
        catch (JsonException) { }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException) { return; }
        _marks[path] = mark;
    }

    void Gemini(DateTimeOffset since)
    {
        if (places.Gemini == "") return;
        foreach (var p in Files.Dirs(new(Path.Combine(places.Gemini, "tmp"))))
            foreach (var f in Fresh(Files.Dirs(p).Where(d => d.Name == "chats").SelectMany(d => Files.In(d, "*.json*").Concat(Files.Dirs(d).SelectMany(x => Files.In(x, "*.json*")))), since))
            {
                IfNew(f.FullName, $"{f.Length} {f.LastWriteTimeUtc.Ticks}", () =>
                {
                    var text = Encoding.UTF8.GetString(Local.Read(f.FullName));
                    foreach (var line in f.Extension == ".json" ? [text] : text.Split('\n').Where(l => l.Contains("\"tokens\"")))
                        try
                        {
                            using var doc = JsonDocument.Parse(line);
                            var e = doc.RootElement;
                            var about = e.Get("$set") ?? e;
                            foreach (var m in about.Get("messages")?.ValueKind == JsonValueKind.Array ? about.Items("messages") : [e])
                            {
                                if (m.Get("tokens") is not { ValueKind: JsonValueKind.Object } t || Json.Later(null, m.Text("timestamp")) is not { } at || at < since) continue;
                                var read = t.Count("cached");
                                Count count = new(Math.Max(0, t.Count("input") - read) + t.Count("tool"), read, 0, 0, t.Count("output") + t.Count("thoughts"));
                                Add($"{f.Name}|{m.Text("id")}", Key("gemini", f.Name, at, m.Text("model"), GeminiProject(p), count), count);
                            }
                        }
                        catch (JsonException) { }
                });
            }
    }

    // The folder is named after the project, or after a hash of its path, which says nothing to anybody.
    static string GeminiProject(DirectoryInfo p)
    {
        try { if (Path.Combine(p.FullName, ".project_root") is var root && File.Exists(root)) return Files.NameOf(File.ReadAllText(root).Trim()); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        return p.Name.Length == 64 ? "" : p.Name;
    }

    void LmStudio(DateTimeOffset since)
    {
        if (places.LmStudio == "") return;
        foreach (var f in Fresh(Local.Chats(places.LmStudio), since))
        {
            IfNew(f.FullName, $"{f.Length} {f.LastWriteTimeUtc.Ticks}", () =>
            {
                using var doc = JsonDocument.Parse(Local.Read(f.FullName));
                foreach (var step in doc.RootElement.Items("messages").SelectMany(m => m.Items("versions")).SelectMany(v => v.Items("steps")))
                {
                    if (step.Get("genInfo") is not { ValueKind: JsonValueKind.Object } made || made.Get("stats") is not { ValueKind: JsonValueKind.Object } s || Local.Began(step) is not { } at || at < since) continue;
                    Count count = new(s.Count("promptTokensCount"), 0, 0, 0, s.Count("predictedTokensCount"));
                    Add($"{f.Name}|{step.Text("stepIdentifier")}", Key("lmstudio", f.Name, at, made.Text("identifier"), "", count, here: true), count);
                }
            });
        }
    }

    // --- databases ---

    static (string Uri, HashSet<string> Has)? Open(string path, string table)
    {
        FileInfo db = new(path), log = new(path + "-wal");
        if (!db.Exists) return null;
        var uri = HermesSource.UriOf(path, log.Exists && log.Length > 0 && File.Exists(path + "-shm"));
        return (uri, [.. Sqlite.All(uri, $"SELECT name FROM pragma_table_info('{table}')").Select(r => r[0])]);
    }

    void IfChanged(string path, Action read)
    {
        if (path == "") return;
        FileInfo db = new(path), log = new(path + "-wal");
        if (db.Exists) IfNew(path, $"{db.Length} {db.LastWriteTimeUtc.Ticks} {(log.Exists ? $"{log.Length} {log.LastWriteTimeUtc.Ticks}" : "")}", read);
    }

    static long Num(string s) => double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var x) && x is > 0 and < 1e15 ? (long)x : 0;

    void OpenCode(string path, string tool, DateTimeOffset since) => IfChanged(path, () =>
    {
        foreach (var table in new[] { "message", "session_message" })
        {
            if (Open(path, table) is not var (uri, has) || !has.Contains("data") || !has.Contains("time_created")) continue;
            var (session, folder) = table == "message" ? ("session", "s.directory") : ("session_v2", "s.directory");
            string J(string at) => $"COALESCE(json_extract(m.data, '$.{at}'), '')";
            foreach (var r in Sqlite.All(uri, $"SELECT m.id, m.session_id, m.time_created, {J("modelID")}, {J("providerID")}, {J("tokens.input")}, {J("tokens.cache.read")}, {J("tokens.cache.write")}, {J("tokens.output")}, {J("tokens.reasoning")}, COALESCE({folder}, ''), {J("model.id")}, {J("model.providerID")} FROM {table} m LEFT JOIN {session} s ON s.id = m.session_id WHERE m.time_created >= {since.ToUnixTimeMilliseconds()} AND json_extract(m.data, '$.tokens.output') IS NOT NULL", 200_000))
            {
                var (model, by) = (r[3] != "" ? r[3] : r[11], r[4] != "" ? r[4] : r[12]);
                Count count = new(Num(r[5]), Num(r[6]), Num(r[7]), 0, Num(r[8]) + Num(r[9]));
                Add(r[0], Key(tool, r[1], DateTimeOffset.FromUnixTimeMilliseconds(Num(r[2])), model, Files.NameOf(r[10]), count, here: Local.IsHere(by)), count);
            }
        }
    });

    void Hermes(DateTimeOffset since)
    {
        foreach (var path in places.Hermes.Where(Directory.Exists).SelectMany(h => Files.Dirs(new(Path.Combine(h, "profiles"))).Select(d => d.FullName).Prepend(h)).Select(d => Path.Combine(d, "state.db")))
        {
            IfChanged(path, () =>
            {
                if (Open(path, "sessions") is not var (uri, has) || !new[] { "id", "started_at", "model", "input_tokens", "output_tokens" }.All(has.Contains)) return;
                string Of(string name) => has.Contains(name) ? $"COALESCE({name}, 0)" : "0";
                // It keeps a sum for each session only: that stands on the day it began.
                foreach (var r in Sqlite.All(uri, $"SELECT id, started_at, COALESCE(model, ''), {Of("input_tokens")}, {Of("cache_read_tokens")}, {Of("cache_write_tokens")}, {Of("output_tokens")}, {(has.Contains("billing_provider") ? "COALESCE(billing_provider, '')" : "''")} FROM sessions WHERE started_at >= {since.ToUnixTimeSeconds()}", 50_000))
                {
                    Count count = new(Num(r[3]), Num(r[4]), Num(r[5]), 0, Num(r[6]));
                    Add($"{path}|{r[0]}", new("hermes", Short(r[0]), DayOf(DateTimeOffset.FromUnixTimeSeconds(Num(r[1]))), r[2], Local.IsHere(r[7]) ? "here" : "", ""), count);
                }
            });
        }
    }

    void AnythingLlm(DateTimeOffset since) => IfChanged(places.AnythingLlm, () =>
    {
        var path = places.AnythingLlm;
        if (Open(path, "workspace_chats") is not var (uri, has) || !has.Contains("response")) return;
        foreach (var r in Sqlite.All(uri, $"SELECT c.id, {Talks.MsOf("c.createdAt")}, COALESCE(json_extract(c.response, '$.metrics.model'), ''), COALESCE(json_extract(c.response, '$.metrics.provider'), ''), COALESCE(json_extract(c.response, '$.metrics.prompt_tokens'), 0), COALESCE(json_extract(c.response, '$.metrics.completion_tokens'), 0), COALESCE(w.name, ''), c.workspaceId || '-' || COALESCE(c.thread_id, 0) FROM workspace_chats c LEFT JOIN workspaces w ON w.id = c.workspaceId WHERE json_valid(c.response) AND {Talks.MsOf("c.createdAt")} >= {since.ToUnixTimeMilliseconds()}", 100_000))
        {
            Count count = new(Num(r[4]), 0, 0, 0, Num(r[5]));
            Add(r[0], Key("anythingllm", r[7], DateTimeOffset.FromUnixTimeMilliseconds(Num(r[1])), r[2], r[6], count, here: Local.IsHere(r[3]) || r[3].Contains("anythingllm", StringComparison.OrdinalIgnoreCase)), count);
        }
    });
}

/// <summary>What the hub makes of it: today, and the last seven days, at the makers' prices, of all computers together.</summary>
public sealed record Spent(double Today, double Week, long Tokens, long Local)
{
    static string Money(double d) => d is > 0 and < 0.01 ? "under $0.01" : "$" + d.ToString(d < 100 ? "#,0.00" : "#,0", CultureInfo.InvariantCulture);
    static string Amount(long n) => n < 1000 ? $"{n}" : n < 1_000_000 ? $"{n / 1000}k" : $"{(n / 1e6).ToString("0.0", CultureInfo.InvariantCulture)} million";
    public string Words => $"Today {Money(Today)}, in 7 days {Money(Week)} at API prices{(Local > 0 ? $", and {Amount(Local)} tokens free on your own computers today" : "")}";
}

/// <summary>Sends the counts to the person's own hub, in the background and in small portions.</summary>
public sealed class UsageSender(Settings settings, Usage usage, Func<bool> isConnected, HttpMessageHandler? via = null)
{
    public static readonly TimeSpan Every = TimeSpan.FromSeconds(45);
    const int Batch = 2000;
    readonly HttpClient _web = new(via ?? new SocketsHttpHandler { AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5) }, via is null) { Timeout = TimeSpan.FromSeconds(20), MaxResponseContentBufferSize = 50_000 };
    string _to = "";
    DateTimeOffset _notBefore;

    public Spent? Spent { get; private set; }

    public Task Run(CancellationToken stop) => Hub.Always(() => Look(DateTimeOffset.UtcNow, stop), Every, stop);

    /// <summary>Returns how many counts were sent.</summary>
    public async Task<int> Look(DateTimeOffset now, CancellationToken stop)
    {
        var (url, token) = (settings.HubUrl, settings.HubToken);
        if (!settings.Costs || url == "" || token == "" || !isConnected()) { Spent = null; return 0; }
        if (Hub.IsEarly(now, _notBefore, TimeSpan.FromMinutes(30))) return 0;
        await Task.Run(() => usage.Look(now, stop), stop).ConfigureAwait(false);
        var all = _to == token ? usage.Take() : usage.Everything();
        if (_to != token) { usage.Take(); _to = token; }
        for (var i = 0; i == 0 || i < all.Count; i += Batch)
        {
            var some = all.Skip(i).Take(Batch).ToList();
            var body = JsonSerializer.Serialize(new { v = 1, day = now.ToLocalTime().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), rows = some.Select(x => new { tool = x.Key.Tool, session = x.Key.Session, day = x.Key.Day, model = x.Key.Model, kind = x.Key.Kind, local = usage.IsLocal(x.Key), project = x.Key.Project, n = new[] { x.Count.In, x.Count.Read, x.Count.Write, x.Count.WriteLong, x.Count.Out } }) });
            try
            {
                using var ask = new HttpRequestMessage(HttpMethod.Post, url + "/api/usage") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
                ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                using var answer = await _web.SendAsync(ask, stop).ConfigureAwait(false);
                if (answer.IsSuccessStatusCode)
                {
                    using var doc = JsonDocument.Parse(await answer.Content.ReadAsStringAsync(stop).ConfigureAwait(false));
                    var e = doc.RootElement;
                    static double Of(JsonElement e, string name) => e.Get(name) is { ValueKind: JsonValueKind.Number } n && n.TryGetDouble(out var d) && d is >= 0 and < 1e9 ? d : 0;
                    Spent = new(Of(e, "today"), Of(e, "week"), e.Count("tokens"), e.Count("local"));
                    continue;
                }
                // A hub from before 0.2.0 does not know it, and a newer one can have it switched off: then there is no sum to show.
                if ((int)answer.StatusCode is 404 or 403) Spent = null;
                _notBefore = now + TimeSpan.FromMinutes((int)answer.StatusCode is 404 or 403 ? 30 : 2);
            }
            catch (Exception e) when (e is HttpRequestException or JsonException or TaskCanceledException && !stop.IsCancellationRequested) { }
            usage.Again(all.Skip(i).Select(x => x.Key));
            return i;
        }
        return all.Count;
    }
}
