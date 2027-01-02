using System.Text.Json;

namespace LiveStatus;

/// <summary>What the person chose in the icon's menu and in the settings window.</summary>
public sealed class Settings
{
    /// <summary>LIVE_STATUS_SETTINGS names another file, to try something without touching one's own.</summary>
    public static readonly string Path = Environment.GetEnvironmentVariable("LIVE_STATUS_SETTINGS") is { Length: > 0 } own ? own : System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LiveStatusTray", "settings.json");

    /// <summary>Not so for a trial with other settings, which may run beside the installed one.</summary>
    public static bool IsOwn => string.IsNullOrEmpty(Environment.GetEnvironmentVariable("LIVE_STATUS_SETTINGS"));

    public bool Notify { get; set; }
    /// <summary>A short tone when a tool is done, a double one when it needs the person.</summary>
    public bool Sound { get; set; }
    /// <summary>Questions for permission of Claude Code and Codex can be answered here. Only ever on by the person's own choice.</summary>
    public bool Permits { get; set; }
    /// <summary>The kinds of news that are off.</summary>
    public string[] OffAlerts { get; set; } = [];
    /// <summary>No news of a session whose window is in front.</summary>
    public bool QuietWhenSeen { get; set; } = true;
    /// <summary>No notices and no tones until then. DateTimeOffset.MaxValue: until it is switched off.</summary>
    public DateTimeOffset? QuietUntil { get; set; }
    public bool IsQuiet(DateTimeOffset now) => QuietUntil > now;
    public bool Figures { get; set; } = true;
    /// <summary>light, dark, emberjar, or system: as Windows is.</summary>
    public string Theme { get; set => field = value is "light" or "dark" or "emberjar" ? value : "system"; } = "system";
    /// <summary>Glass effect for the list and island: off, acrylic, mica or clear.</summary>
    public string Glass { get; set => field = value is "off" or "acrylic" or "mica" or "clear" ? value : "acrylic"; } = "acrylic";
    /// <summary>How solid the glass tint is, from 35 % (airy) to 95 % (nearly solid).</summary>
    public int GlassOpacity { get; set => field = Math.Clamp(value, LeastOpacity, 95); } = 78;
    /// <summary>With less, words could not be read over every background, whatever their color.</summary>
    public const int LeastOpacity = 75;
    /// <summary>Strength of the specular top-edge glass sheen, from 0 to 100 %.</summary>
    public int GlassSheen { get; set => field = Math.Clamp(value, 0, 100); } = 45;
    /// <summary>Brightness of the frosted glass edge rim, from 0 to 100 %.</summary>
    public int GlassBorder { get; set => field = Math.Clamp(value, 0, 100); } = 50;
    /// <summary>How round the corners of the list and the island are, in pixels at 100 %. 0: square.</summary>
    public int Corners { get; set => field = Math.Clamp(value, 0, Roundest); } = Usual;
    /// <summary>How large the words in the list and on the island are, in percent.</summary>
    public int TextSize { get; set => field = Math.Clamp(value, Smallest, Largest); } = 100;
    /// <summary>At the usual radius the small pill is round at its ends. Smaller words than the smallest can't be read.</summary>
    public const int Usual = 18, Roundest = 24, Smallest = 75, Largest = 150;
    /// <summary>The font of the list and the island. Empty: that of Windows.</summary>
    public string Face { get; set => field = value ?? ""; } = "";
    /// <summary>How often a second the icon, the island and the figures move, from 1 to 5.</summary>
    public int Refresh { get; set => field = Math.Clamp(value, 1, 5); } = 2;
    public bool AutoUpdate { get; set; } = true;
    /// <summary>A version that did not start here.</summary>
    public string SkipVersion { get; set; } = "";
    // What is off is kept, not what is on: a tool added by an update is then on. Replaced whole, as the watcher reads them too.
    public string[] OffTools { get; set; } = [];
    public string[] OffApps { get; set; } = [];
    /// <summary>The page of the settings window that was open last.</summary>
    public string Page { get; set => field = value ?? ""; } = "";
    public bool Island { get; set; }
    public bool IslandHides { get; set; }
    /// <summary>It opens to the full list by itself when a tool begins to work, and closes again when all rest.</summary>
    public bool IslandOpens { get; set; }
    /// <summary>When the island lies above other windows: "always", "busy" (while a tool works or needs the person) or "click" (until another window is clicked).</summary>
    public string IslandAbove { get; set => field = value is "busy" or "click" ? value : "always"; } = "always";
    /// <summary>It stays away while a game, a film or another program fills its screen.</summary>
    public bool IslandYields { get; set; } = true;
    /// <summary>The pointer resting on it opens it.</summary>
    public bool IslandHovers { get; set; }
    /// <summary>What stands beside the step: left, spent, steps or none.</summary>
    public string IslandShows { get; set => field = value is "spent" or "steps" or "none" ? value : "left"; } = "left";
    /// <summary>The edges of the screen it was put to, such as "right bottom": it stays there, whatever its size. Empty: it stands free.</summary>
    public string IslandEdge { get; set => field = value ?? ""; } = "";
    public int? IslandX { get; set; }
    public int? IslandY { get; set; }
    /// <summary>It lies on the taskbar: by the clock, or with its middle where the person dragged it.</summary>
    public bool IslandDocked { get; set; }
    public int? IslandDockX { get; set; }
    /// <summary>The size a person gave the list, at 100 %. 0: its own.</summary>
    public int ListWide { get; set => field = value <= 0 ? 0 : Math.Clamp(value, 300, 4000); }
    /// <summary>The middle of the upper edge of the list, where it was dragged to from the icon or the taskbar.</summary>
    public int? ListX { get; set; }
    public int? ListY { get; set; }
    public int ListHigh { get; set => field = value <= 0 ? 0 : Math.Clamp(value, 140, 4000); }
    /// <summary>Programs for meetings and recordings may offer the island as a window to share.</summary>
    public bool IslandShared { get; set; }
    /// <summary>The CPUs that AI tools may use, such as "4-12": for each tool by its id, or for "all". Without an entry: any.</summary>
    public Dictionary<string, string> Cores { get; set; } = [];
    /// <summary>The Emberjar hub this computer is paired with, and its key there. Empty: nothing is sent.</summary>
    public string HubUrl { get; set; } = "";
    public string HubToken { get; set; } = "";
    /// <summary>The address without encryption the hub had before it moved this computer over to https, for the day it switches that off.</summary>
    public string HubPlain { get; set; } = "";
    /// <summary>The address at which the hub proved that it is the one this computer was paired with. Who is there has to prove it again before anything is sent.</summary>
    public string HubProves { get; set; } = "";
    /// <summary>Docs for each prompt: as the person chose, or null, which is on as soon as the hub has answered.</summary>
    public bool? Docs { get; set; }
    /// <summary>The connected AI tools are told to look in the hub first: as the person chose, or null, which is on as soon as the hub has answered.</summary>
    public bool? First { get; set; }
    /// <summary>Those that were told already. Lines a person took out of one by hand are not put back.</summary>
    public string[] Advised { get; set; } = [];
    /// <summary>The hub's page may connect the AI tools here with itself.</summary>
    public bool HubConnects { get; set; } = true;

    /// <summary>What is said with the AI tools here goes to the hub, for all of them to search: from this time on, or, with none, also what was said before.</summary>
    public bool History { get; set; }
    public DateTimeOffset? HistoryFrom { get; set; }
    /// <summary>How many tokens the AI tools here use goes to the hub, for the costs: numbers, models and names of projects only.</summary>
    public bool Costs { get; set; } = true;

    /// <summary>The hub's page may ask for AI tools to be started here on tasks. Off by itself, and only this computer can switch it on.</summary>
    public bool Runs { get; set; }
    /// <summary>In copies of which projects, by their folders, with which tools, and how many at once.</summary>
    public string[] RunFolders { get; set; } = [];
    public string[] RunTools { get; set; } = [];
    public int RunMost { get; set => field = Math.Clamp(value, 1, 4); } = 1;

    public static string[] With(string[] off, string id, bool isOn) => isOn ? [.. off.Where(x => x != id)] : [.. off.Where(x => x != id), id];

    public static Settings Load()
    {
        try
        {
            var text = File.ReadAllText(Path);
            // One that can't be read is kept: what is saved next would else be all there is.
            if (!IsGood(text)) File.Copy(Path, Path + ".broken", true);
            return Read(text);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return new(); }
    }

    static bool IsGood(string json)
    {
        try { return JsonSerializer.Deserialize<Settings>(json) is not null; }
        catch (JsonException) { return false; }
    }

    public static Settings Read(string json)
    {
        try
        {
            var s = JsonSerializer.Deserialize<Settings>(json) ?? new();
            s.OffTools ??= [];
            s.OffApps ??= [];
            s.OffAlerts ??= [];
            s.Advised ??= [];
            s.RunFolders ??= [];
            s.RunTools ??= [];
            s.Cores = (s.Cores ?? []).Where(c => c.Value is not null).ToDictionary();
            s.SkipVersion ??= "";
            s.HubUrl ??= "";
            s.HubToken ??= "";
            s.HubPlain ??= "";
            s.HubProves ??= "";
            return s;
        }
        catch (JsonException) { return new(); }
    }

    static readonly Lock Turn = new();

    public void Save()
    {
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(Path)!);
        // The hub's new address is kept while the person may be changing something else.
        lock (Turn)
        {
            // At one stroke: never half a file, also where the PC goes off in the middle of it.
            var next = $"{Path}.{Environment.ProcessId}.new";
            File.WriteAllText(next, JsonSerializer.Serialize(this));
            if (!OperatingSystem.IsWindows() && File.Exists(Path)) File.SetUnixFileMode(next, File.GetUnixFileMode(Path));
            for (var i = 0; ; i++)
                try { File.Move(next, Path, true); return; }
                // Somebody reads it right now.
                catch (Exception e) when (e is IOException or UnauthorizedAccessException && i < 20) { Thread.Sleep(25); }
                catch { File.Delete(next); throw; }
        }
    }
}
