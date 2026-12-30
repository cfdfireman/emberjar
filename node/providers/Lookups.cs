using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace LiveStatus;

/// <summary>Something an AI tool looked up straight on the internet: what for, where it went, and why, as far as its log tells.</summary>
public sealed record Lookup(string Id, DateTimeOffset At, string What, string Where, string Why)
{
    public const string Engine = "web search";
    const int Most = 20;
    static readonly Regex Gaps = new(@"[\s\p{Cc}]+");
    static readonly TimeSpan Kept = TimeSpan.FromMinutes(30);
    // Programs that fetch something. A command that merely has an address in it, such as an echo, is no lookup.
    static readonly Regex Fetches = new(@"(?<![\w-])(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|git\s+(?:clone|ls-remote)|requests\.get|urlopen|fetch|httpie|aria2c)(?![\w-])", RegexOptions.IgnoreCase);
    static readonly Regex Address = new(@"https?://[^\s""'`<>|;)\\]+", RegexOptions.IgnoreCase);
    // Programs that know their own address.
    static readonly (Regex Command, string Where)[] Known =
    [
        (new(@"(?<![\w-])gh\s+(?:api|search|release|repo|issue|pr|run)\s[^|;&\n]*"), "github.com"),
        (new(@"(?<![\w-])(?:npm|pnpm|yarn)\s+(?:view|info|show|search|outdated)\b[^|;&\n]*"), "registry.npmjs.org"),
        (new(@"(?<![\w-])pip3?\s+(?:index|download|search)\s[^|;&\n]*"), "pypi.org"),
    ];

    /// <summary>What a call of a tool looks up on the internet, or null. Its own network is not the internet.</summary>
    public static Lookup? Of(string id, DateTimeOffset? at, string tool, JsonElement input)
    {
        if (at is not { } time) return null;
        var why = input.Text("description");
        switch (tool)
        {
            case "WebSearch" or "google_web_search" or "web_search": return Made(id, time, input.Text("query"), Engine, why);
            case "WebFetch": return Page(id, time, input.Text("url"), input.Text("prompt"));
            // Gemini CLI has the address within the words.
            case "web_fetch": return Address.Match(input.Text("prompt")) is { Success: true } m ? Page(id, time, m.Value, input.Text("prompt")) : null;
        }
        var command = input.Text("command") is { Length: > 0 } c ? c : input.Text("cmd") is { Length: > 0 } d ? d : string.Join(' ', input.Items("command").Select(x => x.ValueKind == JsonValueKind.String ? x.GetString() : ""));
        return command == "" ? null : Command(id, time, command, why);
    }

    static Lookup? Command(string id, DateTimeOffset at, string command, string why)
    {
        if (Fetches.IsMatch(command))
        {
            var all = Address.Matches(command).Select(m => Plain(m.Value)).OfType<Uri>().ToList();
            if (all.Count > 0) return Made(id, at, string.Join(", ", all.Select(Shown).Distinct().Take(3)), string.Join(", ", all.Select(u => u.Host).Distinct().Take(3)), why);
        }
        foreach (var (known, where) in Known) if (known.Match(command) is { Success: true } m) return Made(id, at, m.Value, where, why);
        return null;
    }

    static Lookup? Page(string id, DateTimeOffset at, string url, string why) => Plain(url) is { } u ? Made(id, at, Shown(u), u.Host, why) : null;

    // Passwords stand before the host, and keys often behind the question mark: neither goes along.
    static string Shown(Uri u) => u.GetLeftPart(UriPartial.Path);
    static Uri? Plain(string url) => Uri.TryCreate(url.TrimEnd('.', ','), UriKind.Absolute, out var u) && u.Scheme.StartsWith("http", StringComparison.Ordinal) && !Hub.IsNear(u.Host) ? new UriBuilder(u) { UserName = "", Password = "" }.Uri : null;

    static Lookup? Made(string id, DateTimeOffset at, string what, string where, string why) => Line(what, 300) is { Length: > 0 } w
        ? new(Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{id} {at.ToUnixTimeMilliseconds()} {w}")))[..16].ToLowerInvariant(), at, w, where, Line(why, 200)) : null;

    static string Line(string s, int most) => Gaps.Replace(History.Mask(s), " ").Trim() is var line && line.Length > most ? line[..(most - 1)] + "…" : line;

    /// <summary>Puts one more behind the others. Only the last ones are kept.</summary>
    public static void Add(List<Lookup> all, Lookup? one)
    {
        if (one is null || all.Any(l => l.Id == one.Id)) return;
        all.Add(one);
        if (all.Count > Most) all.RemoveAt(0);
    }

    /// <summary>Those of all sessions that are still news, the oldest first.</summary>
    public static IReadOnlyList<Lookup> Recent(IEnumerable<Lookup> all, DateTimeOffset now) => [.. all.Where(l => now - l.At < Kept).OrderBy(l => l.At).TakeLast(Most)];
}
