import { Box, Markdown, Text } from "@earendil-works/pi-tui";
import type { ExtensionContext, ExtensionFactory } from "../../core/extensions/types.ts";
import { serveTeam } from "../../core/team/server.ts";
import { type BoardEntry, humanAuthor, Team } from "../../core/team/team.ts";
import { getMarkdownTheme } from "../../modes/interactive/theme/theme.ts";
import { stripAnsi } from "../../utils/ansi.ts";
import { sanitizeBinaryOutput } from "../../utils/shell.ts";
import { memberFactory } from "./member.ts";
import { teamTool } from "./tool.ts";

function formatTeamStatus(team: Team): string {
	const snap = team.snapshot();
	if (snap.status === "completed") return "Team · 本轮已完成 · /team stop";
	if (snap.status === "waiting") return `Team · 等待${snap.humanAuthor} · /team stop`;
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

	// Resuming a transcript where the host used to be Atlas must not leave its temporary loadout active.
	function restoreTools(ctx: ExtensionContext): void {
		const active = pi.getActiveTools();
		if (!active.includes("team")) return;
		const entry = ctx.sessionManager
			.getBranch()
			.findLast((item) => item.type === "custom" && item.customType === "team-tools");
		if (entry?.type !== "custom" || !Array.isArray(entry.data)) return;
		const restored = active.filter((tool) => tool !== "team");
		for (const tool of ["agent", "swarm", "board", "goal", "switch_workspace"]) {
			if (entry.data.includes(tool) && !restored.includes(tool)) restored.push(tool);
		}
		pi.setActiveTools(restored);
	}
	pi.on("session_start", (_event, ctx) => restoreTools(ctx));
	pi.on("session_tree", (_event, ctx) => restoreTools(ctx));
	// Register for --tools / --exclude-tools without activating the tool on the host.
	pi.registerTool(teamTool());
	pi.registerEntryRenderer<BoardEntry>("team-board", ({ data }, _options, theme) => {
		if (!data) return;
		const time = new Date(data.time).toTimeString().slice(0, 5);
		const isHuman = data.author === humanAuthor || data.author === "Human" || data.author === current?.humanAuthor;
		const color = isHuman ? "success" : data.author === "System" ? "muted" : "accent";
		const header = `${theme.fg(color, theme.bold(`● ${data.author}`))} ${theme.fg("dim", `#${data.seq} · ${time}`)}`;
		const text = sanitizeBinaryOutput(stripAnsi(data.text)).replace(/\r/g, "");
		const box = new Box(1, 0);
		box.addChild(new Text(header, 0, 0));
		box.addChild(new Markdown(text, 0, 0, getMarkdownTheme()));
		return box;
	});
	pi.registerCommand("team", {
		description: "Start background peers with /team <goal>, /team only @Name <msg>, show URL, or /team stop",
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
			if (!ctx.isIdle() || ctx.hasPendingMessages()) {
				ctx.ui.notify("Wait for Pi to finish the current run before starting Team.", "warning");
				return;
			}
			if (!pi.getAllTools().some((tool) => tool.name === "team")) {
				throw new Error("Team requires the team tool. Check --tools and --exclude-tools.");
			}
			const settings = pi.getSettings();
			const create = memberFactory(ctx, pi.getActiveTools(), settings);
			const peers = new Map<string, ReturnType<typeof create>>();
			let activeServer: Awaited<ReturnType<typeof serveTeam>> | undefined;
			const team = new Team(
				text,
				{
					create(name) {
						peers.set(name, create(name, team));
					},
					deliver(name, message) {
						peers.get(name)?.deliver(message);
					},
					pause(name) {
						peers.get(name)?.pause();
					},
					stop(name) {
						peers.get(name)?.stop();
						peers.delete(name);
					},
					record(entry) {
						pi.appendEntry("team-board", entry);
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
				if (closed) {
					server.close();
					return;
				}
				activeServer = server;
				page?.close();
				page = server;
				current = team;
				ctx.ui.setStatus("team", formatTeamStatus(team));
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
