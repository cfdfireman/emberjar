using System.Net;
using System.Net.Http.Headers;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace LiveStatus;

/// <summary>
/// Looks for an Emberjar hub on this computer's own network: whoever answers at the hub's port is asked whether it is one. That is done
/// when the person asks for it, and when the hub this computer is paired with is gone from its address.
/// </summary>
public sealed class Finder(HttpMessageHandler? via = null, Func<IPAddress, int, CancellationToken, Task<bool>>? knock = null, Func<IReadOnlyList<Finder.Net>>? nets = null)
{
    public const int Port = 8420;
    const int AtOnce = 64;
    static readonly TimeSpan Patience = TimeSpan.FromMilliseconds(700);

    /// <summary>An address of this computer. Only a network with a way out is one a hub may be in: the others are made by programs.</summary>
    public sealed record Net(IPAddress Own, bool HasWayOut);

    /// <summary>The hubs in the networks this computer is in.</summary>
    public Task<string[]> All(CancellationToken stop) =>
        Look([.. Mine().Where(n => n.HasWayOut && IsHome(n.Own)).Select(n => n.Own).DistinctBy(Start).Take(3)], Port, stop);

    /// <summary>
    /// Where the hub that gave out this key is now, or null. Only for a plain address of numbers, as a name follows by itself, and only while
    /// this computer is still in that network: elsewhere, such as in a café, nobody is asked. The hub has to prove that it knows the key.
    /// </summary>
    public async Task<string?> Again(string url, string token, CancellationToken stop)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var old) || old.Scheme != Uri.UriSchemeHttp || !IPAddress.TryParse(old.Host, out var ip) || !IsHome(ip)) return null;
        if (!Mine().Any(n => Start(n.Own) == Start(ip))) return null;
        foreach (var hub in await Look([ip], old.Port, stop).ConfigureAwait(false))
            if (await IsSame(hub, token, stop).ConfigureAwait(false)) return hub;
        return null;
    }

    /// <summary>
    /// What a hub answers to prove itself. Its own address is part of it: a device that only passes the question on to the real hub has
    /// another one. The key itself is never sent.
    /// </summary>
    public static string Proof(string secret, string nonce, string address) =>
        Convert.ToHexStringLower(HMACSHA256.HashData(SHA256Hex(secret), Encoding.UTF8.GetBytes($"emberjar-hub\n{nonce}\n{address}")));

    static byte[] SHA256Hex(string secret) => Encoding.ASCII.GetBytes(Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(secret))));

    /// <summary>
    /// Whether the hub at its known address is still the one that gave out this key. With https its certificate tells, and a hub known by a name
    /// can't tell by what address it was reached; one at a plain address has to prove it.
    /// </summary>
    public async Task<bool> IsOurs(string url, string token, CancellationToken stop) =>
        !Uri.TryCreate(url, UriKind.Absolute, out var at) || at.Scheme != Uri.UriSchemeHttp || !IPAddress.TryParse(at.Host.Trim('[', ']'), out _) || await IsSame(url, token, stop).ConfigureAwait(false);

    /// <summary>Whether the hub of this key stands behind this https address: its certificate shows only that the name is right, not whose it is.</summary>
    public Task<bool> IsSecure(string url, string token, CancellationToken stop) => IsSame(url, token, stop, "https", url);

    /// <summary>Whether the hub takes this computer without encryption. It says no where the person wants only https, and nobody else can say yes for it.</summary>
    public Task<bool> IsPlain(string url, string token, CancellationToken stop) => IsSame(url, token, stop, "plain", new Uri(url).Authority + " plain");

    async Task<bool> IsSame(string hub, string token, CancellationToken stop, string field = "proof", string? of = null)
    {
        if (token.Split('_', 3) is not ["ej", var id, var secret]) return false;
        var nonce = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        using var ask = new HttpRequestMessage(HttpMethod.Post, hub + "/api/prove") { Content = new StringContent(JsonSerializer.Serialize(new { id, nonce }), Encoding.UTF8, "application/json") };
        if (await Ask(ask, stop).ConfigureAwait(false) is not { } text) return false;
        try
        {
            using var doc = JsonDocument.Parse(text);
            return CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(doc.RootElement.Text(field)), Encoding.UTF8.GetBytes(Proof(secret, nonce, of ?? new Uri(hub).Authority)));
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { return false; }
    }

    async Task<string[]> Look(IPAddress[] near, int port, CancellationToken stop)
    {
        using var turn = new SemaphoreSlim(AtOnce);
        var asked = near.SelectMany(n => Enumerable.Range(1, 254).Select(last => { var b = n.GetAddressBytes(); b[3] = (byte)last; return new IPAddress(b); }));
        var found = await Task.WhenAll(asked.Select(async ip =>
        {
            await turn.WaitAsync(stop).ConfigureAwait(false);
            try
            {
                if (!await (knock ?? Knock)(ip, port, stop).ConfigureAwait(false)) return null;
                var url = new UriBuilder(Uri.UriSchemeHttp, ip.ToString(), port).Uri.GetLeftPart(UriPartial.Authority);
                using var ask = new HttpRequestMessage(HttpMethod.Get, url + "/healthz");
                return await Ask(ask, stop).ConfigureAwait(false) is { } text && IsHub(text) ? url : null;
            }
            finally { turn.Release(); }
        })).ConfigureAwait(false);
        return [.. found.OfType<string>()];
    }

    /// <summary>Whether this is what a hub says of its health.</summary>
    public static bool IsHub(string text)
    {
        try
        {
            using var doc = JsonDocument.Parse(text);
            return doc.RootElement is { ValueKind: JsonValueKind.Object } all && all.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True && all.Text("version") != "" && all.Text("engine") != "";
        }
        catch (JsonException) { return false; }
    }

    async Task<string?> Ask(HttpRequestMessage ask, CancellationToken stop)
    {
        try
        {
            using var web = new HttpClient(via ?? new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = false, ConnectTimeout = TimeSpan.FromSeconds(2) }, via is null) { Timeout = TimeSpan.FromSeconds(4), MaxResponseContentBufferSize = 10_000 };
            ask.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            using var answer = await web.SendAsync(ask, stop).ConfigureAwait(false);
            return answer.IsSuccessStatusCode ? await answer.Content.ReadAsStringAsync(stop).ConfigureAwait(false) : null;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !stop.IsCancellationRequested) { return null; }
    }

    static async Task<bool> Knock(IPAddress ip, int port, CancellationToken stop)
    {
        using var patience = CancellationTokenSource.CreateLinkedTokenSource(stop);
        patience.CancelAfter(Patience);
        using var door = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        try { await door.ConnectAsync(ip, port, patience.Token).ConfigureAwait(false); return true; }
        catch (Exception e) when (e is SocketException or OperationCanceledException && !stop.IsCancellationRequested) { return false; }
    }

    IReadOnlyList<Net> Mine() => (nets ?? Here)();

    static IReadOnlyList<Net> Here()
    {
        try
        {
            return [.. NetworkInterface.GetAllNetworkInterfaces().Where(n => n.OperationalStatus == OperationalStatus.Up).Select(n => n.GetIPProperties()).SelectMany(p =>
                p.UnicastAddresses.Where(a => a.Address.AddressFamily == AddressFamily.InterNetwork).Select(a => new Net(a.Address, p.GatewayAddresses.Any(g => g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any)))))];
        }
        catch (NetworkInformationException) { return []; }
    }

    static string Start(IPAddress ip) => string.Join('.', ip.GetAddressBytes().Take(3));

    /// <summary>An address such as homes and offices give out.</summary>
    static bool IsHome(IPAddress ip) => ip.AddressFamily == AddressFamily.InterNetwork && ip.GetAddressBytes() is var b && (b[0] == 10 || b[0] == 172 && b[1] is >= 16 and <= 31 || b[0] == 192 && b[1] == 168);
}
