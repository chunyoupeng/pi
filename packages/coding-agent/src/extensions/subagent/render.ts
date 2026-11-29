// TUI rendering for the agent tool, subagent notifications, the footer status, and /agents.
import { Box, type Component, Markdown, Text } from "@earendil-works/pi-tui";
import type { MessageRenderOptions } from "../../core/extensions/types.ts";
import type { CustomMessage } from "../../core/messages.ts";
import { getMarkdownTheme, type Theme, type ThemeColor } from "../../modes/interactive/theme/theme.ts";
import {
	formatRunStats,
	type SubagentNotificationDetails,
	type SubagentSnapshot,
	type SubagentStatus,
	type SubagentToolDetails,
} from "./types.ts";

/** Reset outer faint/foreground SGR when rendered inside status notifications. */
const SGR_NORMAL_RESET = "\x1b[22;39m";

function statusColor(status: SubagentStatus): ThemeColor {
	switch (status) {
		case "running":
			return "accent";
		case "completed":
			return "success";
		case "failed":
			return "error";
		case "stopped":
			return "warning";
	}
}

function statusMarker(status: SubagentStatus): string {
	switch (status) {
		case "running":
			return "●";
		case "completed":
			return "✓";
		case "failed":
			return "✗";
		case "stopped":
			return "-";
	}
}

/** One run as a single line: marker, id, type, description, state. */
export function renderRunRow(run: SubagentSnapshot, theme: Theme): string {
	const color = statusColor(run.status);
	const state = run.status === "running" ? (run.activity ?? "starting") : run.status;
	return (
		`${theme.style(`${statusMarker(run.status)} ${run.id}`, { fg: color, bold: true })} ` +
		`${theme.fg("muted", run.type)} ${theme.fg("text", run.description)} ` +
		theme.fg("dim", `(${state}, ${formatRunStats(run)})`)
	);
}

export function renderThemedRunList(runs: readonly SubagentSnapshot[], theme: Theme): string {
	if (runs.length === 0) return theme.fg("dim", "No subagents.");
	return runs.map((run) => `${SGR_NORMAL_RESET}${renderRunRow(run, theme)}`).join("\n");
}

export function renderSubagentFooterStatus(running: number, theme: Theme): string {
	return `${theme.fg("muted", "agents:")} ${theme.fg("accent", `● ${running} running`)}`;
}

export function renderAgentToolCall(
	args: { description?: string; subagent_type?: string; run_in_background?: boolean },
	theme: Theme,
): Text {
	let text = `${theme.fg("toolTitle", theme.bold("agent "))}${theme.fg("muted", args.subagent_type ?? "general-purpose")}`;
	if (args.description) text += ` ${theme.fg("text", args.description)}`;
	if (args.run_in_background === false) text += ` ${theme.fg("dim", "(foreground)")}`;
	return new Text(text, 0, 0);
}

export function renderAgentToolResult(
	result: { content: Array<{ type: string; text?: string }>; details?: SubagentToolDetails },
	options: { expanded: boolean },
	theme: Theme,
): Component {
	const run = result.details?.run;
	if (!run) {
		const first = result.content[0];
		return new Text(theme.fg("error", first?.type === "text" && first.text ? first.text : ""), 0, 0);
	}
	if (run.status === "running") {
		const label = run.background ? "running in the background" : (run.activity ?? "starting");
		return new Text(
			`${theme.fg("accent", `● ${run.id}`)} ${theme.fg("dim", `${label} · ${formatRunStats(run)}`)}`,
			0,
			0,
		);
	}
	return renderFinishedRun(run, options.expanded, theme);
}

export function renderSubagentNotification(
	message: CustomMessage<SubagentNotificationDetails>,
	options: MessageRenderOptions,
	theme: Theme,
): Component | undefined {
	const run = message.details?.run;
	if (!run) return undefined;
	const box = new Box(options.outputPad, 1, (t) => theme.bg("customMessageBg", t));
	box.addChild(renderFinishedRun(run, options.expanded, theme));
	return box;
}

function renderFinishedRun(run: SubagentSnapshot, expanded: boolean, theme: Theme): Component {
	const header = renderRunRow(run, theme);
	if (run.status === "failed") {
		return new Text(`${header}\n${theme.fg("error", run.error ?? "unknown error")}`, 0, 0);
	}
	if (!expanded || !run.report) return new Text(header, 0, 0);
	const box = new Box(0, 0);
	box.addChild(new Text(header, 0, 0));
	box.addChild(new Markdown(run.report, 0, 0, getMarkdownTheme()));
	return box;
}
