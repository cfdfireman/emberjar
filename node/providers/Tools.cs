namespace LiveStatus;

/// <summary>All tools that can be watched, in the order they are shown.</summary>
public static class Tools
{
    public static IReadOnlyList<Provider> All()
    {
        var cline = new ClineSource(ClineSource.DefaultSessions(), ClineSource.DefaultTasks());
        var copilot = new CopilotSource(CopilotSource.DefaultHome(), CopilotSource.DefaultEditors());
        var ollama = new OllamaSource(OllamaSource.DefaultPath(), Ollama.Here);
        return
        [
            new("claude", "Claude", Is(ClaudeSource.DefaultHome()), new ClaudeSource(ClaudeSource.DefaultHome()).Find),
            new("codex", "Codex", Is(CodexSource.DefaultHome()), new CodexSource(CodexSource.DefaultHome()).Find),
            new("gemini", "Gemini", Is(GeminiSource.DefaultFolder()), new GeminiSource(GeminiSource.DefaultFolder()).Find),
            new("copilot", "GitHub Copilot", copilot.IsThere, copilot.Find),
            new("cursor", "Cursor", Is(CursorSource.DefaultHome()), new CursorSource(CursorSource.DefaultHome(), CursorHooks.DefaultNotes()).Find),
            new("opencode", "OpenCode", () => File.Exists(OpenCodeSource.DefaultPath()), new OpenCodeSource(OpenCodeSource.DefaultPath(), "OpenCode").Find),
            new("cline", "Cline and Roo", cline.IsThere, cline.Find),
            new("kilo", "Kilo Code", () => File.Exists(OpenCodeSource.KiloPath()), new OpenCodeSource(OpenCodeSource.KiloPath(), "Kilo Code").Find),
            new("hermes", "Hermes", () => HermesSource.DefaultHomes().Any(Directory.Exists), new HermesSource(HermesSource.DefaultHomes()).Find),
            // AI that runs on this computer itself.
            new("ollama", "Ollama", ollama.IsThere, ollama.Find),
            new("lmstudio", "LM Studio", Is(LmStudioSource.DefaultHome()), new LmStudioSource(LmStudioSource.DefaultHome()).Find),
            new("jan", "Jan", Is(JanSource.DefaultData()), new JanSource(JanSource.DefaultData()).Find),
        ];
        static Func<bool> Is(string folder) => () => Directory.Exists(folder);
    }
}
