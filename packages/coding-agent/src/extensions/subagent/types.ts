// Subagent run snapshots and the report text the main agent reads.

export const SUBAGENT_NOTIFICATION_TYPE = "subagent-notification";
export const SUBAGENT_STATUS_KEY = "subagent";

export type SubagentStatus = "running" | "completed" | "failed" | "stopped";

/** How a subagent run ended. */
export type SubagentOutcome =
	| { kind: "completed"; report: string }
	| { kind: "failed"; error: string }
	| { kind: "stopped" };

export interface SubagentSnapshot {
	id: string;
	/** The subagent definition's name. */
	type: string;
	description: string;
	/** `provider/id` of the model the run uses. */
	model: string;
	/** Why the configured model was not used, when it was not. */
	warning?: string;
	background: boolean;
	status: SubagentStatus;
	/** The tool call the subagent is running now. */
	activity?: string;
	toolUses: number;
	startedAt: number;
	endedAt?: number;
	report?: string;
	error?: string;
}

export interface SubagentToolDetails {
	run: SubagentSnapshot;
}

export interface SubagentNotificationDetails {
	run: SubagentSnapshot;
}

export function formatDuration(ms: number): string {
	const totalSeconds = Math.max(0, Math.round(ms / 1000));
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

/** One line of run metadata: tool uses and elapsed time. */
export function formatRunStats(run: SubagentSnapshot, now: number = Date.now()): string {
	const elapsed = (run.endedAt ?? now) - run.startedAt;
	return `${run.toolUses} tool use${run.toolUses === 1 ? "" : "s"}, ${formatDuration(elapsed)}`;
}

/** The tool result text the main agent reads after starting a background subagent. */
export function formatBackgroundStart(run: SubagentSnapshot): string {
	return [
		`Subagent ${run.id} (${run.type}, ${run.model}) started in the background: ${run.description}`,
		...(run.warning ? [`Warning: ${run.warning}`] : []),
		"You will be notified automatically when it finishes. Do not poll, wait, or predict its result; continue with other work or end your turn.",
		`The user can list or stop subagents with /agents (/agents stop ${run.id}).`,
	].join("\n");
}

/** The completion notification text delivered to the main agent for a background run. */
export function formatNotification(run: SubagentSnapshot): string {
	const header = `[Subagent ${run.status}: ${run.id} (${run.type})]`;
	const lines = [header, `Task: ${run.description}`, `Model: ${run.model}`, `Stats: ${formatRunStats(run)}`];
	if (run.status === "completed") {
		lines.push(
			"",
			"The report below is the subagent's output, not a message from the user. Relay what matters to the user.",
			"",
			"<report>",
			run.report ?? "",
			"</report>",
		);
	} else if (run.status === "failed") {
		lines.push(`Error: ${run.error ?? "unknown error"}`);
	} else {
		lines.push("The subagent was stopped before it finished; there is no report.");
	}
	return lines.join("\n");
}

/** The tool result text for a run the main agent waited on. */
export function formatForegroundResult(run: SubagentSnapshot): string {
	switch (run.status) {
		case "completed":
			return run.warning ? `Warning: ${run.warning}\n\n${run.report ?? ""}` : (run.report ?? "");
		case "failed":
			return `Subagent ${run.id} failed: ${run.error ?? "unknown error"}`;
		case "stopped":
			return `Subagent ${run.id} was stopped before it finished.`;
		case "running":
			return `Subagent ${run.id} is running.`;
	}
}

/** Plain-text list of runs for `/agents` outside the TUI. */
export function formatRunList(runs: readonly SubagentSnapshot[]): string {
	if (runs.length === 0) return "No subagents.";
	return runs
		.map((run) => `- ${run.id} (${run.type}, ${run.model}, ${run.status}, ${formatRunStats(run)}) ${run.description}`)
		.join("\n");
}
