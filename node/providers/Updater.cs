using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;

namespace LiveStatus;

/// <summary>
/// Looks for a newer version among this repository's releases, fetches it and puts it in the place of this one. What is asked of
/// GitHub names nothing but this app. Only the copy the installer made updates itself, not one somebody built.
/// </summary>
public sealed class Updater(string exe, Version current, Updater.Place? place = null, HttpMessageHandler? via = null)
{
    public const string Argument = "--updated";
    /// <summary>Where the releases are, how their tags begin and what the file is called there.</summary>
    public sealed record Place(string Repo, string Tag, string File)
    {
        public string List => $"https://api.github.com/repos/{Repo}/releases?per_page=30";
        public string From => $"https://github.com/{Repo}/releases/download/";
    }
    public static readonly Place Tray = new("cfdfireman/Claude-Live-Status", "tray-v", "LiveStatusTray.exe");
    readonly Place _place = place ?? Tray;
    const long Largest = 300_000_000;
    public static readonly TimeSpan First = TimeSpan.FromSeconds(20), Every = TimeSpan.FromHours(6), Again = TimeSpan.FromMinutes(15);
    readonly SemaphoreSlim _one = new(1);
    /// <summary>A download that brings nothing for this long has died: waited for, it would keep every later one away.</summary>
    public TimeSpan Stall { get; init; } = TimeSpan.FromMinutes(1);

    /// <summary>The version that lies ready, or none. Whether GitHub could be asked at all, and the file was right.</summary>
    public sealed record Answer(string? Next, bool IsSure);

    public sealed record Release(Version Version, string Url, string Sha256);

    public static Version Current => Three(typeof(Updater).Assembly.GetName().Version ?? new(0, 0, 0));
    static string New(string exe) => exe + ".new";
    static string Old(string exe) => exe + ".old";
    static Version Three(Version v) => new(v.Major, v.Minor, Math.Max(0, v.Build));

    public static bool IsInstalled(string exe) => string.Equals(exe,
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "LiveStatusTray", "LiveStatusTray.exe"), StringComparison.OrdinalIgnoreCase);

    /// <summary>The newest finished release of this app that is newer than this version. The panel's releases are in the same list.</summary>
    public static Release? Pick(JsonElement releases, Version current, string skip, Place? place = null)
    {
        place ??= Tray;
        Release? best = null;
        if (releases.ValueKind != JsonValueKind.Array) return null;
        foreach (var r in releases.EnumerateArray())
        {
            var tag = r.Text("tag_name");
            if (r.IsTrue("draft") || r.IsTrue("prerelease") || !tag.StartsWith(place.Tag) || !Version.TryParse(tag[place.Tag.Length..], out var v)) continue;
            v = Three(v);
            if (v <= current || v <= best?.Version || v.ToString() == skip) continue;
            foreach (var a in r.Items("assets"))
                if (a.Text("name") == place.File && a.Text("browser_download_url").StartsWith(place.From, StringComparison.Ordinal) && a.Text("digest") is { Length: 71 } digest && digest.StartsWith("sha256:"))
                    best = new(v, a.Text("browser_download_url"), digest[7..]);
        }
        return best;
    }

    /// <summary>Fetches a newer version, if there is one, and lays it beside this one.</summary>
    public async Task<Answer> Fetch(string skip, CancellationToken stop, Action<Version>? found = null)
    {
        // Never two at once: both would write the same file.
        await _one.WaitAsync(stop).ConfigureAwait(false);
        try { return await Get(skip, stop, found).ConfigureAwait(false); }
        finally { _one.Release(); }
    }

    async Task<Answer> Get(string skip, CancellationToken stop, Action<Version>? tell)
    {
        try
        {
            using var web = new HttpClient(via ?? new SocketsHttpHandler(), via is null) { Timeout = TimeSpan.FromMinutes(10), MaxResponseContentBufferSize = 5_000_000 };
            web.DefaultRequestHeaders.UserAgent.ParseAdd("LiveStatusTray");
            Release? found;
            using (var list = JsonDocument.Parse(await web.GetStringAsync($"{_place.List}&at={DateTime.UtcNow.Ticks}", stop).ConfigureAwait(false))) found = Pick(list.RootElement, current, skip, _place);
            if (found is null) return new(null, true);
            tell?.Invoke(found.Version);
            using (var answer = await web.GetAsync(found.Url, HttpCompletionOption.ResponseHeadersRead, stop).ConfigureAwait(false))
            {
                answer.EnsureSuccessStatusCode();
                if (answer.Content.Headers.ContentLength is null or > Largest) return new(null, false);
                await using var file = File.Create(New(exe));
                await using var from = await answer.Content.ReadAsStreamAsync(stop).ConfigureAwait(false);
                using var patience = CancellationTokenSource.CreateLinkedTokenSource(stop);
                var part = new byte[1 << 16];
                while (true)
                {
                    patience.CancelAfter(Stall);
                    var n = await from.ReadAsync(part, patience.Token).ConfigureAwait(false);
                    if (n == 0) break;
                    await file.WriteAsync(part.AsMemory(0, n), stop).ConfigureAwait(false);
                    if (file.Length > Largest) return new(null, false);
                }
            }
            if (IsRight(New(exe), found)) return new(found.Version.ToString(), true);
            File.Delete(New(exe));
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException or IOException or UnauthorizedAccessException or JsonException) { }
        return new(null, false);
    }

    // It has to be the very file that was released. And one that called itself older would be fetched again and again.
    static bool IsRight(string file, Release r)
    {
        using (var s = File.OpenRead(file))
            if (!Convert.ToHexString(SHA256.HashData(s)).Equals(r.Sha256, StringComparison.OrdinalIgnoreCase)) return false;
        // Only a Windows program tells its version without being run.
        if (!OperatingSystem.IsWindows()) return true;
        return Version.TryParse(FileVersionInfo.GetVersionInfo(file).FileVersion, out var v) && Three(v) == r.Version;
    }

    /// <summary>
    /// Puts the new one in the place of this one, whose file may be moved while it runs, and starts it. If it does not start, or
    /// ends with an error at once, the old one comes back. Tells whether the new one stayed. Bad: only where it was the new one's own fault.
    /// </summary>
    public static bool Apply(string exe, Func<string, string, bool> start, Action? bad = null)
    {
        var old = Free(exe);
        try
        {
            File.Move(exe, old, true);
            try { File.Move(New(exe), exe); }
            catch { File.Move(old, exe); throw; }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { start(exe, ""); return false; }
        if (start(exe, Argument)) return true;
        bad?.Invoke();
        try { File.Move(old, exe, true); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        start(exe, "");
        return false;
    }

    // An AI tool may still run the one before the last, as its way to the server: its file can't go yet, so this one gets another name.
    static string Free(string exe)
    {
        for (var n = 0; ; n++)
        {
            var file = Old(exe) + (n == 0 ? "" : n);
            try { File.Delete(file); return file; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException && n < 50) { }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return file; }
        }
    }

    public static bool Start(string exe, string argument)
    {
        try
        {
            using var p = Process.Start(new ProcessStartInfo(exe, argument) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(exe)! });
            return p is not null && (!p.WaitForExit(argument == "" ? 0 : 10_000) || p.ExitCode == 0);
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException) { return false; }
    }

    /// <summary>What an update left behind. The one before may still be ending.</summary>
    public void Tidy()
    {
        var folder = new DirectoryInfo(Path.GetDirectoryName(Path.GetFullPath(exe))!);
        foreach (var file in Files.In(folder, Path.GetFileName(exe) + ".old*").Select(f => f.FullName).Append(New(exe)))
            try { File.Delete(file); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}
