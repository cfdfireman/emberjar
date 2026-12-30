using System.Globalization;
using System.Runtime.InteropServices;

namespace LiveStatus;

/// <summary>How busy a computer is: the processor in percent, memory and disk in bytes. Null where nobody tells.</summary>
public sealed record Load(int? Cpu, long? Used, long? Memory, long? Filled, long? Disk);

/// <summary>Measures it from one look to the next.</summary>
public sealed class Machine
{
    (ulong Idle, ulong All)? _before = Times();

    public Load Look()
    {
        var now = Times();
        int? cpu = _before is { } a && now is { } b && b.All > a.All ? (int)Math.Clamp(Math.Round(100 * (1 - (double)(b.Idle - a.Idle) / (b.All - a.All))), 0, 100) : null;
        _before = now;
        var (used, memory) = Memory();
        var (filled, disk) = Disk(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile));
        return new(cpu, used, memory, filled, disk);
    }

    static (long?, long?) Disk(string at)
    {
        try { DriveInfo d = new(OperatingSystem.IsWindows() ? Path.GetPathRoot(at)! : at); return (d.TotalSize - d.TotalFreeSpace, d.TotalSize); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException) { return (null, null); }
    }

    static (ulong Idle, ulong All)? Times()
    {
        if (!OperatingSystem.IsWindows()) return Stat(Read("/proc/stat"));
        // What it calls the kernel's time has the idle time in it.
        return GetSystemTimes(out var idle, out var kernel, out var user) ? (idle, kernel + user) : null;
    }

    static (long?, long?) Memory()
    {
        if (!OperatingSystem.IsWindows()) return Info(Read("/proc/meminfo"));
        Status s = new() { Length = (uint)Marshal.SizeOf<Status>() };
        return GlobalMemoryStatusEx(ref s) ? ((long)(s.Total - s.Free), (long)s.Total) : (null, null);
    }

    /// <summary>The first line of Linux's /proc/stat: idle and waiting for a disk against all.</summary>
    public static (ulong Idle, ulong All)? Stat(string text)
    {
        var parts = text.Split('\n')[0].Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length < 6 || parts[0] != "cpu") return null;
        // Guests are counted in the user's time already.
        var all = parts.Skip(1).Take(8).Select(p => ulong.TryParse(p, NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : 0).ToList();
        return (all[3] + all[4], all.Aggregate(0UL, (a, b) => a + b));
    }

    /// <summary>Linux's /proc/meminfo: what is used, and what there is.</summary>
    public static (long?, long?) Info(string text)
    {
        long? Of(string name) => text.Split('\n').FirstOrDefault(l => l.StartsWith(name + ":", StringComparison.Ordinal)) is { } line && long.TryParse(line[(name.Length + 1)..].Replace("kB", "").Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n * 1024 : null;
        return Of("MemTotal") is { } all && Of("MemAvailable") is { } free ? (all - free, all) : (null, null);
    }

    static string Read(string at) { try { return File.ReadAllText(at); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return ""; } }

    [StructLayout(LayoutKind.Sequential)]
    struct Status { public uint Length; public uint Share; public ulong Total, Free, PageTotal, PageFree, VirtualTotal, VirtualFree, Extended; }

    [DllImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetSystemTimes(out ulong idle, out ulong kernel, out ulong user);

    [DllImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref Status status);
}
