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
    public static async Task<int> Start(string[] args, Settings settings, IReadOnlyList<Provider> providers, Action<string> say, Action save, CancellationToken stop, HttpMessageHandler? via = null, IReadOnlyList<DocsHook.Place>? places = null, IReadOnlyList<ToolSetup.Place>? toolPlaces = null, IReadOnlyList<Advice.Place>? advice = null)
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
                var done = await Here().Connect(null, args[1] == "on").ConfigureAwait(false);
                say(ToolSetup.Words(done));
                return done.All(d => d.IsGood) ? 0 : 1;
            // Whether the connected AI tools are told to look in the hub first.
            case ["first", "on" or "off"]:
                if (args[1] == "on" && settings.HubToken == "") { say("Pair this computer with your hub first."); return 3; }
                var changed = Here().LookFirst(args[1] == "on");
                foreach (var d in changed.Where(d => !d.IsGood)) say($"{d.Name}: {d.Word}");
                var told = (advice ?? Advice.Places()).Where(Advice.IsOn).Select(a => a.Name).ToList();
                say(told.Count > 0 ? $"Told to look in Emberjar first: {string.Join(", ", told)}." : args[1] == "on" ? "No connected AI tool was found that can be told by a file. Connect them first: emberjar-node tools on" : "No AI tool is told to look in Emberjar first any more.");
                return changed.All(d => d.IsGood) ? 0 : 1;
            case ["history", History.Off or "on" or History.All]:
                if (settings.HubToken == "" && args[1] != History.Off) { say("Pair this computer with your hub first."); return 3; }
                History.Set(settings, args[1] == "on" ? History.New : args[1], DateTimeOffset.UtcNow);
                save();
                say($"Conversations are {History.Told(History.Of(settings))}.{(settings.History ? " The program that runs here takes this up within seconds." : " What was sent stays on the hub until you delete it there.")}");
                return 0;
            // Whether the tokens that the AI tools used are counted for the hub.
            case ["costs", "on" or "off"]:
                settings.Costs = args[1] == "on";
                save();
                say(settings.Costs ? "Tokens are counted for the hub. The program that runs here takes this up within seconds." : "Tokens are not counted any more. What was sent stays on the hub.");
                return 0;
            case [] or [Updater.Argument]:
                if (settings.HubToken == "") { say("This computer is not paired yet. On the hub's page choose Add a computer, and run the line it shows."); return 3; }
                Hub? hub = null;
                hub = new Hub(settings, Name, via) { History = Settings.IsOwn ? new(settings, () => Talks.All(Talks.Places.Default(), settings.OffTools), History.DefaultKept, () => hub!.IsConnected, via) : null, Costs = Settings.IsOwn ? new(settings, new(Talks.Places.Default(), Ollama.Here.Has, () => settings.OffTools), () => hub!.IsConnected, via) : null, Setup = Settings.IsOwn ? Here() : null };
                await Task.WhenAll(hub.Run(stop), Settings.IsOwn ? Listen(settings, stop) : Task.CompletedTask, new Watcher(providers, settings).Run(hub.Tell, stop)).ConfigureAwait(false);
                return 0;
            default:
                say("emberjar-node [once | tools on | tools off | first on | first off | docs on | docs off | history on | history all | history off | costs on | costs off | --pair <address> <code> | --version]");
                return 2;
        }

        Setup Here() => new(settings, toolPlaces ?? ToolSetup.Places(), places ?? DocsHook.Places(), Environment.ProcessPath!, via, advice ?? Advice.Places(), ToolSetup.Others());
    }

    /// <summary>What was typed on the command line while this runs: it stands in the settings file.</summary>
    static async Task Listen(Settings settings, CancellationToken stop)
    {
        var seen = File.GetLastWriteTimeUtc(Settings.Path);
        try
        {
            for (; ; await Task.Delay(3000, stop).ConfigureAwait(false))
                if (File.GetLastWriteTimeUtc(Settings.Path) is var at && at != seen) { seen = at; Heed(settings, Settings.Load()); }
        }
        catch (OperationCanceledException) { }
    }

    /// <summary>Takes over whether conversations are sent. A file that belongs to another pairing, or could not be read, tells nothing.</summary>
    public static void Heed(Settings settings, Settings told)
    {
        if (told.HubToken == "" || told.HubToken != settings.HubToken || (told.History, told.HistoryFrom, told.First, told.Costs) == (settings.History, settings.HistoryFrom, settings.First, settings.Costs)) return;
        (settings.First, settings.Advised, settings.Costs) = (told.First, told.Advised, told.Costs);
        History.Set(settings, History.Off, default);
        History.Set(settings, History.Of(told), told.HistoryFrom ?? default);
    }

    static string Name => $"node {Updater.Current}";
}
