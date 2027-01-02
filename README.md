# <img src="hub/public/icon.svg" alt="" width="40" align="top"> Emberjar

All your AI coding tools in one jar. A small server of your own, made for an LXC container on Proxmox, that

- **shows what every AI tool is doing on every computer**: working, waiting for you, stopped with an error, done. Each tool is an ember in the jar. For Claude, Codex, Gemini, GitHub Copilot, Cursor, OpenCode, Kilo Code, Cline, Roo Code and Hermes Agent, and for models of your own in Ollama, LM Studio and Jan.
- **gives all of them the same up-to-date docs** by MCP: of a library, a GitHub repository, an npm or PyPI package, a web site, an `llms.txt`, one of the DevDocs sets, or your own files.
- **remembers what was said**, if you switch that on: conversations from all tools and computers, for all of them to search, whichever tool a conversation was held with.
- **hands work over** from one AI tool to the next, on any computer: what is done, what is left, what did not work.
- **shares a larger job** between several AI tools: one splits it into tasks, others take them on any computer, each task goes to one session only, and you or another tool approve the result. A computer can also start Claude Code, Codex, Gemini CLI or Antigravity on a task when you press **Run**, if you allowed that there: see [Starting tools on tasks](#starting-tools-on-tasks).
- **gives them skills**: 328 guides from the [ECC project](https://github.com/affaan-m/ECC) and your own, fetched only when the work comes up.
- **tells what it costs**, by day, project, tool and computer.
- **reaches you on your phone** when a tool waits for you, is done or stuck, a planned task needs you, or a day gets expensive, through [ntfy](https://ntfy.sh), Telegram, Discord or your own [Gotify](https://gotify.net) server, whichever you choose. All are free. Off until you set it up.
- **shows your day**: which tool worked on what, when, and when it waited for you.
- **works with your own models**: ask them on its page, or let other programs use them with your docs and history.
- **keeps itself up to date**, and the programs on your computers too.

No account, no cloud, no telemetry.

The server explains itself: **About** shows what it does, with pictures, **How-to** has the steps for every task, and a tooltip says what each control does.

![The Live page: a jar with an ember for each AI tool, and two computers with their tools, steps and agents](hub/public/shots/live.webp)

## What you get from it

- **Fewer made-up answers.** Your agents can look up how a library works now, instead of going by what they remember.
- **Add docs once, use them everywhere.** Every AI tool on every computer searches the same library.
- **It grows by itself.** When an agent looks for a library that is not there, the server reads its docs in for the next time.
- **The version you use.** Docs can be kept for several versions of a library side by side.
- **Your own knowledge too:** private repositories, PDFs, Office files and the web sites in your network.
- **Fewer tokens.** Agents get the passages that fit, only as long as they ask for, and none they have seen before.
- **Docs without asking.** Name a library in a prompt and passages go along with it, in Claude Code, Codex and Gemini CLI. So do passages of earlier conversations that fit, if you keep them.
- **Your AI tools look here first.** Each connected tool gets a few marked lines in its own instructions: search the history and the docs in Emberjar before anything else.
- **No watching of windows.** One page, also on your phone, says which agent works, which is done and which waits for you.
- **A Live page of your own.** It is made of widgets: move them, take them off, or add usage limits, your docs library, your newest conversations and more.
- **See data on its way.** The Live page shows which way data flows between the internet, the server and your computers, what it is and how much. The server counts what really goes over its own connections. What an AI tool sends to its model shows only as a direction, because no tool tells how much it is. For each computer you can read how often it reports, why, and the last report itself.
- **What was worked out once can be found again.** What you decided or fixed in one tool, every other one can look up, on every computer.
- **Know when one is stuck.** The page warns when Claude or Codex goes around in circles, a command hangs, or the memory is nearly full.
- **Agents know of each other.** One can ask what the others are doing, on all computers.
- **It is yours.** No account, no credits, no limit on searches. Docs, prompts and status stay on your server.
- **It looks after itself:** docs are read again every week, and the server and its programs update themselves, checked first.
- **Each computer and tool has a key of its own,** which you can take back at any time.

## Set it up

**On Proxmox**, in the host's shell as root. It makes an unprivileged Debian 13 container (2 cores, 2 GB, 12 GB) and sets up the server in it:

```sh
curl -fsSL https://raw.githubusercontent.com/cfdfireman/emberjar/main/install/proxmox.sh -o emberjar.sh && bash emberjar.sh
```

To choose for yourself: `CTID=150 STORAGE=local-zfs BRIDGE=vmbr0 IP=192.168.1.50/24 GATEWAY=192.168.1.1 bash emberjar.sh`

**In a Debian or Ubuntu container or machine you have already**, as root:

```sh
curl -fsSL https://raw.githubusercontent.com/cfdfireman/emberjar/main/install/container.sh -o emberjar.sh && bash emberjar.sh
```

At the end it tells the address and your sign-in key.

**Each computer:** sign in, open **Connect** and copy the line for it. The line holds a code that works once, for 15 minutes.

| | |
|---|---|
| Windows, with the tray app | [Live Status Tray](https://github.com/cfdfireman/Claude-Live-Status/tree/main/tray) shows the status in the taskbar and sends it to the server |
| Windows, without it | `emberjar-node`, in the background, with nothing to see |
| Linux | `emberjar-node` as a service of your user |

**One line for everything:** unless you untick it, that line also connects every AI tool found on the computer and switches on docs without
asking. For a computer that is here already, press **Connect everything** on its card, or tick only the tools you want. The
program on the computer (tray app 0.11.0 or later, or `emberjar-node` 0.1.7 or later) finds the tools and writes one entry, `emberjar`, into
each one's own settings, with a key of its own. All else in there stays, and the file as it was is kept beside it, with `.before-emberjar` at
its end. A file with comments or in an unknown form is left alone, and the page says so. **Disconnect** takes the entries out again. The tray
app has a button for it too, and a switch that forbids the page to do this; without the tray it is `emberjar-node tools on` and `tools off`.

The tray app can also find the server itself: **Settings**, then **Find it on my network**. If your router gives the server another address,
the tray app and `emberjar-node` find it again by themselves, on the same network. The server has to prove that it is the one they were
paired with, before they send anything there. From tray app 0.13.0 or `emberjar-node` 0.1.9 on, they
then also set it right in the AI tools they connected. Tools connected by hand can't follow, so a fixed address for the container is still a good idea.

**Which AI tools:** the programs connect Claude Code, Codex (and with it the ChatGPT desktop app, which uses the same settings), Gemini CLI, Antigravity, GitHub Copilot, Cursor, OpenCode, Kilo Code, Roo Code, Cline and Hermes; from tray app 0.13.0 or
`emberjar-node` 0.1.9 on also Claude Desktop, Zed, Goose, Junie CLI, Qwen Code, Factory Droid, Kiro, Devin Desktop (Windsurf), Amp and Warp. Android Studio, JetBrains AI Assistant, and Continue are found, but have to be
connected by hand; from tray app 0.17.0 or `emberjar-node` 0.2.0 on, LM Studio, Jan and AnythingLLM are connected like the others. **Connect** has the steps for each of them, and a text for any other tool that knows MCP. Web sites and phone apps are outside of this: they run on their makers' servers, which can't reach a server in your network.

**Look in Emberjar first:** the same programs add a few lines to the instructions a connected tool reads in every project, between two marks or in a file `emberjar.md` of their own, with a copy of the file as it was. On its computer's card under Connect, in the tray app's
settings or with `emberjar-node first off` you take them out again. An AI decides itself which tool it calls: the lines make it likely, not certain. Cursor, Amp, Warp, Claude Desktop and Android Studio take such lines only in their own windows.

## The docs

Type what you want read. The server finds out what it is:

| You type | It reads |
|---|---|
| `react` | the DevDocs set, or else the package or project that is best known by that name. Where that is not clear it asks for the address |
| `owner/repo`, a github.com or gitmcp.io address | the repository |
| `npm:zod`, `pypi:httpx` | the package, from its registry |
| `https://docs.example.com/` | the web site, with the pages its `llms.txt` lists. The address of the `llms.txt` itself works too |
| `devdocs:python~3.14` | that DevDocs set, whole |
| `c#`, `webgpu` or another language | its reference, guides and a short overview. **Browse all** on the Docs page lists more than a hundred, one press each or all at once |
| a file | ZIP, PDF, Office, EPUB, Markdown and more |

Docs are read again every week, or as often as you say. What your AI tools can call:

| Tool | |
|---|---|
| `search_docs` | searches one library or all, and has a library read in that is not here yet; answers with as much text as was asked for, and leaves out what was seen already |
| `read_page` | a whole page, or only the parts that fit a question |
| `list_docs`, `add_docs` | what is there, and more of it |
| `fetch_page` | one web page as Markdown, without keeping it |
| `agent_status` | what the other AI tools are doing, on all computers |
| `search_history` | what was said earlier, in all tools and on all computers that send it |
| `read_conversation` | one of those conversations |
| `save_note` | keeps a decision, a fact or a note there for the other AI tools, and marks what it replaces |
| `leave_handoff`, `list_handoffs`, `take_handoff` | hands work to another tool or a later session |
| `plan_tasks`, `list_tasks` | splits a job into tasks that several AI tools share, and shows how they stand |
| `take_task`, `update_task`, `review_task` | claims a task so that nobody else does it, reports on it, and approves it or sends it back |
| `find_skill`, `read_skill` | the guides that are switched on |
| `list_credentials` | the names of the credentials it may ask to use, and how. Never a credential |

### Without asking

A computer can have docs looked up for each prompt, so that your AI tool gets them without having to call anything. The tray app, from 0.9.0 on, switches this on by itself once it is connected; **Look up docs for each prompt** in its settings switches it off. Without the tray app it is off until you run the line that Connect shows for your system (`emberjar-node docs on`, and `docs off` to end it). When you name a library that the project uses, or one the server has, up to four passages go along with the prompt, of two libraries at most. Common words such as "next" or "click" count only where it is clear that the library is meant. A library the project uses that is not here yet is added by itself.

The same happens when an agent searches for a library that is not here: it is told so, the docs are read in, and the next search finds them. At most three are read in at once like this. What an agent looks up with a web search of its own does not pass through the server, so nothing is added from that. **Settings, Docs** has one switch for both.

It works in Claude Code, Codex (type `/hooks` there once to allow it) and Gemini CLI. Cursor and GitHub Copilot have no documented way to add something to a prompt, so they have to ask by MCP.

Search is by words. For search by meaning too, name an embedding model in the settings, such as one in your own Ollama. Docs you already have are then read again for it.

Both kinds of MCP are spoken: 2026-07-28 and the versions before it, back to 2025-03-26.

## Skills

A skill is a guide to a kind of work, such as testing C#. 328 of the 329 skills of the ECC project come with the server, as they were at one commit, under its MIT license. One was left out,
because its license does not fit and it is about gathering information on people. The 11 that were read to the last line are on from the start. The others were only searched for risky
commands: the **Skills** page shows what to watch out for, and you switch on what you have read. None changes by itself except with a new version of the server, and then your choice stays.
ECC's agents and commands are made for one certain tool and are not in it.

## Costs

The programs on your computers add up the tokens in the logs of Claude Code, Codex, Gemini CLI, Qwen Code, OpenCode, Kilo Code, Hermes, LM Studio and AnythingLLM. The server multiplies
them with the makers' API prices, which the LiteLLM project keeps and the server fetches once a day. On a subscription this is not your bill. Copilot, Cursor, Cline, Roo Code, Jan and Ollama's own app
write no tokens down, so they are missing.

The Costs page explains what the numbers are, shows how the sum of the dearest model comes about, and says what they are good for. **Count tokens and costs on this server**
under **Settings, General** switches all of it off: nothing is taken or counted any more, no limit is watched, and the page, its widget and every amount are gone.

## Your own models

Under **Settings, Models**, name the address of Ollama, LM Studio or another server that speaks the OpenAI way, in your own network only. Then:

- **Ask** on the server's page chats with them. What fits your question is looked up in docs and history first, and a model that is good with tools can look further.
- Programs that can't use MCP can take `http://<server>:8420/v1` as an OpenAI address, with a key for AI tools, and get the same.
- LM Studio, Jan, AnythingLLM and Open WebUI are connected by MCP like any other tool, and are offered the main abilities only, so that a small model keeps its room.

The program with the models has to answer in your network. Ollama then has no password there: never open its port to the internet.

## Credentials

Tokens and keys that AI tools and your own scripts may use without seeing them. It needs Windows and tray app 0.15.0: right-click its icon,
choose **Vault...** and pick a passphrase. An AI tool runs its command through `emberjar run --with <name> -- <command>`; the tray app shows
you the exact command, and only when you allow it runs it with the credential and hides that in the output. Each request stands under **Activity, Lookups**.

This server is only the place where they are kept. It gets them locked and has no key, so a stolen server or backup shows names and rules, not
credentials. That is also why they can't be typed on its page. The recovery code, or a master password if you set one, brings them back after a new
Windows. The server gives out what these open only to who has shown to know them, and allows 5 wrong tries in 10 minutes.

A command you allow has the credential, and harmful software under your own name on the PC is not kept out. Use tokens you can replace.

## Starting tools on tasks

Off until you switch it on at the computer itself, and only with **https**. It needs tray app 0.19.0 or `emberjar-node` 0.4.0, or later. Then **Run** on the Tasks page has Claude Code or Codex do a task there, and from tray app 0.24.0 or `emberjar-node` 0.5.2 on also Gemini CLI or Antigravity.

- **The computer decides.** Which projects, which tools and how many at once is set in the tray app's settings, or with `emberjar-node runs on <folder> <claude|codex|gemini|antigravity>`. The server sends the text of the task, never a command, an option or a path.
- **You are asked each time** by the tray app, with all that the tool will be told. `emberjar-node` has no window, so naming the folder and the tool there is your yes in advance.
- **It works in a copy**, a git worktree on the branch `emberjar/<task id>`. Your own folder is not touched, and nothing is merged. What you have not committed is not in it.
- **The tools keep their own checks.** Claude Code may edit files in its copy, and what else would need a yes is denied. Gemini CLI may edit files too, and run no commands. Codex and Antigravity run commands in their sandbox, without the network; where Antigravity has no sandbox, its commands are denied. Gemini CLI went into Antigravity: since June 18, 2026 it works only with a company's licence or a paid key, so it is offered only where it is installed. For Antigravity its command line program `agy` is needed, which Android Studio brings along. The copy is no wall by itself, though: the tool runs as you, and reads what you can read.
- **Stop** ends the tool and all that it started. So does switching it off, or closing the program.

## What leaves a computer

The tool, its state and model, the program it runs in, and the names of projects, sessions, steps and agents. For Claude Code also what it is doing: the name of a file, or the few words Claude puts beside a command. Not what was said, unless you switch on the conversation history (below), no commands, no paths. It goes to your server and nowhere else.

Also told is how many tokens each AI tool used, with the names of the model and the project; `emberjar-node costs off` or the tray app's settings end that. Also how much of the processor, memory and disk is in use, and when an AI tool used the web by itself and how much came. What it looked for there, where and why is told only if you switch that on under **Activity, Lookups**. The server counts what passes through it since it started, in memory only, and never what was asked. The Activity list, its last 1000 lookups without the prompts, is kept on its disk. For the talk of a tool with its AI model it is told only when it asked and when it got an answer, not how much. What an agent fetches with a command is not known.

Only with **docs for each prompt** switched on, each prompt is sent to the server as well, up to 8,000 characters, with the names of the packages in it that the project uses. The server searches with it once. It is neither kept nor logged; the page Lookups shows only which libraries were looked up. With search by meaning, the first 300 characters of it also go to the embedding server you set.

Only with the **conversation history** switched on for a computer, what you and the AI tools there write to each other is sent and kept, with the title, the project folder's name and the time. Not sent are commands, their results, files the AI opened, its thinking and what agents say among themselves. What looks like a password or key is replaced by `[secret]` on the computer already. The common kinds are recognized, not every one. Whoever has a sign-in key or a key for AI tools can search it, and an AI tool passes what it finds on to its own model. It stays until you delete it on the History page, or for as many days as you set there.

With **messages to your phone** set up, the names of the tool and the computer, times, amounts and the server's address go to the service you chose (ntfy, Telegram, Discord or Gotify), and titles only if you tick that. With **https** set up, DuckDNS or Cloudflare and Let's Encrypt get to know the server's name and its address in your network; the name also stands in the public lists of certificates.

The server itself asks the net for the docs you add, for DevDocs' list, for the projects you search on GitHub, and GitHub for newer versions and for the prices of models. What you ask your own models goes to the address you set, and nowhere else.

## Safe use

- **Keep it in your own network or VPN.** Without https the keys can be read by others in the same network. For https give it a free name from DuckDNS, or one of yours at Cloudflare, in the settings: it then gets a certificate from Let's Encrypt and renews it, with nothing opened to the internet. The tray app and `emberjar-node` move over by themselves. Or put it behind a proxy, or put `EMBERJAR_CERT=` and `EMBERJAR_KEY=` with the paths of your own files into `/etc/emberjar.env`. The computers refuse http to an address outside your network. Use https for a laptop you take along, above all with docs for each prompt: in another network a device could have your server's address.
- Each computer and each AI tool has its own key. The server keeps only a hash of it, and you can take each away.
- An AI tool with a key can have the server read public web sites. Addresses in your own network are off limits unless you name them in the settings, where you can also allow only certain sites.
- Docs are other people's text. Your AI tool reads them as it would any web page.

## Updates

Every six hours the server looks for a newer release here. It checks the file against the checksum GitHub gives for it, tries the new version beside the running one, and only then changes over. If the trial fails, nothing changes. The version before is kept: `/opt/emberjar/current` is a link you can point back. The computers' programs do the same for themselves. You can switch it off in the settings. Debian and Node.js are kept up to date by `unattended-upgrades`.

## In the container

```
emberjar key admin          another sign-in key
emberjar key tools <name>   a key for an AI tool
emberjar code               a code for a computer
emberjar list               all keys
emberjar revoke <id>        takes one away
journalctl -u emberjar      what it says
```

All that is kept is in `/var/lib/emberjar`. **Backup** in the settings makes one file of it, locked with a password if you give one, and restores it, also on a new server.

## Working on it

```
node build.mjs --test       all tests, with coverage
node build.mjs              all files of a release, into out/
node tools/shots.mjs        the pictures of the About page, anew, and a look for missing tooltips
```

Needs Node.js 22.14 and the .NET 11 SDK. A tag `v1.2.3` on GitHub builds and tests all of it and publishes the release.

`node/providers` is the tray app's own code. Change it [there](https://github.com/cfdfireman/Claude-Live-Status/tree/main/tray/src), then run `node node/sync.mjs <its folder>`.

## Licence

MIT. It stands on [Grounded Docs](https://github.com/arabold/docs-mcp-server); see [THIRD-PARTY.md](THIRD-PARTY.md).
