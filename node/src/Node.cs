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
    public static async Task<int> Start(string[] args, Settings settings, IReadOnlyList<Provider> providers, Action<string> say, Action save, CancellationToken stop, HttpMessageHandler? via = null, IReadOnlyList<DocsHook.Place>? places = null, IReadOnlyList<ToolSetup.Place>? toolPlaces = null)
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
            // Docs for each prompt: only where the person asks for it.
            case ["docs", "on" or "off"]:
                if (args[1] == "on" && settings.HubToken == "") { say("Pair this computer with your hub first."); return 3; }
                places ??= DocsHook.Places();
                try { DocsHook.Set(places, args[1] == "on", Environment.ProcessPath!); }
                catch (IOException e) { say(e.Message); return 1; }
                var on = DocsHook.On(places);
                say(on.Length > 0 ? $"Docs are looked up for each prompt in: {string.Join(", ", on)}.{(on.Contains("Codex") ? " In Codex, type /hooks once to allow it." : "")}"
                    : args[1] == "on" ? "Neither Claude Code nor Codex nor Gemini CLI was found here." : "Docs are not looked up for prompts any more.");
                return 0;
            case ["tools", "on" or "off"]:
                if (settings.HubToken == "") { say("Pair this computer with your hub first."); return 3; }
                var done = await ToolSetup.Connect(toolPlaces ?? ToolSetup.Places(), settings, null, args[1] == "on", via).ConfigureAwait(false);
                say(ToolSetup.Words(done));
                return done.All(d => d.IsGood) ? 0 : 1;
            case [] or [Updater.Argument]:
                if (settings.HubToken == "") { say("This computer is not paired yet. On the hub's page choose Add a computer, and run the line it shows."); return 3; }
                var hub = new Hub(settings, Name, via) { Setup = Settings.IsOwn ? new(settings, toolPlaces ?? ToolSetup.Places(), places ?? DocsHook.Places(), Environment.ProcessPath!, via) : null };
                await Task.WhenAll(hub.Run(stop), new Watcher(providers, settings).Run(hub.Tell, stop)).ConfigureAwait(false);
                return 0;
            default:
                say("emberjar-node [once | tools on | tools off | docs on | docs off | --pair <address> <code> | --version]");
                return 2;
        }
    }

    static string Name => $"node {Updater.Current}";
}
