// Slash commands interactive mode handles itself, which RPC mode leaves to the client, and the completion list.
import type { RpcSlashCommand } from "@earendil-works/pi-coding-agent";
import type { AppStore } from "./app-store.ts";

/** A command the composer completes; `run` is set for the app's own commands. */
export interface SlashCommand {
	name: string;
	description: string;
	source: "app" | RpcSlashCommand["source"];
	run?: (store: AppStore, args: string) => Promise<void>;
}

const APP_COMMANDS: SlashCommand[] = [
	{ name: "new", description: "Start a new session", source: "app", run: (store) => store.newSession() },
	{
		name: "compact",
		description: "Compact the context, with optional instructions",
		source: "app",
		run: (store, args) => store.compact(args || undefined),
	},
	{
		name: "name",
		description: "Name this session",
		source: "app",
		run: async (store, args) => {
			if (args) await store.setSessionName(args);
			else store.toast("warning", "Usage: /name <session name>");
		},
	},
	{ name: "model", description: "Choose the model", source: "app", run: (store) => store.openModels() },
	{
		name: "thinking",
		description: "Set the thinking level",
		source: "app",
		run: async (store, args) => {
			const level = store.thinkingLevels.find((candidate) => candidate === args);
			if (level) await store.setThinkingLevel(level);
			else store.toast("warning", `Thinking levels: ${store.thinkingLevels.join(", ")}`);
		},
	},
	{
		name: "tree",
		description: "Show the session tree and fork from a message",
		source: "app",
		run: (store) => store.openTree(),
	},
	{ name: "fork", description: "Fork from an earlier message", source: "app", run: (store) => store.openTree() },
	{
		name: "resume",
		description: "Show stored sessions",
		source: "app",
		run: async (store) => store.setPref("sidebarOpen", true),
	},
	{ name: "session", description: "Session statistics", source: "app", run: (store) => store.openStats() },
	{ name: "export", description: "Export the session as HTML", source: "app", run: (store) => store.exportHtml() },
	{ name: "memory", description: "Project and global memory", source: "app", run: (store) => store.openMemory() },
	{
		name: "theme",
		description: "Choose pi's theme",
		source: "app",
		run: async (store, args) => (args ? store.setTheme(args) : store.openThemes()),
	},
	{
		name: "copy",
		description: "Copy the last assistant message",
		source: "app",
		run: async (store) => {
			const response = await store.send({ type: "get_last_assistant_text" });
			if (response.success && response.command === "get_last_assistant_text" && response.data.text) {
				await navigator.clipboard.writeText(response.data.text);
				store.toast("info", "Copied the last assistant message");
			}
		},
	},
	{
		name: "reload",
		description: "Restart pi and reopen this session (reloads extensions and settings)",
		source: "app",
		run: async (store) => {
			const cwd = store.state?.cwd ?? store.launch?.cwd;
			if (cwd) await store.api.restart({ cwd, sessionPath: store.state?.sessionFile });
		},
	},
];

/** The app's commands followed by pi's extension commands, prompt templates and skills. */
export function allCommands(store: AppStore): SlashCommand[] {
	const own = new Set(APP_COMMANDS.map((command) => command.name));
	const fromPi = store.commands
		.filter((command) => !own.has(command.name))
		.map((command) => ({ name: command.name, description: command.description ?? "", source: command.source }));
	return [...APP_COMMANDS, ...fromPi];
}

/** The app command a submitted text invokes, with its arguments. */
export function appCommandFor(text: string): { command: SlashCommand; args: string } | undefined {
	const match = /^\/(\S+)(?:\s+([\s\S]*))?$/u.exec(text.trim());
	if (!match) return undefined;
	const command = APP_COMMANDS.find((candidate) => candidate.name === match[1]);
	return command ? { command, args: match[2]?.trim() ?? "" } : undefined;
}
