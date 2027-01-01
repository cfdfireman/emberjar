using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace LiveStatus;

/// <summary>
/// Hands what the watcher found to an Emberjar hub, where the person paired this computer with one. Sent is what the list shows:
/// each tool's state and model, and the names of its sessions, projects and steps, and when it used the web by itself. Nothing is sent before that.
/// </summary>
public sealed class Hub(Settings settings, string app, HttpMessageHandler? via = null, Finder? finder = null)
{
    public const string Argument = "--pair", About = "https://github.com/cfdfireman/emberjar";
    /// <summary>What to open in the browser: one's own hub, or what a hub is.</summary>
    public static string Page(Settings settings) => Address(settings.HubUrl) ?? About;
    /// <summary>Sent again after this long without a change, so that the hub knows this computer is still there.</summary>
    public static readonly TimeSpan Beat = TimeSpan.FromSeconds(15);
    static readonly TimeSpan First = TimeSpan.FromSeconds(5), Longest = TimeSpan.FromMinutes(1);
    static readonly JsonSerializerOptions Plain = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    /// <summary>A hub that is gone from its address is looked for after the third try in vain, and then this often.</summary>
    public static readonly TimeSpan LookAgain = TimeSpan.FromMinutes(10);
    readonly HttpClient _web = Client(via);
    readonly Finder _finder = finder ?? new(via);
    int _inVain;
    volatile Card[]? _cards;
    string _sent = "", _to = "";
    // From 0.1.9 on the hub counts running times on by itself and takes reports packed.
    bool _isApt;
    // What was looked up on the internet stays here until the hub's owner asks for it on its page.
    bool _wantsWebs;
    readonly Machine _machine = new();
    Load? _load;
    DateTimeOffset _measuredAt;
    DateTimeOffset _sentAt, _notBefore, _notLookedBefore, _notMovedBefore;
    TimeSpan _pause = First;

    /// <summary>Which way data went last, as the hub told. It is asked only while somebody looks.</summary>
    public IReadOnlyList<Lane> Lanes { get; private set; } = [];
    public Func<bool> IsWatched { get; set; } = () => false;
    public Action Flowed { get; set; } = () => { };
    DateTimeOffset _notAskedBefore;
    /// <summary>The AI tools here, for the hub's page. Without it the page can't connect them.</summary>
    public Setup? Setup { get; init; }

    /// <summary>Sends what is said with the AI tools here, where the person switched that on.</summary>
    public History? History { get; init; }
    public UsageSender? Costs { get; init; }
    /// <summary>Starts AI tools on tasks, where the person allowed that here.</summary>
    public Worker? Worker { get; init; }

    /// <summary>How it stands, for the settings.</summary>
    public string Word { get; private set; } = "";
    public bool IsConnected => Word == Good;
    const string Good = "Connected";

    static HttpClient Client(HttpMessageHandler? via) =>
        new(via ?? new SocketsHttpHandler { AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5) }, via is null) { Timeout = TimeSpan.FromSeconds(10), MaxResponseContentBufferSize = 100_000 };

    public void Tell(Card[] cards) => _cards = cards;

    /// <summary>Pairs this computer, for the settings. See Pair.</summary>
    public Task<string?> Join(string typed, string code) => Pair(settings, typed, code, via);

    /// <summary>The hubs on this computer's own network.</summary>
    public Task<string[]> Find(CancellationToken stop) => _finder.All(stop);

    /// <summary>Goes on and on. A round that goes wrong in a way nobody thought of must not be the last one.</summary>
    public static async Task Always(Func<Task> round, TimeSpan every, CancellationToken stop, Action? failed = null)
    {
        try
        {
            for (; ; await Task.Delay(every, stop).ConfigureAwait(false))
                try { await round().ConfigureAwait(false); }
                catch (Exception) when (!stop.IsCancellationRequested) { failed?.Invoke(); }
        }
        catch (OperationCanceledException) { }
    }
    /// <summary>Whether it is still too early. A clock that was set back would else make it wait for as long as it went back.</summary>
    public static bool IsEarly(DateTimeOffset now, DateTimeOffset until, TimeSpan most) => now < until && until - now <= most;

    public async Task Run(CancellationToken stop)
    {
        System.Net.NetworkInformation.NetworkChange.NetworkAddressChanged += Moved;
        try { await Task.WhenAll(Beats(stop), History?.Run(stop) ?? Task.CompletedTask, Costs?.Run(stop) ?? Task.CompletedTask, Worker?.Run(stop) ?? Task.CompletedTask).ConfigureAwait(false); }
        finally { System.Net.NetworkInformation.NetworkChange.NetworkAddressChanged -= Moved; }
    }

    Task Beats(CancellationToken stop) => Always(async () => { await Send(DateTimeOffset.UtcNow, stop).ConfigureAwait(false); await Look(DateTimeOffset.UtcNow, stop).ConfigureAwait(false); },
        TimeSpan.FromSeconds(1), stop, () => Word = "Something went wrong here. It is tried again.");
    // Whether whoever is at the address was seen to be the person's own server, and is to be asked again: at the start, after a failure and in another network.
    bool _isSeen, _isTold;
    int _nets, _netsSeen;
    void Moved(object? from, EventArgs e) => Interlocked.Increment(ref _nets);

    /// <summary>Sends what is new. Tells whether something was sent.</summary>
    public async Task<bool> Send(DateTimeOffset now, CancellationToken stop)
    {
        var (url, token) = (settings.HubUrl, settings.HubToken);
        if (url == "" || token == "") { Word = ""; _to = ""; return false; }
        // Paired anew: what went wrong with the last one does not count.
        if (_to != url + token) (_to, _sent, _isApt, _wantsWebs, _notBefore, _pause, _inVain, _notLookedBefore, _notMovedBefore, _isSeen, _isTold, _isAsked) = (url + token, "", false, false, default, First, 0, default, default, false, false, false);
        if (_cards is not { } cards || IsEarly(now, _notBefore, Longest)) return false;
        var state = Setup?.State(now);
        if ((now - _measuredAt).Duration() >= Beat) (_load, _measuredAt) = (_machine.Look(), now);
        var webs = _wantsWebs ? cards.SelectMany(c => c.Lookups.Select(l => (c.Name, l))).ToList() : null;
        var runner = Worker?.Offer();
        var body = Body(cards, app, state, load: _load, webs: webs, runner: runner);
        // A clock that only runs on is no news.
        var news = Body(cards, app, state, !_isApt, webs: webs, runner: runner);
        var isNew = news != _sent;
        if (!isNew && (now - _sentAt).Duration() < Beat) return false;
        try
        {
            if (_nets != _netsSeen) (_netsSeen, _isSeen) = (_nets, false);
            // One that could prove itself before has to do it again: somebody else may have its address by now, and would get the key.
            if (!_isSeen && settings.HubProves == url && !await _finder.IsOurs(url, token, stop).ConfigureAwait(false)) throw new HttpRequestException();
            _isSeen = true;
            using var ask = new HttpRequestMessage(HttpMethod.Post, url + "/api/report") { Content = _isApt ? Packed(body) : new StringContent(body, Encoding.UTF8, "application/json") };
            ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            var size = (await ask.Content.ReadAsByteArrayAsync(stop).ConfigureAwait(false)).Length;
            using var answer = await _web.SendAsync(ask, stop).ConfigureAwait(false);
            if (answer.IsSuccessStatusCode)
            {
                var isApt = answer.Headers.TryGetValues("Accept-Encoding", out var forms) && forms.Any(f => f.Contains("gzip"));
                if (isApt && !_isApt) news = Body(cards, app, state, false, webs: webs, runner: runner);
                _wantsWebs = answer.Headers.TryGetValues("Emberjar-Wants", out var wants) && wants.Any(w => w.Contains("webs"));
                if (wants is not null && wants.Any(w => w.Contains("runs"))) Worker?.Wake();
                (_isApt, _sent, _sentAt, _pause, _inVain, Word) = (isApt || _isApt, news, now, First, 0, Good);
                Reports.Add(new(now, size, isNew, body));
                Setup?.Keep(now);
                if (Setup is not null && answer.StatusCode == HttpStatusCode.OK)
                {
                    using var doc = JsonDocument.Parse(await answer.Content.ReadAsStringAsync(stop).ConfigureAwait(false));
                    // The page waits for how it went.
                    if (await Setup.Do(doc.RootElement).ConfigureAwait(false)) _sent = "";
                }
                if (!await Secure(answer, url, token, now, stop).ConfigureAwait(false)) await Learn(url, token, stop).ConfigureAwait(false);
                return true;
            }
            if (answer.StatusCode == HttpStatusCode.UpgradeRequired && await Secure(answer, url, token, now, stop).ConfigureAwait(false)) return false;
            // Another device may have got the hub's address and answer in its own way.
            _inVain++;
            Word = answer.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden ? "Your server no longer knows this computer. Pair it again." : answer.StatusCode == HttpStatusCode.UpgradeRequired ? "Your server takes only https now, and this computer can't reach it by that name. The router may block it." : $"Your server answered with an error ({(int)answer.StatusCode}).";
        }
        catch (JsonException) { return true; }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !stop.IsCancellationRequested) { _inVain++; Word = "Your server can't be reached. It is tried again."; }
        _isSeen = false;
        _notBefore = now + _pause;
        _pause = _pause * 2 < Longest ? _pause * 2 : Longest;
        if (_inVain >= 3 && !IsEarly(now, _notLookedBefore, LookAgain)) await Follow(url, token, now, stop).ConfigureAwait(false);
        return false;
    }

    // Behind a program that passes requests on a server can't prove itself. Only from one that once could is it asked from then on.
    async Task Learn(string url, string token, CancellationToken stop)
    {
        if (!_isTold) { _isTold = true; return; }
        if (settings.HubProves == url || _isAsked || !url.StartsWith("http://")) return;
        _isAsked = true;
        if (!await _finder.IsOurs(url, token, stop).ConfigureAwait(false) || settings.HubUrl != url) return;
        settings.HubProves = url;
        try { settings.Save(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
    bool _isAsked;

    /// <summary>Asks the hub which way data flows. Tells whether it answered.</summary>
    public async Task<bool> Look(DateTimeOffset now, CancellationToken stop)
    {
        if (!IsConnected || !IsWatched() || IsEarly(now, _notAskedBefore, Longest)) return false;
        try
        {
            using var ask = new HttpRequestMessage(HttpMethod.Get, settings.HubUrl + "/api/traffic");
            ask.Headers.Authorization = new AuthenticationHeaderValue("Bearer", settings.HubToken);
            using var answer = await _web.SendAsync(ask, stop).ConfigureAwait(false);
            if (answer.IsSuccessStatusCode)
            {
                using var doc = JsonDocument.Parse(await answer.Content.ReadAsStringAsync(stop).ConfigureAwait(false));
                Lanes = Flow.Read(doc.RootElement, now);
                Flowed();
                return true;
            }
        }
        catch (Exception e) when (e is HttpRequestException or JsonException or TaskCanceledException && !stop.IsCancellationRequested) { }
        // A hub from before 0.1.6 does not know the question.
        _notAskedBefore = now + Longest;
        return false;
    }

    // The hub got another address, as routers do it: the key stays the same.
    async Task Follow(string url, string token, DateTimeOffset now, CancellationToken stop)
    {
        _notLookedBefore = now + LookAgain;
        // Meanwhile the person may have disconnected it.
        // Known by https it has a name, which follows by itself. Where https was switched off, the address from before is good again.
        if (url.StartsWith("https://") && settings.HubPlain is { Length: > 0 } plain)
        {
            if (!await _finder.IsPlain(plain, token, stop).ConfigureAwait(false))
            {
                if (await _finder.Again(plain, token, stop).ConfigureAwait(false) is not { Length: > 0 } other || !await _finder.IsPlain(other, token, stop).ConfigureAwait(false)) return;
                plain = other;
            }
            Move(url, token, plain, "");
        }
        else if (await _finder.Again(url, token, stop).ConfigureAwait(false) is { } found && found != url) Move(url, token, found, "");
    }

    /// <summary>From now on over https, once it is proven that the address the hub names is its own. Tells whether it moved.</summary>
    async Task<bool> Secure(HttpResponseMessage answer, string url, string token, DateTimeOffset now, CancellationToken stop)
    {
        if (!answer.Headers.TryGetValues("Emberjar-Https", out var safe) || IsEarly(now, _notMovedBefore, LookAgain) || !url.StartsWith("http://") || Address(safe.First()) is not { } at || !at.StartsWith("https://")) return false;
        _notMovedBefore = now + LookAgain;
        return await _finder.IsSecure(at, token, stop).ConfigureAwait(false) && Move(url, token, at, url);
    }

    // Tells whether it was still the one this computer is paired with.
    bool Move(string from, string token, string to, string plain)
    {
        if (settings.HubToken != token || settings.HubUrl != from) return false;
        // It proved itself at the new address just now.
        (settings.HubUrl, settings.HubPlain, settings.HubProves) = (to, plain, to.StartsWith("http://") ? to : "");
        // The AI tools here can't look for it by themselves.
        Setup?.Follow(from, to);
        try { settings.Save(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        return true;
    }

    static ByteArrayContent Packed(string body)
    {
        using MemoryStream to = new();
        using (GZipStream pack = new(to, CompressionLevel.Optimal, true)) pack.Write(Encoding.UTF8.GetBytes(body));
        return new(to.ToArray()) { Headers = { ContentType = new("application/json"), ContentEncoding = { "gzip" } } };
    }

    /// <summary>What was sent of late, for the person to look at.</summary>
    public Reports Reports { get; } = new();

    /// <summary>The report. Without times it tells whether there is something new.</summary>
    public static string Body(IReadOnlyList<Card> cards, string app, object? setup = null, bool hasTimes = true, Load? load = null, IEnumerable<(string By, Lookup Is)>? webs = null, object? runner = null) => JsonSerializer.Serialize(new
    {
        v = 1,
        app,
        os = OperatingSystem.IsWindows() ? "windows" : "linux",
        setup,
        runner,
        pc = load is null ? null : new { cpu = load.Cpu, used = load.Used, memory = load.Memory, filled = load.Filled, disk = load.Disk },
        webs = webs?.Select(w => new { id = w.Is.Id, at = w.Is.At.ToUnixTimeMilliseconds(), by = w.By, what = w.Is.What, to = w.Is.Where, why = w.Is.Why }),
        tools = cards.Select(c => new
        {
            id = c.Tool, name = c.Name, state = Lower(c.State), word = c.Word, model = c.Main, source = c.Source, at = c.LastAt, there = c.IsThere,
            // Marks that only grow when something new was asked or came.
            web = c.Web is { } w ? new { asked = w.AskedAt?.ToUnixTimeMilliseconds() ?? 0, got = w.GotAt?.ToUnixTimeMilliseconds() ?? 0, bytes = w.Bytes, what = w.What } : null,
            ai = c.Ai is { } m ? new { asked = m.AskedAt?.ToUnixTimeMilliseconds() ?? 0, got = m.GotAt?.ToUnixTimeMilliseconds() ?? 0 } : null,
            lines = c.All.Where(s => (s.Key != "" ? s.Key : s.In) is var of && !of.EndsWith("|tips") && !of.EndsWith("|webs")).SelectMany(Told).Select(s => new { mark = s.Mark.ToString().ToLowerInvariant(), text = s.Text, depth = s.Depth, time = hasTimes ? s.Time : "", runs = hasTimes ? s.Runs : null, key = Short(s.Key), @in = Short(s.In), about = s.Due == "" ? s.About : s.About == "" ? s.Due : $"{s.About} · {s.Due}", state = s.Mark == Mark.Head ? Lower(s.State) : null,
                // How far it is, as the bars show it: of a session a piece for each step, of a step or an agent in percent.
                bar = s.Bar == "" ? null : s.Bar[..Math.Min(s.Bar.Length, 60)], share = hasTimes ? Percent(s.Share ?? s.Crew?.Share) : null,
                crew = s.Crew is { } w ? new { trade = w.Trade, name = w.Name, model = w.Model } : null }),
        }),
    }, Plain);

    // The hub knows lines only: what an agent does, and how long it may need, stands on one beneath it. What agents suggested stays here.
    static IEnumerable<Sub> Told(Sub s) => s.Gauge is not null ? [s with { Text = $"{s.Text}: {s.Time}", Time = s.About, About = "" }] : s.Crew is { } c ? [s with { Crew = null }, new(Mark.Now, c.Doing, s.Depth + 1) { Time = c.Left, Crew = c }] : [s];

    static int? Percent(double? share) => share is { } x ? (int)Math.Round(Math.Clamp(x, 0, 1) * 100) : null;

    // A line's key has the path of a file in it, which is nobody else's business.
    static string Short(string key) => key == "" ? "" : Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key)))[..12];
    static string Lower(State state) => state.ToString().ToLowerInvariant();

    /// <summary>An address as a person types it, or null. Without https only within one's own network, as the key goes with every message.</summary>
    public static string? Address(string typed)
    {
        typed = typed.Trim();
        if (typed == "" || typed.Any(char.IsWhiteSpace)) return null;
        if (!typed.Contains("://")) typed = "http://" + typed;
        if (!Uri.TryCreate(typed, UriKind.Absolute, out var uri) || uri.UserInfo != "" || uri.Host == "") return null;
        return uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp && IsNear(uri.Host) ? uri.GetLeftPart(UriPartial.Authority) : null;
    }

    public static bool IsNear(string host)
    {
        if (!IPAddress.TryParse(host.Trim('[', ']'), out var ip))
            return !host.Contains('.') || new[] { ".local", ".lan", ".home", ".internal", ".home.arpa", ".localhost" }.Any(x => host.EndsWith(x, StringComparison.OrdinalIgnoreCase));
        if (IPAddress.IsLoopback(ip)) return true;
        if (ip.AddressFamily == AddressFamily.InterNetworkV6) return ip.IsIPv6LinkLocal || ip.IsIPv6UniqueLocal;
        var b = ip.GetAddressBytes();
        // 100.64/10 is what Tailscale gives out.
        return b[0] == 10 || b[0] == 172 && b[1] is >= 16 and <= 31 || b[0] == 192 && b[1] == 168 || b[0] == 169 && b[1] == 254 || b[0] == 100 && b[1] is >= 64 and <= 127;
    }

    /// <summary>Trades the code the hub showed for a key of this computer's own. Tells what went wrong, or null. The caller saves.</summary>
    public static async Task<string?> Pair(Settings settings, string typed, string code, HttpMessageHandler? via = null)
    {
        if (Address(typed) is not { } url) return "That address can't be used. Outside your own network it has to begin with https://";
        try
        {
            using var web = Client(via);
            using var content = new StringContent(JsonSerializer.Serialize(new { code = code.Trim(), name = Environment.MachineName, os = OperatingSystem.IsWindows() ? "windows" : "linux" }), Encoding.UTF8, "application/json");
            using var answer = await web.PostAsync(url + "/api/pair", content).ConfigureAwait(false);
            if (answer.StatusCode == HttpStatusCode.Forbidden) return "Your server does not take this code. It may be used up or too old: make a new one.";
            if (!answer.IsSuccessStatusCode) return $"Your server answered with an error ({(int)answer.StatusCode}).";
            using var doc = JsonDocument.Parse(await answer.Content.ReadAsStringAsync().ConfigureAwait(false));
            if (doc.RootElement.Text("token") is not { Length: > 0 } token) return "That is not an Emberjar server.";
            (settings.HubUrl, settings.HubToken, settings.HubPlain, settings.HubProves) = (url, token, "", "");
            // Another hub was allowed to start tools here, not this one.
            settings.Runs = false;
            return null;
        }
        catch (JsonException) { return "That is not an Emberjar server."; }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException) { return "Your server can't be reached at that address."; }
    }
}

/// <summary>The reports of the last minute: how many, how large, and the last one word for word. Kept in memory only.</summary>
public sealed class Reports
{
    public sealed record Report(DateTimeOffset At, int Size, bool IsNew, string Body);
    readonly Lock _turn = new();
    readonly Queue<Report> _all = new();

    public Report? Last { get; private set; }

    public void Add(Report r)
    {
        lock (_turn)
        {
            // Of the older ones only the count matters.
            _all.Enqueue(r with { Body = "" });
            while (_all.Count > 0 && r.At - _all.Peek().At >= TimeSpan.FromMinutes(1)) _all.Dequeue();
            Last = r;
        }
    }

    public string Words(DateTimeOffset now)
    {
        lock (_turn)
        {
            if (Last is null) return "";
            var all = _all.Where(r => now - r.At < TimeSpan.FromMinutes(1)).ToList();
            var (news, size) = (all.Count(r => r.IsNew), all.Sum(r => (long)r.Size));
            if (all.Count == 0) return "No status report in the last minute.";
            var kb = size < 1000 ? $"{size} bytes" : $"{Math.Round(size / 1000.0)} KB";
            return $"{all.Count} status report{(all.Count == 1 ? "" : "s")} in the last minute, {kb}: {news} because something changed, {all.Count - news} to say that this PC is still there.";
        }
    }

    static readonly JsonSerializerOptions Wide = new() { WriteIndented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    /// <summary>The last one, laid out so that it can be read. Nothing is left out.</summary>
    public string Whole()
    {
        if (Last is not { } last) return "Nothing was sent yet.";
        using var doc = JsonDocument.Parse(last.Body);
        return JsonSerializer.Serialize(doc.RootElement, Wide);
    }
}
