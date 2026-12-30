import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import {
	type AssistantMessage,
	createAssistantMessageEventStream,
	getCurrentSystemPrompt,
	getCurrentTools,
	type Model,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import type { TUI } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it } from "vitest";
import { emitSessionShutdownEvent } from "../../src/core/extensions/runner.ts";
import { KeybindingsManager } from "../../src/core/keybindings.ts";
import { ModelRegistry } from "../../src/core/model-registry.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { builtInExtensions } from "../../src/extensions/index.ts";
import { SwarmBoardView } from "../../src/extensions/swarm/board-view.ts";
import swarmExtension, { createSwarmExtension } from "../../src/extensions/swarm/index.ts";
import { type SwarmHostContext, SwarmManager } from "../../src/extensions/swarm/manager.ts";
import {
	renderBoardToolCall,
	renderBoardToolResult,
	renderSwarmFooterStatus,
	renderSwarmNotificationMessage,
	renderThemedSwarmStatus,
} from "../../src/extensions/swarm/render.ts";
import {
	COORDINATOR_NAME,
	createEmptyUsage,
	expandPoolSpecs,
	expandSpawnSpecs,
	formatSwarmStatus,
	formatWorkerInspect,
	parseMentions,
	type SwarmBoardPost,
	type SwarmLinkEntry,
	type SwarmSnapshot,
	type SwarmWorkerIdleInfo,
	USER_AUTHOR,
	validateWorkerName,
} from "../../src/extensions/swarm/types.ts";
import {
	createPiSwarmWorker,
	type SwarmWorkerFactory,
	type SwarmWorkerFactoryInput,
	type SwarmWorkerHandle,
} from "../../src/extensions/swarm/worker.ts";
import { defaultSwarmWorkspaceOps } from "../../src/extensions/swarm/workspace.ts";
import { initTheme, theme } from "../../src/modes/interactive/theme/theme.ts";
import {
	createHarness,
	createTestUiContext,
	getAssistantTexts,
	getMessageText,
	type Harness,
	type HarnessOptions,
} from "./harness.ts";

interface FakeWorkerController {
	readonly input: SwarmWorkerFactoryInput;
	readonly delivered: Array<{ text: string; steer: boolean }>;
	running: boolean;
	aborted: boolean;
	disposed: boolean;
	currentModel: string;
	currentThinkingLevel: ThinkingLevel;
	finish: (override?: string | Partial<SwarmWorkerIdleInfo>) => void;
}

function createFakeWorkerFactory(): {
	factory: SwarmWorkerFactory;
	workers: Map<string, FakeWorkerController[]>;
} {
	const workers = new Map<string, FakeWorkerController[]>();

	const factory: SwarmWorkerFactory = (input) => {
		const sessionFile = input.existingSessionFile ?? join(input.sessionsDir, `${input.name}.jsonl`);
		mkdirSync(input.sessionsDir, { recursive: true });
		if (!existsSync(sessionFile)) {
			writeFileSync(sessionFile, `${JSON.stringify({ type: "session", id: input.name })}\n`, "utf-8");
		}

		const ctrl: FakeWorkerController = {
			input,
			delivered: [],
			running: false,
			aborted: false,
			disposed: false,
			currentModel: `${input.model.provider}/${input.model.id}`,
			currentThinkingLevel: input.thinkingLevel,
			finish: (override?: string | Partial<SwarmWorkerIdleInfo>) => {
				if (!ctrl.running) return;
				ctrl.running = false;
				input.onActivityChange(undefined);
				const maxTurns = input.maxTurnsPerWakeup ?? 25;
				const info: SwarmWorkerIdleInfo =
					typeof override === "string"
						? { reason: "error", turnsUsed: 1, maxTurns, error: override }
						: {
								reason: override?.reason ?? (override?.error ? "error" : "idle"),
								turnsUsed: override?.turnsUsed ?? 1,
								maxTurns: override?.maxTurns ?? maxTurns,
								lastOutput: override?.lastOutput,
								error: override?.error,
							};
				input.onIdle(info);
			},
		};
		const list = workers.get(input.name) ?? [];
		list.push(ctrl);
		workers.set(input.name, list);

		const handle: SwarmWorkerHandle = {
			name: input.name,
			sessionFile,
			isRunning: () => ctrl.running,
			deliver: async (text, opts) => {
				ctrl.delivered.push({ text, steer: opts?.steer === true });
				ctrl.running = true;
				input.onActivityChange("working");
			},
			setModel: (model, thinkingLevel) => {
				ctrl.currentModel = `${model.provider}/${model.id}`;
				if (thinkingLevel !== undefined) {
					ctrl.currentThinkingLevel = thinkingLevel;
				}
			},
			abort: () => {
				ctrl.aborted = true;
				ctrl.running = false;
			},
			dispose: () => {
				ctrl.disposed = true;
				ctrl.running = false;
			},
			getTranscript: () =>
				ctrl.delivered.map((d, i) => ({
					timestamp: 1000 + i,
					kind: "prompt" as const,
					summary: d.text.slice(0, 80),
				})),
			getUsage: () => createEmptyUsage(),
			getCurrentActivity: () => (ctrl.running ? "working" : undefined),
		};

		return handle;
	};

	return { factory, workers };
}

function makeTempDir(prefix: string): string {
	return mkdtempSync(join(tmpdir(), prefix));
}

describe("swarm types: name validation, sharding, and mention parsing", () => {
	it("validates worker roster names and rejects reserved or malformed names", () => {
		expect(validateWorkerName("parser")).toBeUndefined();
		expect(validateWorkerName("api-tests_1")).toBeUndefined();
		expect(validateWorkerName("a".repeat(24))).toBeUndefined();

		expect(validateWorkerName("")).toBeDefined();
		expect(validateWorkerName("Parser")).toBeDefined();
		expect(validateWorkerName("-leading")).toBeDefined();
		expect(validateWorkerName("a".repeat(25))).toBeDefined();
		expect(validateWorkerName("all")).toBeDefined();
		expect(validateWorkerName("coordinator")).toBeDefined();
		expect(validateWorkerName("coordinator-1")).toBeDefined();
		expect(validateWorkerName("user")).toBeDefined();
	});

	it("expands homogeneous copies (n) and sharded tasks", () => {
		expect(expandSpawnSpecs({ name: "worker", brief: "Audit module", n: 2 })).toEqual([
			{ name: "worker-1", brief: "Audit module" },
			{ name: "worker-2", brief: "Audit module" },
		]);

		const sharded = expandSpawnSpecs({
			name: "fix",
			brief: "Fix lint errors",
			tasks: ["packages/ai", "packages/tui"],
		});
		expect(sharded.map((s) => s.name)).toEqual(["fix-1", "fix-2"]);
		expect(sharded[0]!.brief).toContain("packages/ai");
		expect(sharded[1]!.brief).toContain("packages/tui");

		expect(() => expandSpawnSpecs({ name: "x", brief: "b", n: 2, tasks: ["a"] })).toThrow(/mutually exclusive/);

		const pool = expandPoolSpecs({
			name: "img",
			brief: "Layerize image",
			tasks: ["01.jpg", "02.jpg", "03.jpg", "04.jpg", "05.jpg"],
			concurrency: 2,
		});
		expect(pool.slotNames).toEqual(["img-1", "img-2"]);
		expect(pool.tasks).toHaveLength(5);
		expect(pool.tasks[0]).toEqual({ index: 1, task: "01.jpg" });
	});

	it("parses @mentions while ignoring code blocks, inline code, emails, and self-mentions", () => {
		const active = new Set(["coordinator", "parser", "verifier"]);
		const body = [
			"Contact dev@parser.io or check `@verifier` in inline code.",
			"```ts",
			"// @verifier inside fenced code block",
			"```",
			"Hey @parser and @coordinator, please review.",
		].join("\n");
		expect(parseMentions(body, active, "parser").sort()).toEqual(["coordinator"]);

		// @all expands to all active members except the author
		expect(parseMentions("@all status check", active, "coordinator").sort()).toEqual(["parser", "verifier"]);
	});
});

describe("SwarmManager orchestration, ACLs, concurrency, and revival", () => {
	const tempDirs: string[] = [];
	const harnesses: Harness[] = [];

	afterEach(async () => {
		while (harnesses.length > 0) {
			harnesses.pop()!.cleanup();
		}
		while (tempDirs.length > 0) {
			const dir = tempDirs.pop()!;
			if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
		}
	});

	async function createTestHost(): Promise<{ host: SwarmHostContext; storageRoot: string; harness: Harness }> {
		const harness = await createHarness({
			models: [
				{ id: "model-a", name: "Model Alpha", reasoning: false },
				{ id: "model-b", name: "Model Beta", reasoning: true },
				{ id: "model-c", name: "Model Gamma", reasoning: true },
			],
		});
		harnesses.push(harness);
		const storageRoot = makeTempDir("pi-swarm-store-");
		tempDirs.push(storageRoot);
		const host: SwarmHostContext = {
			cwd: harness.tempDir,
			model: harness.getModel("model-a"),
			thinkingLevel: "off",
			modelRegistry: new ModelRegistry(harness.session.modelRuntime),
		};
		return { host, storageRoot, harness };
	}

	it("routes @mentions between workers and coordinator, respects concurrency limit, and enforces ACLs", async () => {
		const { host, storageRoot } = await createTestHost();
		const { factory, workers } = createFakeWorkerFactory();
		const coordNotifs: SwarmBoardPost[][] = [];
		const persistedLinks: SwarmLinkEntry[] = [];

		const manager = new SwarmManager({
			storageRoot,
			workerFactory: factory,
			maxConcurrentTurns: 2,
			debounceMs: 0,
			onCoordinatorNotify: (posts) => coordNotifs.push(posts),
			onPersistLink: (link) => persistedLinks.push(link),
		});

		await manager.setTitle(COORDINATOR_NAME, "Auth Refactor", host);

		// Spawn 3 workers with maxConcurrentTurns=2: first 2 run immediately, 3rd queues until a slot frees.
		await manager.addWorkers(
			COORDINATOR_NAME,
			{ name: "eng", brief: "Implement module", tasks: ["mod-1", "mod-2", "mod-3"] },
			host,
		);

		expect(manager.getSnapshot()?.counts.working).toBe(2);
		expect(manager.getSnapshot()?.counts.waiting).toBe(1);
		expect(workers.get("eng-1")![0]!.running).toBe(true);
		expect(workers.get("eng-2")![0]!.running).toBe(true);
		expect(workers.get("eng-3")![0]!.running).toBe(false);

		// eng-1 posts to @eng-2 and @coordinator, then finishes -> eng-3 automatically takes the freed slot!
		manager.postMessage("eng-1", "@coordinator @eng-2 mod-1 is ready");
		await new Promise((r) => setTimeout(r, 10));
		expect(coordNotifs).toHaveLength(1);
		expect(coordNotifs[0]!.some((p) => p.body.includes("mod-1 is ready"))).toBe(true);
		// eng-2 received the follow-up while already running
		expect(workers.get("eng-2")![0]!.delivered).toHaveLength(2);

		workers.get("eng-1")![0]!.finish();
		// Allow queued microtask/promise for eng-3 to start
		await new Promise((r) => setTimeout(r, 10));
		expect(workers.get("eng-3")![0]!.running).toBe(true);
		expect(manager.getSnapshot()?.counts.working).toBe(2);

		// Finish remaining workers so all return to zero-token waiting state
		workers.get("eng-2")![0]!.finish();
		workers.get("eng-3")![0]!.finish();
		expect(manager.getSnapshot()?.counts.waiting).toBe(3);

		// Worker adds a helper: worker can switch model & kill its own helper, but NOT siblings or title.
		await manager.addWorkers("eng-1", { name: "helper", brief: "Run micro-benchmark" }, host);
		workers.get("helper")![0]!.finish();

		await expect(manager.setTitle("eng-1", "Hijack", host)).rejects.toThrow(/Only the coordinator/);
		await expect(manager.killWorker("eng-1", { name: "eng-2" }, host)).rejects.toThrow(/only kill helpers it added/);

		// Switch model on waiting helper -> updates model and wakes helper
		const switched = await manager.switchModel(
			"eng-1",
			{ name: "helper", model: "Model Beta", reason: "faster" },
			host,
		);
		expect(switched.model).toContain("model-b");
		expect(workers.get("helper")![0]!.currentModel).toContain("model-b");
		expect(workers.get("helper")![0]!.running).toBe(true);

		// Cannot switch model while worker is working
		await expect(manager.switchModel("eng-1", { name: "helper", model: "model-a" }, host)).rejects.toThrow(
			/is working/,
		);

		// Killing eng-1 (by coordinator) does NOT kill eng-1's helper
		await manager.killWorker(COORDINATOR_NAME, { name: "eng-1" }, host);
		expect(manager.getSnapshot()?.members.find((m) => m.name === "eng-1")?.state).toBe("killed");
		expect(manager.getSnapshot()?.members.find((m) => m.name === "helper")?.state).toBe("working");

		// Worker eng-1 can no longer kill helper (and coordinator can kill helper)
		workers.get("helper")![0]!.finish();
		await manager.killWorker(COORDINATOR_NAME, { name: "helper" }, host);
		expect(manager.getSnapshot()?.members.find((m) => m.name === "helper")?.state).toBe("killed");
		expect(persistedLinks.length).toBeGreaterThan(0);

		await manager.dispose();
	});

	it("marks workers stopped across restart and lazily revives them on @mention", async () => {
		const { host, storageRoot } = await createTestHost();
		const { factory: factory1, workers: workers1 } = createFakeWorkerFactory();
		let lastLink: SwarmLinkEntry | undefined;

		const manager1 = new SwarmManager({
			storageRoot,
			workerFactory: factory1,
			debounceMs: 0,
			onPersistLink: (link) => {
				lastLink = link;
			},
		});

		await manager1.addWorkers(COORDINATOR_NAME, { name: "scout", brief: "Map the codebase" }, host);
		const originalSessionFile = manager1.getSnapshot()!.members.find((m) => m.name === "scout")!.sessionFile;
		workers1.get("scout")![0]!.finish();
		await manager1.dispose();

		// New manager instance simulates Pi restart + /resume
		const { factory: factory2, workers: workers2 } = createFakeWorkerFactory();
		const manager2 = new SwarmManager({
			storageRoot,
			workerFactory: factory2,
			debounceMs: 0,
		});
		expect(manager2.restoreFromLink(lastLink!, host)).toBe(true);
		expect(manager2.getSnapshot()?.members.find((m) => m.name === "scout")?.state).toBe("stopped");
		expect(workers2.size).toBe(0); // Not eagerly loaded

		// Mentioning @scout revives it using the persisted session file and delivers the new message
		manager2.postMessage(COORDINATOR_NAME, "@scout Also check packages/tui", { immediate: true });
		await new Promise((r) => setTimeout(r, 10));
		expect(workers2.get("scout")).toHaveLength(1);
		expect(workers2.get("scout")![0]!.input.existingSessionFile).toBe(originalSessionFile);
		expect(workers2.get("scout")![0]!.running).toBe(true);
		expect(workers2.get("scout")![0]!.delivered[0]!.text).toContain("Also check packages/tui");

		await manager2.dispose();
	});

	it("configures per-worker thinkingLevel on add and model switch, supports :level suffix, and clamps to model capabilities", async () => {
		const { host, storageRoot } = await createTestHost();
		const { factory, workers } = createFakeWorkerFactory();
		const coordThinkingSwitches: ThinkingLevel[] = [];

		const manager = new SwarmManager({
			storageRoot,
			workerFactory: factory,
			debounceMs: 0,
			onCoordinatorThinkingLevelSwitch: (level) => coordThinkingSwitches.push(level),
		});

		// Explicit thinkingLevel on a reasoning model
		await manager.addWorkers(
			COORDINATOR_NAME,
			{ name: "thinker", brief: "Analyze design", model: "model-b", thinkingLevel: "high" },
			host,
		);
		expect(workers.get("thinker")![0]!.input.thinkingLevel).toBe("high");
		expect(manager.getSnapshot()?.members.find((m) => m.name === "thinker")?.thinkingLevel).toBe("high");
		expect(formatSwarmStatus(manager.getSnapshot()!)).toContain("thinking: high");
		workers.get("thinker")![0]!.finish();

		// :level suffix in model spec, and explicit thinkingLevel takes precedence over suffix
		await manager.addWorkers(COORDINATOR_NAME, { name: "suffix", brief: "Quick check", model: "model-b:low" }, host);
		expect(workers.get("suffix")![0]!.input.thinkingLevel).toBe("low");
		workers.get("suffix")![0]!.finish();

		await manager.addWorkers(
			COORDINATOR_NAME,
			{ name: "override", brief: "Deep check", model: "model-b:low", thinkingLevel: "medium" },
			host,
		);
		expect(workers.get("override")![0]!.input.thinkingLevel).toBe("medium");
		workers.get("override")![0]!.finish();

		// Clamps to 'off' on non-reasoning model (model-a)
		await manager.addWorkers(
			COORDINATOR_NAME,
			{ name: "plain", brief: "Fast scan", model: "model-a", thinkingLevel: "high" },
			host,
		);
		expect(workers.get("plain")![0]!.input.thinkingLevel).toBe("off");
		workers.get("plain")![0]!.finish();

		// Switch thinkingLevel only (omitting model) keeps current model and updates thinkingLevel
		const levelOnly = await manager.switchModel(
			COORDINATOR_NAME,
			{ name: "thinker", thinkingLevel: "low", reason: "lighter pass" },
			host,
		);
		expect(levelOnly.model).toContain("model-b");
		expect(levelOnly.thinkingLevel).toBe("low");
		expect(workers.get("thinker")![0]!.currentThinkingLevel).toBe("low");
		workers.get("thinker")![0]!.finish();

		// Switching to a non-reasoning model clamps thinkingLevel down to 'off'
		const clampedSwitch = await manager.switchModel(COORDINATOR_NAME, { name: "thinker", model: "model-a" }, host);
		expect(clampedSwitch.model).toContain("model-a");
		expect(clampedSwitch.thinkingLevel).toBe("off");
		expect(workers.get("thinker")![0]!.currentThinkingLevel).toBe("off");
		workers.get("thinker")![0]!.finish();

		// Switching coordinator model + thinkingLevel triggers coordinator callback
		const coordSwitch = await manager.switchModel(
			COORDINATOR_NAME,
			{ name: COORDINATOR_NAME, model: "model-c", thinkingLevel: "high" },
			host,
		);
		expect(coordSwitch.model).toContain("model-c");
		expect(coordSwitch.thinkingLevel).toBe("high");
		expect(coordThinkingSwitches).toEqual(["high"]);

		// Rejects when neither model nor thinkingLevel is supplied
		await expect(manager.switchModel(COORDINATOR_NAME, { name: "thinker" }, host)).rejects.toThrow(
			/At least one of 'model' or 'thinkingLevel'/,
		);

		await manager.dispose();
	});

	it("auto-notifies coordinator on max_turns and silent idle, exposes stopReason in status and inspect", async () => {
		const { host, storageRoot } = await createTestHost();
		const { factory, workers } = createFakeWorkerFactory();
		const coordNotifs: SwarmBoardPost[][] = [];

		const manager = new SwarmManager({
			storageRoot,
			workerFactory: factory,
			debounceMs: 0,
			onCoordinatorNotify: (posts) => coordNotifs.push(posts),
		});

		await manager.addWorkers(COORDINATOR_NAME, { name: "painter", brief: "Paint 3 images", maxTurns: 10 }, host);
		expect(workers.get("painter")![0]!.input.maxTurnsPerWakeup).toBe(10);

		// Worker hits max_turns without posting -> coordinator is notified with reason, turn budget, and lastOutput.
		workers.get("painter")![0]!.finish({
			reason: "max_turns",
			turnsUsed: 10,
			maxTurns: 10,
			lastOutput: "Finished image 01, generated sam.npz for 02",
		});

		expect(coordNotifs).toHaveLength(1);
		expect(coordNotifs[0]!.some((p) => p.body.includes("turn limit (10/10)"))).toBe(true);
		expect(coordNotifs[0]!.some((p) => p.body.includes("Finished image 01"))).toBe(true);

		const statusText = formatSwarmStatus(manager.getSnapshot()!);
		expect(statusText).toContain("waiting:max_turns");
		expect(statusText).toContain("Finished image 01");

		const inspected = manager.inspectWorker("painter", 10);
		expect(inspected.member.lastStopReason).toBe("max_turns");
		expect(inspected.member.lastWakeupTurns).toBe(10);
		expect(formatWorkerInspect(inspected.member, inspected.transcript)).toContain("stop_reason: max_turns");

		// Wake worker again and let it go idle silently without posting -> coordinator is notified!
		manager.postMessage(COORDINATOR_NAME, "@painter continue image 02", { immediate: true });
		await new Promise((r) => setTimeout(r, 10));
		workers.get("painter")![0]!.finish({
			reason: "idle",
			turnsUsed: 4,
			maxTurns: 10,
			lastOutput: "All done silently",
		});
		expect(coordNotifs).toHaveLength(2);
		expect(coordNotifs[1]!.some((p) => p.body.includes("without posting to the board"))).toBe(true);
		expect(coordNotifs[1]!.some((p) => p.body.includes("All done silently"))).toBe(true);

		// Wake worker again; if it posts before going idle, no redundant silent-idle alarm is emitted.
		manager.postMessage(COORDINATOR_NAME, "@painter verify output", { immediate: true });
		await new Promise((r) => setTimeout(r, 10));
		manager.postMessage("painter", "@coordinator Verified all outputs.");
		const notifCountAfterPost = coordNotifs.length;
		workers.get("painter")![0]!.finish({ reason: "idle", turnsUsed: 2, maxTurns: 10 });
		expect(coordNotifs).toHaveLength(notifCountAfterPost);

		await manager.dispose();
	});

	it("runs bounded task pools (tasks + concurrency), pulls next task on idle, pauses on max_turns, and supports batch board post", async () => {
		const { host, storageRoot } = await createTestHost();
		const { factory, workers } = createFakeWorkerFactory();
		const coordNotifs: SwarmBoardPost[][] = [];

		const manager = new SwarmManager({
			storageRoot,
			workerFactory: factory,
			debounceMs: 0,
			onCoordinatorNotify: (posts) => coordNotifs.push(posts),
		});

		const addRes = await manager.addWorkers(
			COORDINATOR_NAME,
			{
				name: "img",
				brief: "Process assigned image",
				tasks: ["01.jpg", "02.jpg", "03.jpg", "04.jpg"],
				concurrency: 2,
			},
			host,
		);

		expect(addRes.added).toEqual(["img-1", "img-2"]);
		expect(addRes.queuedCount).toBe(2);
		expect(addRes.snapshot.taskPools).toHaveLength(1);
		expect(workers.get("img-1")![0]!.delivered[0]!.text).toContain("01.jpg");
		expect(workers.get("img-2")![0]!.delivered[0]!.text).toContain("02.jpg");

		// img-1 finishes 01.jpg cleanly -> automatically pulls 03.jpg without waking coordinator.
		workers.get("img-1")![0]!.finish({ reason: "idle", turnsUsed: 6 });
		await new Promise((r) => setTimeout(r, 10));
		expect(coordNotifs).toHaveLength(0);
		expect(workers.get("img-1")![0]!.running).toBe(true);
		expect(workers.get("img-1")![0]!.delivered[1]!.text).toContain("03.jpg");
		expect(manager.getSnapshot()!.taskPools[0]!.completed).toHaveLength(1);
		expect(manager.getSnapshot()!.taskPools[0]!.pending).toHaveLength(1);

		// img-2 hits max_turns on 02.jpg -> stays paused on 02.jpg and wakes coordinator!
		workers
			.get("img-2")![0]!
			.finish({ reason: "max_turns", turnsUsed: 25, maxTurns: 25, lastOutput: "Halfway on 02" });
		expect(coordNotifs).toHaveLength(1);
		expect(coordNotifs[0]!.some((p) => p.body.includes("task #2/4"))).toBe(true);
		expect(manager.getSnapshot()!.taskPools[0]!.inFlight["img-2"]?.task).toBe("02.jpg");

		// Coordinator uses batch board post to resume img-2 and nudge img-1 in one call.
		const batch = manager.postBatchMessages(COORDINATOR_NAME, [
			{ to: "img-2", message: "continue 02.jpg" },
			{ to: "@img-1", message: "keep default layer names" },
		]);
		expect(batch.posts).toHaveLength(2);
		expect(batch.woken.sort()).toEqual(["img-1", "img-2"]);
		await new Promise((r) => setTimeout(r, 10));
		expect(workers.get("img-2")![0]!.running).toBe(true);

		// img-2 finishes 02.jpg -> pulls final queued task 04.jpg
		workers.get("img-2")![0]!.finish({ reason: "idle", turnsUsed: 3 });
		await new Promise((r) => setTimeout(r, 10));
		expect(workers.get("img-2")![0]!.delivered.at(-1)!.text).toContain("04.jpg");

		// Both finish -> pool completion automatically wakes coordinator!
		workers.get("img-1")![0]!.finish({ reason: "idle", turnsUsed: 5 });
		workers.get("img-2")![0]!.finish({ reason: "idle", turnsUsed: 4 });
		expect(coordNotifs).toHaveLength(2);
		expect(coordNotifs[1]!.some((p) => p.body.includes("Task pool 'img' completed: 4/4 done"))).toBe(true);
		expect(formatSwarmStatus(manager.getSnapshot()!)).toContain("4/4 done");

		await manager.dispose();
	});

	it("serializes concurrent title + addWorkers calls into a single swarm without overwriting manifest", async () => {
		const { host, storageRoot } = await createTestHost();
		const { factory, workers } = createFakeWorkerFactory();
		let resolveGitRootCalls = 0;

		const manager = new SwarmManager({
			storageRoot,
			workerFactory: factory,
			debounceMs: 0,
			workspaceOps: {
				...defaultSwarmWorkspaceOps,
				resolveGitRoot: async (cwd) => {
					resolveGitRootCalls++;
					await new Promise((r) => setTimeout(r, 15));
					return cwd;
				},
				provision: async (input) => {
					await new Promise((r) => setTimeout(r, 5));
					return { cwd: input.baseCwd };
				},
			},
		});

		const [titleSnap, r1, r2, r3] = await Promise.all([
			manager.setTitle(COORDINATOR_NAME, "Alipay Model Viz", host),
			manager.addWorkers(COORDINATOR_NAME, { name: "researcher", brief: "Extract schema" }, host),
			manager.addWorkers(COORDINATOR_NAME, { name: "designer", brief: "Build HTML" }, host),
			manager.addWorkers(COORDINATOR_NAME, { name: "verifier", brief: "Verify HTML" }, host),
		]);

		expect(resolveGitRootCalls).toBe(1);
		expect(readdirSync(storageRoot)).toHaveLength(1);
		expect(r1.snapshot.id).toBe(titleSnap.id);
		expect(r2.snapshot.id).toBe(titleSnap.id);
		expect(r3.snapshot.id).toBe(titleSnap.id);

		const snap = manager.getSnapshot()!;
		expect(snap.title).toBe("Alipay Model Viz");
		expect(snap.members.map((m) => m.name).sort()).toEqual(["coordinator", "designer", "researcher", "verifier"]);

		// Finish initial brief turns so workers wait, then verify @researcher mention still resolves and wakes it.
		workers.get("researcher")![0]!.finish();
		workers.get("designer")![0]!.finish();
		workers.get("verifier")![0]!.finish();

		const kickoff = manager.postMessage(COORDINATOR_NAME, "@researcher kickoff now");
		expect(kickoff.post.mentions).toEqual(["researcher"]);
		expect(kickoff.woken).toEqual(["researcher"]);
		await new Promise((r) => setTimeout(r, 10));
		expect(workers.get("researcher")![0]!.running).toBe(true);

		await manager.dispose();
	});

	it("rejects concurrent duplicate worker names without provisioning twice", async () => {
		const { host, storageRoot } = await createTestHost();
		const { factory } = createFakeWorkerFactory();
		let provisionCalls = 0;

		const manager = new SwarmManager({
			storageRoot,
			workerFactory: factory,
			debounceMs: 0,
			workspaceOps: {
				...defaultSwarmWorkspaceOps,
				resolveGitRoot: async (cwd) => cwd,
				provision: async (input) => {
					provisionCalls++;
					await new Promise((r) => setTimeout(r, 10));
					return { cwd: input.baseCwd };
				},
			},
		});

		const results = await Promise.allSettled([
			manager.addWorkers(COORDINATOR_NAME, { name: "dup", brief: "first" }, host),
			manager.addWorkers(COORDINATOR_NAME, { name: "dup", brief: "second" }, host),
		]);

		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		const rejected = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
		expect(rejected?.reason?.message).toMatch(/already exists/);
		expect(provisionCalls).toBe(1);
		expect(readdirSync(storageRoot)).toHaveLength(1);

		await manager.dispose();
	});
});

describe("defaultSwarmWorkspaceOps git isolation", () => {
	const tempDirs: string[] = [];

	afterEach(() => {
		while (tempDirs.length > 0) {
			const dir = tempDirs.pop()!;
			if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
		}
	});

	function initGitRepo(): string {
		const repoDir = makeTempDir("pi-swarm-git-");
		tempDirs.push(repoDir);
		execFileSync("git", ["init"], { cwd: repoDir, stdio: "ignore" });
		execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir, stdio: "ignore" });
		execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoDir, stdio: "ignore" });
		writeFileSync(join(repoDir, "README.md"), "hello\n", "utf-8");
		execFileSync("git", ["add", "README.md"], { cwd: repoDir, stdio: "ignore" });
		execFileSync("git", ["commit", "-m", "initial"], { cwd: repoDir, stdio: "ignore" });
		return repoDir;
	}

	it("provisions isolated git worktree (share), guards unlanded commits, and cleans up after merge", async () => {
		const repoDir = initGitRepo();
		const swarmDir = makeTempDir("pi-swarm-dir-");
		tempDirs.push(swarmDir);

		const provisioned = await defaultSwarmWorkspaceOps.provision({
			mode: "share",
			baseCwd: repoDir,
			swarmDir,
			swarmId: "sw-test",
			memberName: "parser",
		});

		expect(provisioned.gitBranch).toBe("swarm/sw-test/parser");
		expect(existsSync(join(provisioned.cwd, "README.md"))).toBe(true);
		// Initially clean: no unlanded work
		expect(await defaultSwarmWorkspaceOps.checkUnlandedWork({ mode: "share", ...provisioned })).toBeUndefined();

		// Uncommitted edit blocks kill
		writeFileSync(join(provisioned.cwd, "parser.ts"), "export const x = 1;\n", "utf-8");
		const dirtyReason = await defaultSwarmWorkspaceOps.checkUnlandedWork({ mode: "share", ...provisioned });
		expect(dirtyReason).toContain("uncommitted change");

		// Committing on branch still blocks kill until merged into host HEAD
		execFileSync("git", ["add", "parser.ts"], { cwd: provisioned.cwd, stdio: "ignore" });
		execFileSync("git", ["commit", "-m", "add parser"], { cwd: provisioned.cwd, stdio: "ignore" });
		const unmergedReason = await defaultSwarmWorkspaceOps.checkUnlandedWork({ mode: "share", ...provisioned });
		expect(unmergedReason).toContain("unmerged commit");

		// Merge branch into host repo -> now clean to kill and clean up!
		execFileSync("git", ["merge", "--ff-only", provisioned.gitBranch!], { cwd: repoDir, stdio: "ignore" });
		expect(existsSync(join(repoDir, "parser.ts"))).toBe(true);
		expect(await defaultSwarmWorkspaceOps.checkUnlandedWork({ mode: "share", ...provisioned })).toBeUndefined();

		await defaultSwarmWorkspaceOps.cleanup({ mode: "share", ...provisioned });
		expect(existsSync(provisioned.workspacePath!)).toBe(false);
	});

	it("provisions and cleans up an isolated local git clone (branch)", async () => {
		const repoDir = initGitRepo();
		const swarmDir = makeTempDir("pi-swarm-clone-");
		tempDirs.push(swarmDir);

		const provisioned = await defaultSwarmWorkspaceOps.provision({
			mode: "branch",
			baseCwd: repoDir,
			swarmDir,
			swarmId: "sw-clone",
			memberName: "exp",
		});

		expect(existsSync(join(provisioned.cwd, ".git"))).toBe(true);
		await defaultSwarmWorkspaceOps.cleanup({ mode: "branch", ...provisioned });
		expect(existsSync(provisioned.workspacePath!)).toBe(false);
	});

	it("symlinks requested untracked dependency paths into worktrees and warns when common deps are unlinked", async () => {
		const repoDir = initGitRepo();
		writeFileSync(join(repoDir, ".gitignore"), ".venv/\n", "utf-8");
		execFileSync("git", ["add", ".gitignore"], { cwd: repoDir, stdio: "ignore" });
		execFileSync("git", ["commit", "-m", "ignore venv"], { cwd: repoDir, stdio: "ignore" });
		mkdirSync(join(repoDir, ".venv"), { recursive: true });
		writeFileSync(join(repoDir, ".venv", "marker.txt"), "host-venv\n", "utf-8");

		const swarmDir = makeTempDir("pi-swarm-symlink-");
		tempDirs.push(swarmDir);

		// Without symlinkPaths: warns that .venv exists in host repo
		const unlinked = await defaultSwarmWorkspaceOps.provision({
			mode: "share",
			baseCwd: repoDir,
			swarmDir,
			swarmId: "sw-sym",
			memberName: "w1",
		});
		expect(unlinked.warnings?.some((w) => w.includes(".venv"))).toBe(true);
		await defaultSwarmWorkspaceOps.cleanup({ mode: "share", ...unlinked });

		// With symlinkPaths: .venv is symlinked, checkUnlandedWork stays clean, and cleanup preserves host .venv!
		const linked = await defaultSwarmWorkspaceOps.provision({
			mode: "share",
			baseCwd: repoDir,
			swarmDir,
			swarmId: "sw-sym",
			memberName: "w2",
			symlinkPaths: [".venv"],
		});
		expect(linked.symlinked).toEqual([".venv"]);
		expect(readFileSync(join(linked.cwd, ".venv", "marker.txt"), "utf-8")).toBe("host-venv\n");
		expect(
			await defaultSwarmWorkspaceOps.checkUnlandedWork({
				mode: "share",
				...linked,
				symlinkPaths: linked.symlinked,
			}),
		).toBeUndefined();

		await defaultSwarmWorkspaceOps.cleanup({ mode: "share", ...linked, symlinkPaths: linked.symlinked });
		expect(existsSync(join(repoDir, ".venv", "marker.txt"))).toBe(true);
	});
});

describe("swarm built-in extension integration (faux provider + TUI board)", () => {
	const harnesses: Harness[] = [];
	const tempDirs: string[] = [];

	afterEach(async () => {
		while (harnesses.length > 0) {
			const h = harnesses.pop()!;
			await emitSessionShutdownEvent(h.session.extensionRunner, { type: "session_shutdown", reason: "quit" });
			h.cleanup();
		}
		while (tempDirs.length > 0) {
			const dir = tempDirs.pop()!;
			if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
		}
	});

	async function setup(
		options: HarnessOptions = {},
		extOpts?: Parameters<typeof createSwarmExtension>[0],
	): Promise<{ harness: Harness; storageRoot: string }> {
		const storageRoot = makeTempDir("pi-swarm-int-");
		tempDirs.push(storageRoot);
		const factory = createSwarmExtension({ storageRoot, debounceMs: 10, ...extOpts });
		const harness = await createHarness({
			...options,
			extensionFactories: [factory, ...(options.extensionFactories ?? [])],
		});
		harnesses.push(harness);
		return { harness, storageRoot };
	}

	function waitForSettledCount(harness: Harness, targetCount: number, timeoutMs = 6_000): Promise<void> {
		return new Promise((resolve, reject) => {
			const check = () => {
				if (harness.eventsOfType("agent_settled").length >= targetCount && !harness.session.isStreaming) {
					cleanup();
					resolve();
				}
			};
			const timer = setTimeout(() => {
				cleanup();
				reject(
					new Error(
						`Timed out waiting for ${targetCount} settled runs (got ${harness.eventsOfType("agent_settled").length})`,
					),
				);
			}, timeoutMs);
			const unsub = harness.session.subscribe(() => check());
			const cleanup = () => {
				clearTimeout(timer);
				unsub();
			};
			check();
		});
	}

	it("is registered in builtInExtensions as replaceable", () => {
		expect(builtInExtensions).toContainEqual({
			name: "swarm",
			factory: swarmExtension,
			replaceable: true,
			builtin: true,
		});
	});

	it("runs a real in-process AgentSession worker that posts to the board and wakes the idle coordinator", async () => {
		const { harness } = await setup();

		// Route responses by inspecting whether the prompt is from the coordinator or the @builder worker!
		let coordinatorStep = 0;
		let workerStep = 0;
		const router = async (context: TranscriptContext) => {
			const text = context.messages.map(getMessageText).join("\n");
			const isBuilder = getCurrentSystemPrompt(context.messages).includes('You are swarm worker "@builder"');
			if (isBuilder) {
				await waitForSettledCount(harness, 1);
				workerStep++;
				if (workerStep === 1) {
					return fauxAssistantMessage(
						[
							fauxToolCall("write", { path: "hello.txt", content: "from swarm worker\n" }),
							fauxToolCall("board", { action: "post", message: "@coordinator Wrote hello.txt and verified." }),
						],
						{ stopReason: "toolUse" },
					);
				}
				return fauxAssistantMessage("Posted update to board; standing by.");
			}

			coordinatorStep++;
			if (coordinatorStep === 1) {
				return fauxAssistantMessage(
					fauxToolCall("swarm", {
						action: "add",
						name: "builder",
						brief: "Create hello.txt and post to @coordinator when done.",
					}),
					{ stopReason: "toolUse" },
				);
			}
			if (coordinatorStep === 2) {
				return fauxAssistantMessage("Spawned @builder, waiting for its board update.");
			}
			expect(text).toContain("Wrote hello.txt and verified.");
			return fauxAssistantMessage("Coordinator received @builder completion.");
		};

		harness.setResponses([router, router, router, router, router]);

		await harness.session.prompt("Delegate hello.txt creation to a swarm worker");
		await waitForSettledCount(harness, 2);

		expect(existsSync(join(harness.tempDir, "hello.txt"))).toBe(true);
		expect(readFileSync(join(harness.tempDir, "hello.txt"), "utf-8")).toBe("from swarm worker\n");
		expect(getAssistantTexts(harness).filter(Boolean)).toEqual([
			"Spawned @builder, waiting for its board update.",
			"Coordinator received @builder completion.",
		]);
	});

	it.each([0, 1])("batches unread posts before the next request after board.read(limit=%i)", async (limit) => {
		const { factory, workers } = createFakeWorkerFactory();
		const { harness } = await setup({}, { workerFactory: factory, debounceMs: 0 });
		let request: string[] = [];
		harness.setResponses([
			fauxAssistantMessage(fauxToolCall("swarm", { action: "add", name: "builder", brief: "Build" }), {
				stopReason: "toolUse",
			}),
			async () => {
				const board = workers.get("builder")![0]!.input.swarmTools.find((tool) => tool.name === "board")!;
				for (const message of ["first result", "second result", "latest result"]) {
					await board.execute(message, { action: "post", message: `@coordinator ${message}` });
				}
				await board.execute("worker-read", { action: "read" });
				return fauxAssistantMessage(fauxToolCall("board", { action: "read", limit }), { stopReason: "toolUse" });
			},
			(context) => {
				request = context.messages.map(getMessageText);
				return fauxAssistantMessage("All results processed.");
			},
		]);

		await harness.session.prompt("Coordinate a build");
		const notifications = request.filter((text) => text.startsWith("[Swarm board update:"));
		expect(notifications).toHaveLength(limit);
		if (limit === 1) {
			expect(notifications[0]).toContain("first result");
			expect(notifications[0]).toContain("second result");
			expect(notifications[0]).not.toContain("latest result");
		}
		expect(request.join("\n").match(/latest result/g)).toHaveLength(1);
		expect(harness.faux.state.callCount).toBe(3);
	});

	it("continues once for worker updates received during the coordinator's final response", async () => {
		const { factory, workers } = createFakeWorkerFactory();
		const { harness } = await setup({}, { workerFactory: factory, debounceMs: 60_000 });
		let request: string[] = [];
		harness.setResponses([
			fauxAssistantMessage(fauxToolCall("swarm", { action: "add", name: "builder", brief: "Build" }), {
				stopReason: "toolUse",
			}),
			async () => {
				const board = workers.get("builder")![0]!.input.swarmTools.find((tool) => tool.name === "board")!;
				await board.execute("first", { action: "post", message: "@coordinator Build finished." });
				await board.execute("second", { action: "post", message: "@coordinator Tests passed." });
				return fauxAssistantMessage("Waiting for results.");
			},
			(context) => {
				request = context.messages.map(getMessageText);
				return fauxAssistantMessage("Verified.");
			},
		]);

		await harness.session.prompt("Coordinate a build");
		const updates = request.filter((text) => text.startsWith("[Swarm board update:"));
		expect(updates).toHaveLength(1);
		expect(updates[0]).toContain("Build finished.");
		expect(updates[0]).toContain("Tests passed.");
		expect(harness.faux.state.callCount).toBe(3);
	});

	it("live-steers the coordinator mid-turn via message_steer when the active provider supports live steering", async () => {
		const { factory, workers } = createFakeWorkerFactory();
		const steered: string[] = [];
		const releaseTurn2 = Promise.withResolvers<void>();
		const liveSteerArrived = Promise.withResolvers<void>();
		let liveSteerable = false;
		const { harness } = await setup(
			{
				extensionFactories: [
					(pi) => {
						pi.on("message_steer", (event) => {
							if (!liveSteerable) return;
							if (!event.message) return { live: true };
							steered.push(
								typeof event.message.content === "string"
									? event.message.content
									: event.message.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
							);
							liveSteerArrived.resolve();
							return { live: true };
						});
					},
				],
			},
			{ workerFactory: factory, debounceMs: 5 },
		);

		let turn3Text = "";
		harness.setResponses([
			fauxAssistantMessage(fauxToolCall("swarm", { action: "add", name: "builder", brief: "Build" }), {
				stopReason: "toolUse",
			}),
			async () => {
				liveSteerable = true;
				const board = workers.get("builder")![0]!.input.swarmTools.find((tool) => tool.name === "board")!;
				await board.execute("urgent", { action: "post", message: "@coordinator Urgent build failure!" });
				await releaseTurn2.promise;
				liveSteerable = false;
				return fauxAssistantMessage("Yielded on swarm steer.");
			},
			(context) => {
				turn3Text = context.messages.map(getMessageText).join("\n");
				return fauxAssistantMessage("Handled urgent swarm update.");
			},
		]);

		const promptPromise = harness.session.prompt("Coordinate a build");
		await liveSteerArrived.promise;
		expect(steered).toHaveLength(1);
		expect(steered[0]).toContain("[Swarm board update:");
		expect(steered[0]).toContain("Urgent build failure!");
		releaseTurn2.resolve();
		await promptPromise;

		expect(turn3Text).toContain("Urgent build failure!");
		expect(getAssistantTexts(harness)).toContain("Handled urgent swarm update.");
	});

	it("forks coordinator conversation history into a worker when fork='coordinator' is requested", async () => {
		const { harness } = await setup();
		let forkedWorkerSawPriorContext = false;
		let workerStep = 0;

		const router = (context: TranscriptContext) => {
			const text = context.messages.map(getMessageText).join("\n");
			if (getCurrentSystemPrompt(context.messages).includes('You are swarm worker "@analyst"')) {
				workerStep++;
				if (text.includes("SECRET_DESIGN_TOKEN_42")) {
					forkedWorkerSawPriorContext = true;
				}
				if (workerStep === 1) {
					return fauxAssistantMessage(
						fauxToolCall("board", { action: "post", message: "@coordinator Confirmed forked history." }),
						{ stopReason: "toolUse" },
					);
				}
				return fauxAssistantMessage("Standing by.");
			}
			if (text.includes("Confirmed forked history.")) {
				return fauxAssistantMessage("Forked worker reported back.");
			}
			if (text.includes("Spawned @analyst")) {
				return fauxAssistantMessage("Waiting on @analyst.");
			}
			if (text.includes("Fork analyst now")) {
				return fauxAssistantMessage(
					fauxToolCall("swarm", {
						action: "add",
						name: "analyst",
						fork: "coordinator",
						brief: "Check prior context and report to @coordinator.",
					}),
					{ stopReason: "toolUse" },
				);
			}
			return fauxAssistantMessage("Noted SECRET_DESIGN_TOKEN_42.");
		};

		harness.setResponses([router, router, router, router, router, router]);
		await harness.session.prompt("Remember SECRET_DESIGN_TOKEN_42 for the team");
		await harness.session.prompt("Fork analyst now");
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(
				() => reject(new Error("Timed out waiting for coordinator to receive forked worker report")),
				5_000,
			);
			const check = () => {
				if (getAssistantTexts(harness).includes("Forked worker reported back.") && !harness.session.isStreaming) {
					clearTimeout(timer);
					unsub();
					resolve();
				}
			};
			const unsub = harness.session.subscribe(() => check());
			check();
		});

		expect(forkedWorkerSawPriorContext).toBe(true);
		expect(getAssistantTexts(harness)).toContain("Forked worker reported back.");
	});

	it("wakes coordinator automatically when a real worker hits maxTurns and allows inspecting its transcript", async () => {
		const { harness } = await setup();
		let sawMaxTurnsNotice = false;
		let sawInspectResult = false;
		let coordinatorStep = 0;

		const router = async (context: TranscriptContext) => {
			const text = context.messages.map(getMessageText).join("\n");
			if (getCurrentSystemPrompt(context.messages).includes('You are swarm worker "@runner"')) {
				await waitForSettledCount(harness, 1);
				// Return a toolCall so turn 1 finishes with finishTurn -> max_turns!
				return fauxAssistantMessage([fauxToolCall("write", { path: "partial.txt", content: "step-1\n" })], {
					stopReason: "toolUse",
				});
			}

			coordinatorStep++;
			if (coordinatorStep === 1) {
				return fauxAssistantMessage(
					fauxToolCall("swarm", {
						action: "add",
						name: "runner",
						maxTurns: 1,
						brief: "Run multi-step pipeline.",
					}),
					{ stopReason: "toolUse" },
				);
			}
			if (coordinatorStep === 2) {
				return fauxAssistantMessage("Spawned @runner.");
			}
			if (coordinatorStep === 3) {
				if (text.includes("hit the per-wakeup turn limit (1/1)")) {
					sawMaxTurnsNotice = true;
				}
				return fauxAssistantMessage(
					fauxToolCall("swarm", {
						action: "inspect",
						name: "runner",
						limit: 10,
					}),
					{ stopReason: "toolUse" },
				);
			}
			if (text.includes("stop_reason: max_turns") && text.includes("write: partial.txt")) {
				sawInspectResult = true;
			}
			return fauxAssistantMessage("Inspected @runner after max_turns.");
		};

		harness.setResponses([router, router, router, router, router, router]);
		await harness.session.prompt("Start runner worker with maxTurns=1");
		await waitForSettledCount(harness, 2);

		expect(sawMaxTurnsNotice).toBe(true);
		expect(sawInspectResult).toBe(true);
		expect(getAssistantTexts(harness)).toContain("Inspected @runner after max_turns.");
	});

	it("supports /swarm commands, renders board view with configurable keybindings, and renders themed status", async () => {
		initTheme("dark", false);
		const notifications: Array<{ text: string; level?: string }> = [];
		const { factory, workers } = createFakeWorkerFactory();
		const { harness } = await setup({}, { workerFactory: factory });

		await harness.session.bindExtensions({
			uiContext: createTestUiContext({
				notify: (text, level) => notifications.push({ text, level }),
			}),
		});

		harness.setResponses([
			fauxAssistantMessage(
				fauxToolCall("swarm", {
					action: "add",
					name: "reviewer",
					brief: "Audit auth code",
				}),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Reviewer started."),
		]);
		await harness.session.prompt("Add a reviewer worker");
		expect(workers.get("reviewer")![0]!.running).toBe(true);
		expect(
			notifications.some((n) => /^Swarm web board: http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}\/$/.test(n.text)),
		).toBe(true);

		notifications.length = 0;
		await harness.session.prompt("/swarm web");
		expect(
			notifications.some((n) => /^Swarm web board: http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}\/$/.test(n.text)),
		).toBe(true);

		await harness.session.prompt("/swarm title Security Audit");
		expect(notifications.some((n) => n.text.includes('Swarm title set to "Security Audit"'))).toBe(true);

		await harness.session.prompt("/swarm status");
		expect(notifications.some((n) => n.text.replace(/\x1b\[[0-9;]*m/g, "").includes("Swarm: Security Audit"))).toBe(
			true,
		);

		await harness.session.prompt("/swarm stop");
		expect(workers.get("reviewer")![0]!.aborted).toBe(true);

		// Render SwarmBoardView directly and verify configurable keybinding actions
		const storageRoot = makeTempDir("pi-swarm-view-");
		tempDirs.push(storageRoot);
		const viewManager = new SwarmManager({ storageRoot, workerFactory: factory, debounceMs: 0 });
		const host: SwarmHostContext = {
			cwd: harness.tempDir,
			model: harness.getModel(),
			thinkingLevel: "off",
			modelRegistry: new ModelRegistry(harness.session.modelRuntime),
		};
		await viewManager.setTitle(COORDINATOR_NAME, "Board UI Test", host);
		await viewManager.addWorkers(COORDINATOR_NAME, { name: "parser", brief: "Build parser" }, host);
		viewManager.postMessage(USER_AUTHOR, "@parser check edge cases");

		let closed = false;
		const fakeTui = {
			terminal: { rows: 24, columns: 100 },
			requestRender: () => {},
			onTerminalFocusChange: () => () => {},
			getTerminalFocused: () => true,
			getShowHardwareCursor: () => false,
		} as unknown as TUI;
		const keybindings = new KeybindingsManager({
			"app.swarm.close": "ctrl+q",
			"app.swarm.switchPane": "tab",
		});

		const view = new SwarmBoardView({
			tui: fakeTui,
			theme,
			keybindings,
			manager: viewManager,
			onDone: () => {
				closed = true;
			},
		});

		const wideLines = view.render(100);
		const wideJoined = wideLines.join("\n").replace(/\x1b\[[0-9;]*m/g, "");
		expect(wideJoined).toContain("Board UI Test");
		expect(wideJoined).toContain("@parser");
		expect(wideJoined).toContain("[Board]");
		expect(wideJoined).toContain("check edge cases");

		// Long post folds by default and expands on click
		const longBody = Array.from({ length: 12 }, (_, idx) => `- Step ${idx + 1}: detail line`).join("\n");
		viewManager.postMessage(USER_AUTHOR, `@parser\n${longBody}`);
		const foldedRender = view
			.render(100)
			.join("\n")
			.replace(/\x1b\[[0-9;]*m/g, "");
		expect(foldedRender).toContain("more lines");

		// Wheel over right pane is captured (prevents background scroll leak)
		const wheelResult = view.handleMouse({
			type: "wheel",
			button: "none",
			x: 60,
			y: 6,
			screenX: 60,
			screenY: 6,
			width: 100,
			height: 24,
			shift: false,
			alt: false,
			ctrl: false,
			wheelDelta: -3,
		});
		expect(wheelResult?.handled).toBe(true);

		// Clicking [Inspector] tab switches to Inspector mode
		const tabClick = view.handleMouse({
			type: "click",
			button: "left",
			x: 39,
			y: 1,
			screenX: 39,
			screenY: 1,
			width: 100,
			height: 24,
			shift: false,
			alt: false,
			ctrl: false,
			clickCount: 1,
		});
		expect(tabClick?.handled).toBe(true);
		const inspectorViaClick = view
			.render(100)
			.join("\n")
			.replace(/\x1b\[[0-9;]*m/g, "");
		expect(inspectorViaClick).toContain("[Inspector");

		// Switch pane with Tab and toggle back/forth with Ctrl+O
		view.handleInput("\t");
		view.handleInput("\x0f"); // ctrl+o (app.tools.expand)
		const backToBoard = view
			.render(100)
			.join("\n")
			.replace(/\x1b\[[0-9;]*m/g, "");
		expect(backToBoard).toContain("[Board]");

		// Narrow layout renders cleanly
		expect(view.render(60).length).toBeGreaterThan(0);

		// Custom close binding (ctrl+q) closes view
		view.handleInput("\x11");
		expect(closed).toBe(true);
		view.dispose();

		// Render helpers produce themed output
		const snap: SwarmSnapshot = viewManager.getSnapshot()!;
		expect(renderSwarmFooterStatus(snap, theme)).toContain("swarm:");
		expect(renderThemedSwarmStatus(snap, theme)).toContain("Board UI Test");
		const notifBox = renderSwarmNotificationMessage(
			{
				role: "custom",
				customType: "swarm-board-notification",
				content: "raw content",
				display: true,
				timestamp: Date.now(),
				details: {
					swarmId: snap.id,
					title: snap.title,
					posts: [...viewManager.getPosts()],
				},
			},
			{ expanded: true, outputPad: 1, keyText: () => "", keyHint: () => "" },
			theme,
		);
		expect(notifBox).toBeDefined();

		await viewManager.dispose();
	});

	it("exposes a single merged board tool supporting post and read actions", async () => {
		initTheme("dark", false);
		const { harness } = await setup();

		const toolNames = harness.session.getActiveToolNames();
		expect(toolNames).toContain("board");
		expect(toolNames).not.toContain("board_post");
		expect(toolNames).not.toContain("board_read");

		let readResultSeen = false;
		const router = (context: { messages: unknown[] }) => {
			const text = context.messages.map(getMessageText).join("\n");
			if (text.includes("kickoff note")) {
				readResultSeen = true;
				return fauxAssistantMessage("Read back board post.");
			}
			if (text.includes("Posted #1 to swarm board")) {
				return fauxAssistantMessage(fauxToolCall("board", { action: "read", since_seq: 0, limit: 10 }), {
					stopReason: "toolUse",
				});
			}
			return fauxAssistantMessage(fauxToolCall("board", { action: "post", message: "kickoff note" }), {
				stopReason: "toolUse",
			});
		};

		harness.setResponses([router, router, router]);
		await harness.session.prompt("Post and read on the board");

		expect(readResultSeen).toBe(true);
		expect(getAssistantTexts(harness)).toContain("Read back board post.");

		// Verify unified render helpers for both post and read actions
		const strip = (lines: readonly string[]) => lines.join("").replace(/\x1b\[[0-9;]*m/g, "");
		expect(strip(renderBoardToolCall({ action: "post", message: "hello" }, theme).render(100))).toContain(
			'board post "hello"',
		);
		expect(strip(renderBoardToolCall({ action: "read", since_seq: 2, limit: 10 }, theme).render(100))).toContain(
			"board read (since=#2, limit=10)",
		);
		expect(
			strip(
				renderBoardToolResult(
					{
						content: [{ type: "text", text: "Posted #1" }],
						details: {
							action: "post",
							post: {
								seq: 1,
								timestamp: Date.now(),
								author: "coordinator",
								mentions: [],
								body: "hi",
								kind: "post",
							},
						},
					},
					{ expanded: false },
					theme,
				).render(100),
			),
		).toContain("Posted #1");
		expect(
			strip(
				renderBoardToolResult(
					{
						content: [{ type: "text", text: "#1 hi" }],
						details: {
							action: "read",
							posts: [
								{
									seq: 1,
									timestamp: Date.now(),
									author: "coordinator",
									mentions: [],
									body: "hi",
									kind: "post",
								},
							],
							totalPosts: 1,
						},
					},
					{ expanded: false },
					theme,
				).render(100),
			),
		).toContain("1 of 1 board post");
	});
});

describe("createPiSwarmWorker sessions", () => {
	const tempDirs: string[] = [];
	const harnesses: Harness[] = [];

	afterEach(async () => {
		for (const h of harnesses.splice(0)) {
			await h.cleanup();
		}
		for (const dir of tempDirs.splice(0)) {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	async function createWorkerSetup(
		overrides: {
			models?: HarnessOptions["models"];
			retryPolicy?: SwarmWorkerFactoryInput["retryPolicy"];
			settings?: SwarmWorkerFactoryInput["settings"];
			maxTurnsPerWakeup?: number;
			swarmTools?: SwarmWorkerFactoryInput["swarmTools"];
			onActivityChange?: (activity: string | undefined) => void;
		} = {},
	) {
		const harness = await createHarness({ models: overrides.models });
		harnesses.push(harness);
		const sessionsDir = makeTempDir("pi-swarm-worker-");
		tempDirs.push(sessionsDir);

		const activities: Array<string | undefined> = [];
		let resolveIdle: ((info: SwarmWorkerIdleInfo) => void) | undefined;
		const nextIdle = (): Promise<SwarmWorkerIdleInfo> =>
			new Promise((resolve) => {
				resolveIdle = resolve;
			});

		const input: SwarmWorkerFactoryInput = {
			name: "astra-1",
			addedBy: COORDINATOR_NAME,
			cwd: harness.tempDir,
			workspace: "inherit",
			brief: "Test retry behavior",
			model: harness.faux.getModel(),
			thinkingLevel: "off",
			modelRegistry: new ModelRegistry(harness.session.modelRuntime),
			sessionsDir,
			settings: overrides.settings,
			swarmTools: overrides.swarmTools ?? [],
			maxTurnsPerWakeup: overrides.maxTurnsPerWakeup ?? 5,
			retryPolicy: overrides.retryPolicy ?? {
				enabled: true,
				maxRetries: 3,
				baseDelayMs: 0,
				maxAgentDelayMs: 1000,
			},
			onActivityChange: (activity) => {
				activities.push(activity);
				overrides.onActivityChange?.(activity);
			},
			onUsageChange: () => {},
			onIdle: (info) => {
				resolveIdle?.(info);
			},
		};

		return { harness, worker: createPiSwarmWorker(input), sessionsDir, activities, nextIdle, input };
	}

	it("restores the child history without inheriting its previous role or permissions", async () => {
		const { harness, worker, input, nextIdle } = await createWorkerSetup();
		harness.setResponses([fauxAssistantMessage("Workspace report")]);
		const first = nextIdle();
		await worker.deliver("Inspect the workspace");
		await first;
		worker.dispose();

		const fork = createPiSwarmWorker({
			...input,
			name: "reviewer",
			forkSource: { sessionFile: worker.sessionFile },
			codingTools: ["read", "team"],
		});
		let request: TranscriptContext | undefined;
		harness.setResponses([
			(context) => {
				request = context;
				return fauxAssistantMessage("Reviewed");
			},
		]);
		const second = nextIdle();
		await fork.deliver("Review");
		expect((await second).reason).toBe("idle");
		fork.dispose();
		expect(fork.sessionFile).not.toBe(worker.sessionFile);
		expect(request?.messages.map(getMessageText)).toContain("Workspace report");
		expect(request?.messages.filter((message) => message.role === "system")).toHaveLength(1);
		const prompt = getCurrentSystemPrompt(request!.messages);
		expect(prompt).toContain('You are swarm worker "@reviewer"');
		expect(prompt).not.toContain("@astra-1");
		expect(prompt).not.toContain("Use `swarm`");
		expect(getCurrentTools(request!.messages).map((tool) => tool.name)).toEqual(["read"]);
		expect(harness.session.messages).toHaveLength(0);
	});

	it("resumes the same session file, switching models without changing the host", async () => {
		const { harness, worker, input, nextIdle } = await createWorkerSetup({
			models: [{ id: "first" }, { id: "second", reasoning: true }],
		});
		harness.setResponses([fauxAssistantMessage("Previous finding")]);
		const first = nextIdle();
		await worker.deliver("Start");
		await first;
		worker.dispose();

		const resumed = createPiSwarmWorker({
			...input,
			existingSessionFile: worker.sessionFile,
			initialUsage: worker.getUsage(),
		});
		await resumed.setModel(harness.getModel("second")!, "high");
		let seen: string[] = [];
		harness.setResponses([
			(context, options, _state, model) => {
				seen = context.messages.map(getMessageText);
				return fauxAssistantMessage(`${model.id}:${options?.reasoning}`);
			},
		]);
		const next = nextIdle();
		await resumed.deliver("Finish");
		expect((await next).lastOutput).toBe("second:high");
		expect(seen).toContain("Previous finding");
		expect(resumed.sessionFile).toBe(worker.sessionFile);
		expect(resumed.getUsage().turns).toBe(2);
		expect(harness.session.model?.id).toBe("first");
		resumed.dispose();
	});

	it("stops during prompt preflight before a tool can make changes", async () => {
		const { harness, worker, nextIdle } = await createWorkerSetup();
		harness.setResponses([
			fauxAssistantMessage(fauxToolCall("write", { path: "cancelled.txt", content: "late" }), {
				stopReason: "toolUse",
			}),
		]);
		const first = nextIdle();
		await worker.deliver("Create the file");
		worker.abort();
		expect((await first).reason).toBe("aborted");
		expect(existsSync(join(harness.tempDir, "cancelled.txt"))).toBe(false);
		worker.dispose();
	});

	it("compacts on overflow, refunds the failed turn and persists the recovered session", async () => {
		const { harness, worker, sessionsDir, activities, nextIdle } = await createWorkerSetup({
			settings: { compaction: { enabled: true, reserveTokens: 0, keepRecentTokens: 1 } },
		});
		harness.setResponses([
			fauxAssistantMessage("First report"),
			fauxAssistantMessage("", { stopReason: "error", errorMessage: "prompt is too long" }),
			fauxAssistantMessage("Summary of the prior report"),
			fauxAssistantMessage("Summary of this turn"),
			fauxAssistantMessage("Recovered after compaction"),
		]);
		const first = nextIdle();
		await worker.deliver("Report on this task");
		await first;
		const second = nextIdle();
		await worker.deliver("Continue the task");
		expect(await second).toMatchObject({
			reason: "idle",
			error: undefined,
			turnsUsed: 1,
			lastOutput: "Recovered after compaction",
		});
		expect(activities).toContain("compacting...");
		expect(worker.getUsage().turns).toBe(3);
		const restored = SessionManager.open(worker.sessionFile!, sessionsDir, harness.tempDir);
		expect(restored.getEntries().filter((entry) => entry.type === "compaction")).toHaveLength(1);
		expect(restored.buildSessionContext().messages.map(getMessageText)).toContain("Recovered after compaction");
		worker.dispose();
	});

	it("does not let queued board messages push a wakeup past its turn limit", async () => {
		const { harness, worker, nextIdle } = await createWorkerSetup({ maxTurnsPerWakeup: 1 });
		let messages: string[] = [];
		harness.setResponses([
			async () => {
				await worker.deliver("New information", { steer: true });
				return fauxAssistantMessage(fauxToolCall("ls", { path: "." }), { stopReason: "toolUse" });
			},
			(context) => {
				messages = context.messages.map(getMessageText);
				return fauxAssistantMessage("Done");
			},
		]);
		const first = nextIdle();
		await worker.deliver("List files");
		expect(await first).toMatchObject({ reason: "max_turns", turnsUsed: 1 });
		expect(harness.getPendingResponseCount()).toBe(1);
		const second = nextIdle();
		await worker.deliver("Continue");
		await second;
		expect(messages).toContain("New information");
		expect(messages).toContain("Continue");
		worker.dispose();
	});

	it("retries transient ECONNRESET errors, refunds turn budget, and omits failed attempts from restored context", async () => {
		const { harness, worker, sessionsDir, activities, nextIdle } = await createWorkerSetup();
		let calls = 0;
		harness.setResponses([
			() => {
				calls++;
				return fauxAssistantMessage("", {
					stopReason: "error",
					errorMessage: "Connection error.: read ECONNRESET",
				});
			},
			() => {
				calls++;
				return fauxAssistantMessage("", {
					stopReason: "error",
					errorMessage: "Connection error.: read ECONNRESET",
				});
			},
			() => {
				calls++;
				return fauxAssistantMessage("Recovered cleanly after ECONNRESET.");
			},
		]);

		const idlePromise = nextIdle();
		await worker.deliver("Please finish the task.");
		const idle = await idlePromise;

		expect(calls).toBe(3);
		expect(idle.reason).toBe("idle");
		expect(idle.error).toBeUndefined();
		expect(idle.turnsUsed).toBe(1);
		expect(idle.lastOutput).toBe("Recovered cleanly after ECONNRESET.");
		expect(activities.some((a) => a?.startsWith("retrying 1/3"))).toBe(true);
		expect(activities.some((a) => a?.startsWith("retrying 2/3"))).toBe(true);
		expect(worker.isRunning()).toBe(false);

		const reopened = SessionManager.open(worker.sessionFile!, sessionsDir, harness.tempDir);
		const restored = reopened.buildSessionContext();
		const assistantMessages = restored.messages.filter((m) => m.role === "assistant");
		expect(assistantMessages).toHaveLength(1);
		expect(assistantMessages[0]!.stopReason).toBe("stop");

		worker.dispose();
	});

	it("stops with error after exhausting maxRetries on persistent ECONNRESET", async () => {
		const { harness, worker, nextIdle } = await createWorkerSetup({
			retryPolicy: { enabled: true, maxRetries: 2, baseDelayMs: 0, maxAgentDelayMs: 1000 },
		});
		let calls = 0;
		const failing = () => {
			calls++;
			return fauxAssistantMessage("", {
				stopReason: "error",
				errorMessage: "Connection error.: read ECONNRESET",
			});
		};
		harness.setResponses([failing, failing, failing, failing]);

		const idlePromise = nextIdle();
		await worker.deliver("Run despite persistent disconnect.");
		const idle = await idlePromise;

		expect(calls).toBe(3); // 1 initial attempt + 2 retries
		expect(idle.reason).toBe("error");
		expect(idle.error).toBe("Connection error.: read ECONNRESET");
		expect(worker.isRunning()).toBe(false);

		worker.dispose();
	});

	it("does not retry non-retryable errors such as insufficient_quota", async () => {
		const { harness, worker, nextIdle } = await createWorkerSetup();
		let calls = 0;
		harness.setResponses([
			() => {
				calls++;
				return fauxAssistantMessage("", {
					stopReason: "error",
					errorMessage: "429 insufficient_quota: exceeded your current quota",
				});
			},
			() => {
				calls++;
				return fauxAssistantMessage("Should never be reached");
			},
		]);

		const idlePromise = nextIdle();
		await worker.deliver("Trigger quota error.");
		const idle = await idlePromise;

		expect(calls).toBe(1);
		expect(idle.reason).toBe("error");
		expect(idle.error).toContain("insufficient_quota");

		worker.dispose();
	});

	it("aborts immediately during retry backoff sleep without making another request", async () => {
		let calls = 0;
		let enteredRetrySleep!: () => void;
		const retrySleepReady = new Promise<void>((resolve) => {
			enteredRetrySleep = resolve;
		});

		const { harness, worker, nextIdle } = await createWorkerSetup({
			retryPolicy: { enabled: true, maxRetries: 3, baseDelayMs: 60_000, maxAgentDelayMs: 60_000 },
			onActivityChange: (activity) => {
				if (activity?.startsWith("retrying 1/3")) {
					enteredRetrySleep();
				}
			},
		});

		harness.setResponses([
			() => {
				calls++;
				return fauxAssistantMessage("", {
					stopReason: "error",
					errorMessage: "Connection error.: read ECONNRESET",
				});
			},
			() => {
				calls++;
				return fauxAssistantMessage("Should not run after abort");
			},
		]);

		const idlePromise = nextIdle();
		await worker.deliver("Fail and wait.");
		await retrySleepReady;
		expect(worker.isRunning()).toBe(true);

		worker.abort();
		const idle = await idlePromise;

		expect(calls).toBe(1);
		expect(idle.reason).toBe("aborted");
		expect(worker.isRunning()).toBe(false);

		worker.dispose();
	});

	it("resets retry attempts after a successful turn so later turns get a fresh retry budget", async () => {
		const { harness, worker, nextIdle } = await createWorkerSetup({
			retryPolicy: { enabled: true, maxRetries: 1, baseDelayMs: 0, maxAgentDelayMs: 1000 },
		});
		let calls = 0;
		harness.setResponses([
			() => {
				calls++;
				return fauxAssistantMessage("", {
					stopReason: "error",
					errorMessage: "Connection error.: read ECONNRESET",
				});
			},
			() => {
				calls++;
				return fauxAssistantMessage(fauxToolCall("ls", { path: "." }), { stopReason: "toolUse" });
			},
			() => {
				calls++;
				return fauxAssistantMessage("", {
					stopReason: "error",
					errorMessage: "Connection error.: read ECONNRESET",
				});
			},
			() => {
				calls++;
				return fauxAssistantMessage("Completed both turns after separate retries.");
			},
		]);

		const idlePromise = nextIdle();
		await worker.deliver("List files and summarize.");
		const idle = await idlePromise;

		expect(calls).toBe(4);
		expect(idle.reason).toBe("idle");
		expect(idle.turnsUsed).toBe(2);
		expect(idle.lastOutput).toBe("Completed both turns after separate retries.");

		worker.dispose();
	});

	it("surfaces live ACP remote tool activity, transcript, and step usage before message_end", async () => {
		const { harness, sessionsDir } = await createWorkerSetup();
		const modelRegistry = new ModelRegistry(harness.session.modelRuntime);
		const acpApi = `test-acp-${Date.now()}`;
		const acpModel: Model<typeof acpApi> = {
			id: "gemini-4-neon",
			name: "Gemini Neon",
			api: acpApi,
			provider: "antigravity-acp-test",
			baseUrl: "",
			reasoning: true,
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 128_000,
			maxTokens: 8_192,
		};

		let releaseStep2!: () => void;
		const step2Gate = new Promise<void>((resolve) => {
			releaseStep2 = resolve;
		});
		let reachedMidTurn!: () => void;
		const midTurnReady = new Promise<void>((resolve) => {
			reachedMidTurn = resolve;
		});

		modelRegistry.registerProvider(acpModel.provider, {
			api: acpApi,
			baseUrl: "http://127.0.0.1",
			apiKey: "test-key",
			models: [
				{
					id: acpModel.id,
					name: acpModel.name,
					reasoning: true,
					input: ["text"],
					cost: acpModel.cost,
					contextWindow: acpModel.contextWindow,
					maxTokens: acpModel.maxTokens,
				},
			],
			streamSimple: (requestModel, _context, providerOptions) => {
				const stream = createAssistantMessageEventStream();
				const msg: AssistantMessage = {
					role: "assistant",
					content: [],
					api: requestModel.api,
					provider: requestModel.provider,
					model: requestModel.id,
					usage: {
						input: 0,
						output: 0,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 0,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason: "pending",
					timestamp: Date.now(),
				};
				const snapshot = (): AssistantMessage => ({ ...msg, usage: { ...msg.usage } });

				void (async () => {
					stream.push({ type: "start", partial: snapshot() });

					// Narration block before first native tool
					msg.content.push({ type: "text", text: "Checking NPU status." });
					stream.push({ type: "text_start", contentIndex: 0, partial: snapshot() });
					stream.push({ type: "text_delta", contentIndex: 0, delta: "Checking NPU status.", partial: snapshot() });
					stream.push({ type: "text_end", contentIndex: 0, content: "Checking NPU status.", partial: snapshot() });
					await new Promise((resolve) => setTimeout(resolve, 0));

					// Native execute tool: initial call without command, refined in update
					await providerOptions?.onProviderStreamEvent?.(
						{
							sessionId: "acp-1",
							update: {
								sessionUpdate: "tool_call",
								toolCallId: "tc-1",
								title: "Run command",
								kind: "execute",
								status: "pending",
							},
						},
						requestModel,
					);
					await providerOptions?.onProviderStreamEvent?.(
						{
							sessionId: "acp-1",
							update: {
								sessionUpdate: "tool_call_update",
								toolCallId: "tc-1",
								status: "in_progress",
								rawInput: { CommandLine: "npu-smi info" },
							},
						},
						requestModel,
					);

					// Bridged local MCP tool should be ignored so it does not duplicate Pi's tool events
					await providerOptions?.onProviderStreamEvent?.(
						{
							sessionId: "acp-1",
							update: {
								sessionUpdate: "tool_call",
								toolCallId: "tc-mcp",
								title: "Running mcp_board",
								kind: "other",
								status: "in_progress",
								_meta: { mcp: { server: "local", tool: "mcp_board" } },
							},
						},
						requestModel,
					);

					// First internal ACP step completes with live usage sync
					await providerOptions?.onProviderStreamEvent?.(
						{ sessionId: "acp-1", update: { sessionUpdate: "usage_update", used: 1900, size: 128000 } },
						requestModel,
					);
					msg.usage = {
						input: 1200,
						output: 300,
						cacheRead: 400,
						cacheWrite: 0,
						totalTokens: 1900,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					};
					stream.push({ type: "text_delta", contentIndex: 0, delta: "", partial: snapshot() });

					await step2Gate;

					// Finish first tool and run a second read tool
					await providerOptions?.onProviderStreamEvent?.(
						{
							sessionId: "acp-1",
							update: { sessionUpdate: "tool_call_update", toolCallId: "tc-1", status: "completed" },
						},
						requestModel,
					);
					await providerOptions?.onProviderStreamEvent?.(
						{
							sessionId: "acp-1",
							update: {
								sessionUpdate: "tool_call",
								toolCallId: "tc-2",
								title: "Read server.py",
								kind: "read",
								status: "in_progress",
								rawInput: { Path: "/home/models/server.py" },
							},
						},
						requestModel,
					);
					await providerOptions?.onProviderStreamEvent?.(
						{
							sessionId: "acp-1",
							update: { sessionUpdate: "tool_call_update", toolCallId: "tc-2", status: "completed" },
						},
						requestModel,
					);
					await providerOptions?.onProviderStreamEvent?.(
						{ sessionId: "acp-1", update: { sessionUpdate: "usage_update", used: 3100, size: 128000 } },
						requestModel,
					);

					msg.content.push({ type: "text", text: "All checks passed." });
					stream.push({ type: "text_start", contentIndex: 1, partial: snapshot() });
					stream.push({ type: "text_delta", contentIndex: 1, delta: "All checks passed.", partial: snapshot() });
					stream.push({ type: "text_end", contentIndex: 1, content: "All checks passed.", partial: snapshot() });

					msg.usage = {
						input: 2000,
						output: 500,
						cacheRead: 600,
						cacheWrite: 0,
						totalTokens: 3100,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					};
					msg.stopReason = "stop";
					stream.push({ type: "done", reason: "stop", message: snapshot() });
					stream.end();
				})();
				return stream;
			},
		});

		const activities: Array<string | undefined> = [];
		const usageSnapshots: Array<{ turns: number; input: number; output: number; cacheRead: number }> = [];
		let resolveIdle!: (info: SwarmWorkerIdleInfo) => void;
		const idlePromise = new Promise<SwarmWorkerIdleInfo>((resolve) => {
			resolveIdle = resolve;
		});

		const worker = createPiSwarmWorker({
			name: "asr-worker",
			addedBy: COORDINATOR_NAME,
			cwd: harness.tempDir,
			workspace: "inherit",
			brief: "Check remote NPU",
			model: acpModel,
			thinkingLevel: "high",
			modelRegistry,
			sessionsDir,
			swarmTools: [],
			onActivityChange: (activity) => activities.push(activity),
			onUsageChange: (u) => {
				usageSnapshots.push({ turns: u.turns, input: u.input, output: u.output, cacheRead: u.cacheRead });
				if (u.input === 1200) reachedMidTurn();
			},
			onIdle: (info) => resolveIdle(info),
		});

		try {
			await worker.deliver("Start check");
			await midTurnReady;

			// Mid-turn assertions: live activity, transcript, and step usage are visible before message_end
			expect(worker.getCurrentActivity()).toBe("bash: npu-smi info");
			expect(worker.getUsage()).toMatchObject({ turns: 1, input: 1200, output: 300, cacheRead: 400 });
			expect(usageSnapshots.at(-1)).toEqual({ turns: 1, input: 1200, output: 300, cacheRead: 400 });
			expect(worker.getTranscript().map((item) => [item.kind, item.summary])).toEqual([
				["prompt", "Start check"],
				["text", "Checking NPU status."],
				["tool", "bash: npu-smi info"],
			]);

			releaseStep2();
			const idle = await idlePromise;
			expect(idle.reason).toBe("idle");
			expect(worker.getCurrentActivity()).toBeUndefined();
			// Final usage matches exact finalized counts without double counting in-flight usage
			expect(worker.getUsage()).toMatchObject({ turns: 2, input: 2000, output: 500, cacheRead: 600 });
			expect(worker.getTranscript().map((item) => [item.kind, item.summary])).toEqual([
				["prompt", "Start check"],
				["text", "Checking NPU status."],
				["tool", "bash: npu-smi info"],
				["tool", "read: /home/models/server.py"],
				["text", "All checks passed."],
			]);
			expect(activities).toContain("bash: npu-smi info");
			expect(activities).toContain("read: /home/models/server.py");
			expect(activities).not.toContain("Running mcp_board");
		} finally {
			worker.dispose();
			modelRegistry.unregisterProvider(acpModel.provider);
		}
	});
});
