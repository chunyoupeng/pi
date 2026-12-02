// The Electron main process: one window per pi process, the application menu, and the IPC the renderer calls.
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	app,
	BrowserWindow,
	dialog,
	type IpcMainEvent,
	type IpcMainInvokeEvent,
	ipcMain,
	Menu,
	type MenuItemConstructorOptions,
	nativeTheme,
	shell,
} from "electron";
import { IPC, type MenuCommand, type PiCommand, type PiLaunch, type PiUiInput } from "../shared/ipc.ts";
import { type PiCommandLine, resolvePiCommand } from "./pi-command.ts";
import { PiProcess } from "./pi-process.ts";

interface WindowState {
	window: BrowserWindow;
	pi: PiProcess;
	launch: PiLaunch;
}

/** What the app remembers between runs. */
interface SavedState {
	lastCwd?: string;
}

const distDir = dirname(fileURLToPath(import.meta.url));
const windows = new Map<number, WindowState>();
let piCommand: Promise<PiCommandLine> | undefined;

app.whenReady().then(() => {
	piCommand = resolvePiCommand();
	registerIpc();
	Menu.setApplicationMenu(buildMenu());
	openWindow({ cwd: readSavedState().lastCwd ?? homedir() });
	app.on("activate", () => {
		if (windows.size === 0) openWindow({ cwd: readSavedState().lastCwd ?? homedir() });
	});
});

app.on("window-all-closed", () => {
	if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
	for (const state of windows.values()) void state.pi.stop();
});

/** Opens a window and starts its pi process. */
function openWindow(launch: PiLaunch): void {
	const window = new BrowserWindow({
		width: 1280,
		height: 860,
		minWidth: 760,
		minHeight: 520,
		title: "pi",
		backgroundColor: nativeTheme.shouldUseDarkColors ? "#21201d" : "#faf9f5",
		titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
		...(process.platform === "darwin" ? { trafficLightPosition: { x: 16, y: 17 } } : {}),
		webPreferences: {
			preload: join(distDir, "preload.cjs"),
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
		},
	});
	const webContentsId = window.webContents.id;
	const pi = new PiProcess({
		onRecord: (record) => send(window, IPC.record, record),
		onStatus: (status) => send(window, IPC.status, status),
	});
	const state: WindowState = { window, pi, launch };
	windows.set(webContentsId, state);

	// Links in model output open in the browser; the window itself never navigates away from the app.
	window.webContents.setWindowOpenHandler(({ url }) => {
		if (/^https?:\/\//.test(url)) void shell.openExternal(url);
		return { action: "deny" };
	});
	window.webContents.on("will-navigate", (event, url) => {
		event.preventDefault();
		if (/^https?:\/\//.test(url)) void shell.openExternal(url);
	});
	window.on("closed", () => {
		windows.delete(webContentsId);
		void pi.stop();
	});

	void window.loadFile(join(distDir, "index.html"));
	void startPi(state, launch);
}

async function startPi(state: WindowState, launch: PiLaunch): Promise<void> {
	state.launch = launch;
	writeSavedState({ lastCwd: launch.cwd });
	state.pi.start(launch, await piCommand!);
}

function send(window: BrowserWindow, channel: string, payload: unknown): void {
	if (!window.isDestroyed()) window.webContents.send(channel, payload);
}

function stateOf(event: IpcMainInvokeEvent | IpcMainEvent): WindowState {
	const state = windows.get(event.sender.id);
	if (!state) throw new Error("No pi window for this renderer");
	return state;
}

function registerIpc(): void {
	ipcMain.handle(IPC.send, (event, command: PiCommand) => stateOf(event).pi.send(command));
	ipcMain.on(IPC.uiResponse, (event, input: PiUiInput) => stateOf(event).pi.sendUiInput(input));
	ipcMain.handle(IPC.launch, (event) => stateOf(event).launch);
	ipcMain.handle(IPC.homeDir, () => homedir());
	ipcMain.handle(IPC.restart, async (event, launch: PiLaunch) => {
		const state = stateOf(event);
		await state.pi.stop();
		await startPi(state, launch);
	});
	ipcMain.handle(IPC.chooseFolder, async (event) => {
		const result = await dialog.showOpenDialog(stateOf(event).window, {
			properties: ["openDirectory", "createDirectory"],
		});
		return result.canceled ? undefined : result.filePaths[0];
	});
	ipcMain.handle(IPC.openWindow, (event, launch: PiLaunch | undefined) => {
		openWindow(launch ?? { cwd: stateOf(event).launch.cwd });
	});
	ipcMain.handle(IPC.openPath, async (_event, path: string) => {
		await shell.openPath(path);
	});
	ipcMain.handle(IPC.gitBranch, (_event, cwd: string) => gitBranch(cwd));
	ipcMain.on(IPC.setTitle, (event, title: string) => stateOf(event).window.setTitle(title));
}

function gitBranch(cwd: string): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd, timeout: 3000 }, (error, stdout) => {
			resolve(error ? undefined : stdout.trim() || undefined);
		});
	});
}

function sendMenu(command: MenuCommand): void {
	const window = BrowserWindow.getFocusedWindow();
	if (window) send(window, IPC.menu, command);
}

function buildMenu(): Menu {
	const item = (label: string, command: MenuCommand, accelerator?: string): MenuItemConstructorOptions => ({
		label,
		accelerator,
		click: () => sendMenu(command),
	});
	const template: MenuItemConstructorOptions[] = [
		...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
		{
			label: "File",
			submenu: [
				{
					label: "New Window",
					accelerator: "CmdOrCtrl+Shift+N",
					click: () => openWindow({ cwd: readSavedState().lastCwd ?? homedir() }),
				},
				item("New Session", "new-session", "CmdOrCtrl+N"),
				item("Open Folder…", "open-folder", "CmdOrCtrl+O"),
				{ type: "separator" },
				item("Export Session as HTML", "export-html"),
				{ type: "separator" },
				{ role: "close" },
			],
		},
		{ role: "editMenu" },
		{
			label: "Session",
			submenu: [
				item("Command Palette", "show-commands", "CmdOrCtrl+K"),
				item("Theme…", "show-themes"),
				item("Session Tree", "show-tree", "CmdOrCtrl+Shift+T"),
				item("Memory", "show-memory", "CmdOrCtrl+Shift+M"),
				item("Compact Context", "compact"),
				{ type: "separator" },
				item("Stop", "abort", "CmdOrCtrl+."),
			],
		},
		{
			label: "View",
			submenu: [
				item("Expand Tool Output", "toggle-tools-expanded", "CmdOrCtrl+E"),
				item("Show Thinking", "toggle-thinking", "CmdOrCtrl+Shift+E"),
				item("Toggle Sidebar", "toggle-sidebar", "CmdOrCtrl+B"),
				{ type: "separator" },
				{ role: "resetZoom" },
				{ role: "zoomIn" },
				{ role: "zoomOut" },
				{ type: "separator" },
				{ role: "toggleDevTools" },
				{ role: "togglefullscreen" },
			],
		},
		{ role: "windowMenu" },
	];
	return Menu.buildFromTemplate(template);
}

function savedStatePath(): string {
	return join(app.getPath("userData"), "state.json");
}

function readSavedState(): SavedState {
	try {
		return JSON.parse(readFileSync(savedStatePath(), "utf8")) as SavedState;
	} catch {
		return {};
	}
}

function writeSavedState(state: SavedState): void {
	writeFileSync(savedStatePath(), JSON.stringify(state));
}
