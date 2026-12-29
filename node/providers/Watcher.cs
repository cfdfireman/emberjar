namespace LiveStatus;

/// <summary>Looks at the tools that are switched on every other second, off the window's thread.</summary>
public sealed class Watcher(IReadOnlyList<Provider> providers, Settings settings)
{
    static readonly TimeSpan Every = TimeSpan.FromSeconds(2);
    readonly SemaphoreSlim _wake = new(0);
    readonly Dictionary<string, Turns> _turns = [];
    volatile Demo? _demo;
    Demo? _playing;

    /// <summary>The test with sample agents. While it runs, it is shown in place of the real tools; it ends by itself.</summary>
    public Demo? Demo { get => _demo; set { _demo = value; Wake(); } }

    public Card[] Look(DateTimeOffset now)
    {
        if (Sample(now) is { } sample) return sample;
        var (offTools, offApps) = (settings.OffTools, settings.OffApps);
        return providers.Where(p => !offTools.Contains(p.Id)).Select(p => One(p, offApps, now, TurnsOf(p.Id)) with { Tool = p.Id }).ToArray();
    }

    Turns TurnsOf(string tool) => _turns.TryGetValue(tool, out var known) ? known : _turns[tool] = new();

    Card[]? Sample(DateTimeOffset now)
    {
        var demo = _demo;
        // Its files go only here, where nothing is reading them any more.
        if (_playing is { } before && before != demo) before.Dispose();
        _playing = demo;
        if (demo is null) return null;
        try
        {
            if (!demo.IsOver(now)) { demo.Play(now); return demo.Providers.Select(p => One(p, [], now) with { Tool = p.Id }).ToArray(); }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        demo.Dispose();
        _playing = null;
        Interlocked.CompareExchange(ref _demo, null, demo);
        return null;
    }

    /// <summary>Something was switched on or off: look at once.</summary>
    public void Wake() => _wake.Release();

    public async Task Run(Action<Card[]> tell, CancellationToken stop)
    {
        try
        {
            while (true)
            {
                tell(Look(DateTimeOffset.UtcNow));
                await _wake.WaitAsync(Every, stop).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) { }
        finally { _playing?.Dispose(); }
    }

    static Card One(Provider p, IReadOnlyCollection<string> offApps, DateTimeOffset now, Turns? turns = null)
    {
        try
        {
            var found = p.Find(now);
            // One whose program is not known always shows.
            var shown = found.Sessions.Where(s => s.App == "" || !offApps.Contains(s.App)).ToList();
            if (shown.Count == 0 && found.Sessions.Count > 0) return new(p.Name, State.None, "", "Only in apps that are switched off", "", null);
            return (found with { Sessions = turns?.Guess(shown, found.Past, now) ?? shown }).Card(p.Name, now) with { IsThere = found.IsThere };
        }
        // One tool's trouble must not hide the others.
        catch (Exception e) { return new(p.Name, State.None, "", $"Can't be read ({e.GetType().Name})", "", null); }
    }
}
