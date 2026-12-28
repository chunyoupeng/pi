import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxToolCall,
	getCurrentSystemPrompt,
	registerFauxProvider,
} from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emitSessionShutdownEvent } from "../../src/core/extensions/runner.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { builtInExtensions } from "../../src/extensions/index.ts";
import teamExtension from "../../src/extensions/team/index.ts";
import { initTheme, theme } from "../../src/modes/interactive/theme/theme.ts";
import { stripAnsi } from "../../src/utils/ansi.ts";
import { createHarness, createTestUiContext, getMessageText, type Harness } from "./harness.ts";

let harness: Harness;
let url: string;

async function setup(sessionManager?: SessionManager, baseDelayMs = 5) {
	url = "";
	harness = await createHarness({
		sessionManager,
		extensionFactories: [teamExtension],
		settings: { retry: { enabled: true, baseDelayMs, maxRetries: 1 } },
	});
	await harness.session.bindExtensions({
		uiContext: createTestUiContext({
			notify(text) {
				if (text.startsWith("Team: http")) url = text.slice(6);
			},
		}),
	});
	return harness;
}

afterEach(async () => {
	await emitSessionShutdownEvent(harness.session.extensionRunner, { type: "session_shutdown", reason: "quit" });
	harness.cleanup();
});

async function state(): Promise<unknown> {
	return (await fetch(`${url}state?after=0`)).json();
}

function call(action: string, params: Record<string, string | boolean | number> = {}) {
	return fauxAssistantMessage(fauxToolCall("team", { action, ...params }), { stopReason: "toolUse" });
}

const sleeping = ["小张", "小王", "小周"].map((name) => ({ name, state: "sleeping" }));

describe("built-in Team", () => {
	it("starts three independent peers and shows only their public posts without a host turn", async () => {
		const { session, sessionManager, setResponses, eventsOfType } = await setup();
		expect(builtInExtensions).toContainEqual({
			name: "team",
			factory: teamExtension,
			builtin: true,
			replaceable: true,
		});
		setResponses([fauxAssistantMessage("Private host context")]);
		await session.prompt("Private prompt");
		const previous = session.messages.slice();
		const tools = session.getActiveToolNames();
		const sessions = new Set<string>();
		const prompts: string[] = [];
		const systemPrompts: string[] = [];
		const route: FauxResponseStep = (context, options) => {
			const systemPrompt = getCurrentSystemPrompt(context.messages);
			const name = /你是 @([^\s，,]+)/.exec(systemPrompt)?.[1];
			if (options?.sessionId) sessions.add(options.sessionId);
			if (context.messages.at(-1)?.role === "toolResult") return call("sleep", { seconds: 300 });
			systemPrompts.push(systemPrompt);
			prompts.push(context.messages.map(getMessageText).join("\n"));
			return fauxAssistantMessage(
				[
					{ type: "thinking", thinking: "Private reasoning" },
					{ type: "text", text: `Private notes from ${name}` },
					fauxToolCall("team", { action: "post", text: `${name} ready` }),
				],
				{ stopReason: "toolUse" },
			);
		};
		setResponses(Array.from({ length: 6 }, () => route));
		await session.prompt("/team Shared goal");
		expect(url).toMatch(/^http:\/\/127\.0\.0\.1:/);
		await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping }));
		expect(sessions.size).toBe(3);
		expect(sessions.has(sessionManager.getSessionId())).toBe(false);
		expect(prompts).toHaveLength(3);
		for (const prompt of prompts) {
			expect(prompt).toContain("Shared goal");
			expect(prompt).not.toContain("Private");
		}
		for (const systemPrompt of systemPrompts) {
			expect(systemPrompt).toContain("彭总");
			expect(systemPrompt).toContain("打工人");
		}
		expect(session.messages).toEqual(previous);
		expect(session.getActiveToolNames()).toEqual(tools);
		expect(eventsOfType("agent_start")).toHaveLength(1);
		const board = sessionManager
			.getEntries()
			.filter((entry) => entry.type === "custom" && entry.customType === "team-board");
		expect(board).toHaveLength(5);
		expect(JSON.stringify(board)).not.toContain("Private");
		for (const { name } of sleeping) {
			expect(board).toContainEqual(
				expect.objectContaining({ data: expect.objectContaining({ author: name, text: `${name} ready` }) }),
			);
		}
		expect(session.extensionRunner.getEntryRenderer("team-board")).toBeDefined();
	});

	it("hands only the agreed brief to three peers, ending the host turn until /team stop", async () => {
		const { session, sessionManager, setResponses, eventsOfType } = await setup();
		expect(session.getActiveToolNames()).toContain("team_start");
		expect(session.getActiveToolNames()).not.toContain("team");
		const goal = "实现离线编辑。约束：不得联网。验收：本地重连测试无数据丢失。";
		const prompts: string[] = [];
		const route: FauxResponseStep = ({ messages }, options) => {
			if (options?.sessionId === sessionManager.getSessionId())
				return fauxAssistantMessage("Unexpected host continuation");
			prompts.push(messages.map(getMessageText).join("\n"));
			return call("sleep", { seconds: 300 });
		};
		setResponses([
			fauxAssistantMessage("先讨论，不启动。"),
			fauxAssistantMessage(fauxToolCall("team_start", { goal }), { stopReason: "toolUse" }),
			...Array.from({ length: 6 }, () => route),
		]);
		await session.prompt("私聊内容：离线编辑有什么方案？");
		expect(url).toBe("");
		await session.prompt("把刚才的要求整理好，开个 Team。");
		expect(url).toMatch(/^http:\/\/127\.0\.0\.1:/);
		await vi.waitFor(async () => expect(await state()).toMatchObject({ goal, members: sleeping }));
		expect(prompts).toHaveLength(3);
		for (const prompt of prompts) {
			expect(prompt).toContain(goal);
			expect(prompt).not.toContain("私聊内容");
			expect(prompt).not.toContain("team_start");
		}
		expect(session.messages.at(-1)).toMatchObject({ role: "toolResult", toolName: "team_start", isError: false });
		await session.prompt("白板补充");
		expect(await state()).toMatchObject({ latest: 3 });
		expect(eventsOfType("agent_start")).toHaveLength(2);
		await session.prompt("/team stop");
		setResponses([fauxAssistantMessage("回到普通对话")]);
		await session.prompt("继续");
		expect(session.getLastAssistantText()).toBe("回到普通对话");
	});

	it("rejects a mixed tool batch or private brief before starting any peers", async () => {
		const { session, setResponses } = await setup();
		setResponses([
			fauxAssistantMessage(
				[fauxToolCall("team_start", { goal: "one" }), fauxToolCall("team_start", { goal: "two" })],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage(fauxToolCall("team_start", { goal: "/dm @小王 secret" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("需要公开目标"),
		]);
		await session.prompt("开个 Team");
		expect(url).toBe("");
		expect(session.messages.filter((m) => m.role === "toolResult" && m.isError)).toHaveLength(3);
	});

	it("updates earlier terminal bylines on dismissal, including on resume but not for a later namesake", async () => {
		initTheme("dark");
		const { session, sessionManager, setResponses } = await setup();
		const route: FauxResponseStep = ({ messages }) =>
			messages.at(-1)?.role === "toolResult" ? call("sleep", { seconds: 300 }) : call("post", { text: "交接记录" });
		setResponses(Array.from({ length: 12 }, () => route));
		await session.prompt("/team First");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping }));
		function posts(source: Harness) {
			const render = source.session.extensionRunner.getEntryRenderer("team-board")!;
			return source.sessionManager.getBranch().flatMap((entry) => {
				if (entry.type !== "custom" || entry.customType !== "team-board") return [];
				const component = render(entry, { expanded: false, keyText: () => "", keyHint: () => "" }, theme)!;
				return component.render(80).join("").includes("交接记录") ? [component] : [];
			});
		}
		const original = posts(harness);
		expect(original).toHaveLength(3);
		const response = await fetch(`${url}dismiss`, {
			method: "POST",
			headers: { origin: new URL(url).origin, "content-type": "application/json" },
			body: JSON.stringify({ name: "小王" }),
		});
		expect(response.status).toBe(204);
		expect(original.filter((c) => c.render(80).join("").includes("小王（已离职）"))).toHaveLength(1);
		await session.prompt("/team stop");
		await session.prompt("/team Second");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping }));
		await session.prompt("/team stop");
		const resumed = await createHarness({ sessionManager, extensionFactories: [teamExtension] });
		try {
			await resumed.session.bindExtensions({});
			const history = posts(resumed);
			expect(history).toHaveLength(6);
			expect(history.filter((c) => c.render(80).join("").includes("（已离职）"))).toHaveLength(1);
		} finally {
			resumed.cleanup();
		}
	});

	it("renders Markdown in public entries without interpreting terminal controls", async () => {
		initTheme("dark");
		const { session } = await setup();
		const render = session.extensionRunner.getEntryRenderer("team-board")!;
		const component = render(
			{
				type: "custom",
				customType: "team-board",
				id: "board",
				parentId: null,
				timestamp: new Date().toISOString(),
				data: {
					author: "小王",
					seq: 4,
					time: Date.now(),
					kind: "message",
					text: "**Ready** \x1b[2J\r\n- verified",
				},
			},
			{ expanded: false, keyText: () => "", keyHint: () => "" },
			theme,
		);
		const output = component!.render(60).join("\n");
		expect(output).not.toContain("\x1b[2J");
		expect(stripAnsi(output)).toMatch(/小王 #4 .*\n\s*Ready\s+.*verified/);
		expect(output).not.toContain("**");
	});

	it("posts terminal and dashboard notes silently, then stops and restores ordinary chat", async () => {
		const { session, setResponses, eventsOfType } = await setup();
		const received: string[] = [];
		const route: FauxResponseStep = (context) => {
			received.push(getMessageText(context.messages.at(-1)));
			return call("sleep", { seconds: 300 });
		};
		setResponses(Array.from({ length: 12 }, () => route));
		await session.prompt("/team Shared goal");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping }));
		await session.prompt("confirm");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping, latest: 3 }));
		await session.prompt("/team Follow up");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping, latest: 4 }));
		const response = await fetch(`${url}message`, {
			method: "POST",
			headers: { origin: new URL(url).origin, "content-type": "application/json" },
			body: JSON.stringify({ text: "Dashboard input" }),
		});
		expect(response.status).toBe(204);
		await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping, latest: 5 }));
		expect(received).toHaveLength(3);
		expect(received.every((message) => message.endsWith("Shared goal"))).toBe(true);
		await session.prompt("@小王 【提醒】公开正文");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping, latest: 6 }));
		expect(received).toHaveLength(4);
		expect(received.at(-1)).toContain("公开点名 #6");
		expect(received.at(-1)).not.toContain("公开正文");
		expect(await state()).toMatchObject({
			entries: expect.arrayContaining([
				expect.objectContaining({ kind: "mention", text: "@小王 【提醒】公开正文" }),
			]),
		});
		await session.prompt("/team stop");
		expect(await state()).toMatchObject({ status: "terminated" });
		expect(eventsOfType("agent_start")).toHaveLength(0);
		setResponses([fauxAssistantMessage("Ordinary answer")]);
		await session.prompt("Ordinary prompt");
		expect(session.getLastAssistantText()).toBe("Ordinary answer");
	});

	it("retries transient errors independently without duplicating the goal or asking Human", async () => {
		const { session, setResponses } = await setup();
		const attempts = new Map<string, number>();
		const route: FauxResponseStep = ({ messages }, options) => {
			const id = options!.sessionId!;
			const count = (attempts.get(id) ?? 0) + 1;
			attempts.set(id, count);
			if (count === 1) return fauxAssistantMessage("", { stopReason: "error", errorMessage: "overloaded_error" });
			expect(messages.filter((message) => message.role === "user")).toHaveLength(1);
			return call("sleep", { seconds: 300 });
		};
		setResponses(Array.from({ length: 6 }, () => route));
		await session.prompt("/team Retry");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping, latest: 2 }));
		expect([...attempts.values()]).toEqual([2, 2, 2]);
	});

	it("delivers input queued during backoff once and clears sleep requested by the old turn", async () => {
		const { session, setResponses } = await setup(undefined, 300);
		const attempts = new Map<string, number>();
		const received: string[] = [];
		const route: FauxResponseStep = ({ messages }, options) => {
			const id = options!.sessionId!;
			const count = (attempts.get(id) ?? 0) + 1;
			attempts.set(id, count);
			if (count === 1) return fauxAssistantMessage("", { stopReason: "error", errorMessage: "overloaded_error" });
			if (getMessageText(messages.at(-1)).includes("全员提醒 #3")) {
				received.push(id);
				return call("idle", { text: "Next step?" });
			}
			return call("sleep", { seconds: 300 });
		};
		setResponses(Array.from({ length: 9 }, () => route));
		await session.prompt("/team Retry");
		await vi.waitFor(async () =>
			expect(await state()).toMatchObject({
				members: sleeping.map(({ name }) => ({ name, activity: "retry 1/1" })),
			}),
		);
		await session.prompt("@all New input");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ status: "waiting" }));
		expect(received).toHaveLength(3);
		expect(new Set(received).size).toBe(3);
	});

	it("waits for Human instead of closing, then resumes the same sessions after completion", async () => {
		const { session, setResponses, eventsOfType } = await setup();
		const original = new Set<string>();
		const resumed = new Set<string>();
		const route: FauxResponseStep = ({ messages }, options) => {
			const last = messages.at(-1);
			const text = getMessageText(last);
			const id = options!.sessionId!;
			if (text.endsWith("Start")) {
				original.add(id);
				return call("idle", { text: "Which environment?" });
			}
			if (
				text.includes("全员提醒 #") &&
				text.includes("Use local") &&
				getCurrentSystemPrompt(messages).includes("你是 @小张，")
			) {
				return call("propose", { kind: "complete", text: "Verified local result" });
			}
			const vote = /Proposal #(\d+) \(complete\)/.exec(text);
			if (vote) return call("vote", { id: Number(vote[1]), round: 1, approve: true, text: "Checked" });
			if (text.includes("全员提醒 #") && text.includes("Continue")) {
				resumed.add(id);
				return call("sleep", { seconds: 300 });
			}
			return call("idle");
		};
		setResponses(Array.from({ length: 30 }, () => route));
		await session.prompt("/team Start");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ status: "waiting" }));
		const response = await fetch(`${url}message`, {
			method: "POST",
			headers: { origin: new URL(url).origin, "content-type": "application/json" },
			body: JSON.stringify({ text: "@all 【Use local】Run checks" }),
		});
		expect(response.status).toBe(204);
		await vi.waitFor(async () => expect(await state()).toMatchObject({ status: "completed" }));
		await session.prompt("@all 【Continue】Next step");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ status: "active", members: sleeping }));
		expect(original.size).toBe(3);
		expect(resumed).toEqual(original);
		expect(eventsOfType("agent_start")).toHaveLength(0);
	});

	it("delivers a wake after ACP has consumed the sleeping member's pending tool result", async () => {
		const { session } = await setup();
		const acp = registerFauxProvider({ api: "antigravity-acp" });
		try {
			session.agent.state.model = { ...session.agent.state.model, api: acp.api };
			const wakes: string[] = [];
			const route: FauxResponseStep = ({ messages }) => {
				const last = messages.at(-1);
				if (last?.role === "toolResult") return fauxAssistantMessage("Sleep acknowledged");
				if (getMessageText(last).includes("全员提醒 #3")) {
					wakes.push(getMessageText(messages.at(-2)));
				}
				return call("sleep", { seconds: 300 });
			};
			acp.setResponses(Array.from({ length: 9 }, () => route));
			await session.prompt("/team Wait");
			await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping }));
			await session.prompt("@all Wake up");
			await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping, latest: 3 }));
			expect(wakes).toEqual(Array(3).fill("Sleep acknowledged"));
		} finally {
			acp.unregister();
		}
	});

	it("aborts a silent model once and stops automatic recovery after a second stall", async () => {
		const { session, sessionManager, setResponses } = await setup();
		let calls = 0;
		const route: FauxResponseStep = async ({ messages }, options) => {
			if (!getCurrentSystemPrompt(messages).includes("你是 @小王，")) return call("sleep", { seconds: 1800 });
			calls++;
			await new Promise<void>((resolve) =>
				options?.signal?.addEventListener("abort", () => resolve(), { once: true }),
			);
			return fauxAssistantMessage("", { stopReason: "aborted" });
		};
		setResponses(Array.from({ length: 8 }, () => route));
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		try {
			await session.prompt("/team Start");
			await vi.advanceTimersByTimeAsync(1000);
			expect(calls).toBe(1);
			await vi.advanceTimersByTimeAsync(120000);
			expect(calls).toBe(2);
			await vi.advanceTimersByTimeAsync(250000);
			expect(calls).toBe(2);
			const events = sessionManager.getEntries().filter((e) => e.type === "custom" && e.customType === "team-event");
			expect(events).toContainEqual(
				expect.objectContaining({ data: expect.objectContaining({ event: "stalled", name: "小王" }) }),
			);
			expect(events).toContainEqual(
				expect.objectContaining({ data: expect.objectContaining({ event: "failed", name: "小王" }) }),
			);
		} finally {
			vi.useRealTimers();
		}
	});

	it("batches private notices on the next ACP tool boundary and never leaks bodies into host logs", async () => {
		const { session, sessionManager } = await setup();
		const acp = registerFauxProvider({ api: "antigravity-acp" });
		try {
			session.agent.state.model = { ...session.agent.state.model, api: acp.api };
			const gate = Promise.withResolvers<void>();
			const started = Promise.withResolvers<void>();
			const prompts: string[] = [];
			const route: FauxResponseStep = async ({ messages }) => {
				if (!getCurrentSystemPrompt(messages).includes("你是 @小王，")) return call("sleep", { seconds: 300 });
				const text = getMessageText(messages.at(-1));
				prompts.push(text);
				if (text.endsWith("Start")) {
					started.resolve();
					await gate.promise;
					return call("read");
				}
				return call("sleep", { seconds: 300 });
			};
			acp.setResponses(Array.from({ length: 10 }, () => route));
			await session.prompt("/team Start");
			await started.promise;
			await session.prompt("/dm @小王 【回顾】秘密甲");
			await session.prompt("/dm ! @小王 【停工】秘密乙");
			gate.resolve();
			await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping }));
			expect(prompts).toHaveLength(2);
			expect(prompts[1]).toMatch(/停工[\s\S]*回顾/);
			expect(JSON.stringify([prompts, await state(), sessionManager.getEntries()])).not.toContain("秘密");
			expect(
				sessionManager.getEntries().filter((e) => e.type === "custom" && e.customType === "team-event").length,
			).toBeGreaterThan(3);
		} finally {
			acp.unregister();
		}
	});

	it("persists a board-only session separately from private histories and does not restart on resume", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pi-team-"));
		try {
			const { session, sessionManager, setResponses } = await setup(SessionManager.create(dir, dir));
			setResponses(sleeping.map(() => call("sleep", { seconds: 300 })));
			await session.prompt("/team Wait");
			await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping }));
			expect(readdirSync(join(dir, "team", sessionManager.getSessionId()))).toHaveLength(3);
			await emitSessionShutdownEvent(session.extensionRunner, { type: "session_shutdown", reason: "new" });
			await expect(fetch(url)).rejects.toThrow();
			const restored = SessionManager.open(sessionManager.getSessionFile()!);
			expect(restored.getEntries()).toContainEqual(
				expect.objectContaining({
					customType: "team-board",
					data: expect.objectContaining({ text: "Team terminated." }),
				}),
			);
			const resumed = await createHarness({ sessionManager: restored, extensionFactories: [teamExtension] });
			try {
				await resumed.session.bindExtensions({});
				expect(resumed.session.getActiveToolNames()).not.toContain("team");
				expect(resumed.eventsOfType("agent_start")).toHaveLength(0);
			} finally {
				resumed.cleanup();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("supports atomic claim/release, targeted /team only wakeups, and dashboard stop", async () => {
		const { session, setResponses } = await setup();
		const woken: string[] = [];
		const route: FauxResponseStep = ({ messages }) => {
			const systemPrompt = getCurrentSystemPrompt(messages);
			const name = /你是 @([^\s，,]+)/.exec(systemPrompt)?.[1] ?? "";
			const last = getMessageText(messages.at(-1));
			if (last.includes("私信 #")) {
				expect(last).not.toContain("Targeted ping");
				return call("read", { id: Number(/私信 #(\d+)/.exec(last)?.[1]) });
			}
			if (last.includes("Targeted ping")) {
				woken.push(name);
				return call("sleep", { seconds: 300 });
			}
			if (messages.at(-1)?.role === "toolResult") return call("sleep", { seconds: 300 });
			if (name === "小张") return call("claim", { key: "src/app.ts", text: "refactor" });
			return call("sleep", { seconds: 300 });
		};
		setResponses(Array.from({ length: 12 }, () => route));
		await session.prompt("/team Claim and ping");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping }));
		expect(await state()).toMatchObject({
			claims: [expect.objectContaining({ key: "src/app.ts", owner: "小张" })],
		});
		await session.prompt("/team only @小王 Targeted ping");
		await vi.waitFor(async () => expect(await state()).toMatchObject({ members: sleeping, latest: 4 }));
		expect(woken).toEqual(["小王"]);
		const stopRes = await fetch(`${url}stop`, {
			method: "POST",
			headers: { origin: new URL(url).origin, "content-type": "application/json" },
			body: "{}",
		});
		expect(stopRes.status).toBe(204);
		expect(await state()).toMatchObject({ status: "terminated" });
	});
});
