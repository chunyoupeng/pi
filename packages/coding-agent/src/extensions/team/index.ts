import type { ExtensionContext, ExtensionFactory } from "../../core/extensions/types.ts";
import { serveTeam } from "../../core/team/server.ts";
import { firstMember, Team } from "../../core/team/team.ts";
import { memberFactory } from "./member.ts";
import { constitution, teamTool } from "./tool.ts";

const separateOrchestration = new Set(["agent", "swarm", "board", "goal", "switch_workspace"]);

const teamExtension: ExtensionFactory = (pi) => {
	let current: Team | undefined;
	let page: Awaited<ReturnType<typeof serveTeam>> | undefined;
	let participating = false;
	let closed = false;
	let starting = false;

	// Pi replays tool declarations from the last model request, even if Team ended afterwards.
	function restoreTools(ctx: ExtensionContext): void {
		if (current?.active) return;
		const active = pi.getActiveTools();
		if (!active.includes("team")) return;
		const entry = ctx.sessionManager
			.getBranch()
			.findLast((item) => item.type === "custom" && item.customType === "team-tools");
		if (entry?.type !== "custom" || !Array.isArray(entry.data)) return;
		const restored = active.filter((tool) => tool !== "team");
		for (const tool of separateOrchestration) {
			if (entry.data.includes(tool) && !restored.includes(tool)) restored.push(tool);
		}
		pi.setActiveTools(restored);
	}
	pi.on("session_start", (_event, ctx) => restoreTools(ctx));
	pi.on("session_tree", (_event, ctx) => restoreTools(ctx));
	pi.registerTool(teamTool(firstMember, () => (participating ? current : undefined)));
	pi.registerCommand("team", {
		description: "Start a leaderless team with /team <goal>, or show its local board",
		async handler(args, ctx) {
			if (starting || closed) return;
			if (!args.trim() || current?.active) {
				if (args.trim()) current?.human(args);
				ctx.ui.notify(page ? `Team: ${page.url}` : "Usage: /team <goal>", "info");
				return;
			}
			if (!ctx.isIdle() || ctx.hasPendingMessages()) {
				ctx.ui.notify("Wait for Pi to finish the current run before starting Team.", "warning");
				return;
			}
			const previous = pi.getActiveTools();
			const create = memberFactory(ctx, previous);
			const peers = new Map<string, ReturnType<typeof create>>();
			const team = new Team(args, {
				create(name) {
					peers.set(name, create(name, team));
				},
				deliver(name, text) {
					if (name === firstMember) {
						pi.sendMessage(
							{ customType: "team-notice", content: text, display: true },
							{ triggerTurn: true, deliverAs: "steer" },
						);
					} else {
						peers.get(name)?.deliver(text);
					}
				},
				stop(name) {
					if (name === firstMember) {
						participating = false;
						if (!closed && !ctx.isIdle()) ctx.abort();
					} else {
						peers.get(name)?.stop();
						peers.delete(name);
					}
				},
				record(entry) {
					pi.appendEntry("team-board", entry);
				},
				ended() {
					if (closed) return;
					pi.setActiveTools(previous);
					ctx.ui.setStatus("team", undefined);
					ctx.ui.notify(`Team ${team.snapshot().status}. ${page?.url}`, "info");
				},
			});
			starting = true;
			try {
				const server = await serveTeam(team);
				if (closed) {
					server.close();
					return;
				}
				pi.setActiveTools([...previous.filter((tool) => !separateOrchestration.has(tool)), "team"]);
				if (!pi.getActiveTools().includes("team")) {
					server.close();
					pi.setActiveTools(previous);
					throw new Error("Team requires the team tool. Check --tools and --exclude-tools.");
				}
				pi.appendEntry(
					"team-tools",
					previous.filter((name) => separateOrchestration.has(name)),
				);
				page?.close();
				page = server;
				current = team;
				participating = true;
				ctx.ui.setStatus("team", "Team · /team");
				ctx.ui.notify(`Team: ${server.url}`, "info");
				team.start();
			} finally {
				starting = false;
			}
		},
	});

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
	pi.on("before_agent_start", (event) => {
		if (participating) event.systemPromptOptions.sections.team = constitution(firstMember);
	});
	pi.on("cache_warming_decision", () => {
		if (current?.active) return { action: "stop" };
	});
	pi.on("tool_execution_start", (event) => current?.activity(firstMember, event.toolName));
	pi.on("tool_execution_end", () => current?.activity(firstMember));
	pi.on("agent_settled", (event) => current?.settled(firstMember, event.aborted));
	pi.on("session_shutdown", () => {
		closed = true;
		page?.close();
		current?.shutdown();
	});
};

export default teamExtension;
