// One `pi --mode rpc` child process: starts it, frames its JSONL output, and pairs commands with their responses.
import { type ChildProcess, spawn } from "node:child_process";
import type { RpcResponse } from "@earendil-works/pi-coding-agent";
import { attachJsonlLineReader, serializeJsonLine } from "@earendil-works/pi-coding-agent/modes/rpc/jsonl.ts";
import type { PiCommand, PiLaunch, PiRecord, PiStatus, PiUiInput } from "../shared/ipc.ts";
import type { PiCommandLine } from "./pi-command.ts";

/** Where a pi process reports what it writes and how it is doing. */
export interface PiProcessListener {
	onRecord(record: PiRecord): void;
	onStatus(status: PiStatus): void;
}

const STDERR_TAIL_CHARS = 8000;
const STOP_GRACE_MS = 2000;

/** A pi process in RPC mode; `start` may be called again after `stop`. */
export class PiProcess {
	private child: ChildProcess | undefined;
	private readonly pending = new Map<string, (response: RpcResponse) => void>();
	private nextId = 0;
	private stderr = "";
	private readonly listener: PiProcessListener;

	constructor(listener: PiProcessListener) {
		this.listener = listener;
	}

	/** Starts pi in `launch.cwd`, resuming `launch.sessionPath` when given. */
	start(launch: PiLaunch, command: PiCommandLine): void {
		const args = ["--mode", "rpc", ...(launch.sessionPath ? ["--session", launch.sessionPath] : [])];
		this.stderr = "";
		const child = spawn(command.file, args, { cwd: launch.cwd, env: command.env, stdio: ["pipe", "pipe", "pipe"] });
		this.child = child;
		this.listener.onStatus({ kind: "starting", cwd: launch.cwd });
		child.once("spawn", () => this.listener.onStatus({ kind: "running", cwd: launch.cwd }));
		child.stderr?.setEncoding("utf8");
		child.stderr?.on("data", (chunk: string) => {
			this.stderr = (this.stderr + chunk).slice(-STDERR_TAIL_CHARS);
		});
		attachJsonlLineReader(child.stdout!, (line) => this.handleLine(line));
		// A spawn failure (command not found) emits `error` and then `close`; `close` reports it once.
		child.once("error", (error) => {
			this.stderr += `\n${error.message}`;
		});
		child.once("close", (code, signal) => {
			if (this.child !== child) return;
			this.child = undefined;
			this.failPending(`pi exited (${signal ?? code})`);
			this.listener.onStatus({ kind: "exited", cwd: launch.cwd, code, signal, stderr: this.stderr });
		});
	}

	/** Sends one command; resolves with pi's response, or a failure response once pi has exited. */
	send(command: PiCommand): Promise<RpcResponse> {
		const child = this.child;
		if (!child?.stdin?.writable) {
			return Promise.resolve(failure(command.type, "pi is not running"));
		}
		const id = `desktop-${++this.nextId}`;
		return new Promise((resolve) => {
			this.pending.set(id, resolve);
			child.stdin!.write(serializeJsonLine({ ...command, id }));
		});
	}

	/** Answers an extension dialog, or sends surface input. */
	sendUiInput(input: PiUiInput): void {
		this.child?.stdin?.write(serializeJsonLine(input));
	}

	/** Ends the process: closes stdin, then SIGTERM, then SIGKILL after a grace period. */
	async stop(): Promise<void> {
		const child = this.child;
		if (!child) return;
		this.child = undefined;
		const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
		child.stdin?.end();
		child.kill("SIGTERM");
		const timer = setTimeout(() => child.kill("SIGKILL"), STOP_GRACE_MS);
		await exited;
		clearTimeout(timer);
		this.failPending("pi was stopped");
	}

	private handleLine(line: string): void {
		let record: PiRecord | RpcResponse;
		try {
			record = JSON.parse(line) as PiRecord | RpcResponse;
		} catch {
			// Not a protocol record; pi keeps stdout for JSONL, so this is a stray write worth seeing in the tail.
			this.stderr = `${this.stderr}\n${line}`.slice(-STDERR_TAIL_CHARS);
			return;
		}
		if (record.type === "response") {
			const resolve = record.id === undefined ? undefined : this.pending.get(record.id);
			if (resolve) {
				this.pending.delete(record.id!);
				resolve(record);
			}
			return;
		}
		this.listener.onRecord(record);
	}

	private failPending(reason: string): void {
		for (const resolve of this.pending.values()) resolve(failure("unknown", reason));
		this.pending.clear();
	}
}

function failure(command: string, error: string): RpcResponse {
	return { type: "response", command, success: false, error };
}
