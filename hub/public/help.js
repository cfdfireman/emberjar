// All the words of the About and How-to pages, and of the tooltips. test/help.test.mjs holds them against the program.
// In a text: **a label on this page**, [[a label in the tray app]], `code`, [words](address or #page).
const REPO = 'https://github.com/cfdfireman/emberjar', TRAY = 'https://github.com/cfdfireman/Claude-Live-Status/tree/main/tray'
const RAW = 'https://raw.githubusercontent.com/cfdfireman/emberjar/main/install'

/** A text as pieces to draw: { text }, { label }, { code } or { text, link }. */
export function pieces(words) {
  return words.split(/(\*\*.+?\*\*|\[\[.+?\]\]|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/).filter(Boolean).map(w => {
    if (/^\*\*.+\*\*$/.test(w)) return { label: w.slice(2, -2) }
    if (/^\[\[.+\]\]$/.test(w)) return { label: w.slice(2, -2), isTray: true }
    if (/^`.+`$/.test(w)) return { code: w.slice(1, -1) }
    const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(w)
    return m ? { text: m[1], link: m[2] } : { text: w }
  })
}

// Where a line has to be typed.
const HOST = 'Proxmox host, as root', BOX = 'In the container, as root', PS = 'PowerShell on that computer', SH = 'Terminal on that computer'

export const HOWTO = [
  { title: 'Get started', items: [
    { id: 'start', title: 'Set up everything, in order', about: 'The shortest way from nothing to AI tools that use your docs.', steps: [
      '[Install the server](#howto/install) and [sign in](#howto/sign-in).',
      '[Add your computer](#howto/add-computer). Its line also connects every AI tool it finds there.',
      '[Add the docs](#howto/add-docs) of a library you use, such as `react`.',
      'Start a new chat in your AI tool and ask: “Search the docs for how React handles form actions.”',
      'Look at [Activity](#activity). The search stands there when it worked.'] },
    { id: 'install', title: 'Install the server on Proxmox', about: 'Makes a new, unprivileged Debian 13 container and sets up Emberjar in it. Nothing else on the host changes.', steps: [
      'Open the shell of your Proxmox host and run this as root.',
      { code: `curl -fsSL ${RAW}/proxmox.sh -o emberjar.sh && bash emberjar.sh`, where: HOST },
      'Wait for it to end. It shows the address of this page and your sign-in key.',
      'Save the key. It is shown only once.'],
      more: ['It takes the next free number, the first storage that fits, DHCP on `vmbr0`, 2 cores, 2,048 MB of memory and a 12 GB disk.',
        'To choose for yourself, put any of these in front of `bash emberjar.sh`: `CTID`, `STORAGE`, `TEMPLATES`, `BRIDGE`, `IP`, `GATEWAY`, `DISK`, `MEMORY`, `CORES`, `NAME`. For example:',
        { code: 'CTID=150 STORAGE=local-zfs IP=192.168.1.50/24 GATEWAY=192.168.1.1 bash emberjar.sh', where: HOST },
        'A fixed address is worth it: AI tools can’t follow when the address changes.'] },
    { id: 'install-debian', title: 'Install it in a container or machine you already have', about: 'For Debian or Ubuntu, on Proxmox or anywhere else.', steps: [
      'Run this there as root.', { code: `curl -fsSL ${RAW}/container.sh -o emberjar.sh && bash emberjar.sh`, where: BOX },
      'Save the sign-in key it shows at the end.'],
      more: ['For another port than 8420, put `EMBERJAR_PORT=9000` in front of `bash emberjar.sh`. Do so each time you run it.'] },
    { id: 'sign-in', title: 'Sign in, or get a new sign-in key', about: 'A browser stays signed in for up to a year.', steps: [
      'Open the address the installer showed, such as `http://192.168.1.50:8420`.', 'Paste your key and press **Sign in**.',
      'Key lost? Make another. `150` stands for the number of your container.', { code: 'pct exec 150 -- /usr/local/bin/emberjar key admin', where: HOST }],
      more: ['In the container itself, the line is `/usr/local/bin/emberjar key admin`.', 'The old key still works until you remove it under [Settings](#settings), **Keys**.'] },
    { id: 'phone', title: 'Use it on your phone', steps: ['Connect the phone to the same network as the server.', 'Open the same address in its browser and sign in with your key.', 'To keep it at hand, use the browser’s own “Add to Home screen”.'],
      more: ['A phone has no pointer to hover with, so it shows no tooltips. This page says the same and more.'] },
  ] },
  { title: 'Computers and AI tools', items: [
    { id: 'add-computer', title: 'Add a computer', about: 'Shows what the AI tools on it are doing, and lets this page connect them.', steps: [
      'Open [Connect](#connect) and go to **Add a computer**.', 'Choose **Windows, tray app**, **Windows, no tray** or **Linux**.',
      'Leave **Also connect every AI tool found there, and switch on docs without asking** ticked, unless you want to do that later.',
      'Press **Make the install line**, then **Copy**.', 'On that computer, paste the line into PowerShell, or into a terminal on Linux, and press Enter.',
      'The computer shows on [Live](#live) after a few seconds.'],
      more: ['A line works once, for 15 minutes. Make a new one for each computer.', 'Windows has to be 64-bit Windows 10 or 11. Linux has to be x64 or ARM64. Neither needs an administrator.',
        'The program comes from this server, which has it from GitHub and checks it.'] },
    { id: 'tray-pair', title: 'Connect a tray app you already have', steps: [
      'Right-click its icon by the clock and choose [[Settings...]].', 'Under [[Emberjar hub]], press [[Find it on my network]], or type the address of this page.',
      'On this page, open [Connect](#connect) and press **Make the install line**. The code stands below the line, as three groups of four.', 'Type the code into the tray app and press [[Connect]].'],
      more: ['It looks only in the network the computer is in. If it finds nothing, type the address yourself.'] },
    { id: 'one-touch', title: 'Connect all AI tools with one press', about: 'The program on the computer finds the AI tools and writes this server’s address and a key into each one’s own settings.', steps: [
      'Open [Connect](#connect). Under **Set up everything**, find the computer. It has to be on.', 'Untick what you don’t want.', 'Press **Connect everything**.',
      'Start a new chat in each tool. In Codex, type `/hooks` once to allow docs without asking.'],
      more: ['It knows Claude Code, Codex, Gemini CLI, Antigravity, GitHub Copilot, Cursor, OpenCode, Kilo Code, Roo Code, Cline and Hermes.',
        'All else in the settings stays. A copy of each file is kept beside it, with `.before-emberjar` at its end.', 'A file with comments, or in a form it doesn’t know, is left alone, and the page says so. [Connect that tool by hand](#howto/by-hand).',
        'The tray app does the same with [[Connect my AI tools]] in its settings. Without the tray, use the background program:',
        { code: '& "$env:LOCALAPPDATA\\Programs\\EmberjarNode\\emberjar-node.exe" tools on | Out-Host', where: PS }, { code: '~/.local/bin/emberjar-node tools on', where: SH },
        'This needs tray app 0.11.0 or background program 0.1.7, or later.'] },
    { id: 'by-hand', title: 'Connect one AI tool by hand', about: 'For Android Studio, for a computer without Emberjar’s program, or where a settings file was left alone.', steps: [
      'Open [Connect](#connect) and go to **Connect an AI tool**.', 'Choose the tool and press **Make a key**.', 'Press **Copy** and do what the line above the text says. It is a different place for each tool.', 'Start a new chat in that tool.'],
      more: ['The key shows only until you leave the page. If you miss it, make another.', 'One key can serve several tools, but with one each you can take back just one.'] },
    { id: 'disconnect', title: 'Disconnect AI tools', steps: ['Open [Connect](#connect). Under **Set up everything**, tick only what you want to disconnect.', 'Press **Disconnect** and confirm.'],
      more: ['This takes the entry out of each tool’s settings and its key away.', 'For a tool that is not in that list, take the `emberjar` entry out of its settings yourself.', 'A key you made by hand stays until you remove it under [Settings](#settings), **Keys**.'] },
    { id: 'no-asking', title: 'Send docs along with each prompt', about: 'Works in Claude Code, Codex and Gemini CLI. The tray app switches it on by itself once it is connected.', steps: [
      'Open [Connect](#connect). Under **Set up everything**, tick **Docs without asking** and press the button.', 'In Codex, type `/hooks` once to allow it.', 'Name a library in your prompt, such as “With zod, check this form”.'],
      more: ['At most four passages, of two libraries, go along.', 'While it is on, each prompt goes to this server, up to 8,000 characters. It is searched with once, and neither kept nor logged.',
        'To switch it off: in the tray app, untick [[Look up docs for each prompt]]. Without the tray app, run one of these.',
        { code: '& "$env:LOCALAPPDATA\\Programs\\EmberjarNode\\emberjar-node.exe" docs off | Out-Host', where: PS }, { code: '~/.local/bin/emberjar-node docs off', where: SH }] },
    { id: 'remove-computer', title: 'Remove a computer', steps: ['First [disconnect its AI tools](#howto/disconnect), while it is still on.', 'Then take the program off it, as below.', 'Open [Connect](#connect). Under **Add a computer**, press **Remove** beside its name.'],
      more: ['Removing it here also ends the keys its AI tools got through it.', 'The tray app: see [Remove the tray app](#howto/tray-remove).',
        'The background program on Windows:', { code: '$p = "$env:LOCALAPPDATA\\Programs\\EmberjarNode"; & "$p\\emberjar-node.exe" docs off | Out-Host; Get-Process emberjar-node -ErrorAction SilentlyContinue | Stop-Process; Remove-ItemProperty "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" EmberjarNode; Start-Sleep 1; Remove-Item $p -Recurse', where: PS },
        'The background program on Linux:', { code: '~/.local/bin/emberjar-node docs off; systemctl --user disable --now emberjar-node; rm ~/.config/systemd/user/emberjar-node.service ~/.local/bin/emberjar-node', where: SH }] },
  ] },
  { title: 'Docs', items: [
    { id: 'add-docs', title: 'Add docs', steps: ['Open [Docs](#docs). Under **Add docs**, type what you want into **Name or address**.', 'Press **Add**. The library shows **Being read...** until it is ready, which takes from seconds to minutes.'],
      table: [['You type', 'It reads'], ['`react`', 'the DevDocs set of that name, or else what npm or PyPI knows of it'], ['`owner/repo` or a github.com address', 'that GitHub repository, its code too'], ['`npm:zod` or `pypi:httpx`', 'that package, from its registry'],
        ['`https://docs.example.com/`', 'that web site, up to 1,000 pages, or the pages its `llms.txt` lists'], ['`devdocs:python~3.14`', 'that DevDocs set']],
      more: ['You can also press a name under **Or a ready-made set from DevDocs**. Type into the field above the names to find one.', 'An AI tool can add docs too. Ask it: “Add the docs of zod to Emberjar.”'] },
    { id: 'version', title: 'Keep docs of a certain version', steps: ['Open [Docs](#docs) and type the name, such as `npm:zod`.', 'Type the version, such as `3.23.8`, into **Version, if you need a certain one**.', 'Press **Add**. Several versions of one library can stand side by side.'],
      more: ['For a name on its own, DevDocs is asked first for that version, then npm.', 'For a web site or a repository, the version is only a label. What is read is what the address shows now.'] },
    { id: 'files', title: 'Add your own files', steps: ['Open [Docs](#docs) and choose a file under **Or a file: ZIP of a folder, PDF, Office, EPUB, Markdown**.', 'It uploads at once and is then read.'],
      more: ['A file may have up to 160 MB. For a folder, make a ZIP of it.', 'A file is not refreshed by itself. When it has changed, choose it again: with the same name it replaces the old one.'] },
    { id: 'search', title: 'Search the docs yourself', steps: ['Open [Docs](#docs), type into the field at the top and press **Search**.', 'To look in one library only, choose it beside the field.'], more: ['You see what an AI tool would get: up to eight passages, with links to where they are from.'] },
    { id: 'use-docs', title: 'Get your AI tool to use the docs', about: 'A connected tool looks things up when it thinks it should. You can help it along.', steps: ['Ask for it: “Search the docs for …” or “Look it up in Emberjar.”', 'For a lasting habit, put a line like this into the tool’s own instructions file, such as `CLAUDE.md` for Claude Code:',
      { code: 'Before you write code that uses a library, look it up with Emberjar\'s search_docs.', where: 'In the instructions file' }, 'Look at [Activity](#activity) to see whether it did.'],
      more: ['In Claude Code, `/mcp` shows whether `emberjar` is connected.'] },
    { id: 'refresh', title: 'Keep docs fresh', steps: ['Nothing to do: docs are read again every week.', 'For another rhythm, open [Docs](#docs) and choose **Refresh daily**, **Refresh weekly**, **Refresh monthly** or **Never refresh** beside the library.', 'To do it now, press **Refresh**.'] },
    { id: 'remove-docs', title: 'Remove docs', steps: ['Open [Docs](#docs), press **Remove** beside the library and confirm.'], more: ['If an agent looks for that library again, it is read in again, unless you [switch that off](#howto/auto-add).'] },
    { id: 'auto-add', title: 'Let missing docs be added by themselves, or not', about: 'On at first. It happens when an agent searches for a library that is not here, or a prompt names one its project uses.', steps: ['Open [Settings](#settings) and go to **What may be read**.', 'Tick or untick **Add missing docs by itself, when an agent looks for a library or a prompt names one its project uses**.', 'Press **Save**.'],
      more: ['At most three are read in at once this way. What an agent finds by a web search of its own does not pass through here, so nothing is added from that.'] },
    { id: 'private-repo', title: 'Read private GitHub repositories', steps: ['Make a [fine-grained token on GitHub](https://github.com/settings/personal-access-tokens/new) for the repositories you want, with the repository permission “Contents: Read-only”.', 'Open [Settings](#settings) and paste it into **GitHub token, for private repositories**.', 'Press **Save**, then [add the repository](#howto/add-docs) as `owner/repo`.'],
      more: ['Whoever has a key for this server can then search what was read from it.'] },
    { id: 'own-net', title: 'Read web sites in your own network', about: 'They are off limits at first, so that no AI tool can use this server to look around in your network.', steps: ['Open [Settings](#settings) and type the host into **Hosts to allow**, such as `wiki.lan` or `*.example.com`.', 'Press **Save**, then [add the site](#howto/add-docs) by its address.'],
      more: ['**Read only from these hosts** goes the other way: with it, nothing but the hosts you named may be read.'] },
    { id: 'meaning', title: 'Search by meaning, not only by words', about: 'Finds passages that say it in other words. It needs an embedding model, for example in your own Ollama.', steps: [
      'Install [Ollama](https://ollama.com/download) on a computer that is always on, and let it [answer in your network](https://docs.ollama.com/faq) by setting `OLLAMA_HOST` to `0.0.0.0:11434`.', 'Get a model there.',
      { code: 'ollama pull nomic-embed-text', where: 'On the computer with Ollama' }, 'Open [Settings](#settings) and go to **Search by meaning**. As **Address**, type `http://192.168.1.20:11434/v1` with that computer’s address. As **Model**, type `nomic-embed-text:latest`.', 'Press **Save**.'],
      more: ['Docs you already have are read again for it, one after the other.', 'To go back to words only, empty **Address** and **Model** and press **Save**.'] },
  ] },
  { title: 'Conversation history', items: [
    { id: 'history', title: 'Keep what is said with your AI tools', about: 'Off until you switch it on, for each computer by itself. All connected AI tools can then find what was decided, set up or fixed before, whichever tool it was in.', steps: [
      'Open [History](#history). Under **Which computers send theirs**, choose **From now on** or **Earlier ones too** beside the computer, and confirm.',
      'Within a minute the first conversations stand under **Newest**. With many earlier ones, the first time takes longer.'],
      more: ['It works for Claude Code, Codex, Gemini CLI, Antigravity, GitHub Copilot with its chat in VS Code, Cursor, OpenCode, Cline, Roo Code, Kilo Code and Hermes. The Gemini built into Android Studio and chats in a browser keep nothing that can be read.',
        'Needs tray app 0.12.0, or the background program that comes with Emberjar 0.1.8. In the tray app it is [[Conversation history]] in [[Settings...]].',
        'Without the tray app you can also type it on that computer. `history all` takes earlier ones too, `history off` ends it.', { code: '& "$env:LOCALAPPDATA\\Programs\\EmberjarNode\\emberjar-node.exe" history on | Out-Host', where: PS }, { code: '~/.local/bin/emberjar-node history on', where: SH }] },
    { id: 'history-use', title: 'Get your AI tool to look there first', about: 'Connected tools are told to search the history first when something may have come up before. Whether they do is up to them.', steps: ['Ask for it: “What did we decide about the cart total? Search the history.”', 'For a lasting habit, put a line like this into the tool’s own instructions file, such as `CLAUDE.md` or `AGENTS.md`.', { code: 'Before you start, search the Emberjar history for earlier work on the same thing.' }, 'Look at [Activity](#activity). The search stands there as `search_history`.'],
      more: ['A new chat is needed after the server was updated: tools read what a server can do only when they start.', 'To have something kept in a few words, ask: “Leave a note in Emberjar that …”. This also works in tools whose conversations can’t be read, such as the Gemini in Android Studio.'] },
    { id: 'history-search', title: 'Search the history yourself', steps: ['Open [History](#history), type into the field at the top and press **Search**.', 'Press **Open here** to read on from that place, or **From the beginning**.'] },
    { id: 'history-delete', title: 'Delete conversations', steps: ['One: open [History](#history) and press **Delete** beside it.', 'Those of one computer, or everything: use the buttons under **How long it stays**.', 'By age: choose there how long to keep it. What is older goes at once, and from then on by itself.'],
      more: ['What was deleted does not come back, even though the computer still has it. If you go on with that conversation, only what is new is kept.', 'Switching a computer off, or removing it, deletes nothing.', 'Copies you made of the server, such as Proxmox backups, still hold it.'] },
    { id: 'history-private', title: 'Know what is sent, and who can read it', steps: ['Sent is what you and the AI write to each other, with the title, the name of the project’s folder and the time. Code in such a message is part of it.', 'Not sent are commands, their results, files the AI opened, its thinking, and what agents say among themselves.',
      'What looks like a password or key is replaced by `[secret]` before it leaves the computer. The common kinds are recognized, not every one.', 'Everyone with a key of this server can search it: you with your sign-in key, and each connected AI tool. A tool sends what it finds on to its own AI model.', 'Without [https](#howto/https), others in the same network could read it on its way.'] },
  ] },
  { title: 'See what is going on', items: [
    { id: 'live', title: 'Read the Live page', steps: ['Open [Live](#live). The line at the top names the most urgent first.', 'Each ember in the jar is one AI tool. Below, each computer lists its tools with their steps and agents.', 'Press a line such as “3 steps done” to open or close what is behind it.'],
      table: [['It says', 'It means'], ['working', 'the tool is at work'], ['needs you', 'it asks you something or waits for your approval'], ['may need you', 'a call has had no answer for 20 seconds: an approval, or just a slow command'], ['error', 'it stopped with an error in the last 10 minutes'], ['idle', 'it has nothing to do'], ['offline', 'the computer has not reported for 45 seconds']],
      more: ['A time with “≈” is a guess. It goes by the steps done so far or, without steps, by how long earlier turns took, and can be well off.'] },
    { id: 'flow', title: 'See which way data flows', steps: ['Open [Live](#live) and look at **Data on its way**. Blue comes to your computers, red goes to the internet; in dark colors it is orange.', 'A line moves only while data moves. The list below says what it was, how much and when.'],
      more: ['What goes through this server is counted on its own connections. **How this is measured** says how the rest is known.', 'How much an AI tool sends to its model is not known, because no tool tells.'] },
    { id: 'activity', title: 'See what your AI tools looked up', steps: ['Open [Activity](#activity). It shows the last 200 lookups since the server started: which tool, for what, and how long it took.'], more: ['For docs that went along with a prompt it shows only the libraries, never the prompt.'] },
    { id: 'ask-status', title: 'Ask one AI tool what the others are doing', steps: ['In any connected tool, ask: “What are my other agents doing? Does one of them need me?”'], more: ['It answers for all computers that report here.'] },
  ] },
  { title: 'The tray app', items: [
    { id: 'tray-install', title: 'Install it', about: `Live Status Tray, for 64-bit Windows 10 and 11. [More about it](${TRAY}).`, steps: ['With this server: [add the computer](#howto/add-computer) and choose **Windows, tray app**.', 'Without it, run this. You can connect it later.', { code: 'irm https://raw.githubusercontent.com/cfdfireman/Claude-Live-Status/main/tray/install.ps1 | iex', where: PS }],
      more: ['Windows may hide the icon behind the small arrow by the clock. Drag it out to always see it.'] },
    { id: 'tray-icon', title: 'Read the icon', steps: ['Click it for all tools with their steps. Right-click it for the menu.'],
      table: [['Icon', 'It means'], ['turning arc', 'at least one tool is working'], ['yellow, “!”', 'a tool needs you'], ['yellow ring, “!”', 'a tool may need you'], ['red cross', 'a tool stopped with an error in the last 10 minutes'], ['green disc', 'idle'], ['gray ring', 'nothing recent, or nothing found']] },
    { id: 'tray-island', title: 'Use the floating island', about: 'A small pill above all other windows, with the tool at work and its step.', steps: ['Right-click the icon and choose [[Floating island]].', 'Drag it anywhere. To pin it to the taskbar, drop it there or choose [[Pin island to taskbar]].', 'Click it for the full list. Drag the edges of the list to resize it; a double-click on an edge gives it its usual size back.'],
      more: ['To see it only while something works, open [[Settings...]], tick [[Hide it while nothing is working]] and set [[When a tool starts working]] to [[Expanded]]. It then opens to the full list by itself, and closes 8 seconds after all rest.'] },
    { id: 'tray-notify', title: 'Get a message or a tone', steps: ['Right-click the icon and choose [[Notify me when a tool is done or needs me]].', 'For a tone, open [[Settings...]] and tick [[Play a tone when done or needed]].'] },
    { id: 'tray-limits', title: 'See usage limits', about: 'Codex shows its limits by itself. Claude’s need the Live Status plugin for Claude Code, 1.15.0 or later.', steps: ['Install the plugin, or update it with the two lines after this one. Then restart Claude Code.', { code: 'claude plugin install live-status --marketplace cfdfireman/Claude-Live-Status', where: 'In a terminal' },
      { code: 'claude plugin marketplace update live-status-gemini-hermes', where: 'In a terminal' }, { code: 'claude plugin update live-status@live-status-gemini-hermes', where: 'In a terminal' }, 'The limits show in the tray’s list after Claude’s next answer.'],
      more: ['Where a terminal does not know the word `claude`, Claude Code came with its desktop app or with VS Code. From tray app 0.12.0 on, click the line about the plugin in the tray’s list: it copies one that works in PowerShell there.'] },
    { id: 'tray-look', title: 'Choose colors, tools and figures', steps: ['Right-click the icon and choose [[Settings...]]. Each change counts at once.', '[[AI tools]] and [[Apps they run in]] choose what is watched. Files of a tool that is off are not read.', '[[Colors]] is [[Same as Windows]], [[Light]] or [[Dark]]. [[Show the little figures]] switches the figures on or off.'],
      more: ['Hold the pointer over any setting to see what it does, from tray app 0.11.0 on.'] },
    { id: 'tray-forbid', title: 'Forbid this page to change anything there', steps: ['In the tray app’s [[Settings...]], untick [[Let the hub\'s page set this PC up]]. Before 0.12.0 it was called “Let the hub’s page connect AI tools here”.'], more: ['The page then still shows the computer, but can’t connect its tools or switch its history on. It can still switch the history off.'] },
    { id: 'tray-update', title: 'Update it', steps: ['Nothing to do: it looks every six hours and restarts when you are not using it.', 'To do it now, right-click the icon and choose [[Check for updates now]].'], more: ['[[Update automatically]] in its settings switches it off.'] },
    { id: 'tray-remove', title: 'Remove the tray app', steps: ['If you connected its AI tools, [disconnect them](#howto/disconnect) first.', 'In its settings, press [[Disconnect]] and untick [[Exact status by hooks]] and [[Start with Windows]].', 'Right-click the icon and choose [[Quit]].', 'Delete the program and its Start menu entry.',
      { code: 'Remove-Item "$env:LOCALAPPDATA\\Programs\\LiveStatusTray" -Recurse; Remove-Item (Join-Path ([Environment]::GetFolderPath("Programs")) "Live Status Tray.lnk")', where: PS }] },
  ] },
  { title: 'Look after the server', items: [
    { id: 'update', title: 'Update it', steps: ['Nothing to do: it looks every six hours, tries the new version beside the running one, and only then changes over.', 'To do it now, open [Settings](#settings) and press **Check now**. The page is gone for a few seconds when it changes over.'],
      more: ['**Update automatically** switches it off. **Check now** then still updates.', `What is new: [releases on GitHub](${REPO}/releases/latest).`] },
    { id: 'previous', title: 'Go back to the version before', steps: ['Open [Settings](#settings) and untick **Update automatically**, or it will update again.', 'See which versions are there. The one before is always kept.', { code: 'ls /opt/emberjar/releases', where: BOX }, 'Point to the one you want, here `0.1.6`, and start again.', { code: 'ln -sfn /opt/emberjar/releases/0.1.6 /opt/emberjar/current && systemctl restart emberjar', where: BOX }] },
    { id: 'address', title: 'Change its address or name', about: 'Install lines and setup texts hold the address you opened this page with, unless you set another.', steps: ['Open [Settings](#settings) and type it into **Address of this hub, for install lines and AI tools**, such as `http://emberjar.lan:8420`.', 'Press **Save**. New lines then hold that address.'],
      more: ['When the server’s address changes in your network, computers find it again by themselves. AI tools don’t: press **Connect everything** under **Set up everything** again, or change the address in their settings.'] },
    { id: 'https', title: 'Use https', about: 'Without it, others in the same network could read the keys. Use it above all for a laptop you take along.', steps: ['Either put your own reverse proxy in front, and set its address as in [Change its address or name](#howto/address).', 'Or give the server a certificate. Put these two lines into `/etc/emberjar.env`, with the paths of your files. The user `emberjar` has to be able to read them.',
      { code: 'EMBERJAR_CERT=/etc/ssl/emberjar/cert.pem\nEMBERJAR_KEY=/etc/ssl/emberjar/key.pem', where: '/etc/emberjar.env' }, { code: 'systemctl restart emberjar', where: BOX }],
      more: ['Your computers have to trust the certificate. The programs refuse plain http to an address outside your own network.'] },
    { id: 'keys', title: 'Take a key back', steps: ['Open [Settings](#settings). Under **Keys**, press **Remove** beside it and confirm. What uses it stops working at once.'], more: ['The last key for signing in can’t be removed. Make another first.', 'Keys of computers are under [Connect](#connect).', 'In the container it goes too. The first line shows the ids, the second takes one away:', { code: '/usr/local/bin/emberjar list', where: BOX }, { code: '/usr/local/bin/emberjar revoke 0123456789ab', where: BOX }] },
    { id: 'backup', title: 'Back it up and restore it', about: 'All that is kept is in `/var/lib/emberjar`: docs, keys and settings. Proxmox’s own backup of the container holds it too.', steps: ['Make a copy. The server stops for a moment.', { code: 'systemctl stop emberjar; tar -czf /root/emberjar-backup.tar.gz -C /var/lib emberjar; systemctl start emberjar', where: BOX },
      'To restore it, install Emberjar, put the file at the same place and run this. It overwrites what is there.', { code: 'systemctl stop emberjar; tar -xzf /root/emberjar-backup.tar.gz -C /var/lib && chown -R emberjar:emberjar /var/lib/emberjar; systemctl start emberjar', where: BOX }], more: ['The file holds your GitHub token, if you set one. Keep it safe.'] },
    { id: 'log', title: 'Read its log, or restart it', steps: [{ code: 'journalctl -u emberjar -n 100 --no-pager', where: BOX }, { code: 'systemctl restart emberjar', where: BOX }] },
    { id: 'remove-server', title: 'Remove the server', steps: ['First [disconnect the AI tools](#howto/disconnect) on each computer, and the tray apps.', 'If Emberjar has a container of its own, delete that container. This can’t be undone and takes all docs, keys and settings with it. Check the number first: `150` is only an example.', { code: 'pct stop 150 && pct destroy 150', where: HOST }] },
  ] },
  { title: 'When something is wrong', items: [
    { id: 'fix-offline', title: 'A computer shows as offline', steps: ['Is it on, awake and in the same network, or your VPN?', 'With the tray app: is its icon there? If not, start **Live Status Tray** from the Start menu. Its settings say how the connection stands.', 'On Linux, look at the service:', { code: 'systemctl --user status emberjar-node', where: SH }, 'If nothing helps, [add it again](#howto/add-computer). It takes the place of the old entry, and its AI tools keep their keys.'] },
    { id: 'fix-nothing', title: 'A computer shows, but an AI tool is missing', steps: ['Use the tool once. It shows when it has written its first files.', 'In the tray app’s [[Settings...]], look whether it is ticked under [[AI tools]], and its program under [[Apps they run in]].'], more: ['Chats in a browser can’t be seen, and neither can the Gemini that is built into Android Studio.'] },
    { id: 'fix-code', title: '“The hub does not take this code”', steps: ['A code works once, for 15 minutes. Press **Make a new line** under [Connect](#connect) and use that.'] },
    { id: 'fix-lookup', title: 'My AI tool never looks anything up', steps: ['Start a new chat. Tools read their settings only when they start.', 'Look whether it is connected: under **Set up everything** on [Connect](#connect), or with `/mcp` in Claude Code.', 'Ask for it in words: “Search the docs for …”. If [Activity](#activity) then shows it, all is well and the tool only didn’t think of it. [Help it along](#howto/use-docs).'] },
    { id: 'fix-docs', title: 'Docs could not be read', steps: ['Open [Docs](#docs). The reason stands in red below the library.', 'Press **Refresh** to try again. What had been read before stays searchable.', 'If a web site can’t be read, try its repository as `owner/repo`, or the package as `npm:name`.'], more: ['For a site in your own network, [allow it first](#howto/own-net).'] },
    { id: 'fix-page', title: 'This page does not open', steps: ['See whether the server runs. The answer should have `"ok":true` in it.', { code: 'curl http://127.0.0.1:8420/healthz', where: BOX }, 'If it does, its address may have changed. This shows it:', { code: 'hostname -I', where: BOX }, 'If it does not, [read its log and restart it](#howto/log).'] },
    { id: 'fix-other', title: 'Something else', steps: [`Tell it on [GitHub](${REPO}/issues). Give the version that [About](#about) shows. Leave out keys and anything private.`] },
  ] },
]

/** The tasks that hold all the words that were typed. */
export function findTasks(groups, typed) {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  const said = i => JSON.stringify([i.title, i.about, i.steps, i.more, i.table]).toLowerCase()
  return groups.map(g => ({ ...g, items: g.items.filter(i => { const all = said(i); return words.every(w => all.includes(w)) }) })).filter(g => g.items.length)
}

export const ABOUT = {
  lead: 'Emberjar is a small server of your own that shows what all your AI coding tools are doing, and gives all of them the same up-to-date docs and, if you like, a shared memory of what was said.',
  parts: [
    { title: 'See every AI tool on every computer', shot: 'live', size: [1860, 1200], alt: 'The Live page: a jar with a glowing ember for each AI tool, and beside it two computers with their tools, steps and agents', page: '#live', points: [
      'One page, also on your phone, tells which tool works, which is done and which waits for you.', 'It shows the steps, the agents, what is still to come and about when it is done.', 'It knows Claude, Codex, Gemini CLI, GitHub Copilot, Cursor, OpenCode, Cline, Roo Code, Kilo Code and Hermes.'], how: 'live' },
    { title: 'See which way data flows', shot: 'flow', size: [957, 1052], alt: 'Data on its way: the internet, Emberjar and two computers, joined by lines that show the direction and the speed', page: '#live', points: [
      'Lines light up while data moves between the internet, this server and your computers, each direction by itself.', 'What passes through this server is counted on its own connections.'], how: 'flow' },
    { title: 'Give all your AI tools the same docs', shot: 'docs', size: [1860, 1200], alt: 'The Docs page: search results from a library, the list of libraries, and the form to add more', page: '#docs', points: [
      'Libraries, GitHub repositories, npm and PyPI packages, web sites, DevDocs sets and your own files.', 'Add them once; every connected tool on every computer can search them. Answers then rest on current docs, not on what the AI remembers.',
      'They are read again every week, several versions can stand side by side, and what an agent misses is added by itself.', 'The AI gets only the passages that fit, which saves tokens.'], how: 'add-docs' },
    { title: 'Let every AI tool know what was said before', shot: 'history', size: [1860, 1200], alt: 'The History page: a search over earlier conversations with two results, each with its tool, project and computer', page: '#history', points: [
      'Conversations from all your tools and computers in one place. What you worked out in Codex, Claude Code can find.', 'Connected tools are told to look there first, and can leave notes for each other.', 'It is off until you switch it on for a computer. Passwords and keys of the common kinds are taken out first, and you decide how long it stays.'], how: 'history' },
    { title: 'Connect everything with one press', shot: 'connect', size: [1860, 1200], alt: 'The Connect page: a computer with its AI tools ticked, and the button Connect everything', page: '#connect', points: [
      'One line adds a computer and connects every AI tool found on it. For a computer that is here already, it is one button.', 'Each computer and each tool gets a key of its own, which you can take back.', 'In Claude Code, Codex and Gemini CLI, docs can go along with your prompt without the AI having to ask.'], how: 'one-touch' },
    { title: 'Check what was looked up', shot: 'activity', size: [1860, 1200], alt: 'The Activity page: a list of searches with the tool, the library and the time each took', page: '#activity', points: ['Every search and page your AI tools asked for, so that you see whether they really use the docs.'], how: 'activity' },
    { title: 'Keep the status in sight on Windows', shot: 'tray', size: [400, 695], alt: 'The tray app’s list with made-up work: Claude with its steps and agents, Codex and Copilot', isTray: true, page: TRAY, points: [
      'Live Status Tray, the companion app, shows the same by the clock or on a floating island, with messages when a tool is done or needs you.', 'It also shows usage limits, tokens and suggestions, and it works without this server too.', 'Rather have nothing by the clock, or use Linux? A background program without a window does the reporting.'], how: 'tray-install' },
    { title: 'Leave the upkeep to it', shot: 'settings', size: [1860, 1200], alt: 'The Settings page: updates, address, search by meaning, what may be read, and keys', page: '#settings', points: [
      'The server and its programs look for a new version every six hours, check it and only then change over.', 'You decide what may be read, who has a key, and whether searches also go by meaning, with a model of your own.'], how: 'update' },
  ],
  tools: { title: 'What a connected AI tool can do here', rows: [
    ['search_history', 'Search what was said earlier, in all tools and on all computers that send it.'], ['read_conversation', 'Read one of those conversations.'], ['save_note', 'Leave a short note for your other AI tools.'],
    ['search_docs', 'Search one library or all of them. One that is not here yet is read in.'], ['read_page', 'Read a whole page that a search found.'], ['list_docs', 'List the libraries and their versions.'],
    ['add_docs', 'Add docs by name or address.'], ['fetch_page', 'Read one public web page without keeping it.'], ['agent_status', 'See what your other AI tools are doing, on all computers.']] },
  privacy: { title: 'What it knows, and where that goes', points: [
    'No account, no cloud, no telemetry. Everything stays on this server.', 'A computer sends which tool is at work, its state and model, the program it runs in, and the names of projects, sessions, steps and agents. For Claude Code, also the name of the file at work or the few words Claude puts beside a command.',
    'What you and the AI write to each other comes here only from computers where you switch on the [conversation history](#history). Commands, their results and files are never sent.', 'Only with docs without asking switched on does each prompt come here too, for one search. It is neither kept nor logged.',
    'The server itself asks the internet for the docs you add, for the list of DevDocs, and GitHub for new versions. With search by meaning, search words and docs also go to the embedding server you chose.'] },
  limits: { title: 'What it can’t do', points: [
    'It can’t see chats in a browser, or the Gemini that is built into Android Studio.', 'It can’t make an AI tool look something up. The tool decides, unless docs go along with the prompt.', 'It can’t know when an AI will be done. The times are guesses.', 'It searches the docs you have here, not all of the web or GitHub.'] },
  links: [['Source code', REPO], ['What is new', `${REPO}/releases`], ['Report a problem', `${REPO}/issues`], ['The tray app', TRAY], ['Grounded Docs, which reads and searches the docs', 'https://github.com/arabold/docs-mcp-server']],
}

/** What each thing on the page does, in a line. Those for one certain library, key or computer are made in app.js. */
export const TIPS = {
  home: 'Go to the Live page', live: 'What your AI tools are doing right now, on every computer', docs: 'Search, add and remove docs', history: 'What was said with your AI tools before, and who sends it', connect: 'Add computers and connect AI tools', activity: 'What your AI tools looked up here', settings: 'Updates, address, search, limits and keys', howto: 'Step by step, for every task', about: 'What Emberjar does, with pictures',
  key: 'The key the installer showed at its end. It begins with ej_', signIn: 'This browser then stays signed in for up to a year', help: 'Opens the steps for this page',
  jar: 'Each ember is one AI tool. A steady glow is at work, a fast flare needs you', working: 'The tool is at work', waiting: 'It asks you something or waits for your approval', maybe: 'No answer for 20 seconds: it may wait for your approval, or a command is slow', error: 'It stopped with an error in the last 10 minutes', idle: 'It has nothing to do right now',
  fold: 'Shows or hides the lines behind this one', offline: 'It has not reported for 45 seconds or longer', reporter: 'The program there that reports to this server', time: 'How long it has taken. After “≈” stands a guess of how long is left',
  internet: 'Everything outside your own network', emberjar: 'This server. It glows while data passes through it', down: 'Blue: data that comes towards your computers', up: 'Red: data that goes out towards the internet', lanes: 'Shows every way data went since the server started, or only the last four', measured: 'Says what is counted and what can’t be known',
  query: 'Type a question or names from the code. You see what an AI tool would get', library: 'Look in one library, or in all', search: 'Finds up to eight passages', clear: 'Closes the results', source: 'A library’s name, a web address, owner/repo, npm:name, pypi:name or devdocs:name', version: 'Leave it empty for the newest. For web sites and repositories it is only a label', add: 'Reads the docs in, in the background', file: 'Up to 160 MB. It uploads as soon as you choose it', preset: 'Shows only the ready-made sets with these words in their name', every: 'How often these docs are read again by themselves', refresh: 'Reads these docs again now', removeDocs: 'Deletes these docs from the server. It asks first',
  tick: 'Untick it to leave this one out', noAsking: 'Sends docs that fit along with each prompt, in Claude Code, Codex and Gemini CLI', setUp: 'The program on that computer writes this server’s address and a key into each ticked tool’s settings', takeOut: 'Takes this server out of the ticked tools’ settings again. It asks first', all: 'The line then also does all that “Set up everything” does', makeLine: 'Makes a line that works once, for 15 minutes', copy: 'Copies the text', makeKey: 'Makes a new key and puts it into the text below', removePc: 'Ends its key and those of its AI tools. It asks first', trayLink: 'Opens its page on GitHub',
  past: 'Type a few telling words: names, an error message, a topic', searchPast: 'Finds the conversations that fit best', openTalk: 'Opens this conversation', openHere: 'Opens the conversation at this place', back: 'Back to the list', earlier: 'Reads the conversation from its first message', later: 'Reads the messages that follow', forget: 'Deletes this conversation for good. It asks first', forgetPc: 'Deletes all conversations from this computer for good. It asks first', forgetAll: 'Deletes everything here for good. It asks first', keep: 'Whether what is said with the AI tools there is sent here', historyDays: 'What is older is deleted by itself',
  took: 'Who asked, how long ago, and how long the answer took', autoUpdate: 'Looks for a new version every six hours, checks it, and only then changes over', check: 'Looks for a new version now, and installs it', publicUrl: 'What new install lines and setup texts hold. Leave it empty to use the address you opened this page with', save: 'Keeps what you typed in this part', embedUrl: 'Where the embedding model answers, usually ending in /v1', embedModel: 'The name of the model there', embedKey: 'Ollama needs none. It is never shown again', allowedHosts: 'Hosts in your own network that may be read, with commas between them', onlyAllowed: 'With this on, no other host may be read at all', autoAdd: 'At most three libraries are read in at once this way', githubToken: 'A fine-grained token that may read contents. It is never shown again', removeKey: 'What uses this key stops working at once. It asks first', signOut: 'Signs this browser out. You then need your key again',
  arrange: 'Move, hide and add the parts of this page', doneArranging: 'Back to the page as it now is', usual: 'Puts every widget back where it was at first', showWidget: 'Puts it on the page, at the top of its column', grip: 'Drag it, or use the arrow keys', moveUp: 'One place up', moveDown: 'One place down', across: 'To the other column', hide: 'Takes it off the page. You can add it again above',
  routine: 'Grey: how the AI tools are doing, told by your computers all the time', contact: 'How often this computer calls this server, how much it sends and why', contactCount: 'In the last minute, and since the server started', why: 'What was new in the last report that had something new', report: 'Shows exactly what that computer sent last', raw: 'Changes between plain words and the report letter by letter', closeReport: 'Closes the report',
  limit: 'How much of this window of the plan is used up', memoryHub: 'Blue: this server itself', memoryEngine: 'Red: the part that reads and searches docs. It goes up while docs are read', kinds: 'Shows only these', allLog: 'Shows all that is kept, up to the last 1000', clearLog: 'Deletes the list of lookups. Docs and conversations stay',
  find: 'Shows only the tasks with these words', task: 'Opens or closes the steps', shot: 'Opens the picture in full size', showMe: 'Opens this page of your server', steps: 'Opens the steps for it',
}
