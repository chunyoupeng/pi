// Everything a window shows besides the transcript items: pi's session state, extension UI, panels, and the
// actions views call. Views read it through `useStore` and re-render when `version` changes.
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api, ImageContent, Model } from "@earendil-works/pi-ai";
import type {
	RpcExtensionUIRequest,
	RpcResponse,
	RpcSessionState,
	RpcSessionSummary,
	RpcSlashCommand,
	RpcSurfaceKind,
	SessionEntry,
	SessionTreeNode,
} from "@earendil-works/pi-coding-agent";
import type { SessionStats } from "@earendil-works/pi-coding-agent/core/agent-session.ts";
import type { DesktopApi, MenuCommand, PiCommand, PiLaunch, PiRecord, PiStatus } from "../../shared/ipc.ts";
import { appCommandFor } from "./commands.ts";
import { applyTheme, systemAppearance } from "./theme.ts";
import { type BashRun, Transcript, type TranscriptItem } from "./transcript.ts";

/** An extension dialog waiting for the user. */
export type DialogRequest = Extract<RpcExtensionUIRequest, { method: "select" | "confirm" | "input" | "editor" }>;

export interface Toast {
	id: number;
	level: "info" | "warning" | "error";
	text: string;
}

/** A panel over the transcript. */
export type Panel =
	| { kind: "models"; models: Model<Api>[] }
	| { kind: "commands" }
	| { kind: "tree"; tree: SessionTreeNode[]; leafId: string | null }
	| { kind: "memory"; text: string | undefined }
	| { kind: "output"; title: string; text: string }
	| { kind: "stats"; stats: SessionStats }
	| { kind: "themes"; setting: string | undefined; themes: string[] };

/** An extension component pi renders for this window: its latest frame of styled lines. */
export interface Surface {
	id: string;
	kind: RpcSurfaceKind;
	key?: string;
	placement?: "aboveEditor" | "belowEditor";
	lines: string[];
}

/** What the agent is doing, for the working line above the composer. */
export interface Activity {
	/** Start of the current run, while one runs. */
	runStartedAt?: number;
	retry?: { attempt: number; maxAttempts: number; errorMessage: string };
	compacting?: boolean;
	/** The last finished thinking run and when it ended, shown briefly as "Thought for 3s". */
	thought?: { ms: number; at: number };
	/** Elapsed time and output tokens of the last finished run. */
	lastRun?: { ms: number; outputTokens: number };
	/** Working line text an extension set, replacing "Working…". */
	message?: string;
	/** False when an extension hid the working line. */
	visible: boolean;
	/** Spinner frames and interval an extension set; an empty frame list hides the spinner. */
	indicator?: { frames: string[] | undefined; intervalMs: number | undefined };
}

/** Notifications with more lines than this open as a panel instead of a toast. */
const PANEL_NOTIFY_LINES = 3;
const TOAST_MS = 6000;
const PREFS_KEY = "pi-desktop.prefs";

interface Prefs {
	toolsExpanded: boolean;
	showThinking: boolean;
	sidebarOpen: boolean;
	collapseFinished: boolean;
	sidebarGroupBy: "recent" | "project";
}

const DEFAULT_PREFS: Prefs = {
	toolsExpanded: false,
	showThinking: false,
	sidebarOpen: true,
	collapseFinished: true,
	sidebarGroupBy: "recent",
};

/** The state of one window. */
export class AppStore {
	readonly transcript = new Transcript();
	readonly api: DesktopApi;
	version = 0;
	launch: PiLaunch | undefined;
	home: string | undefined;
	piStatus: PiStatus | undefined;
	state: RpcSessionState | undefined;
	stats: SessionStats | undefined;
	gitBranch: string | undefined;
	commands: RpcSlashCommand[] = [];
	thinkingLevels: ThinkingLevel[] = [];
	sessions: RpcSessionSummary[] = [];
	queue: { steering: readonly string[]; followUp: readonly string[] } = { steering: [], followUp: [] };
	statuses = new Map<string, string>();
	widgets = new Map<string, { lines: string[]; placement: "aboveEditor" | "belowEditor" }>();
	dialogs: DialogRequest[] = [];
	toasts: Toast[] = [];
	panel: Panel | undefined;
	activity: Activity = { visible: true };
	/** Extension components, in the order they opened. */
	surfaces = new Map<string, Surface>();
	/** Label an extension set for hidden thinking; shown in place of hidden thinking blocks. */
	hiddenThinkingLabel: string | undefined;
	/** Text an extension asked to put in the composer; the composer takes it and clears it. */
	editorText: string | undefined;
	prefs: Prefs;
	private nextToastId = 0;
	/** While the memory panel loads, notifications go to it instead of toasts. */
	private capturingMemory = false;
	/** The size surfaces render at, kept to report again when pi restarts. */
	private surfaceSize: { columns: number; rows: number } | undefined;
	/** The `!` command waiting for its response; `bash_execution_update` streams into it. */
	private runningBash: { bash: BashRun; item: TranscriptItem } | undefined;
	private readonly listeners = new Set<() => void>();

	constructor(api: DesktopApi) {
		this.api = api;
		this.prefs = { ...DEFAULT_PREFS, ...readPrefs() };
		this.transcript.collapseFinished = this.prefs.collapseFinished;
		this.transcript.subscribe(() => this.changed());
		api.onRecord((record) => this.handleRecord(record));
		api.onStatus((status) => void this.handleStatus(status));
		api.onMenu((command) => void this.handleMenu(command));
		// A `light/dark` theme setting and the system theme follow the window's appearance.
		window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => void this.loadTheme());
		void Promise.all([api.launch(), api.homeDir()]).then(([launch, home]) => {
			this.launch = launch;
			this.home = home;
			this.changed();
		});
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	get isStreaming(): boolean {
		return this.state?.isStreaming ?? false;
	}

	/** Sends a command and returns its response; a failure becomes an error toast. */
	async send(command: PiCommand): Promise<RpcResponse> {
		const response = await this.api.send(command);
		if (!response.success) this.toast("error", response.error);
		return response;
	}

	/** Submits editor text as the composer does: an app command, a prompt (a steer while running), or `!` command. */
	async submitText(text: string, images: ImageContent[] = []): Promise<void> {
		const app = appCommandFor(text);
		if (app && images.length === 0) await app.command.run!(this, app.args);
		else await this.submit(text, images, "steer");
	}

	/** Submits composer text: a prompt, a steer while running, or a `!` shell command. */
	async submit(text: string, images: ImageContent[], mode: "steer" | "followUp"): Promise<void> {
		const bang = /^(!!?)\s*([\s\S]+)$/u.exec(text);
		if (bang && images.length === 0) {
			await this.runBash(bang[2]!.trim(), bang[1] === "!!");
			return;
		}
		await this.send({
			type: "prompt",
			message: text,
			...(images.length > 0 ? { images } : {}),
			...(this.isStreaming ? { streamingBehavior: mode } : {}),
		});
		void this.refreshState();
	}

	async abort(): Promise<void> {
		if (this.isStreaming) await this.send({ type: "abort" });
	}

	async clearQueue(): Promise<string[]> {
		const response = await this.send({ type: "clear_queue" });
		return response.success && response.command === "clear_queue"
			? [...response.data.steering, ...response.data.followUp]
			: [];
	}

	async newSession(): Promise<void> {
		const response = await this.send({ type: "new_session" });
		if (response.success && response.command === "new_session" && !response.data.cancelled) await this.reload();
	}

	async switchSession(path: string): Promise<void> {
		const response = await this.send({ type: "switch_session", sessionPath: path });
		if (response.success && response.command === "switch_session" && !response.data.cancelled) await this.reload();
	}

	async fork(entryId: string): Promise<string | undefined> {
		const response = await this.send({ type: "fork", entryId });
		if (!response.success || response.command !== "fork" || response.data.cancelled) return undefined;
		await this.reload();
		return response.data.text;
	}

	async compact(customInstructions?: string): Promise<void> {
		await this.send({ type: "compact", ...(customInstructions ? { customInstructions } : {}) });
		await this.reload();
	}

	async setModel(model: Model<Api>): Promise<void> {
		await this.send({ type: "set_model", provider: model.provider, modelId: model.id });
		await this.refreshState();
		this.thinkingLevels = await this.fetchThinkingLevels();
		this.changed();
	}

	async setThinkingLevel(level: ThinkingLevel): Promise<void> {
		await this.send({ type: "set_thinking_level", level });
		await this.refreshState();
	}

	async setSessionName(name: string): Promise<void> {
		await this.send({ type: "set_session_name", name });
		await this.refreshState();
		await this.refreshSessions();
	}

	async exportHtml(): Promise<void> {
		const response = await this.send({ type: "export_html" });
		if (response.success && response.command === "export_html") {
			this.toast("info", `Exported to ${response.data.path}`);
			await this.api.openPath(response.data.path);
		}
	}

	/** Runs a `!` command; `!!` keeps its output out of the model's context. */
	async runBash(command: string, excludeFromContext: boolean): Promise<void> {
		const { bash, item } = this.transcript.addBash(command, excludeFromContext);
		this.runningBash = { bash, item };
		const response = await this.send({ type: "bash", command, excludeFromContext });
		this.runningBash = undefined;
		if (response.success && response.command === "bash") {
			bash.output = response.data.output;
			bash.exitCode = response.data.exitCode;
			bash.cancelled = response.data.cancelled;
			bash.truncated = response.data.truncated;
			bash.fullOutputPath = response.data.fullOutputPath;
		}
		bash.running = false;
		this.transcript.touch(item);
	}

	async openModels(): Promise<void> {
		const response = await this.send({ type: "get_available_models" });
		if (response.success && response.command === "get_available_models") {
			this.openPanel({ kind: "models", models: response.data.models });
		}
	}

	async openTree(): Promise<void> {
		const response = await this.send({ type: "get_tree" });
		if (response.success && response.command === "get_tree") {
			this.openPanel({ kind: "tree", tree: response.data.tree, leafId: response.data.leafId });
		}
	}

	async openStats(): Promise<void> {
		const response = await this.send({ type: "get_session_stats" });
		if (response.success && response.command === "get_session_stats") {
			this.openPanel({ kind: "stats", stats: response.data });
		}
	}

	/** Opens the memory panel with the memory extension's own listing (`/memory`). */
	async openMemory(): Promise<void> {
		this.openPanel({ kind: "memory", text: undefined });
		await this.runMemoryCommand("");
	}

	/** Runs `/memory <args>` (its result is a toast) and lists the memory again in the panel. */
	async runMemoryCommand(args: string): Promise<void> {
		if (args) await this.send({ type: "prompt", message: `/memory ${args}` });
		this.panel = { kind: "memory", text: undefined };
		this.capturingMemory = true;
		try {
			await this.send({ type: "prompt", message: "/memory" });
		} finally {
			this.capturingMemory = false;
		}
		this.changed();
	}

	openPanel(panel: Panel | undefined): void {
		this.panel = panel;
		this.changed();
	}

	/** Answers the oldest extension dialog; `undefined` cancels it. */
	answerDialog(answer: { value: string } | { confirmed: boolean } | undefined): void {
		const request = this.dialogs.shift();
		if (!request) return;
		this.api.sendUiInput(
			answer === undefined
				? { type: "extension_ui_response", id: request.id, cancelled: true }
				: {
						type: "extension_ui_response",
						id: request.id,
						...answer,
					},
		);
		this.changed();
	}

	/** Sends a key, encoded as a terminal sends it, to an extension surface. */
	surfaceInput(id: string, data: string): void {
		this.api.sendUiInput({ type: "extension_ui_surface_input", id, data });
	}

	/** Reports the size extension surfaces render at; the first report turns surfaces on in pi. */
	reportSurfaceSize(columns: number, rows: number): void {
		this.surfaceSize = { columns, rows };
		if (this.piStatus?.kind === "running") {
			this.api.sendUiInput({ type: "extension_ui_surface_size", columns, rows });
		}
	}

	/** Moves the session to another tree entry; a chosen user message comes back into the composer. */
	async navigateTree(entryId: string, summarize: boolean): Promise<void> {
		const response = await this.send({ type: "navigate_tree", entryId, summarize });
		if (!response.success || response.command !== "navigate_tree") return;
		if (response.data.aborted) this.toast("info", "Branch summary cancelled");
		if (response.data.cancelled || response.data.aborted) return;
		this.openPanel(undefined);
		await this.reload();
		if (response.data.editorText) this.fillEditor(response.data.editorText);
	}

	async openThemes(): Promise<void> {
		const response = await this.send({ type: "get_themes" });
		if (response.success && response.command === "get_themes") {
			const names = response.data.themes.map((theme) => theme.name);
			this.openPanel({
				kind: "themes",
				setting: response.data.setting,
				themes: ["system", ...names.filter((name) => name !== "system")],
			});
		}
	}

	async setTheme(setting: string): Promise<void> {
		const response = await this.send({ type: "set_theme", setting });
		if (response.success) await this.loadTheme();
	}

	/** Applies pi's theme for the window's appearance. */
	async loadTheme(): Promise<void> {
		const response = await this.api.send({ type: "get_theme", appearance: systemAppearance() });
		if (response.success && response.command === "get_theme") applyTheme(response.data);
	}

	/** Puts `text` in the composer. */
	fillEditor(text: string): void {
		this.editorText = text;
		this.changed();
	}

	takeEditorText(): string | undefined {
		const text = this.editorText;
		this.editorText = undefined;
		return text;
	}

	toast(level: Toast["level"], text: string): void {
		const id = ++this.nextToastId;
		this.toasts = [...this.toasts, { id, level, text }];
		this.changed();
		setTimeout(() => this.dismissToast(id), level === "error" ? TOAST_MS * 2 : TOAST_MS);
	}

	dismissToast(id: number): void {
		this.toasts = this.toasts.filter((toast) => toast.id !== id);
		this.changed();
	}

	setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
		this.prefs = { ...this.prefs, [key]: value };
		localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
		if (key === "collapseFinished") this.transcript.collapseFinished = this.prefs.collapseFinished;
		this.changed();
	}

	/** Starts this window's pi in another folder, with a new session. */
	async openFolder(): Promise<void> {
		const cwd = await this.api.chooseFolder();
		if (cwd) await this.api.restart({ cwd });
	}

	/** Starts a new session inside `cwd`, switching folders if needed. */
	async newSessionInFolder(cwd: string): Promise<void> {
		if (!cwd || cwd === this.state?.cwd) await this.newSession();
		else await this.api.restart({ cwd });
	}

	/** Opens a stored session: in this window when it belongs to the current folder, else in its own folder. */
	async openSession(session: RpcSessionSummary): Promise<void> {
		if (!session.cwd || session.cwd === this.state?.cwd) await this.switchSession(session.path);
		else await this.api.restart({ cwd: session.cwd, sessionPath: session.path });
	}

	async refreshSessions(): Promise<void> {
		const response = await this.api.send({ type: "list_sessions", scope: "all" });
		if (response.success && response.command === "list_sessions") {
			this.sessions = response.data.sessions;
			this.changed();
		}
	}

	async refreshState(): Promise<void> {
		const response = await this.api.send({ type: "get_state" });
		if (!response.success || response.command !== "get_state") return;
		const cwdChanged = response.data.cwd !== this.state?.cwd;
		this.state = response.data;
		this.api.setTitle(windowTitle(response.data));
		if (cwdChanged) this.gitBranch = await this.api.gitBranch(response.data.cwd);
		this.changed();
		void this.refreshStats();
	}

	private async refreshStats(): Promise<void> {
		const response = await this.api.send({ type: "get_session_stats" });
		if (response.success && response.command === "get_session_stats") {
			this.stats = response.data;
			this.changed();
		}
	}

	/** Loads everything after pi starts or the session changes. */
	private async reload(): Promise<void> {
		const [entries, commands] = await Promise.all([
			this.api.send({ type: "get_entries" }),
			this.api.send({ type: "get_commands" }),
		]);
		if (entries.success && entries.command === "get_entries") {
			this.transcript.load(entries.data.entries as SessionEntry[], entries.data.leafId);
		}
		if (commands.success && commands.command === "get_commands") this.commands = commands.data.commands;
		this.thinkingLevels = await this.fetchThinkingLevels();
		await this.refreshState();
		await this.refreshSessions();
	}

	private async fetchThinkingLevels(): Promise<ThinkingLevel[]> {
		const response = await this.api.send({ type: "get_available_thinking_levels" });
		return response.success && response.command === "get_available_thinking_levels" ? response.data.levels : [];
	}

	private async handleStatus(status: PiStatus): Promise<void> {
		this.piStatus = status;
		this.changed();
		if (status.kind === "running") {
			this.statuses.clear();
			this.widgets.clear();
			this.surfaces.clear();
			this.dialogs = [];
			this.activity = { visible: true };
			this.hiddenThinkingLabel = undefined;
			// Before anything else, so extension components set at startup render for this window.
			if (this.surfaceSize) this.reportSurfaceSize(this.surfaceSize.columns, this.surfaceSize.rows);
			await Promise.all([this.loadTheme(), this.reload()]);
		}
	}

	private async handleMenu(command: MenuCommand): Promise<void> {
		switch (command) {
			case "new-session":
				return this.newSession();
			case "open-folder":
				return this.openFolder();
			case "toggle-tools-expanded":
				return this.setPref("toolsExpanded", !this.prefs.toolsExpanded);
			case "toggle-thinking":
				return this.setPref("showThinking", !this.prefs.showThinking);
			case "toggle-sidebar":
				return this.setPref("sidebarOpen", !this.prefs.sidebarOpen);
			case "compact":
				return this.compact();
			case "export-html":
				return this.exportHtml();
			case "show-memory":
				return this.openMemory();
			case "show-tree":
				return this.openTree();
			case "show-commands":
				return this.openPanel({ kind: "commands" });
			case "show-themes":
				return this.openThemes();
			case "abort":
				return this.abort();
		}
	}

	private handleRecord(record: PiRecord): void {
		switch (record.type) {
			case "extension_ui_request":
				this.handleUiRequest(record);
				return;
			case "extension_error":
				this.transcript.addNotice("error", `${record.extensionPath} (${record.event}): ${record.error}`);
				return;
			case "bash_execution_update":
				if (this.runningBash) {
					this.runningBash.bash.output += record.delta;
					this.transcript.touch(this.runningBash.item);
				}
				return;
			case "theme_changed":
				void this.loadTheme();
				return;
			default:
				break;
		}
		this.transcript.apply(record);
		switch (record.type) {
			case "agent_start":
				this.activity = { ...this.activity, runStartedAt: Date.now(), lastRun: undefined };
				this.patchState({ isStreaming: true });
				break;
			case "message_update":
				if (record.assistantMessageEvent.type === "thinking_end") this.noteThinking();
				break;
			case "agent_settled":
				this.finishRun();
				void this.refreshState();
				void this.refreshSessions();
				break;
			case "queue_update":
				this.queue = { steering: record.steering, followUp: record.followUp };
				this.changed();
				break;
			case "session_info_changed":
				this.patchState({ sessionName: record.name });
				break;
			case "thinking_level_changed":
				this.patchState({ thinkingLevel: record.level });
				break;
			case "cwd_changed":
				this.patchState({ cwd: record.cwd });
				void this.api.gitBranch(record.cwd).then((branch) => {
					this.gitBranch = branch;
					this.changed();
				});
				break;
			case "compaction_start":
				this.activity = { ...this.activity, compacting: true };
				this.changed();
				break;
			case "compaction_end":
				this.activity = { ...this.activity, compacting: false };
				if (record.errorMessage) this.toast("error", `Compaction failed: ${record.errorMessage}`);
				this.changed();
				void this.refreshStats();
				break;
			case "auto_retry_start":
				this.activity = { ...this.activity, retry: record };
				this.changed();
				break;
			case "auto_retry_end":
				this.activity = { ...this.activity, retry: undefined };
				if (!record.success && record.finalError) this.transcript.addNotice("error", record.finalError);
				this.changed();
				break;
			default:
				break;
		}
	}

	private handleUiRequest(request: RpcExtensionUIRequest): void {
		switch (request.method) {
			case "select":
			case "confirm":
			case "input":
			case "editor":
				this.dialogs = [...this.dialogs, request];
				break;
			case "notify":
				this.notify(request.message, request.notifyType ?? "info");
				return;
			case "setStatus":
				if (request.statusText === undefined) this.statuses.delete(request.statusKey);
				else this.statuses.set(request.statusKey, request.statusText);
				break;
			case "setWidget":
				if (request.widgetLines === undefined) this.widgets.delete(request.widgetKey);
				else {
					this.widgets.set(request.widgetKey, {
						lines: request.widgetLines,
						placement: request.widgetPlacement ?? "aboveEditor",
					});
				}
				break;
			case "setTitle":
				this.api.setTitle(request.title);
				return;
			case "set_editor_text":
				this.editorText = request.text;
				break;
			case "surface":
				if (request.lines === undefined) this.surfaces.delete(request.id);
				else {
					this.surfaces.set(request.id, {
						id: request.id,
						kind: request.kind,
						key: request.key,
						placement: request.placement,
						lines: request.lines,
					});
				}
				break;
			case "setWorkingMessage":
				this.activity = { ...this.activity, message: request.message };
				break;
			case "setWorkingVisible":
				this.activity = { ...this.activity, visible: request.visible };
				break;
			case "setHiddenThinkingLabel":
				this.hiddenThinkingLabel = request.label;
				break;
			case "setToolsExpanded":
				this.setPref("toolsExpanded", request.expanded);
				return;
			case "setWorkingIndicator":
				this.activity = {
					...this.activity,
					indicator:
						request.frames === undefined && request.intervalMs === undefined
							? undefined
							: { frames: request.frames, intervalMs: request.intervalMs },
				};
				break;
			case "editorSubmit":
				void this.submitText(request.text);
				return;
		}
		this.changed();
	}

	private notify(text: string, level: Toast["level"]): void {
		if (this.capturingMemory && this.panel?.kind === "memory") {
			this.panel = { kind: "memory", text: this.panel.text ? `${this.panel.text}\n${text}` : text };
			this.changed();
			return;
		}
		if (text.split("\n").length > PANEL_NOTIFY_LINES) {
			this.openPanel({ kind: "output", title: level === "info" ? "Output" : level, text });
			return;
		}
		this.toast(level, text);
	}

	private noteThinking(): void {
		const live = this.transcript.items.findLast((item) => item.type === "assistant");
		if (live?.type !== "assistant") return;
		const ms = [...live.live.thinkingMs.values()].at(-1);
		if (ms !== undefined) this.activity = { ...this.activity, thought: { ms, at: Date.now() } };
	}

	private finishRun(): void {
		const startedAt = this.activity.runStartedAt;
		let outputTokens = 0;
		for (const item of this.transcript.items) {
			if (item.type === "assistant" && item.from === 0 && item.live.message.timestamp >= (startedAt ?? 0)) {
				outputTokens += item.live.message.usage.output;
			}
		}
		this.activity = {
			...this.activity,
			runStartedAt: undefined,
			retry: undefined,
			lastRun: startedAt ? { ms: Date.now() - startedAt, outputTokens } : undefined,
		};
		this.patchState({ isStreaming: false });
	}

	private patchState(patch: Partial<RpcSessionState>): void {
		if (this.state) this.state = { ...this.state, ...patch };
		this.changed();
	}

	private changed(): void {
		this.version++;
		for (const listener of this.listeners) listener();
	}
}

function windowTitle(state: RpcSessionState): string {
	const folder = state.cwd.split("/").filter(Boolean).at(-1) ?? state.cwd;
	return state.sessionName ? `${state.sessionName} — ${folder}` : `pi — ${folder}`;
}

function readPrefs(): Partial<Prefs> {
	try {
		return JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs>;
	} catch {
		return {};
	}
}
