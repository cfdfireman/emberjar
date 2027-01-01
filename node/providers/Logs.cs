using System.Text;
using System.Text.Json;

namespace LiveStatus;

public interface ISessionReader
{
    /// <summary>A quick look at the raw text, to spare the parser lines that cannot matter.</summary>
    bool Wants(string line) => true;
    void Add(JsonElement line);
    Turn Turn { get; }
    string Model { get; }
    DateTimeOffset? LastAt { get; }
    bool IsMain { get; }
    /// <summary>Only the end of a very long log is read: then nothing can be summed up.</summary>
    void Cut() { }
}

/// <summary>A log that only grows: each look takes up where the last one stopped. Opened for reading only.</summary>
public sealed class LogTail(string path, Func<ISessionReader> make, long whole)
{
    const int Piece = 2 * 1024 * 1024;
    long _at, _size = -1;
    DateTime _changed;

    public ISessionReader Reader { get; private set; } = make();

    public void Look()
    {
        var info = new FileInfo(path);
        if (info.Length == _size && info.LastWriteTimeUtc == _changed) return;
        using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        var size = file.Length;
        if (path.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
        {
            // One whole document, written anew each time.
            Reader = make();
            if (size <= whole) { using var doc = JsonDocument.Parse(file); Reader.Add(doc.RootElement); }
        }
        else
        {
            if (size < _at) { _at = 0; Reader = make(); }
            var isFirst = _at == 0 && size > whole;
            if (isFirst) Reader.Cut();
            Read(file, isFirst ? size - Piece : _at, size, isFirst);
            // Nothing of use in the end of it: then all of it, once.
            if (isFirst && Reader.LastAt is null) { Reader = make(); Read(file, 0, size, false); }
        }
        _size = info.Length;
        _changed = info.LastWriteTimeUtc;
    }

    void Read(FileStream file, long from, long to, bool isTorn)
    {
        file.Position = from;
        _at = from;
        var buffer = new byte[81920];
        using var line = new MemoryStream();
        var left = to - from;
        while (left > 0)
        {
            var n = file.Read(buffer, 0, (int)Math.Min(buffer.Length, left));
            if (n == 0) break;
            left -= n;
            var start = 0;
            for (int end; (end = Array.IndexOf(buffer, (byte)'\n', start, n - start)) >= 0; start = end + 1)
            {
                line.Write(buffer, start, end - start);
                _at += line.Length + 1;
                if (!isTorn) Take(Encoding.UTF8.GetString(line.GetBuffer(), 0, (int)line.Length));
                isTorn = false;
                line.SetLength(0);
            }
            // The rest is a line still being written, or one that goes on in the next piece.
            line.Write(buffer, start, n - start);
        }
    }

    void Take(string text)
    {
        if (string.IsNullOrWhiteSpace(text) || !Reader.Wants(text)) return;
        // One line that is not as expected must not hide the whole session.
        try { using var doc = JsonDocument.Parse(text); Reader.Add(doc.RootElement); }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { }
    }
}

/// <summary>Keeps the logs in view, and forgets those that are not looked at any more.</summary>
public sealed class LogSet
{
    readonly Dictionary<string, LogTail> _known = new(StringComparer.OrdinalIgnoreCase);

    public IEnumerable<(string Path, ISessionReader Reader)> Look(IReadOnlyCollection<string> paths, Func<string, ISessionReader> make, long whole)
    {
        foreach (var gone in _known.Keys.Except(paths, StringComparer.OrdinalIgnoreCase).ToList()) _known.Remove(gone);
        foreach (var path in paths)
        {
            if (!_known.TryGetValue(path, out var log)) _known[path] = log = new LogTail(path, () => make(path), whole);
            try { log.Look(); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException) { continue; }
            yield return (path, log.Reader);
        }
    }
}

static partial class Json
{
    public static JsonElement? Get(this JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var x) ? x : null;
    public static string Text(this JsonElement e, string name) =>
        e.Get(name) is { ValueKind: JsonValueKind.String } x ? x.Words() : "";
    /// <summary>A text, also one that was cut in the middle of an emoji: half of one is no text to .NET, and would throw.</summary>
    public static string Words(this JsonElement x)
    {
        try { return x.GetString()!; }
        catch (InvalidOperationException) { }
        using var doc = JsonDocument.Parse(Half().Replace(x.GetRawText(), m => m.Groups[1].Success ? m.Value : "\\ufffd"));
        return doc.RootElement.GetString()!;
    }
    // Any other escape, or both halves together, or else one half alone.
    [System.Text.RegularExpressions.GeneratedRegex(@"(\\[^u]|\\u[dD][89abAB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2})|\\u[dD][89a-fA-F][0-9a-fA-F]{2}")] private static partial System.Text.RegularExpressions.Regex Half();
    public static long Count(this JsonElement e, string name) => e.Get(name) is { ValueKind: JsonValueKind.Number } n && n.TryGetInt64(out var x) ? Math.Max(0, x) : 0;
    public static bool IsTrue(this JsonElement e, string name) => e.Get(name)?.ValueKind == JsonValueKind.True;
    public static IEnumerable<JsonElement> Items(this JsonElement e, string name) =>
        e.Get(name) is { ValueKind: JsonValueKind.Array } x ? x.EnumerateArray() : [];
    public static DateTimeOffset? Later(DateTimeOffset? before, string text) =>
        DateTimeOffset.TryParse(text, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal, out var at) && !(before >= at) ? at : before;
}
