namespace LiveStatus;

/// <summary>Looks at the tools that are switched on every other second, off the window's thread.</summary>
public sealed class Watcher(IReadOnlyList<Provider> providers, Settings settings)
{
    static readonly TimeSpan Every = TimeSpan.FromSeconds(2);
    readonly SemaphoreSlim _wake = new(0);
    readonly System.Collections.Concurrent.ConcurrentDictionary<string, Turns> _turns = [];
    // What was last seen of each session, and what the person has put away as it was then.
    readonly System.Collections.Concurrent.ConcurrentDictionary<string, (DateTimeOffset?, Turn)> _seen = [], _away = [];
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

    /// <summary>How good its guesses would have been so far, over all tools: in how many turns, and how often.</summary>
    public (int Turns, double Close, double Within)? Accuracy()
    {
        var all = _turns.Values.ToArray().Select(t => Turns.Check(t.Past)).OfType<(int Turns, double Close, double Within)>().ToList();
        return all.Sum(a => a.Turns) is > 0 and var sum ? (sum, all.Sum(a => a.Close * a.Turns) / sum, all.Sum(a => a.Within * a.Turns) / sum) : null;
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

    /// <summary>Puts a session away until something new happens in it.</summary>
    public void Hide(string session)
    {
        if (_seen.TryGetValue(session, out var as_)) _away[session] = as_;
        Wake();
    }

    IReadOnlyList<Told> Left(string tool, IReadOnlyList<Told> sessions)
    {
        List<Told> left = [];
        // Sessions long gone are not kept in mind for ever.
        if (_seen.Count > 2000) foreach (var (key, was) in _seen) if (DateTimeOffset.UtcNow - was.Item1 > TimeSpan.FromDays(3)) { _seen.TryRemove(key, out _); _away.TryRemove(key, out _); }
        foreach (var t in sessions)
        {
            var key = Cards.KeyOf(tool, t);
            _seen[key] = (t.LastAt, t.Turn);
            if (_away.TryGetValue(key, out var then) && then == (t.LastAt, t.Turn)) continue;
            _away.TryRemove(key, out _);
            left.Add(t);
        }
        return left;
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

    Card One(Provider p, IReadOnlyCollection<string> offApps, DateTimeOffset now, Turns? turns = null)
    {
        try
        {
            var found = p.Find(now);
            // One whose program is not known always shows.
            var shown = found.Sessions.Where(s => s.App == "" || !offApps.Contains(s.App)).ToList();
            if (shown.Count == 0 && found.Sessions.Count > 0) return new(p.Name, State.None, "", "Only in apps that are switched off", "", null);
            var left = Left(p.Name, shown);
            // With all of them put away the tool rests, and says so by its newest one.
            var isPutAway = left.Count == 0 && shown.Count > 0;
            if (isPutAway) left = [shown.MaxBy(s => s.LastAt)! with { Turn = Turn.Done, Subs = [], Tips = [], Way = [], Lookups = [], Background = 0, Done = 0, Total = 0, Pending = 0, Bar = "" }];
            return (found with { Sessions = turns?.Guess(left, found.Past, now) ?? left }).Card(p.Name, now) with { IsThere = found.IsThere, IsPutAway = isPutAway };
        }
        // One tool's trouble must not hide the others.
        catch (Exception e) { return new(p.Name, State.None, "", $"Can't be read ({e.GetType().Name})", "", null); }
    }
}
