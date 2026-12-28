import { randomUUID } from "node:crypto";
import { Box, Markdown, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { defineTool, type ExtensionContext, type ExtensionFactory } from "../../core/extensions/types.ts";
import type { BuildSystemPromptOptions } from "../../core/system-prompt.ts";
import { serveTeam } from "../../core/team/server.ts";
import { type BoardEntry, humanAuthor, messageLimit, Team } from "../../core/team/team.ts";
import { getMarkdownTheme } from "../../modes/interactive/theme/theme.ts";
import { stripAnsi } from "../../utils/ansi.ts";
import { sanitizeBinaryOutput } from "../../utils/shell.ts";
import { memberFactory } from "./member.ts";
import { teamTool } from "./tool.ts";

function formatTeamStatus(team: Team): string {
	const snap = team.snapshot();
	if (snap.status === "completed") return "Team · 本轮已完成 · /team stop";
	if (snap.status === "waiting") return `Team · 等待${snap.humanAuthor} · /team stop`;
	const stalled = snap.members.filter((member) => member.stalled).map((member) => member.name);
	if (stalled.length) return `Team · ${stalled.join("、")} 响应停滞 · /team stop`;
	const running = snap.members.filter((member) => member.state === "running").length;
	const parts = ["Team"];
	if (snap.proposal) {
		parts.push(`投票 #${snap.proposal.id} (${snap.proposal.voted.length}/${snap.proposal.total})`);
	} else {
		parts.push(`${running} 工作中`);
	}
	if (snap.claims.length > 0) parts.push(`${snap.claims.length} 认领`);
	parts.push("/team stop");
	return parts.join(" · ");
}

const teamExtension: ExtensionFactory = (pi) => {
	let current: Team | undefined;
	let page: Awaited<ReturnType<typeof serveTeam>> | undefined;
	let closed = false;
	let starting = false;
	let promptOptions: BuildSystemPromptOptions | undefined;
	const departures = new Map<string, Set<string>>();

	function markDeparted(teamId: string, name: string): void {
		let names = departures.get(teamId);
		if (!names) {
			names = new Set();
			departures.set(teamId, names);
		}
		names.add(name);
	}

	// Resuming a transcript where the host used to be Atlas must not leave its temporary loadout active.
	function restoreSession(ctx: ExtensionContext): void {
		const branch = ctx.sessionManager.getBranch();
		departures.clear();
		for (const item of branch) {
			if (item.type !== "custom" || item.customType !== "team-board") continue;
			const data = item.data;
			if (
				data &&
				typeof data === "object" &&
				"departed" in data &&
				typeof data.departed === "string" &&
				"teamId" in data &&
				typeof data.teamId === "string"
			)
				markDeparted(data.teamId, data.departed);
		}
		const active = pi.getActiveTools();
		if (!active.includes("team")) return;
		const entry = branch.findLast((item) => item.type === "custom" && item.customType === "team-tools");
		if (entry?.type !== "custom" || !Array.isArray(entry.data)) return;
		const restored = active.filter((tool) => tool !== "team");
		for (const tool of ["agent", "swarm", "board", "goal", "switch_workspace"]) {
			if (entry.data.includes(tool) && !restored.includes(tool)) restored.push(tool);
		}
		pi.setActiveTools(restored);
	}
	pi.on("session_start", (_event, ctx) => restoreSession(ctx));
	pi.on("session_tree", (_event, ctx) => restoreSession(ctx));
	pi.on("before_agent_start", (event) => {
		promptOptions = event.systemPromptOptions;
	});
	// Register for --tools / --exclude-tools without activating the tool on the host.
	pi.registerTool(teamTool());
	pi.registerTool(
		defineTool({
			name: "team_start",
			label: "Start Team",
			exposure: "model-only",
			executionMode: "sequential",
			description:
				"Only when the user explicitly asks to start Pi Team: hand off a self-contained public goal to three autonomous background peers. Call alone as the final action. The user then talks to the team directly.",
			promptSnippet: "Start Pi Team from an agreed public brief and end your turn",
			promptGuidelines: [
				"Use team_start only on an explicit request to launch Team, not for discussion, drafting, or ordinary delegation. Clarify blocking ambiguities first. In the user's language turn the conversation into a standalone goal with relevant context, constraints, deliverables and acceptance checks. Omit secrets and private chat; do not invent scope or permissions. Call it alone and stop; do not supervise or poll.",
			],
			parameters: Type.Object(
				{
					goal: Type.String({
						minLength: 1,
						maxLength: messageLimit,
						description: "Public brief. Peers do not see this conversation.",
					}),
				},
				{ additionalProperties: false },
			),
			async execute(_id, { goal }, signal, _update, ctx) {
				if (!ctx.hasUI) throw new Error("Team requires an interactive session.");
				if (!promptOptions || promptOptions.cwd !== ctx.cwd)
					throw new Error("Start Team in a new turn in the current workspace.");
				const last = ctx.sessionManager
					.getBranch()
					.findLast((item) => item.type === "message" && item.message.role === "assistant");
				if (
					last?.type === "message" &&
					last.message.role === "assistant" &&
					last.message.content.filter((block) => block.type === "toolCall").length > 1
				)
					throw new Error("Call team_start alone, without other tools.");
				await start(goal.trim(), ctx, promptOptions, signal);
				return {
					content: [{ type: "text", text: "Team 已接手。输入 /team 查看面板，/team stop 返回普通对话。" }],
					details: undefined,
					terminate: true,
				};
			},
		}),
	);
	pi.registerEntryRenderer<BoardEntry & { teamId?: string }>("team-board", ({ data }, _options, theme) => {
		if (!data) return;
		const time = new Date(data.time).toTimeString().slice(0, 5);
		const isHuman = data.author === humanAuthor || data.author === "Human" || data.author === current?.humanAuthor;
		const color = isHuman ? "success" : data.author === "System" ? "muted" : "accent";
		const audience =
			data.kind === "announcement"
				? " · 全员提醒"
				: data.kind === "mention"
					? " · 公开点名"
					: data.kind === "message"
						? " · 公开留言"
						: "";
		const header = (name: string) =>
			new Text(
				`${theme.fg(color, theme.bold(`● ${name}`))} ${theme.fg("dim", `#${data.seq} · ${time}${audience}`)}`,
				0,
				0,
			);
		const text = sanitizeBinaryOutput(stripAnsi(data.text)).replace(/\r/g, "");
		const box = new Box(1, 0);
		const original = header(data.author);
		let departed: Text | undefined;
		box.addChild({
			render(width) {
				if (!data.teamId || !departures.get(data.teamId)?.has(data.author)) return original.render(width);
				departed ??= header(`${data.author}（已离职）`);
				return departed.render(width);
			},
			invalidate() {
				original.invalidate();
				departed?.invalidate();
			},
		});
		box.addChild(new Markdown(text, 0, 0, getMarkdownTheme()));
		return box;
	});
	pi.registerCommand("dm", {
		description: "Private Team message: /dm @Name <text>",
		async handler(args, ctx) {
			if (!current?.active) {
				ctx.ui.notify("请先启动团队。私信未发送。", "warning");
				return;
			}
			current.human(args, { targeted: true });
		},
	});
	pi.registerCommand("team", {
		description:
			"Start with /team <goal>, plain text posts quietly, @Name or @all alerts publicly, /dm for private mail, /team for URL, /team stop",
		async handler(args, ctx) {
			if (starting || closed) return;
			const text = args.trim();
			if (text === "stop") {
				if (current?.active) current.shutdown();
				else ctx.ui.notify("No active Team.", "info");
				return;
			}
			if (!text) {
				ctx.ui.notify(page ? `Team: ${page.url}` : "Usage: /team <goal>", "info");
				return;
			}
			if (current?.active) {
				if (text.startsWith("only ")) {
					current.human(text.slice(5), { targeted: true });
				} else {
					current.human(text);
				}
				return;
			}
			if (/^(?:only\s+|[!！]?\s*(?:@|\/dm\b))/.test(text)) {
				ctx.ui.notify("请先用 /team <公开目标> 启动团队，再点名或发送私信。", "warning");
				return;
			}
			if (!ctx.isIdle() || ctx.hasPendingMessages()) {
				ctx.ui.notify("Wait for Pi to finish the current run before starting Team.", "warning");
				return;
			}
			await start(text, ctx, ctx.getSystemPromptOptions());
		},
	});

	async function start(
		text: string,
		ctx: ExtensionContext,
		options: BuildSystemPromptOptions,
		signal?: AbortSignal,
	): Promise<void> {
		if (starting || closed || current?.active) throw new Error("Team is already running or unavailable.");
		if (/^(?:only\s+|[!！]?\s*(?:@|\/dm\b))/.test(text))
			throw new Error("Team needs a public goal, not a private message or mention.");
		if (!pi.getAllTools().some((tool) => tool.name === "team")) {
			throw new Error("Team requires the team tool. Check --tools and --exclude-tools.");
		}
		const settings = pi.getSettings();
		const create = memberFactory(ctx, pi.getActiveTools(), settings, options);
		const teamId = randomUUID();
		const peers = new Map<string, ReturnType<typeof create>>();
		let activeServer: Awaited<ReturnType<typeof serveTeam>> | undefined;
		const team = new Team(
			text,
			{
				create(name) {
					peers.set(name, create(name, team));
				},
				deliver(name, message, entry, priority) {
					peers.get(name)?.deliver(message, entry, priority);
				},
				trace(event) {
					pi.appendEntry("team-event", { time: Date.now(), ...event });
				},
				pause(name) {
					peers.get(name)?.pause();
				},
				stop(name) {
					peers.get(name)?.stop();
					peers.delete(name);
				},
				record(entry) {
					if (entry.departed) markDeparted(teamId, entry.departed);
					pi.appendEntry("team-board", { ...entry, teamId });
				},
				changed() {
					if (!closed && current === team && team.active) {
						ctx.ui.setStatus("team", formatTeamStatus(team));
					}
					activeServer?.notify();
				},
				ended() {
					if (!closed) ctx.ui.setStatus("team", undefined);
					activeServer?.notify();
				},
			},
			settings.team,
		);
		starting = true;
		try {
			const server = await serveTeam(team);
			if (closed || signal?.aborted || ctx.hasPendingMessages()) {
				server.close();
				throw new Error("Team start cancelled: session closed, aborted, or new input pending.");
			}
			activeServer = server;
			page?.close();
			page = server;
			current = team;
			try {
				team.start();
			} catch (error) {
				team.shutdown();
				server.close();
				page = undefined;
				throw error;
			}
			ctx.ui.notify(`Team: ${server.url}`, "info");
		} finally {
			starting = false;
		}
	}

	pi.on("input", (event, ctx) => {
		if (!current?.active || event.source === "extension") return;
		try {
			if (event.images?.length) throw new Error("The Team board accepts text only.");
			current.human(event.text);
		} catch (error) {
			ctx.ui.notify(error instanceof Error ? error.message : String(error), "warning");
		}
		return { action: "handled" };
	});
	pi.on("cache_warming_decision", () => {
		if (current?.active) return { action: "stop" };
	});
	pi.on("session_shutdown", () => {
		closed = true;
		page?.close();
		current?.shutdown();
	});
};

export default teamExtension;
