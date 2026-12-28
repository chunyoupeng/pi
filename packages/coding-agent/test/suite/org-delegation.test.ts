import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, getCurrentTools } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrgDelegation, type OrgWorkerSnapshot } from "../../src/extensions/org/delegation.ts";
import { TRUNCATION_NOTICE } from "../../src/extensions/team/model-spec.ts";
import { createHarness, getMessageText, type Harness } from "./harness.ts";

describe("Org peer delegation", () => {
	let harness: Harness;
	let delegation: OrgDelegation;
	let root: string;
	let reports: Array<{ owner: string; text: string; pending: boolean }>;
	let snapshots: OrgWorkerSnapshot[][];

	beforeEach(async () => {
		harness = await createHarness();
		root = join(harness.tempDir, "swarms");
		reports = [];
		snapshots = [];
		delegation = new OrgDelegation({
			storageRoot: root,
			enabledTools: ["read", "team", "swarm", "subagent"],
			maxWorkers: 2,
			onResult: (owner, text) => reports.push({ owner, text, pending: delegation.hasPending(owner) }),
			onChange: () => snapshots.push(delegation.snapshot()),
		});
	});

	afterEach(async () => {
		await delegation.dispose();
		harness.cleanup();
	});

	async function invoke(owner: string, params: Record<string, string | number | boolean>) {
		const [tool] = delegation.tools(owner);
		const ctx = harness.session.extensionRunner.createToolContext("test", undefined);
		return getMessageText(await tool.execute("test", params, undefined, undefined, ctx));
	}

	it("creates only on add, limits worker tools and routes private results only after the worker settles", async () => {
		expect(delegation.tools("A").map((tool) => tool.name)).toEqual(["swarm"]);
		expect(await invoke("A", { action: "status" })).toBe("[]");
		expect(existsSync(root)).toBe(false);
		harness.sessionManager.appendMessage({ role: "user", content: "private host history", timestamp: 1 });
		let tools: string[] = [];
		let request = "";
		harness.setResponses([
			({ messages }) => {
				tools = getCurrentTools(messages)
					.map((tool) => tool.name)
					.sort();
				request = messages.map(getMessageText).join("\n");
				return fauxAssistantMessage(fauxToolCall("read", { path: "private-path.txt" }), { stopReason: "toolUse" });
			},
			fauxAssistantMessage(fauxToolCall("board", { action: "post", message: "@coordinator private report" }), {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("private output"),
		]);
		await invoke("A", { action: "add", name: "audit", brief: "Check protocol" });
		await vi.waitFor(() => expect(reports).toHaveLength(1));
		expect(request).toContain("Check protocol");
		expect(request).not.toContain("private host history");
		expect(tools).toEqual(["board", "read"]);
		expect(reports[0]).toMatchObject({ owner: "A", text: expect.stringContaining("private report"), pending: false });
		expect(reports[0].text).not.toContain("private output");
		expect(await invoke("A", { action: "read" })).toContain("private report");
		expect(await invoke("B", { action: "read" })).not.toContain("private report");
		expect(snapshots.flat().some((worker) => worker.activity === "read")).toBe(true);
		expect(JSON.stringify(snapshots)).not.toMatch(/private|sessionFile|cwd|lastOutput|lastError/);
		expect(delegation.snapshot()).toMatchObject([
			{ owner: "A", name: "audit", brief: "Check protocol", state: "waiting", usage: { turns: 3 } },
		]);
	});

	it("reserves capacity before spawning, isolates equal worker names, and releases the slot on stop", async () => {
		harness.setResponses([
			fauxAssistantMessage("first"),
			fauxAssistantMessage("second"),
			fauxAssistantMessage("third"),
		]);
		const add = { action: "add", name: "audit", brief: "Check" };
		const first = invoke("A", add);
		const second = invoke("B", add);
		expect(delegation.hasPending()).toBe(true);
		expect(delegation.hasPending("C")).toBe(false);
		await expect(invoke("C", add)).rejects.toThrow(/limit/);
		await Promise.all([first, second]);
		await vi.waitFor(() => expect(reports).toHaveLength(2));
		expect(reports.map((report) => report.owner).sort()).toEqual(["A", "B"]);
		await expect(invoke("C", { action: "stop", name: "audit" })).rejects.toThrow(/Unknown/);
		await invoke("A", { action: "stop", name: "audit" });
		await invoke("C", add);
		await vi.waitFor(() => expect(reports).toHaveLength(3));
		expect(reports[2]).toMatchObject({ owner: "C", text: expect.stringContaining("third") });
		expect(delegation.snapshot().map((worker) => worker.state)).toEqual(["killed", "waiting", "waiting"]);
	});

	it("cancels pending starts on pause and prevents late tools from a dismissed member", async () => {
		const add = { action: "add", name: "audit", brief: "Check" };
		const creating = invoke("A", add);
		delegation.pause("A");
		await expect(creating).rejects.toThrow(/abort/i);
		expect(delegation.hasPending()).toBe(false);
		expect(harness.faux.state.callCount).toBe(0);
		await delegation.dispose("A");
		await expect(invoke("A", add)).rejects.toThrow(/no longer active/);
		harness.setResponses([fauxAssistantMessage("done")]);
		await invoke("B", add);
		await vi.waitFor(() => expect(reports).toHaveLength(1));
		expect(reports[0].owner).toBe("B");
	});

	it("aborts a live worker on pause and preserves user edits and worker history for follow-ups", async () => {
		const file = join(harness.tempDir, "draft.txt");
		writeFileSync(file, "user changes");
		let signal: AbortSignal | undefined;
		let request = "";
		harness.setResponses([
			async (_context, options) => {
				signal = options?.signal;
				await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
				return fauxAssistantMessage("cancelled");
			},
			({ messages }) => {
				request = messages.map(getMessageText).join("\n");
				return fauxAssistantMessage("follow-up done");
			},
		]);
		await invoke("A", { action: "add", name: "audit", brief: "First assignment" });
		await vi.waitFor(() => expect(signal).toBeDefined());
		expect(delegation.hasPending()).toBe(true);
		delegation.pause();
		expect(signal?.aborted).toBe(true);
		expect(delegation.hasPending()).toBe(false);
		await vi.waitFor(() => expect(delegation.snapshot()[0]?.lastStopReason).toBe("aborted"));
		await invoke("A", { action: "post", name: "audit", message: "New request" });
		await vi.waitFor(() => expect(reports).toHaveLength(1));
		expect(request).toContain("First assignment");
		expect(request).toContain("New request");
		expect(reports[0].text).toContain("follow-up done");
		await delegation.dispose();
		expect(delegation.snapshot()[0]?.state).toBe("stopped");
		expect(readFileSync(file, "utf8")).toBe("user changes");
	});

	it("resolves default and explicit worker models/thinkingLevels, switches models, and validates explicit specs", async () => {
		await delegation.dispose();
		harness.cleanup();
		harness = await createHarness({
			models: [
				{ id: "peer-base", name: "Peer Base", reasoning: true },
				{ id: "worker-default", name: "Worker Default", reasoning: true },
				{ id: "worker-alt", name: "Worker Alt", reasoning: true },
			],
		});
		root = join(harness.tempDir, "swarms");
		reports = [];
		snapshots = [];
		delegation = new OrgDelegation({
			storageRoot: root,
			enabledTools: ["read", "bash", "edit", "write", "grep", "find", "ls"],
			maxWorkers: 3,
			defaultModel: "faux/worker-default",
			defaultThinkingLevel: "medium",
			onResult: (owner, text) => reports.push({ owner, text, pending: delegation.hasPending(owner) }),
			onChange: () => snapshots.push(delegation.snapshot()),
		});
		expect(delegation.tools("A")[0].description).toMatch(/Waiting workers keep their slot/);
		expect(delegation.tools("A")[0].description).toMatch(/write large outputs to files on disk/);

		harness.setResponses([
			fauxAssistantMessage("default worker done"),
			fauxAssistantMessage("explicit worker done"),
			fauxAssistantMessage("switched worker done"),
		]);

		// Default model & thinkingLevel from DelegationOptions
		await invoke("A", { action: "add", name: "w1", brief: "Default task" });
		await vi.waitFor(() => expect(reports).toHaveLength(1));
		expect(delegation.snapshot()).toContainEqual(
			expect.objectContaining({
				owner: "A",
				name: "w1",
				model: "faux/worker-default",
				thinkingLevel: "medium",
			}),
		);

		// Explicit model with :thinkingLevel suffix
		await invoke("A", { action: "add", name: "w2", brief: "Alt task", model: "worker-alt:high" });
		await vi.waitFor(() => expect(reports).toHaveLength(2));
		expect(delegation.snapshot()).toContainEqual(
			expect.objectContaining({
				owner: "A",
				name: "w2",
				model: "faux/worker-alt",
				thinkingLevel: "high",
			}),
		);

		// Explicit nonexistent model throws and does not consume a slot
		await expect(
			invoke("A", { action: "add", name: "bad", brief: "Bad model", model: "missing-provider/no-such-model" }),
		).rejects.toThrow(/not found/i);

		// Switch model + thinkingLevel on waiting worker via action: "model"
		const switched = await invoke("A", {
			action: "model",
			name: "w1",
			model: "Worker Alt",
			thinkingLevel: "low",
		});
		expect(switched).toContain("faux/worker-alt");
		expect(switched).toContain("low");
		await vi.waitFor(() => expect(reports).toHaveLength(3));
		expect(delegation.snapshot()).toContainEqual(
			expect.objectContaining({
				owner: "A",
				name: "w1",
				model: "faux/worker-alt",
				thinkingLevel: "low",
			}),
		);

		// Invalid model on action: "model" throws clearly
		await expect(invoke("A", { action: "model", name: "w1", model: "bogus/model" })).rejects.toThrow(/not found/i);
	});

	it("falls back to host model when configured defaultModel is unavailable while preserving defaultThinkingLevel", async () => {
		await delegation.dispose();
		harness.cleanup();
		harness = await createHarness({
			models: [{ id: "faux-reasoning", reasoning: true }],
		});
		root = join(harness.tempDir, "swarms");
		reports = [];
		delegation = new OrgDelegation({
			storageRoot: root,
			enabledTools: ["read"],
			maxWorkers: 2,
			defaultModel: "antigravity-acp/gemini-helium",
			defaultThinkingLevel: "high",
			onResult: (owner, text) => reports.push({ owner, text, pending: delegation.hasPending(owner) }),
		});
		harness.setResponses([fauxAssistantMessage("fallback ok")]);
		await invoke("A", { action: "add", name: "audit", brief: "Check fallback" });
		await vi.waitFor(() => expect(reports).toHaveLength(1));
		expect(delegation.snapshot()[0]).toMatchObject({
			name: "audit",
			model: "faux/faux-reasoning",
			thinkingLevel: "high",
		});
	});

	it("enforces hard readOnly tool isolation per worker without restricting siblings, and forces readOnly at Team level", async () => {
		await delegation.dispose();
		delegation = new OrgDelegation({
			storageRoot: root,
			enabledTools: ["read", "bash", "edit", "write", "grep", "find", "ls"],
			maxWorkers: 3,
			onResult: (owner, text) => reports.push({ owner, text, pending: delegation.hasPending(owner) }),
		});
		const seenTools = new Map<string, string[]>();
		harness.setResponses([
			({ messages }) => {
				seenTools.set(
					"reader",
					getCurrentTools(messages)
						.map((t) => t.name)
						.sort(),
				);
				return fauxAssistantMessage("read done");
			},
			({ messages }) => {
				seenTools.set(
					"writer",
					getCurrentTools(messages)
						.map((t) => t.name)
						.sort(),
				);
				return fauxAssistantMessage("write done");
			},
		]);
		await invoke("A", { action: "add", name: "reader", brief: "Inspect", readOnly: true });
		await vi.waitFor(() => expect(reports).toHaveLength(1));
		await invoke("A", { action: "add", name: "writer", brief: "Modify" });
		await vi.waitFor(() => expect(reports).toHaveLength(2));
		expect(seenTools.get("reader")).toEqual(["board", "find", "grep", "ls", "read"]);
		expect(seenTools.get("writer")).toEqual(["bash", "board", "edit", "find", "grep", "ls", "read", "write"]);

		// Team-level readOnly forces all workers to read-only even if add passes readOnly: false
		await delegation.dispose();
		reports = [];
		delegation = new OrgDelegation({
			storageRoot: join(harness.tempDir, "swarms-ro"),
			enabledTools: ["read", "bash", "edit", "write", "grep"],
			maxWorkers: 2,
			readOnly: true,
			onResult: (owner, text) => reports.push({ owner, text, pending: delegation.hasPending(owner) }),
		});
		let forcedTools: string[] = [];
		harness.setResponses([
			({ messages }) => {
				forcedTools = getCurrentTools(messages)
					.map((t) => t.name)
					.sort();
				return fauxAssistantMessage("forced read-only");
			},
		]);
		await invoke("A", { action: "add", name: "worker", brief: "Check", readOnly: false });
		await vi.waitFor(() => expect(reports).toHaveLength(1));
		expect(forcedTools).toEqual(["board", "grep", "read"]);
	});

	it("appends explicit truncation notice when worker report or board read exceeds messageLimit", async () => {
		const huge = "A".repeat(17_500);
		harness.setResponses([
			fauxAssistantMessage(fauxToolCall("board", { action: "post", message: `@coordinator ${huge}` }), {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("posted"),
		]);
		await invoke("A", { action: "add", name: "audit", brief: "Long report" });
		await vi.waitFor(() => expect(reports).toHaveLength(1));
		expect(reports[0].text.length).toBeLessThanOrEqual(16_000);
		expect(reports[0].text.endsWith(TRUNCATION_NOTICE)).toBe(true);
		const boardText = await invoke("A", { action: "read" });
		expect(boardText.length).toBeLessThanOrEqual(16_000);
		expect(boardText.endsWith(TRUNCATION_NOTICE)).toBe(true);
	});
});
