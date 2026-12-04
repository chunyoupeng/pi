import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import { type AssistantMessage, getModel } from "@earendil-works/pi-ai/compat";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentSession } from "../src/core/agent-session.ts";
import type { AgentSessionRuntime } from "../src/core/agent-session-runtime.ts";
import { AuthStorage } from "../src/core/auth-storage.ts";
import { SessionManager } from "../src/core/session-manager.ts";
import { SettingsManager } from "../src/core/settings-manager.ts";
import { runRpcMode } from "../src/modes/rpc/rpc-mode.ts";
import { createInMemoryModelRegistry, getModelRuntime } from "./model-runtime-test-utils.ts";
import { createTestResourceLoader } from "./utilities.ts";

const rpcIo = vi.hoisted(() => ({
	outputLines: [] as string[],
	lineHandler: undefined as ((line: string) => void) | undefined,
}));

vi.mock("../src/core/output-guard.js", () => ({
	flushRawStdout: vi.fn(async () => {}),
	takeOverStdout: vi.fn(),
	waitForRawStdoutBackpressure: vi.fn(async () => {}),
	writeRawStdout: (line: string) => {
		rpcIo.outputLines.push(line);
	},
}));

vi.mock("../src/modes/interactive/theme/theme.js", () => ({ theme: {} }));

vi.mock("../src/modes/rpc/jsonl.js", () => ({
	attachJsonlLineReader: vi.fn((_stream: NodeJS.ReadableStream, onLine: (line: string) => void) => {
		rpcIo.lineHandler = onLine;
		return () => {};
	}),
	serializeJsonLine: (value: unknown) => `${JSON.stringify(value)}\n`,
}));

function assistantMessage(text: string): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: Date.now(),
	};
}

/** A stored session in `sessionDir`: a session file is written once it holds an assistant message. */
function storeSession(cwd: string, sessionDir: string, prompt: string, name?: string): string {
	const manager = SessionManager.create(cwd, sessionDir);
	manager.appendMessage({ role: "user", content: prompt, timestamp: Date.now() });
	manager.appendMessage(assistantMessage("ok"));
	if (name) manager.appendSessionInfo(name);
	return manager.getSessionFile()!;
}

function responseFor(id: string): Record<string, unknown> | undefined {
	return rpcIo.outputLines
		.flatMap((line) => line.split("\n"))
		.filter((line) => line.trim().length > 0)
		.map((line) => JSON.parse(line) as Record<string, unknown>)
		.find((record) => record.id === id && record.type === "response");
}

describe("RPC session commands", () => {
	let tempDir: string;
	let session: AgentSession | undefined;

	beforeEach(() => {
		tempDir = join(tmpdir(), `pi-rpc-sessions-${Date.now()}-${Math.random().toString(36).slice(2)}`);
		mkdirSync(tempDir, { recursive: true });
		rpcIo.outputLines = [];
		rpcIo.lineHandler = undefined;
	});

	afterEach(() => {
		session?.dispose();
		session = undefined;
		rmSync(tempDir, { recursive: true, force: true });
	});

	async function startRpc(cwd: string, sessionManager: SessionManager): Promise<(line: string) => void> {
		const model = getModel("anthropic", "claude-sonnet-4-6")!;
		const agent = new Agent({
			getApiKey: () => "test-key",
			initialState: { model, systemPrompt: "Test", tools: [] },
			// These tests never prompt.
			streamFn: () => {
				throw new Error("not called");
			},
		});
		const authStorage = AuthStorage.create(join(tempDir, "auth.json"));
		session = new AgentSession({
			agent,
			sessionManager,
			settingsManager: SettingsManager.create(tempDir, tempDir),
			cwd,
			modelRuntime: getModelRuntime(await createInMemoryModelRegistry(authStorage)),
			resourceLoader: createTestResourceLoader(),
		});
		const runtimeHost = { session, setRebindSession: vi.fn() } as unknown as AgentSessionRuntime;
		void runRpcMode(runtimeHost);
		await vi.waitFor(() => expect(rpcIo.lineHandler).toBeDefined());
		return rpcIo.lineHandler!;
	}

	it("lists the stored sessions of the working directory without their full text", async () => {
		const cwd = join(tempDir, "project");
		const sessionDir = join(tempDir, "sessions");
		mkdirSync(cwd, { recursive: true });
		const first = storeSession(cwd, sessionDir, "Refactor the auth module", "auth work");
		const second = storeSession(cwd, sessionDir, "Fix the flaky test");
		const send = await startRpc(cwd, SessionManager.create(cwd, sessionDir));

		send(JSON.stringify({ id: "l1", type: "list_sessions", scope: "cwd" }));

		await vi.waitFor(() => expect(responseFor("l1")).toBeDefined());
		const response = responseFor("l1") as { success: boolean; data: { sessions: Array<Record<string, unknown>> } };
		expect(response.success).toBe(true);
		const byPath = new Map(response.data.sessions.map((entry) => [entry.path, entry]));
		expect(byPath.get(first)).toMatchObject({ cwd, name: "auth work", firstMessage: "Refactor the auth module" });
		expect(byPath.get(second)).toMatchObject({ cwd, firstMessage: "Fix the flaky test" });
		for (const entry of response.data.sessions) {
			expect(entry.allMessagesText).toBeUndefined();
			expect(typeof entry.created).toBe("string");
			expect(Number.isNaN(Date.parse(entry.modified as string))).toBe(false);
		}
	});

	it("reports the session's working directory in get_state", async () => {
		const cwd = join(tempDir, "workspace");
		mkdirSync(cwd, { recursive: true });
		const send = await startRpc(cwd, SessionManager.create(cwd, join(tempDir, "sessions")));

		send(JSON.stringify({ id: "s1", type: "get_state" }));

		await vi.waitFor(() => expect(responseFor("s1")).toBeDefined());
		expect(responseFor("s1")).toMatchObject({ success: true, data: { cwd } });
	});

	it("navigates the session tree and returns a chosen user message for editing", async () => {
		const cwd = join(tempDir, "tree");
		mkdirSync(cwd, { recursive: true });
		const manager = SessionManager.inMemory(cwd);
		manager.appendMessage({ role: "user", content: "first", timestamp: 1 });
		const firstAnswer = manager.appendMessage(assistantMessage("one"));
		const second = manager.appendMessage({ role: "user", content: "second", timestamp: 2 });
		manager.appendMessage(assistantMessage("two"));
		const send = await startRpc(cwd, manager);

		send(JSON.stringify({ id: "n1", type: "navigate_tree", entryId: second }));
		await vi.waitFor(() => expect(responseFor("n1")).toBeDefined());
		expect(responseFor("n1")).toMatchObject({ success: true, data: { editorText: "second", cancelled: false } });
		expect(manager.getLeafId()).toBe(firstAnswer);
	});
});
