// A Team member owns exactly one Swarm; its initial tasks each start one agent on that board.
import { type Static, Type } from "typebox";
import { StringEnum } from "../../core/extensions/pi-ai-extension-view.ts";
import type { ModelRegistry } from "../../core/model-registry.ts";
import { checkedText, messageLimit } from "../../core/team/team.ts";
import { assertValidModelSpec, TEAM_THINKING_LEVELS } from "../team/model-spec.ts";

export const REPORT_MODES = ["periodic", "milestones"] as const;
export type ReportMode = (typeof REPORT_MODES)[number];

const assignments = Type.Array(
	Type.Object(
		{
			member: Type.String({ minLength: 1, description: "Founder name without @. Use each member at most once." }),
			tasks: Type.Array(Type.String({ minLength: 1, maxLength: messageLimit }), {
				minItems: 1,
				maxItems: 6,
				description:
					"One public, non-overlapping assignment per agent in this member's single Swarm. Include scope and constraints.",
			}),
		},
		{ additionalProperties: false },
	),
	{
		maxItems: 3,
		description:
			"Omit by default. Only for workers the user explicitly requested at launch; peers may delegate later.",
	},
);

export const teamPlans = Type.Array(
	Type.Object(
		{
			name: Type.String({ minLength: 1, maxLength: 32 }),
			goal: Type.String({ minLength: 1, maxLength: messageLimit }),
			assignments: Type.Optional(assignments),
			maxAgents: Type.Optional(
				Type.Integer({
					minimum: 0,
					maximum: 18,
					description:
						"Team-wide Swarm agent limit, not a launch count. Default six or the number explicitly assigned, whichever is larger. Zero disables delegation.",
				}),
			),
			model: Type.Optional(
				Type.String({
					description: "Optional model spec (with optional :thinkingLevel suffix) for this Team's peers.",
				}),
			),
			models: Type.Optional(
				Type.Array(Type.String({ minLength: 1 }), {
					minItems: 1,
					description:
						"Optional model specs (with optional :thinkingLevel suffix) rotated across this Team's peers.",
				}),
			),
			thinkingLevel: Type.Optional(
				StringEnum(TEAM_THINKING_LEVELS, {
					description: "Optional thinking level for this Team's peers.",
				}),
			),
			swarmModel: Type.Optional(
				Type.String({
					description:
						"Optional default model spec (with optional :thinkingLevel suffix) for delegated Swarm workers.",
				}),
			),
			swarmThinkingLevel: Type.Optional(
				StringEnum(TEAM_THINKING_LEVELS, {
					description: "Optional default thinking level for delegated Swarm workers.",
				}),
			),
			readOnly: Type.Optional(
				Type.Boolean({
					description:
						"Restrict this Team's peers and delegated Swarm workers to read-only coding tools (read, grep, find, ls).",
				}),
			),
			reportMode: Type.Optional(
				StringEnum(REPORT_MODES, {
					description:
						'Chat reporting mode: "periodic" batches peer posts every 60s; "milestones" reports only questions, completions, waiting states, and alerts.',
				}),
			),
		},
		{ additionalProperties: false },
	),
	{
		minItems: 1,
		maxItems: 8,
		description: "Start Teams together. Provide each Team's public goal. Normally omit assignments.",
	},
);

export type TeamPlan = Static<typeof teamPlans>[number];

/** Validate the whole batch before starting even the first peer. */
export function checkPlans(
	plans: TeamPlan[],
	active: Set<string>,
	enabled: string[],
	founders: readonly string[],
	modelRegistry?: ModelRegistry,
): TeamPlan[] {
	return plans.map((plan) => {
		const name = plan.name.trim();
		if (!/^[\p{L}\p{N}_-]{1,32}$/u.test(name)) throw new Error("组名限 1–32 个汉字、字母、数字、下划线或短横线。");
		if (active.has(name)) throw new Error(`名称重复或仍在使用：${name}`);
		active.add(name);
		const goal = checkedText(plan.goal);
		if (/^(?:only\s+|[!！]?\s*(?:@|\/dm\b))/i.test(goal))
			throw new Error("请提供公开目标，不要用点名或私信启动 Team。");
		if (modelRegistry) {
			if (plan.model !== undefined) assertValidModelSpec(plan.model, modelRegistry, "model");
			if (plan.models !== undefined) {
				if (!plan.models.length) throw new Error("models 不能为空。");
				for (const spec of plan.models) assertValidModelSpec(spec, modelRegistry, "model");
			}
			if (plan.swarmModel !== undefined) assertValidModelSpec(plan.swarmModel, modelRegistry, "swarmModel");
		}
		const owners = new Set<string>();
		let count = 0;
		const assignments = plan.assignments?.map(({ member, tasks }) => {
			const owner = member.trim().replace(/^@/, "");
			if (!founders.includes(owner)) throw new Error(`${name} 的初始成员为 ${founders.join("、")}。`);
			if (owners.has(owner)) throw new Error(`${owner} 只有一个 Swarm，请将任务合并到同一份 tasks。`);
			owners.add(owner);
			count += tasks.length;
			return { member: owner, tasks: tasks.map((task) => checkedText(task)) };
		});
		if ((count || plan.maxAgents) && (!enabled.includes("swarm") || !enabled.includes("board")))
			throw new Error("配置 Swarm 需要启用 swarm 和 board 工具。");
		const maxAgents = plan.maxAgents ?? Math.max(6, count);
		if (count > maxAgents) throw new Error(`${name} 配置了 ${count} 个 Agent，超过上限 ${maxAgents}。`);
		return {
			name,
			goal,
			assignments,
			maxAgents,
			model: plan.model,
			models: plan.models,
			thinkingLevel: plan.thinkingLevel,
			swarmModel: plan.swarmModel,
			swarmThinkingLevel: plan.swarmThinkingLevel,
			readOnly: plan.readOnly,
			reportMode: plan.reportMode,
		};
	});
}
