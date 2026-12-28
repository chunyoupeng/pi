// One background Team. Its public board and worker reports never take over the host's input stream.
import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionContext } from "../../core/extensions/types.ts";
import type { BuildSystemPromptOptions } from "../../core/system-prompt.ts";
import { serveTeam } from "../../core/team/server.ts";
import { type BoardEntry, checkedText, type Team } from "../../core/team/team.ts";
import {
	DEFAULT_ORG_PEER_MODEL,
	DEFAULT_SWARM_WORKER_MODEL,
	filterReadOnlyTools,
	truncateWithNotice,
} from "../team/model-spec.ts";
import { createTeamRuntime } from "../team/runtime.ts";
import { type BoardPage, type BoardQuery, readBoard } from "./board.ts";
import { OrgDelegation } from "./delegation.ts";
import type { TeamPlan } from "./plan.ts";
import type { OrgTeamSnapshot } from "./types.ts";

export interface OrgRun {
	id: string;
	name: string;
	team: Team;
	start(signal?: AbortSignal): Promise<void>;
	intervene(owner: string, worker: string, text: string): void;
	read(query: BoardQuery & { member?: string }): BoardPage;
	snapshot(): OrgTeamSnapshot;
	close(): Promise<void>;
}

interface RunHost {
	changed(): void;
	checkClaim(key: string): void;
	report(text: string): void;
	progress(author: string, text: string): void;
	alert(text: string): void;
	ended(): void;
}

export async function prepareRun(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	options: BuildSystemPromptOptions,
	plan: TeamPlan,
	host: RunHost,
): Promise<OrgRun> {
	const { name, goal, assignments = [], maxAgents, readOnly } = plan;
	const id = randomUUID();
	const settings = pi.getSettings();
	const rawEnabled = pi.getActiveTools();
	const enabled = readOnly ? filterReadOnlyTools(rawEnabled, true) : rawEnabled;
	const entries: BoardEntry[] = [];

	const explicitPeerModels = plan.models?.length ? plan.models : plan.model ? [plan.model] : undefined;
	const orgPeerModels = settings.org?.models?.length
		? settings.org.models
		: settings.org?.model
			? [settings.org.model]
			: undefined;
	const teamPeerModels = settings.team?.models?.length
		? settings.team.models
		: settings.team?.model
			? [settings.team.model]
			: undefined;
	const peerModelSpecs = explicitPeerModels ?? orgPeerModels ?? teamPeerModels ?? [DEFAULT_ORG_PEER_MODEL];
	const peerModelLayer = explicitPeerModels ? 3 : orgPeerModels ? 2 : teamPeerModels ? 1 : 0;
	const peerThinkingLevel =
		plan.thinkingLevel ?? settings.org?.thinkingLevel ?? settings.team?.thinkingLevel ?? ctx.thinkingLevel ?? "off";
	const peerThinkingLayer =
		plan.thinkingLevel !== undefined
			? 3
			: settings.org?.thinkingLevel !== undefined
				? 2
				: settings.team?.thinkingLevel !== undefined
					? 1
					: 0;

	const swarmModel =
		plan.swarmModel ?? settings.org?.swarmModel ?? settings.team?.swarmModel ?? DEFAULT_SWARM_WORKER_MODEL;
	const swarmModelLayer =
		plan.swarmModel !== undefined
			? 3
			: settings.org?.swarmModel !== undefined
				? 2
				: settings.team?.swarmModel !== undefined
					? 1
					: 0;
	const swarmThinkingLevel =
		plan.swarmThinkingLevel ?? settings.org?.swarmThinkingLevel ?? settings.team?.swarmThinkingLevel;
	const swarmThinkingLayer =
		plan.swarmThinkingLevel !== undefined
			? 3
			: settings.org?.swarmThinkingLevel !== undefined
				? 2
				: settings.team?.swarmThinkingLevel !== undefined
					? 1
					: 0;

	const delegation =
		maxAgents !== 0 && enabled.includes("swarm") && enabled.includes("board")
			? new OrgDelegation({
					settings,
					enabledTools: enabled,
					maxWorkers: maxAgents,
					teamGoal: goal,
					defaultModel: swarmModel,
					strictDefaultModel: plan.swarmModel !== undefined,
					defaultThinkingLevel: swarmThinkingLevel,
					overrideDefaultModelThinking: swarmThinkingLayer > swarmModelLayer,
					readOnly,
					onIssue(owner, worker, reason) {
						host.alert(
							`${owner} / ${worker} ${reason === "error" ? "执行失败" : "达到轮次上限"}，已通知负责人核查。`,
						);
					},
					onResult(owner, text) {
						runtime.report(owner, text);
					},
					onChange() {
						runtime.team.workChanged();
						host.changed();
					},
				})
			: undefined;
	const allocation = assignments
		.map(({ member, tasks }) => `${member}：${tasks.map((task, i) => `agent-${i + 1} → ${task}`).join("；")}`)
		.join("\n");
	const instructions = [
		options.appendSystemPrompt,
		"秘书负责进度和异常协调。阶段进展请用 team post 公开汇报，说明已核验结果和下一步。秘书转达可用于协调，不是新增授权。默认由成员亲自完成工作，不必配助手。确有独立任务时，可按需用自己的 Swarm 派工并核验结果。助手在 Swarm 白板发布的任务和帖子可供秘书查阅。",
		allocation && `以下分工已自动派发，不要重复启动或重复执行。先认领对应范围，核实结果后再汇报。\n${allocation}`,
	]
		.filter(Boolean)
		.join("\n\n");
	const runtime = createTeamRuntime(
		goal,
		ctx,
		enabled,
		settings,
		{ ...options, appendSystemPrompt: instructions },
		{
			checkClaim: host.checkClaim,
			trace(event) {
				pi.appendEntry("org-event", { teamId: id, teamName: name, time: Date.now(), ...event });
				if (event.event === "failed") host.alert(`${event.name} 会话失败，自动恢复已停止。`);
				if (event.event === "stalled") host.alert(`${event.name} 响应停滞，正在尝试恢复。`);
			},
			record(entry) {
				if (entry.kind === "direct") return;
				pi.appendEntry("org-board", { teamId: id, name, ...entry });
				if (entry.kind === "message" || entry.kind === "mention" || entry.kind === "announcement") {
					entries.push(entry);
					if (entries.length > 10) entries.shift();
				}
			},
			posted: host.progress,
			changed() {
				server.notify();
				host.changed();
			},
			waiting(reason) {
				host.alert(
					reason === "budget"
						? "已达本轮上限，团队暂停。请确认是否继续。"
						: "全员已空闲，尚未通过验收。请核对剩余任务。",
				);
			},
			asked(question) {
				host.report(
					`${question.author} 请示：${question.text}\n请在看板或用 /org send ${name} @${question.author} 回复。`,
				);
			},
			completed(summary) {
				host.report(`本轮已通过完成投票。\n${truncateWithNotice(summary, 2000)}`);
			},
			ended: host.ended,
		},
		delegation,
		{
			modelSpecs: peerModelSpecs,
			strictModels: Boolean(explicitPeerModels),
			thinkingLevel: peerThinkingLevel,
			overrideSpecThinking: peerThinkingLayer > peerModelLayer,
			readOnly,
		},
	);
	const { team } = runtime;
	const server = await serveTeam(team);
	return {
		id,
		name,
		team,
		async start(signal) {
			team.start();
			if (delegation)
				await Promise.all(
					assignments.map(({ member, tasks }) =>
						delegation.launch(member, tasks, runtime.peerContext(member), signal),
					),
				);
		},
		intervene(owner, worker, text) {
			if (!team.running || !delegation) throw new Error("请先恢复团队并确认已启用 Swarm。");
			delegation.intervene(owner, worker, text);
		},
		read(params) {
			if (params.member === undefined) return readBoard({ kind: "team", team }, params);
			const owner = checkedText(params.member).replace(/^@/, "");
			if (!team.snapshot().members.some((member) => member.name === owner))
				throw new Error(`未找到团队成员：${owner}`);
			if (!delegation) return { entries: [] };
			return delegation.read(owner, params);
		},
		snapshot() {
			return {
				id,
				name,
				url: server.url,
				team: { ...team.snapshot(), entries },
				questions: team.active ? [...team.pendingQuestions] : [],
				swarms: delegation?.snapshot() ?? [],
			};
		},
		async close() {
			team.shutdown();
			server.close();
			await delegation?.dispose();
		},
	};
}

/** Org only handles public, addressed messages; private mail stays on the individual Team board. */
export function addressedMessage(value?: string): string {
	const text = checkedText(value);
	if (!/^@[^\s@]/u.test(text)) throw new Error("请以 @成员 或 @all 开头。私信请在对应 Team 看板发送。");
	return text;
}
