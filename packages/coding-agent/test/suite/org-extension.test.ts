import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxToolCall,
	getCurrentSystemPrompt,
	getCurrentTools,
	registerFauxProvider,
} from "@earendil-works/pi-ai/compat";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { emitSessionShutdownEvent } from "../../src/core/extensions/runner.ts";
import { builtInExtensions } from "../../src/extensions/index.ts";
import type { BoardPage, BoardQuery } from "../../src/extensions/org/board.ts";
import orgExtension from "../../src/extensions/org/index.ts";
import type { OrgSnapshot } from "../../src/extensions/org/types.ts";
import swarmExtension from "../../src/extensions/swarm/index.ts";
import teamExtension from "../../src/extensions/team/index.ts";
import { TRUNCATION_NOTICE } from "../../src/extensions/team/model-spec.ts";
import { createHarness, createTestUiContext, getMessageText, getToolResult, type Harness } from "./harness.ts";

let harness: Harness;
let url: string;
const confirm = vi.fn(async () => false);

beforeEach(async () => {
	url = "";
	confirm.mockClear();
	harness = await createHarness({ extensionFactories: [teamExtension, swarmExtension, orgExtension] });
	vi.stubEnv(ENV_AGENT_DIR, harness.tempDir);
	await harness.session.bindExtensions({
		uiContext: createTestUiContext({
			confirm,
			notify(text) {
				if (text.startsWith("Org: http")) url = text.slice(5);
			},
		}),
	});
});

afterEach(async () => {
	await emitSessionShutdownEvent(harness.session.extensionRunner, { type: "session_shutdown", reason: "quit" });
	harness.cleanup();
	vi.unstubAllEnvs();
});

async function state(): Promise<OrgSnapshot> {
	const response = await fetch(`${url}state`);
	expect(response.status).toBe(200);
	return (await response.json()) as OrgSnapshot;
}

function call(tool: string, action: string, params: Record<string, string | number | boolean> = {}) {
	return fauxAssistantMessage(fauxToolCall(tool, { action, ...params }), { stopReason: "toolUse" });
}

function sleep() {
	return call("team", "sleep", { seconds: 300 });
}

async function readHistory(params: BoardQuery & { name: string; member?: string }) {
	harness.setResponses([call("org", "read", { ...params }), fauxAssistantMessage("已查阅")]);
	await harness.session.prompt("查白板");
	const result = getToolResult(harness, "org");
	expect(result.isError).toBe(false);
	return JSON.parse(getMessageText(result)) as BoardPage;
}

describe("Org in the current chat", () => {
	it("starts discussion with peers only and reads past the status window without opening peers' mail", async () => {
		let instructions = "";
		let launched = false;
		const route: FauxResponseStep = ({ messages }) => {
			if (!getCurrentTools(messages).some((tool) => tool.name === "org")) return sleep();
			if (launched) return fauxAssistantMessage("已开组");
			instructions = getCurrentSystemPrompt(messages);
			launched = true;
			return call("org", "start", { name: "讨论", goal: "讨论方案", maxAgents: 6 });
		};
		harness.setResponses(Array.from({ length: 12 }, () => route));
		await harness.session.prompt("开个团队让大家讨论一下");
		expect(instructions).toContain("Omit assignments by default");
		expect(instructions).not.toContain("Each owns exactly one Swarm with multiple agents");
		const group = (await state()).teams[0];
		expect(group.swarms).toHaveLength(0);
		const post = async (text: string) => {
			const res = await fetch(`${group.url}message`, {
				method: "POST",
				headers: { origin: new URL(group.url).origin, "content-type": "application/json" },
				body: JSON.stringify({ text }),
			});
			expect(res.ok).toBe(true);
		};
		await post("@小王 Proof 旧方案");
		await post("/dm @小王 【内部】Proof 隐私正文");
		for (let i = 0; i < 11; i++) await post(`普通记录 ${i}`);
		await post("Proof 新方案");
		await vi.waitFor(async () =>
			expect((await state()).teams[0].team.members[1]).toMatchObject({ unopened: 2, state: "sleeping" }),
		);
		const before = (await state()).teams[0].team;
		expect(before.entries.some((entry) => entry.text.includes("旧方案"))).toBe(false);
		const filter = { name: "讨论", author: group.team.humanAuthor, query: "proof", limit: 1 };
		const first = await readHistory(filter);
		expect(first.entries).toMatchObject([{ text: "@小王 Proof 旧方案" }]);
		expect(first.next).toBeDefined();
		const last = await readHistory({ ...filter, ...first.next });
		expect(last.entries).toMatchObject([{ text: "Proof 新方案" }]);
		expect(last.next).toBeUndefined();
		const history = await readHistory({ name: "讨论" });
		expect(history.entries.some((entry) => entry.text.includes("私信") || entry.text.includes("隐私正文"))).toBe(
			false,
		);
		expect((await state()).teams[0].team.members).toEqual(before.members);
	});

	it("reads only explicit posts and assignments on the selected member's Swarm board", async () => {
		let launched = false;
		const route: FauxResponseStep = ({ messages }) => {
			const tools = getCurrentTools(messages).map((tool) => tool.name);
			if (tools.includes("org")) {
				if (launched) return fauxAssistantMessage("已安排");
				launched = true;
				return fauxAssistantMessage(
					fauxToolCall("org", {
						action: "start",
						teams: [
							{
								name: "审核",
								goal: "验证",
								assignments: [
									{ member: "小张", tasks: ["核实退款"] },
									{ member: "小王", tasks: ["独立复核"] },
								],
							},
						],
					}),
					{ stopReason: "toolUse" },
				);
			}
			if (!tools.includes("board")) return sleep();
			if (messages.at(-1)?.role === "toolResult") return fauxAssistantMessage("private final");
			if (messages.map(getMessageText).join("\n").includes("独立复核"))
				return fauxAssistantMessage("secret silent output");
			return call("board", "post", { message: "@coordinator 退款已核对" });
		};
		harness.setResponses(Array.from({ length: 24 }, () => route));
		await harness.session.prompt("小张和小王各带一名助手");
		await vi.waitFor(async () => {
			const group = (await state()).teams[0];
			expect(group.swarms.map((w) => w.lastStopReason)).toEqual(["idle", "idle"]);
			expect(group.team.members.every((m) => m.state === "sleeping")).toBe(true);
		});
		const board = await readHistory({ name: "审核", member: "@小张" });
		expect(board.entries.map((entry) => entry.kind)).toEqual(["brief", "post"]);
		expect(board.entries[0].text).toContain("核实退款");
		expect(
			(await readHistory({ name: "审核", member: "小张", author: "agent-1", query: "退款" })).entries,
		).toMatchObject([{ author: "agent-1", text: "@coordinator 退款已核对" }]);
		const other = await readHistory({ name: "审核", member: "小王" });
		expect(other.entries).toMatchObject([{ kind: "brief", text: expect.stringContaining("独立复核") }]);
		expect(JSON.stringify([board, other])).not.toMatch(/private final|secret silent output/);
		expect((await readHistory({ name: "审核", member: "小周" })).entries).toEqual([]);
		expect((await readHistory({ name: "审核", query: "退款已核对" })).entries).toEqual([]);
	});

	it("returns every part of a long matching post using the returned continuation", async () => {
		const goal = `${"核验".repeat(7500)}Proof`;
		harness.setResponses([sleep(), sleep(), sleep()]);
		await harness.session.prompt(`/org start 长文 ${goal}`);
		await vi.waitFor(async () =>
			expect((await state()).teams[0].team.members.every((m) => m.state === "sleeping")).toBe(true),
		);
		const filter = { name: "长文", query: "proof" };
		const first = await readHistory(filter);
		expect(first.next).toMatchObject({ after: 0, start: expect.any(Number) });
		const second = await readHistory({ ...filter, ...first.next });
		expect(second.next).toBeUndefined();
		expect(first.entries[0].text + second.entries[0].text).toBe(goal);
	});

	it("starts two Teams in one chat request, with one board per owner and individually steerable agents", async () => {
		const teams = [
			{
				name: "核心",
				goal: "只读检查核心",
				assignments: [
					{ member: "小张", tasks: ["核对下单", "核对退款"] },
					{ member: "小王", tasks: ["检查幂等"] },
				],
			},
			{ name: "渠道", goal: "只读检查渠道", assignments: [{ member: "小张", tasks: ["检查回调"] }] },
		];
		const workerSessions = new Set<string>();
		const requests: string[] = [];
		let turn = 0;
		const route: FauxResponseStep = ({ messages }, options) => {
			const tools = getCurrentTools(messages).map((tool) => tool.name);
			if (tools.includes("org")) {
				turn++;
				if (turn === 1)
					return fauxAssistantMessage(fauxToolCall("org", { action: "start", teams }), { stopReason: "toolUse" });
				if (turn === 3)
					return call("org", "intervene", {
						name: "核心",
						member: "小张",
						agent: "agent-1",
						text: "核实订单编号",
					});
				return fauxAssistantMessage("已安排");
			}
			if (tools.includes("board")) {
				if (options?.sessionId) workerSessions.add(options.sessionId);
				requests.push(`${getCurrentSystemPrompt(messages)}\n${messages.map(getMessageText).join("\n")}`);
				return fauxAssistantMessage("私有核验结果");
			}
			return sleep();
		};
		harness.setResponses(Array.from({ length: 36 }, () => route));
		await harness.session.prompt("开两个组，小张负责两个任务，小王负责一个。私聊不要转发。");
		expect(getToolResult(harness, "org").isError).toBe(false);
		await vi.waitFor(() => expect(workerSessions.size).toBe(4));
		const snapshot = await state();
		expect(snapshot.teams.map((t) => t.swarms.length)).toEqual([3, 1]);
		expect(snapshot.teams[0].swarms.filter((w) => w.owner === "小张").map((w) => w.name)).toEqual([
			"agent-1",
			"agent-2",
		]);
		const root = join(harness.tempDir, "swarms");
		const boards = readdirSync(root).map((dir) => readFileSync(join(root, dir, "board.jsonl"), "utf8"));
		expect(boards).toHaveLength(3);
		const shared = boards.find((board) => board.includes("核对下单"));
		expect(shared).toContain("核对退款");
		expect(shared).not.toMatch(/检查幂等|检查回调/);
		expect(requests.join("")).not.toContain("私聊不要转发");
		await harness.session.prompt("让核心组小张的 agent-1 核实订单编号");
		await vi.waitFor(() => expect(requests).toHaveLength(5));
		expect(requests[4]).toContain("核实订单编号");
		expect(requests[4]).toContain("只读检查核心");
		expect(requests[4]).not.toMatch(/检查回调|检查幂等/);
		expect(workerSessions.size).toBe(4);
		await harness.session.prompt("/org pause 核心");
		expect((await state()).teams.map((t) => t.team.status)).toEqual(["waiting", "active"]);
		await harness.session.prompt("/org resume 核心");
		expect((await state()).teams[0].team.status).toBe("active");
	});

	it("rejects a second Swarm for a member before starting any Team in the batch", async () => {
		harness.setResponses([
			fauxAssistantMessage(
				fauxToolCall("org", {
					action: "start",
					teams: [
						{ name: "甲", goal: "检查" },
						{
							name: "乙",
							goal: "复核",
							assignments: [
								{ member: "小张", tasks: ["任务一"] },
								{ member: "@小张", tasks: ["任务二"] },
							],
						},
					],
				}),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("请合并任务"),
		]);
		await harness.session.prompt("开两个组");
		expect(getToolResult(harness, "org").isError).toBe(true);
		expect(getMessageText(getToolResult(harness, "org"))).toContain("只有一个 Swarm");
		expect(url).toBe("");
		expect(harness.faux.state.callCount).toBe(2);
	});

	it("wakes the secretary once with worker failures, never exposing private output", async () => {
		const release = Promise.withResolvers<void>();
		const updates: string[] = [];
		const route: FauxResponseStep = async ({ messages }) => {
			const tools = getCurrentTools(messages).map((t) => t.name);
			if (tools.includes("org")) {
				updates.push(messages.map(getMessageText).join("\n"));
				if (updates.length === 1)
					return fauxAssistantMessage(
						fauxToolCall("org", {
							action: "start",
							teams: [{ name: "核验", goal: "检查", assignments: [{ member: "小张", tasks: ["A", "B"] }] }],
						}),
						{ stopReason: "toolUse" },
					);
				return fauxAssistantMessage("正在核实");
			}
			if (tools.includes("board")) {
				await release.promise;
				return fauxAssistantMessage("", { stopReason: "error", errorMessage: "private internal detail" });
			}
			return sleep();
		};
		harness.setResponses(Array.from({ length: 20 }, () => route));
		await harness.session.prompt("组建核验团队，异常时主动通知我。");
		expect(updates).toHaveLength(2);
		release.resolve();
		await vi.waitFor(() => expect(updates).toHaveLength(3), { timeout: 3000 });
		expect(updates[2]).toContain("小张 / agent-1 执行失败");
		expect(updates[2]).toContain("小张 / agent-2 执行失败");
		expect(updates[2]).not.toContain("private internal detail");
		expect(harness.eventsOfType("agent_start")).toHaveLength(2);
	});

	it("batches the latest public progress per peer and does not poll an unchanged Team", async () => {
		const updates: string[] = [];
		let post = 0;
		const route: FauxResponseStep = ({ messages }) => {
			if (getCurrentTools(messages).some((tool) => tool.name === "org")) {
				updates.push(messages.map(getMessageText).join("\n"));
				if (updates.length === 1) return call("org", "start", { name: "开发", goal: "读代码" });
				return fauxAssistantMessage("已汇总");
			}
			if (!getCurrentSystemPrompt(messages).includes("你是 @小张")) return sleep();
			if (++post === 1) return call("team", "post", { text: "开始核实" });
			if (post === 2) return call("team", "post", { text: "已核实，准备验证" });
			return sleep();
		};
		harness.setResponses(Array.from({ length: 12 }, () => route));
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		try {
			await harness.session.prompt("开开发组");
			await vi.advanceTimersByTimeAsync(59_999);
			expect(updates).toHaveLength(2);
			await vi.advanceTimersByTimeAsync(1);
			await harness.session.waitForIdle();
			expect(updates[2]).toContain("已核实，准备验证");
			expect(updates[2]).not.toContain("开始核实");
			await vi.advanceTimersByTimeAsync(120_000);
			expect(updates).toHaveLength(3);
		} finally {
			vi.useRealTimers();
		}
	});

	it("confirms a chat answer before publishing as Human", async () => {
		let asked = false;
		let turn = 0;
		const route: FauxResponseStep = ({ messages }) => {
			if (getCurrentTools(messages).some((tool) => tool.name === "org")) {
				if (++turn % 2 === 1) return call("org", "answer", { name: "确认", text: "@小张 只查本地" });
				return fauxAssistantMessage("收到");
			}
			if (!asked && getCurrentSystemPrompt(messages).includes("你是 @小张")) {
				asked = true;
				return call("team", "idle", { text: "是否需要联网？" });
			}
			return sleep();
		};
		harness.setResponses(Array.from({ length: 12 }, () => route));
		await harness.session.prompt("/org start 确认 调研");
		await vi.waitFor(async () => expect((await state()).teams[0].questions).toHaveLength(1));
		await harness.session.prompt("回复小张");
		expect(getToolResult(harness, "org").isError).toBe(true);
		expect((await state()).teams[0].questions).toHaveLength(1);
		confirm.mockResolvedValueOnce(true);
		await harness.session.prompt("确认回复");
		expect(confirm).toHaveBeenCalledTimes(2);
		const group = (await state()).teams[0];
		expect(group.questions).toHaveLength(0);
		expect(group.team.entries.at(-1)).toMatchObject({ author: "彭总", text: "@小张 只查本地" });
	});

	it("keeps the host available across two Teams with isolated histories, boards, and independent stop", async () => {
		expect(builtInExtensions).toContainEqual({
			name: "org",
			factory: orgExtension,
			builtin: true,
			replaceable: true,
		});
		const { session } = harness;
		const childPrompts: string[] = [];
		const ids = new Set<string>();
		let turn = 0;
		const route: FauxResponseStep = ({ messages }, options) => {
			if (getCurrentTools(messages).some((tool) => tool.name === "org")) {
				turn++;
				if (turn === 1) return call("org", "start", { name: "核心", goal: "检查核心" });
				if (turn === 3) return call("org", "send", { name: "渠道", text: "@小张核实渠道" });
				if (turn === 5) return call("org", "status");
				return fauxAssistantMessage("仍在当前聊天");
			}
			if (options?.sessionId) ids.add(options.sessionId);
			childPrompts.push(messages.map(getMessageText).join("\n"));
			return sleep();
		};
		harness.setResponses(Array.from({ length: 20 }, () => route));
		await session.prompt("只在主会话保留：私人讨论。开一个核心组。");
		expect(session.getLastAssistantText()).toBe("仍在当前聊天");
		expect(url).toMatch(/^http:\/\/127\.0\.0\.1:/);
		await session.prompt("/org start 渠道 检查渠道");
		await vi.waitFor(() => expect(ids.size).toBe(6));
		expect(childPrompts.join("\n")).not.toContain("私人讨论");
		await session.prompt("让渠道组的小张再核实一下");
		await vi.waitFor(() => expect(childPrompts).toHaveLength(7));
		expect(childPrompts.at(-1)).toContain("检查渠道");
		expect(childPrompts.at(-1)).not.toContain("检查核心");
		const { teams } = await state();
		expect(teams[0].team.entries).toEqual([]);
		expect(teams[1].team.entries).toMatchObject([{ author: "秘书", text: "@小张核实渠道" }]);
		await session.prompt("进度如何？");
		const status = getMessageText(getToolResult(harness, "org"));
		expect(status).toContain("检查渠道");
		expect(status).toContain("检查核心");
		expect(status).not.toContain("http://");
		await session.prompt("/org stop 核心");
		expect((await state()).teams.map((item) => item.team.status)).toEqual(["terminated", "active"]);
		await session.prompt("/org start 核心 复查核心");
		const stale = await fetch(`${url}message`, {
			method: "POST",
			headers: { origin: new URL(url).origin, "content-type": "application/json" },
			body: JSON.stringify({ id: teams[0].id, text: "@all 旧指令" }),
		});
		expect(stale.ok).toBe(false);
	});

	it("distinguishes a request for approval from idle and does not let the secretary grant it", async () => {
		const asked = new Set<string>();
		let hostTurn = 0;
		const route: FauxResponseStep = ({ messages }) => {
			if (getCurrentTools(messages).some((tool) => tool.name === "org")) {
				if (++hostTurn === 1) return call("org", "send", { name: "测试", text: "@小张继续核实" });
				return fauxAssistantMessage("已转达");
			}
			const member = /你是 @(小张|小王)/.exec(getCurrentSystemPrompt(messages))?.[1];
			if (member && !asked.has(member)) {
				asked.add(member);
				return call("team", "idle", { text: `${member} 是否允许访问测试环境？` });
			}
			return call("team", "idle");
		};
		harness.setResponses(Array.from({ length: 12 }, () => route));
		await harness.session.prompt("/org start 测试 排查测试问题");
		await vi.waitFor(async () =>
			expect((await state()).teams[0]).toMatchObject({
				team: { status: "waiting" },
				questions: expect.arrayContaining([
					expect.objectContaining({ author: "小张" }),
					expect.objectContaining({ author: "小王" }),
				]),
			}),
		);
		expect(harness.session.messages.filter((m) => m.role === "custom" && m.customType === "org-report")).toHaveLength(
			2,
		);
		expect(hostTurn).toBe(0);
		await harness.session.prompt("转达给小张");
		expect(hostTurn).toBe(2);
		expect(getToolResult(harness, "org").isError).toBe(false);
		expect((await state()).teams[0].questions).toHaveLength(2);
		await harness.session.prompt("/org send 测试 @小张只做离线验证");
		expect((await state()).teams[0].questions).toMatchObject([{ author: "小王" }]);
		await harness.session.prompt("/org send 测试 @all 都只做离线验证");
		expect((await state()).teams[0].questions).toHaveLength(0);
	});

	it("reports completion once, then resumes the same peers without starting the host", async () => {
		const sessions = new Set<string>();
		let resumed = false;
		const route: FauxResponseStep = ({ messages }, options) => {
			if (options?.sessionId) sessions.add(options.sessionId);
			const latest = getMessageText(messages.at(-1));
			if (latest.includes("Proposal #3"))
				return call("team", "vote", { id: 3, round: 1, approve: true, text: "核验通过", evidence: "测试通过" });
			if (latest.includes("公开点名")) {
				resumed = true;
				return sleep();
			}
			if (latest.includes("Team board #1") && getCurrentSystemPrompt(messages).includes("你是 @小张"))
				return call("team", "propose", { kind: "complete", text: "所有用例已核验" });
			return call("team", "idle");
		};
		harness.setResponses(Array.from({ length: 20 }, () => route));
		await harness.session.prompt("/org start 验收 确认用例");
		await vi.waitFor(async () => expect((await state()).teams[0].team.status).toBe("completed"));
		expect(harness.eventsOfType("agent_start")).toHaveLength(0);
		const reports = harness.session.messages
			.map(getMessageText)
			.filter((text) => text.includes("本轮已通过完成投票"));
		expect(reports).toHaveLength(1);
		expect(reports[0]).toContain("测试通过");
		await harness.session.prompt("/org send 验收 @小王复查");
		await vi.waitFor(() => expect(resumed).toBe(true));
		expect(sessions.size).toBe(3);
	});

	it("prevents overlapping claims between namesakes on different boards", async () => {
		const replies: string[] = [];
		const route: FauxResponseStep = ({ messages }) => {
			if (!getCurrentSystemPrompt(messages).includes("你是 @小张")) return sleep();
			if (messages.at(-1)?.role === "toolResult") {
				replies.push(getMessageText(messages.at(-1)));
				return sleep();
			}
			return call("team", "claim", { key: replies.length ? "src/pay.ts" : "src" });
		};
		harness.setResponses(Array.from({ length: 8 }, () => route));
		await harness.session.prompt("/org start 甲 改造支付");
		await vi.waitFor(() => expect(replies).toHaveLength(1));
		await harness.session.prompt("/org start 乙 改造渠道");
		await vi.waitFor(() => expect(replies[1]).toContain("甲 / @小张"));
		expect((await state()).teams[1].team.claims).toHaveLength(0);
	});

	it("routes a Swarm result to its owner alone and blocks a premature completion proposal", async () => {
		const release = Promise.withResolvers<void>();
		let workerTools: string[] = [];
		let ownerTurn = 0;
		const ownerMessages: string[] = [];
		const route: FauxResponseStep = async ({ messages }) => {
			const prompt = getCurrentSystemPrompt(messages);
			if (prompt.includes('swarm worker "@audit"')) {
				workerTools = getCurrentTools(messages).map((t) => t.name);
				await release.promise;
				return fauxAssistantMessage("private worker result");
			}
			if (!prompt.includes("你是 @小张")) return sleep();
			ownerMessages.push(getMessageText(messages.at(-1)));
			switch (++ownerTurn) {
				case 1:
					return call("swarm", "add", { name: "audit", brief: "核实文件" });
				case 2:
					return call("team", "propose", { kind: "complete", text: "过早结题" });
				case 3:
					return call("team", "idle");
				case 4:
					return call("team", "post", { text: "已独立核实" });
				default:
					return sleep();
			}
		};
		harness.setResponses(Array.from({ length: 12 }, () => route));
		await harness.session.prompt("/org start 审核 独立核验");
		try {
			await vi.waitFor(() => expect(ownerMessages[2]).toContain("Delegated work"));
			await vi.waitFor(() => expect(workerTools).toContain("board"));
			expect(workerTools).not.toContain("swarm");
			const snapshot = (await state()).teams[0];
			expect(snapshot.swarms).toMatchObject([{ owner: "小张", name: "audit", state: "working" }]);
			expect(snapshot.team.proposal).toBeUndefined();
		} finally {
			release.resolve();
		}
		await vi.waitFor(async () =>
			expect((await state()).teams[0].team.entries).toMatchObject([{ author: "小张", text: "已独立核实" }]),
		);
		expect(ownerMessages[3]).toContain("private worker result");
		expect(JSON.stringify(await state())).not.toContain("private worker result");
	});

	it("applies org settings & per-team model/thinkingLevel overrides, shows them in status, and rejects invalid explicit models before starting", async () => {
		await emitSessionShutdownEvent(harness.session.extensionRunner, { type: "session_shutdown", reason: "quit" });
		harness.cleanup();
		url = "";
		harness = await createHarness({
			extensionFactories: [teamExtension, swarmExtension, orgExtension],
			models: [
				{ id: "host-model", reasoning: true },
				{ id: "peer-default", reasoning: true },
				{ id: "peer-override", reasoning: true },
				{ id: "worker-default", reasoning: true },
				{ id: "worker-override", reasoning: true },
			],
			settings: {
				org: {
					model: "faux/peer-default",
					thinkingLevel: "low",
					swarmModel: "faux/worker-default",
					swarmThinkingLevel: "medium",
				},
			},
		});
		vi.stubEnv(ENV_AGENT_DIR, harness.tempDir);
		await harness.session.bindExtensions({
			uiContext: createTestUiContext({
				confirm,
				notify(text) {
					if (text.startsWith("Org: http")) url = text.slice(5);
				},
			}),
		});

		// Reject batch if any team has an unknown explicit model, before starting team #1
		harness.setResponses([
			fauxAssistantMessage(
				fauxToolCall("org", {
					action: "start",
					teams: [
						{ name: "甲", goal: "有效组", model: "faux/peer-override" },
						{ name: "乙", goal: "无效组", swarmModel: "missing/nonexistent" },
					],
				}),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("模型不存在"),
		]);
		await harness.session.prompt("启动测试组");
		expect(getToolResult(harness, "org").isError).toBe(true);
		expect(getMessageText(getToolResult(harness, "org"))).toMatch(/not found/i);
		expect(url).toBe("");

		// Start two Teams: one inheriting settings.org, one overriding models/thinkingLevel/swarmModel
		let hostTurn = 0;
		const route: FauxResponseStep = ({ messages }) => {
			const tools = getCurrentTools(messages).map((t) => t.name);
			if (tools.includes("org")) {
				hostTurn++;
				if (hostTurn === 1) {
					return fauxAssistantMessage(
						fauxToolCall("org", {
							action: "start",
							teams: [
								{
									name: "默认组",
									goal: "走默认配置",
									assignments: [{ member: "小张", tasks: ["默认任务"] }],
								},
								{
									name: "覆盖组",
									goal: "走显式配置",
									models: ["faux/peer-default:high", "faux/peer-override"],
									thinkingLevel: "xhigh",
									swarmModel: "faux/worker-override:low",
									assignments: [{ member: "小张", tasks: ["覆盖任务"] }],
								},
							],
						}),
						{ stopReason: "toolUse" },
					);
				}
				if (hostTurn === 3) return call("org", "status");
				return fauxAssistantMessage("收到");
			}
			if (tools.includes("board")) return fauxAssistantMessage("worker ok");
			return sleep();
		};
		harness.setResponses(Array.from({ length: 24 }, () => route));
		await harness.session.prompt("开默认组和覆盖组");
		expect(getToolResult(harness, "org").isError).toBe(false);
		await vi.waitFor(async () => {
			const snap = await state();
			expect(snap.teams).toHaveLength(2);
			expect(snap.teams[0].swarms[0]?.state).toBe("waiting");
			expect(snap.teams[1].swarms[0]?.state).toBe("waiting");
		});
		const snap = await state();
		expect(snap.teams[0].team.members.map((m) => [m.model, m.thinkingLevel])).toEqual([
			["faux/peer-default", "low"],
			["faux/peer-default", "low"],
			["faux/peer-default", "low"],
		]);
		expect(snap.teams[0].swarms[0]).toMatchObject({
			model: "faux/worker-default",
			thinkingLevel: "medium",
		});
		expect(snap.teams[1].team.members.map((m) => [m.model, m.thinkingLevel])).toEqual([
			["faux/peer-default", "high"],
			["faux/peer-override", "xhigh"],
			["faux/peer-default", "high"],
		]);
		expect(snap.teams[1].swarms[0]).toMatchObject({
			model: "faux/worker-override",
			thinkingLevel: "low",
		});

		await harness.session.prompt("查状态");
		const statusText = getMessageText(getToolResult(harness, "org"));
		expect(statusText).toContain("faux/worker-default:medium");
		expect(statusText).toContain("faux/worker-override:low");
		expect(statusText).toContain("faux/peer-override:xhigh");
	});

	it("defaults Org peers to openai/gpt-6.3-astra and Swarm workers to antigravity-acp/gemini-helium when available", async () => {
		const openaiFaux = registerFauxProvider({
			provider: "openai",
			api: "faux-openai-org",
			models: [{ id: "gpt-6.3-astra", name: "GPT-6.3 Astra", reasoning: true }],
		});
		const heliumFaux = registerFauxProvider({
			provider: "antigravity-acp",
			api: "faux-acp-org",
			models: [{ id: "gemini-helium", name: "Gemini Helium", reasoning: true }],
		});
		try {
			const registry = harness.session.extensionRunner.createToolContext("test", undefined).modelRegistry;
			await harness.authStorage.modify("openai", async () => ({ type: "api_key", key: "k1" }));
			await harness.authStorage.modify("antigravity-acp", async () => ({ type: "api_key", key: "k2" }));
			registry.registerProvider("openai", {
				baseUrl: openaiFaux.models[0].baseUrl,
				apiKey: "k1",
				api: openaiFaux.api,
				models: openaiFaux.models.map((m) => ({
					id: m.id,
					name: m.name,
					api: m.api,
					reasoning: m.reasoning,
					input: m.input,
					cost: m.cost,
					contextWindow: m.contextWindow,
					maxTokens: m.maxTokens,
				})),
			});
			registry.registerProvider("antigravity-acp", {
				baseUrl: heliumFaux.models[0].baseUrl,
				apiKey: "k2",
				api: heliumFaux.api,
				models: heliumFaux.models.map((m) => ({
					id: m.id,
					name: m.name,
					api: m.api,
					reasoning: m.reasoning,
					input: m.input,
					cost: m.cost,
					contextWindow: m.contextWindow,
					maxTokens: m.maxTokens,
				})),
			});

			harness.setResponses([
				fauxAssistantMessage(
					fauxToolCall("org", {
						action: "start",
						teams: [
							{ name: "默认模型", goal: "验证默认模型", assignments: [{ member: "小张", tasks: ["核查"] }] },
						],
					}),
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("已启动"),
			]);
			openaiFaux.setResponses(Array.from({ length: 6 }, () => sleep()));
			heliumFaux.setResponses([fauxAssistantMessage("helium done")]);

			await harness.session.prompt("按默认模型开组");
			expect(getToolResult(harness, "org").isError).toBe(false);
			await vi.waitFor(async () => expect((await state()).teams[0].swarms[0]?.state).toBe("waiting"));
			const snap = (await state()).teams[0];
			expect(snap.team.members.every((m) => m.model === "openai/gpt-6.3-astra")).toBe(true);
			expect(snap.swarms[0]).toMatchObject({ model: "antigravity-acp/gemini-helium" });
		} finally {
			openaiFaux.unregister();
			heliumFaux.unregister();
		}
	});

	it("enforces hard readOnly tool isolation across Team peers and their Swarm workers", async () => {
		let peerTools: string[] = [];
		let workerTools: string[] = [];
		const route: FauxResponseStep = ({ messages }) => {
			const tools = getCurrentTools(messages)
				.map((t) => t.name)
				.sort();
			if (tools.includes("org")) {
				if (!peerTools.length && !workerTools.length) {
					return fauxAssistantMessage(
						fauxToolCall("org", {
							action: "start",
							teams: [
								{
									name: "只读组",
									goal: "只读巡检",
									readOnly: true,
									assignments: [{ member: "小张", tasks: ["只读核查"] }],
								},
							],
						}),
						{ stopReason: "toolUse" },
					);
				}
				return fauxAssistantMessage("已启动只读组");
			}
			if (tools.includes("board")) {
				workerTools = tools;
				return fauxAssistantMessage("只读检查完成");
			}
			if (getCurrentSystemPrompt(messages).includes("你是 @小张")) peerTools = tools;
			return sleep();
		};
		harness.setResponses(Array.from({ length: 16 }, () => route));
		await harness.session.prompt("开一个只读组");
		expect(getToolResult(harness, "org").isError).toBe(false);
		await vi.waitFor(() => expect(peerTools.length).toBeGreaterThan(0));
		await vi.waitFor(() => expect(workerTools.length).toBeGreaterThan(0));
		expect(peerTools).toEqual(["read", "swarm", "team"]);
		expect(workerTools).toEqual(["board", "read"]);
	});

	it("suppresses 60s periodic progress wakeups in reportMode='milestones' while still reporting milestones immediately", async () => {
		const updates: string[] = [];
		let post = 0;
		const route: FauxResponseStep = ({ messages }) => {
			if (getCurrentTools(messages).some((tool) => tool.name === "org")) {
				updates.push(messages.map(getMessageText).join("\n"));
				if (updates.length === 1)
					return call("org", "start", { name: "里程碑", goal: "静默推进", reportMode: "milestones" });
				return fauxAssistantMessage("已收到");
			}
			if (!getCurrentSystemPrompt(messages).includes("你是 @小张")) return sleep();
			const last = getMessageText(messages.at(-1));
			if (last.includes("公开点名")) return call("team", "idle", { text: "是否允许发布？" });
			if (++post === 1) return call("team", "post", { text: "阶段性常规进展" });
			return sleep();
		};
		harness.setResponses(Array.from({ length: 16 }, () => route));
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		try {
			await harness.session.prompt("开里程碑组");
			expect(updates).toHaveLength(2);
			await vi.advanceTimersByTimeAsync(120_000);
			// Routine peer post must NOT wake host in milestones mode
			expect(updates).toHaveLength(2);
			// Still visible on dashboard
			expect((await state()).teams[0].team.entries.some((e) => e.text.includes("阶段性常规进展"))).toBe(true);
			// Milestone (question via team idle) wakes host promptly
			await harness.session.prompt("/org send 里程碑 @小张 继续请示");
			await vi.advanceTimersByTimeAsync(500);
			await harness.session.waitForIdle();
			expect(updates.length).toBeGreaterThanOrEqual(3);
			expect(updates.at(-1)).toContain("是否允许发布？");
		} finally {
			vi.useRealTimers();
		}
	});

	it("appends explicit truncation notice when completion vote summary exceeds 2000 characters", async () => {
		const longEvidence = "核验详情".repeat(250);
		const route: FauxResponseStep = ({ messages }) => {
			const latest = getMessageText(messages.at(-1));
			if (latest.includes("Proposal #3"))
				return call("team", "vote", { id: 3, round: 1, approve: true, text: "通过", evidence: longEvidence });
			if (latest.includes("Team board #1") && getCurrentSystemPrompt(messages).includes("你是 @小张"))
				return call("team", "propose", { kind: "complete", text: "全部完成" });
			return call("team", "idle");
		};
		harness.setResponses(Array.from({ length: 20 }, () => route));
		await harness.session.prompt("/org start 长结题 核验长总结");
		await vi.waitFor(async () => expect((await state()).teams[0].team.status).toBe("completed"));
		const report = harness.session.messages.map(getMessageText).find((text) => text.includes("本轮已通过完成投票"));
		expect(report).toBeDefined();
		expect(report).toContain(TRUNCATION_NOTICE);
		const summaryBody = report!.split("本轮已通过完成投票。\n")[1];
		expect(summaryBody.length).toBeLessThanOrEqual(2000);
	});

	it("supports foreground team_start model/thinkingLevel/readOnly overrides and wired Swarm delegation", async () => {
		await emitSessionShutdownEvent(harness.session.extensionRunner, { type: "session_shutdown", reason: "quit" });
		harness.cleanup();
		let teamUrl = "";
		harness = await createHarness({
			extensionFactories: [teamExtension, swarmExtension],
			models: [
				{ id: "host-model", reasoning: true },
				{ id: "fg-peer", reasoning: true },
				{ id: "fg-worker", reasoning: true },
			],
		});
		vi.stubEnv(ENV_AGENT_DIR, harness.tempDir);
		await harness.session.bindExtensions({
			uiContext: createTestUiContext({
				notify(text) {
					if (text.startsWith("Team: http")) teamUrl = text.slice(6);
				},
			}),
		});

		// Reject invalid explicit model on team_start before opening Team
		harness.setResponses([
			fauxAssistantMessage(fauxToolCall("team_start", { goal: "无效模型", model: "nope/bad-model" }), {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("模型无效"),
		]);
		await harness.session.prompt("前台启动测试");
		expect(getToolResult(harness, "team_start").isError).toBe(true);
		expect(teamUrl).toBe("");

		// Start foreground Team with readOnly + explicit peer/swarm models and delegate a Swarm worker
		let peerTools: string[] = [];
		let workerTools: string[] = [];
		let workerReport = "";
		let peerTurn = 0;
		const route: FauxResponseStep = ({ messages }) => {
			const tools = getCurrentTools(messages)
				.map((t) => t.name)
				.sort();
			const prompt = getCurrentSystemPrompt(messages);
			if (prompt.includes('swarm worker "@audit"')) {
				workerTools = tools;
				return fauxAssistantMessage("foreground worker result");
			}
			if (prompt.includes("你是 @小张")) {
				peerTools = tools;
				if (++peerTurn === 1) return call("swarm", "add", { name: "audit", brief: "只读查验" });
				if (peerTurn === 2) return call("team", "idle");
				workerReport = getMessageText(messages.at(-1));
				return sleep();
			}
			return sleep();
		};
		harness.setResponses([
			fauxAssistantMessage(
				fauxToolCall("team_start", {
					goal: "前台只读协作",
					model: "faux/fg-peer",
					thinkingLevel: "high",
					swarmModel: "faux/fg-worker",
					swarmThinkingLevel: "low",
					readOnly: true,
				}),
				{ stopReason: "toolUse" },
			),
			...Array.from({ length: 16 }, () => route),
		]);
		await harness.session.prompt("启动前台只读 Team");
		expect(teamUrl).toMatch(/^http:\/\/127\.0\.0\.1:/);
		await vi.waitFor(() => expect(workerReport).toContain("foreground worker result"));
		expect(peerTools).toEqual(["read", "swarm", "team"]);
		expect(workerTools).toEqual(["board", "read"]);
		const snap = (await (await fetch(`${teamUrl}state?after=0`)).json()) as {
			members: Array<{ model?: string; thinkingLevel?: string }>;
		};
		expect(snap.members.every((m) => m.model === "faux/fg-peer" && m.thinkingLevel === "high")).toBe(true);
	});
});
