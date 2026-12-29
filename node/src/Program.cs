using LiveStatus;

// The parts that need a real system: one copy at a time, the end of the program, and updates in its own place.
// Run by an AI tool for each prompt: its answer is all that may stand there.
if (args is [DocsHook.Argument]) { await DocsHook.Run(Console.OpenStandardInput(), Console.OpenStandardOutput(), Settings.Load()); return 0; }
// So does an AI tool that can only start a program: it asks the hub through this one.
if (args is [Bridge.Argument]) { await Bridge.Run(Environment.GetEnvironmentVariable); return 0; }
if (args is not ([] or [Updater.Argument])) Console.OutputEncoding = System.Text.Encoding.UTF8;
Node.UseSqlite();
var settings = Settings.Load();
using var stop = new CancellationTokenSource();
Console.CancelKeyPress += (_, e) => { e.Cancel = true; stop.Cancel(); };
AppDomain.CurrentDomain.ProcessExit += (_, _) => { try { stop.Cancel(); } catch (ObjectDisposedException) { } };
var isService = args is [] or [Updater.Argument];
using var only = isService && OperatingSystem.IsWindows() ? new Mutex(true, @"Local\EmberjarNode") : null;
if (only is not null && !only.WaitOne(TimeSpan.FromSeconds(args.Length > 0 ? 15 : 0))) return 0;

if (isService && Settings.IsOwn) { DocsHook.Follow(DocsHook.Places(), Environment.ProcessPath!); if (settings.HubUrl != "") ToolSetup.Follow(ToolSetup.Places(), settings.HubUrl, settings.HubUrl); }
string? next = null;
if (isService && settings.AutoUpdate && Environment.ProcessPath is { } exe && Path.GetFileNameWithoutExtension(exe) == "emberjar-node") _ = Task.Run(Update);
var code = await Node.Start(args, settings, Tools.All(), Console.WriteLine, Save, stop.Token);
if (next is null) return code;
only?.ReleaseMutex();
// On Linux systemd starts it again: here it is only seen whether the new one runs at all.
return Updater.Apply(Environment.ProcessPath!, OperatingSystem.IsWindows() ? Updater.Start : (file, _) => Runs(file)) ? 0 : 4;

async Task Update()
{
    var updater = new Updater(exe!, Updater.Current, Node.Releases);
    try
    {
        await Task.Delay(Updater.First, stop.Token);
        updater.Tidy();
        while (true)
        {
            var (found, isSure) = await updater.Fetch(settings.SkipVersion, stop.Token);
            if (found is not null)
            {
                if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(exe + ".new", (UnixFileMode)0b111_101_101);
                next = found;
                stop.Cancel();
                return;
            }
            await Task.Delay(isSure ? Updater.Every : Updater.Again, stop.Token);
        }
    }
    catch (OperationCanceledException) { }
}

static bool Runs(string file)
{
    try { using var p = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(file, "--version") { RedirectStandardOutput = true }); return p is not null && p.WaitForExit(20_000) && p.ExitCode == 0; }
    catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException) { return false; }
}

// The key in it is for this person's eyes only.
void Save()
{
    if (!OperatingSystem.IsWindows()) Directory.CreateDirectory(Path.GetDirectoryName(Settings.Path)!, (UnixFileMode)0b111_000_000);
    settings.Save();
    if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(Settings.Path, (UnixFileMode)0b110_000_000);
}
