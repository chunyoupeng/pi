import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Script } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthStorage } from "../src/core/auth-storage.ts";
import { ModelRegistry } from "../src/core/model-registry.ts";
import { ModelRuntime } from "../src/core/model-runtime.ts";
import { serveSwarm } from "../src/extensions/swarm/dashboard.ts";
import { type SwarmHostContext, SwarmManager } from "../src/extensions/swarm/manager.ts";
import { createEmptyUsage, type SwarmTranscriptItem } from "../src/extensions/swarm/types.ts";
import type { SwarmWorkerFactory, SwarmWorkerFactoryInput, SwarmWorkerHandle } from "../src/extensions/swarm/worker.ts";

interface FakeWorker {
	handle: SwarmWorkerHandle;
	input: SwarmWorkerFactoryInput;
	delivered: Array<{ text: string; steer?: boolean }>;
	transcript: SwarmTranscriptItem[];
	running: boolean;
	aborted: boolean;
	setActivity: (activity: string | undefined) => void;
	pushTranscript: (kind: SwarmTranscriptItem["kind"], summary: string) => void;
}

const tempDirs: string[] = [];

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		rmSync(dir, { recursive: true, force: true });
	}
});

function createFakeWorkerFactory(): { factory: SwarmWorkerFactory; workers: Map<string, FakeWorker> } {
	const workers = new Map<string, FakeWorker>();
	const factory: SwarmWorkerFactory = (input) => {
		const transcript: SwarmTranscriptItem[] = [];
		const delivered: Array<{ text: string; steer?: boolean }> = [];
		let running = false;
		let aborted = false;
		let currentActivity: string | undefined;

		const fake: FakeWorker = {
			input,
			delivered,
			transcript,
			get running() {
				return running;
			},
			set running(v: boolean) {
				running = v;
			},
			get aborted() {
				return aborted;
			},
			set aborted(v: boolean) {
				aborted = v;
			},
			setActivity(activity) {
				currentActivity = activity;
				input.onActivityChange(activity);
			},
			pushTranscript(kind, summary) {
				transcript.push({ timestamp: Date.now(), kind, summary });
			},
			handle: {
				name: input.name,
				sessionFile: join(input.sessionsDir, `${input.name}.jsonl`),
				isRunning: () => running,
				deliver: async (text, opts) => {
					running = true;
					aborted = false;
					delivered.push({ text, steer: opts?.steer });
					transcript.push({ timestamp: Date.now(), kind: "prompt", summary: text.slice(0, 120) });
					currentActivity = "thinking...";
					input.onActivityChange(currentActivity);
				},
				setModel: () => {},
				abort: () => {
					aborted = true;
					running = false;
					currentActivity = undefined;
				},
				dispose: () => {
					running = false;
				},
				getTranscript: () => transcript,
				getUsage: () => createEmptyUsage(),
				getCurrentActivity: () => currentActivity,
			},
		};
		workers.set(input.name, fake);
		return fake.handle;
	};
	return { factory, workers };
}

async function createHost(cwd: string): Promise<SwarmHostContext> {
	const authStorage = AuthStorage.inMemory();
	const modelRuntime = await ModelRuntime.create({ credentials: authStorage });
	const modelRegistry = new ModelRegistry(modelRuntime);
	const model = modelRegistry.getAll()[0]!;
	return {
		cwd,
		model,
		thinkingLevel: "off",
		modelRegistry,
		sessionFile: join(cwd, "private-coordinator-session.jsonl"),
	};
}

describe("Swarm web dashboard", () => {
	it("serves an offline shell with no live data or innerHTML, valid script, and live SSE/transcript updates", async () => {
		const storageRoot = mkdtempSync(join(tmpdir(), "pi-swarm-web-"));
		tempDirs.push(storageRoot);
		const { factory, workers } = createFakeWorkerFactory();
		const manager = new SwarmManager({ storageRoot, workerFactory: factory, debounceMs: 0 });
		const host = await createHost(storageRoot);
		const server = await serveSwarm({ manager });

		try {
			expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}\/$/);

			// Empty state before any swarm is created
			const emptyState = await (await fetch(`${server.url}state?after=0`)).json();
			expect(emptyState).toEqual({ swarm: null, latest: 0, posts: [], inspected: null });

			// Create swarm with an XSS payload in the title to verify strict offline shell isolation
			const xssTitle = "</script><script>window.injected = true</script>";
			await manager.setTitle("coordinator", xssTitle, host);
			await manager.addWorkers("coordinator", { name: "builder", brief: "Implement feature" }, host);

			const response = await fetch(server.url);
			expect(response.status).toBe(200);
			expect(response.headers.get("cache-control")).toBe("no-store");
			expect(response.headers.get("referrer-policy")).toBe("no-referrer");
			expect(response.headers.get("content-security-policy")).toContain("connect-src 'self'");
			const html = await response.text();
			expect(html).toContain("Swarm 观测台");
			expect(html).not.toContain(xssTitle);

			// Validate that the main inline script (last <script> block) parses cleanly and uses no innerHTML
			const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
			expect(scripts.length).toBeGreaterThanOrEqual(1);
			const appScript = scripts[scripts.length - 1]![1]!;
			expect(appScript).not.toContain("innerHTML");
			expect(() => new Script(appScript)).not.toThrow();

			// Open SSE stream and verify live worker activity pushes an update
			const stream = await fetch(`${server.url}events`);
			expect(stream.status).toBe(200);
			expect(stream.headers.get("content-type")).toContain("text/event-stream");
			const reader = stream.body!.getReader();
			const nextChunk = async () => new TextDecoder().decode((await reader.read()).value);
			expect(await nextChunk()).toContain("event: update");

			const builder = workers.get("builder")!;
			builder.pushTranscript("tool", "bash: npm run check");
			builder.setActivity("bash: npm run check");
			expect(await nextChunk()).toContain("event: update");
			await reader.cancel();

			// Inspect state: includes live activity, recentTranscript, hides sessionFile, and supports incremental after & inspect
			const full = await (await fetch(`${server.url}state?after=0&inspect=builder`)).json();
			expect(full.swarm.title).toBe(xssTitle);
			expect(full.posts.length).toBe(1);
			expect(full.latest).toBe(1);
			const member = full.swarm.members.find((m: { name: string }) => m.name === "builder");
			expect(member.currentActivity).toBe("bash: npm run check");
			expect(member.sessionFile).toBeUndefined();
			expect(member.recentTranscript.some((t: SwarmTranscriptItem) => t.summary === "bash: npm run check")).toBe(
				true,
			);
			expect(full.inspected.name).toBe("builder");
			expect(full.inspected.transcript.some((t: SwarmTranscriptItem) => t.summary === "bash: npm run check")).toBe(
				true,
			);

			// Never expose coordinator's private session via inspect=coordinator
			const coordInspect = await (await fetch(`${server.url}state?after=1&inspect=coordinator`)).json();
			expect(coordInspect.posts).toEqual([]);
			expect(coordInspect.inspected).toBeNull();
		} finally {
			server.close();
			await manager.dispose();
		}
	});

	it("enforces loopback origin/host/token security and handles message, stop, and kill actions", async () => {
		const storageRoot = mkdtempSync(join(tmpdir(), "pi-swarm-web-act-"));
		tempDirs.push(storageRoot);
		const { factory, workers } = createFakeWorkerFactory();
		const manager = new SwarmManager({ storageRoot, workerFactory: factory, debounceMs: 0 });
		const host = await createHost(storageRoot);
		const killWorker = vi.fn(async (name: string, force: boolean) => {
			if (!force) throw new Error(`Worker '@${name}' has unlanded commits`);
			await manager.killWorker("coordinator", { name, force: true }, host);
		});
		const server = await serveSwarm({ manager, killWorker });

		try {
			const origin = new URL(server.url).origin;
			const post = (action: string, body: unknown, src = origin, type = "application/json") =>
				fetch(`${server.url}${action}`, {
					method: "POST",
					headers: { origin: src, "content-type": type },
					body: typeof body === "string" ? body : JSON.stringify(body),
				});

			// Security boundaries
			expect((await fetch(`${origin}/state`)).status).toBe(403);
			expect((await fetch(`${server.url}state`, { headers: { origin: "https://example.org" } })).status).toBe(403);
			const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
				request(server.url, { headers: { host: "example.org" } }, (res) => {
					res.resume();
					resolve(res.statusCode);
				})
					.on("error", reject)
					.end();
			});
			expect(wrongHost).toBe(403);
			expect((await post("unknown", {})).status).toBe(404);
			expect((await post("message", { text: "hi" }, "https://example.org")).status).toBe(403);
			expect((await post("message", { text: "hi" }, origin, "text/plain")).status).toBe(403);

			// Before swarm exists, actions return 409
			expect((await post("message", { text: "hi" })).status).toBe(409);
			expect((await post("stop", {})).status).toBe(409);

			// Create swarm with two running workers
			await manager.addWorkers("coordinator", { name: "alpha", brief: "Work A" }, host);
			await manager.addWorkers("coordinator", { name: "beta", brief: "Work B" }, host);
			expect(workers.get("alpha")!.running).toBe(true);
			expect(workers.get("beta")!.running).toBe(true);

			// Message validation & steer delivery
			expect((await post("message", { text: "   " })).status).toBe(400);
			expect((await post("message", { text: "x".repeat(16_001) })).status).toBe(400);
			expect((await post("message", { text: "@alpha focus on tests", steer: true })).status).toBe(204);
			expect(workers.get("alpha")!.delivered.at(-1)?.steer).toBe(true);

			// Stop a single worker without stopping the other
			expect((await post("stop", { name: "" })).status).toBe(400);
			expect((await post("stop", { name: "alpha" })).status).toBe(204);
			expect(workers.get("alpha")!.aborted).toBe(true);
			expect(workers.get("beta")!.running).toBe(true);
			expect((await post("stop", { name: "alpha" })).status).toBe(409);

			// Stop all remaining running workers
			expect((await post("stop", {})).status).toBe(204);
			expect(workers.get("beta")!.aborted).toBe(true);

			// Kill worker: rejects coordinator, surfaces 409 JSON error without force, succeeds with force
			expect((await post("kill", { name: "coordinator" })).status).toBe(400);
			const blockedKill = await post("kill", { name: "alpha", force: false });
			expect(blockedKill.status).toBe(409);
			expect(await blockedKill.json()).toEqual({ error: "Worker '@alpha' has unlanded commits" });

			const forcedKill = await post("kill", { name: "alpha", force: true });
			expect(forcedKill.status).toBe(204);
			expect(killWorker).toHaveBeenCalledWith("alpha", true);
			expect(manager.getSnapshot()!.members.find((m) => m.name === "alpha")!.state).toBe("killed");
		} finally {
			server.close();
			await manager.dispose();
		}
	});
});
