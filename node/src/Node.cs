using System.Reflection;
using System.Runtime.InteropServices;

namespace LiveStatus;

/// <summary>What the tray app does for the hub, without the tray: looks at the AI tools and sends what it found.</summary>
public static class Node
{
    public static string Asset => OperatingSystem.IsWindows() ? "emberjar-node-win-x64.exe"
        : RuntimeInformation.ProcessArchitecture == Architecture.Arm64 ? "emberjar-node-linux-arm64" : "emberjar-node-linux-x64";
    public static Updater.Place Releases => new("cfdfireman/emberjar", "v", Asset);

    /// <summary>The library for SQLite has another name on Linux than on Windows.</summary>
    public static string LibraryOf(string name, bool isLinux) => isLinux && name == "winsqlite3.dll" ? "libsqlite3.so.0" : name;

    public static void UseSqlite() => NativeLibrary.SetDllImportResolver(typeof(Sqlite).Assembly, (name, assembly, path) =>
        NativeLibrary.TryLoad(LibraryOf(name, OperatingSystem.IsLinux()), assembly, path, out var found) ? found : IntPtr.Zero);

    /// <summary>Returns the exit code. The words go to `say`.</summary>
    public static async Task<int> Start(string[] args, Settings settings, IReadOnlyList<Provider> providers, Action<string> say, Action save, CancellationToken stop, HttpMessageHandler? via = null)
    {
        switch (args)
        {
            case ["--version"]:
                say(Updater.Current.ToString());
                return 0;
            case [Hub.Argument, var url, var code]:
                if (await Hub.Pair(settings, url, code, via).ConfigureAwait(false) is { } problem) { say(problem); return 1; }
                save();
                say($"Paired with {settings.HubUrl}");
                return 0;
            case ["once"]:
                say(Hub.Body(new Watcher(providers, settings).Look(DateTimeOffset.UtcNow), Name));
                return 0;
            case [] or [Updater.Argument]:
                if (settings.HubToken == "") { say("This computer is not paired yet. On the hub's page choose Add a computer, and run the line it shows."); return 3; }
                var hub = new Hub(settings, Name, via);
                await Task.WhenAll(hub.Run(stop), new Watcher(providers, settings).Run(hub.Tell, stop)).ConfigureAwait(false);
                return 0;
            default:
                say("emberjar-node [once | --pair <address> <code> | --version]");
                return 2;
        }
    }

    static string Name => $"node {Updater.Current}";
}
