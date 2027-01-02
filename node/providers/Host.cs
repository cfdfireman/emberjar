using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace LiveStatus;

/// <summary>In which program a process runs: the nearest one above it that is known.</summary>
public static class Host
{
    // Several readers ask at the same time.
    static readonly System.Collections.Concurrent.ConcurrentDictionary<int, (DateTime Started, string App)> Known = [];

    public static string AppOf(string program) => program.ToLowerInvariant() switch
    {
        "code.exe" or "code - insiders.exe" or "vscodium.exe" or "code" or "code-insiders" or "codium" => Apps.Code,
        "studio64.exe" or "studio" => Apps.Studio,
        "cursor.exe" or "cursor" => Apps.Cursor,
        "idea64.exe" or "pycharm64.exe" or "webstorm64.exe" or "rider64.exe" or "goland64.exe" or "clion64.exe" or "phpstorm64.exe" or "rubymine64.exe" or "rustrover64.exe" or "datagrip64.exe"
            or "idea" or "pycharm" or "webstorm" or "rider" or "goland" or "clion" or "phpstorm" or "rubymine" or "rustrover" or "datagrip" => Apps.JetBrains,
        "windowsterminal.exe" or "conhost.exe" or "openconsole.exe" or "wezterm-gui.exe" or "alacritty.exe" or "explorer.exe"
            or "gnome-terminal-" or "ptyxis-agent" or "konsole" or "xfce4-terminal" or "alacritty" or "kitty" or "ghostty" or "wezterm-gui" or "xterm" or "tmux: server" or "screen" or "sshd" or "sshd-session" or "login" => Apps.Terminal,
        _ => "",
    };

    /// <summary>Empty where the process is gone or nothing above it is known.</summary>
    public static string Of(int pid)
    {
        if (StartOf(pid) is not { } started) { Known.TryRemove(pid, out _); return ""; }
        if (Known.TryGetValue(pid, out var known) && known.Started == started) return known.App;
        var all = Snapshot();
        var (app, at, time) = ("", pid, started);
        for (var i = 0; i < 16 && app == "" && all.TryGetValue(at, out var p); i++)
        {
            // A number is given anew once its process is gone: a parent is older than its child.
            if (i > 0) { if (StartOf(at) is not { } older || older > time) break; time = older; app = AppOf(p.Name); }
            at = p.Parent;
        }
        Known[pid] = (started, app);
        return app;
    }

    /// <summary>The programs above a process, itself first, up to the desktop.</summary>
    public static string[] Above(int pid) => [.. Line(pid).Select(p => p.Name)];
    public static IReadOnlyList<(int Pid, string Name)> Line(int pid)
    {
        var (all, names, time) = (Snapshot(), new List<(int, string)>(), StartOf(pid));
        for (var at = pid; names.Count < 16 && all.TryGetValue(at, out var p); at = p.Parent)
        {
            if (at != pid) { if (StartOf(at) is not { } older || older > time) break; time = older; }
            if (p.Name.Equals("explorer.exe", StringComparison.OrdinalIgnoreCase)) break;
            names.Add((at, p.Name));
        }
        return names;
    }

    static DateTime? StartOf(int pid)
    {
        try { using var p = Process.GetProcessById(pid); return p.StartTime; }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or Win32Exception) { return null; }
    }
    public static bool IsAlive(int pid) => Since(pid) is not null;
    /// <summary>Since when it runs. One that may not be asked for its age counts as old.</summary>
    public static DateTimeOffset? Since(int pid)
    {
        try { using var p = Process.GetProcessById(pid); return p.HasExited ? null : new DateTimeOffset(p.StartTime); }
        catch (Win32Exception) { return DateTimeOffset.MinValue; }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException) { return null; }
    }

    /// <summary>Linux tells each process in /proc/number/stat: "12 (name) S 1 ...". The name may hold brackets itself.</summary>
    public static Dictionary<int, (int Parent, string Name)> FromProc(string proc)
    {
        var all = new Dictionary<int, (int, string)>();
        foreach (var at in Files.Dirs(new(proc)))
        {
            if (!int.TryParse(at.Name, out var pid)) continue;
            try
            {
                var stat = File.ReadAllText(Path.Combine(at.FullName, "stat"));
                var (from, to) = (stat.IndexOf('('), stat.LastIndexOf(')'));
                if (from >= 0 && to > from && stat[(to + 1)..].Split(' ', StringSplitOptions.RemoveEmptyEntries) is [_, var parent, ..] && int.TryParse(parent, out var above)) all[pid] = (above, stat[(from + 1)..to]);
            }
            // It has ended in the meantime.
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
        return all;
    }

    /// <summary>Every program that runs: its number, that of the one that started it, and its name.</summary>
    public static Dictionary<int, (int Parent, string Name)> Snapshot()
    {
        if (OperatingSystem.IsLinux()) return FromProc("/proc");
        var all = new Dictionary<int, (int, string)>();
        var handle = CreateToolhelp32Snapshot(2, 0);
        if (handle == -1) return all;
        try
        {
            var e = new Entry { Size = Marshal.SizeOf<Entry>() };
            for (var more = Process32FirstW(handle, ref e); more; more = Process32NextW(handle, ref e)) all[e.Id] = (e.Parent, e.Name);
        }
        finally { CloseHandle(handle); }
        return all;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Entry
    {
        public int Size, Usage, Id; public IntPtr Heap; public int Module, Threads, Parent, Priority, Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
    }
    [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(int what, int pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snapshot, ref Entry e);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snapshot, ref Entry e);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
}
