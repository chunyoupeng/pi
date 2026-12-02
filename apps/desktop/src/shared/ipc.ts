// The IPC contract between the main process and a window's renderer.
import type {
	JsonAgentSessionEvent,
	RpcCommand,
	RpcExtensionUIRequest,
	RpcExtensionUIResponse,
	RpcResponse,
	RpcSurfaceInput,
} from "@earendil-works/pi-coding-agent";

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

/** An RPC command as the renderer sends it; the main process assigns its `id`. */
export type PiCommand = DistributiveOmit<RpcCommand, "id">;

/** Every record pi writes on stdout besides command responses. */
export type PiRecord =
	| JsonAgentSessionEvent
	| RpcExtensionUIRequest
	| { type: "extension_error"; extensionPath: string; event: string; error: string }
	| { type: "bash_execution_update"; id?: string; delta: string }
	| { type: "theme_changed" };

/** What the client writes to pi besides commands: dialog answers and surface input. */
export type PiUiInput = RpcExtensionUIResponse | RpcSurfaceInput;

/** The state of a window's pi process. */
export type PiStatus =
	| { kind: "starting"; cwd: string }
	| { kind: "running"; cwd: string }
	| { kind: "exited"; cwd: string; code: number | null; signal: string | null; stderr: string };

/** Where a window's pi process starts: a folder, optionally resuming a stored session. */
export interface PiLaunch {
	cwd: string;
	sessionPath?: string;
}

/** The API the preload script exposes to the renderer as `window.pi`. */
export interface DesktopApi {
	send(command: PiCommand): Promise<RpcResponse>;
	/** Answers an extension dialog, or sends key input or the client's size to extension surfaces. */
	sendUiInput(input: PiUiInput): void;
	onRecord(listener: (record: PiRecord) => void): () => void;
	onStatus(listener: (status: PiStatus) => void): () => void;
	/** The launch the window's pi process was last started with. */
	launch(): Promise<PiLaunch>;
	/** The user's home directory, for `~/…` paths. */
	homeDir(): Promise<string>;
	/** Stops the window's pi process and starts a new one. */
	restart(launch: PiLaunch): Promise<void>;
	chooseFolder(): Promise<string | undefined>;
	openWindow(launch: PiLaunch | undefined): Promise<void>;
	openPath(path: string): Promise<void>;
	gitBranch(cwd: string): Promise<string | undefined>;
	setTitle(title: string): void;
	/** Menu commands (new session, open folder, toggle tool output, ...). */
	onMenu(listener: (command: MenuCommand) => void): () => void;
}

/** Commands the application menu sends to the focused window. */
export type MenuCommand =
	| "new-session"
	| "open-folder"
	| "toggle-tools-expanded"
	| "toggle-thinking"
	| "toggle-sidebar"
	| "compact"
	| "export-html"
	| "show-memory"
	| "show-tree"
	| "show-commands"
	| "show-themes"
	| "abort";

/** IPC channel names. */
export const IPC = {
	send: "pi:send",
	uiResponse: "pi:ui-response",
	record: "pi:record",
	status: "pi:status",
	launch: "pi:launch",
	homeDir: "app:home-dir",
	restart: "pi:restart",
	chooseFolder: "app:choose-folder",
	openWindow: "app:open-window",
	openPath: "app:open-path",
	gitBranch: "app:git-branch",
	setTitle: "app:set-title",
	menu: "app:menu",
} as const;
