# pi desktop

An Electron app for pi. Each window runs its own `pi --mode rpc` process in a folder and shows its session: the same
sessions, settings, extensions and packages as `pi` in a terminal.

```
main process (src/main)            renderer (src/renderer, sandboxed)
  PiProcess ── JSONL ── pi --mode rpc   AppStore ── Transcript (items) ── React views
       ▲                                   ▲
       └──────── IPC (src/shared/ipc.ts) ──┘
```

## Run

From the repository root, after `npm install --ignore-scripts`:

```sh
cd apps/desktop
npm start
```

The first start downloads the Electron binary (`node ../../node_modules/electron/install.js` does it ahead of time).
pi is found on the PATH of your login shell; set `PI_DESKTOP_COMMAND` to another executable, for example
`PI_DESKTOP_COMMAND=$PWD/../../pi-test.sh npm start` to run the checkout from source.

## What it shows

- The chat with markdown, thinking blocks ("Thought for 3s"), and a working line with elapsed time, retries and
  compaction.
- Tool rows as interactive mode draws them: activity groups for `read`, `ls`, `grep`, `find` and shell commands
  with the rolling current call and diffs of files a command changed; `edit` diffs; `write` previews; codemode groups;
  the `memory`, `agent` and `switch_workspace` tools; any other tool with its arguments and output.
- The Antigravity ACP provider's native tool rows (`antigravity-acp-tool-activity` entries), grouped and placed inside
  the streaming message like its terminal renderer. `src/renderer/model/acp.ts` mirrors the provider's
  `extensions/tool-activity.ts`; change both together.
- Extension messages (subagent notifications, memory dreams, swarm board posts), compaction and branch summaries, and
  `!`/`!!` shell commands.
- Extension UI over RPC: select, confirm, input and editor dialogs, notifications, footer statuses, string widgets,
  the window title, editor text, the working message, indicator and visibility, the hidden-thinking label and tool
  expansion.
- Extension components: `custom()` dialogs, component widgets, custom footers and headers, and custom editors (vim
  mode and the like) run in a headless TUI inside pi and show here as styled lines; keys typed into them go back as
  terminal input. The window opts in by reporting its width (`extension_ui_surface_size`).
- pi's theme: the window takes the colors of pi's `theme` setting (a `light/dark` setting follows the system
  appearance), and `/theme` switches and saves it.
- Sessions of the folder or of every folder, new session, open folder, the session tree (go to any entry, with an
  optional branch summary, or fork from a user message), model and thinking level, compaction, export, statistics, a
  memory panel, steering and follow-up queues, and image attachments.
- Slash commands: pi's extension commands, prompt templates and skills, plus the commands interactive mode handles
  itself (`/new`, `/compact`, `/name`, `/model`, `/thinking`, `/tree`, `/fork`, `/resume`, `/session`, `/export`,
  `/memory`, `/theme`, `/copy`, `/reload`).

What stays terminal-only: `onTerminalInput()` listeners (the window sends no raw terminal input outside components)
and autocomplete providers for pi's own editor (the window completes commands itself).

## Check and test

```sh
npm run check   # biome and tsc; this app is outside the root check
npm test        # transcript model tests (node:test)
```
