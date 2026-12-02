// Exposes the window's pi process and the app's dialogs to the sandboxed renderer as `window.pi`.
import { contextBridge, type IpcRendererEvent, ipcRenderer } from "electron";
import { type DesktopApi, IPC } from "../shared/ipc.ts";

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
	const handler = (_event: IpcRendererEvent, payload: T) => listener(payload);
	ipcRenderer.on(channel, handler);
	return () => ipcRenderer.off(channel, handler);
}

const api: DesktopApi = {
	send: (command) => ipcRenderer.invoke(IPC.send, command),
	sendUiInput: (input) => ipcRenderer.send(IPC.uiResponse, input),
	onRecord: (listener) => subscribe(IPC.record, listener),
	onStatus: (listener) => subscribe(IPC.status, listener),
	launch: () => ipcRenderer.invoke(IPC.launch),
	homeDir: () => ipcRenderer.invoke(IPC.homeDir),
	restart: (launch) => ipcRenderer.invoke(IPC.restart, launch),
	chooseFolder: () => ipcRenderer.invoke(IPC.chooseFolder),
	openWindow: (launch) => ipcRenderer.invoke(IPC.openWindow, launch),
	openPath: (path) => ipcRenderer.invoke(IPC.openPath, path),
	gitBranch: (cwd) => ipcRenderer.invoke(IPC.gitBranch, cwd),
	setTitle: (title) => ipcRenderer.send(IPC.setTitle, title),
	onMenu: (listener) => subscribe(IPC.menu, listener),
};

contextBridge.exposeInMainWorld("pi", api);
