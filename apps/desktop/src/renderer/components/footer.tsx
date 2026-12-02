// The working line above the composer and the footer below it: folder, branch, model, thinking level, context
// use, cost, and extension statuses.
import type { ReactNode } from "react";
import { formatDuration, formatTokens, homePath } from "../model/text.ts";
import type { TranscriptItem } from "../model/transcript.ts";
import { Ansi } from "./ansi.tsx";
import { useNow, useStore } from "./hooks.ts";
import { runSummary } from "./messages.tsx";

/** How long "Thought for 3s" stays after a thinking run ends. */
const THOUGHT_NOTICE_MS = 2000;
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export function WorkingLine(): ReactNode {
	const store = useStore();
	const { activity } = store;
	const running = activity.runStartedAt !== undefined || activity.compacting === true;
	const thoughtFresh = activity.thought !== undefined && Date.now() - activity.thought.at < THOUGHT_NOTICE_MS;
	const now = useNow(running || thoughtFresh, 100);
	if (store.piStatus?.kind === "starting") return <div className="working-line dim">Starting pi…</div>;
	if (!activity.visible) return <div className="working-line" />;
	if (!running) {
		return activity.lastRun ? (
			<div className="working-line dim">{runSummary(activity.lastRun.ms, activity.lastRun.outputTokens)}</div>
		) : (
			<div className="working-line" />
		);
	}
	const frames = activity.indicator?.frames ?? SPINNER;
	const spinner =
		frames.length > 0 ? frames[Math.floor(now / (activity.indicator?.intervalMs ?? 80)) % frames.length] : "";
	let label = activity.message ?? "Working…";
	if (activity.compacting) label = "Compacting context…";
	else if (activity.retry) {
		label = `Retrying (${activity.retry.attempt}/${activity.retry.maxAttempts}): ${activity.retry.errorMessage}`;
	} else if (activity.thought && now - activity.thought.at < THOUGHT_NOTICE_MS) {
		label = `Thought for ${Math.max(1, Math.round(activity.thought.ms / 1000))}s`;
	} else if (isThinking(store.transcript.items.at(-1))) label = "Thinking…";
	const elapsed = activity.runStartedAt !== undefined ? ` · ${formatDuration(now - activity.runStartedAt)}` : "";
	return (
		<div className="working-line">
			<span className="accent">{spinner}</span> {label}
			<span className="dim">{elapsed} · esc to interrupt</span>
		</div>
	);
}

function isThinking(item: TranscriptItem | undefined): boolean {
	if (!item || item.type !== "assistant" || !item.live.streaming) return false;
	const last = item.live.message.content.at(-1);
	return last?.type === "thinking" && !item.live.thinkingMs.has(item.live.message.content.length - 1);
}

export function Footer(): ReactNode {
	const store = useStore();
	const { state, stats } = store;
	if (!state) return <div className="footer" />;
	const usage = stats?.contextUsage;
	const percent = usage?.percent ?? undefined;
	return (
		<div className="footer">
			<span className="footer-item" title={state.cwd}>
				{homePath(state.cwd, store.home)}
			</span>
			{store.gitBranch ? <span className="footer-item accent">⎇ {store.gitBranch}</span> : null}
			{state.sessionName ? <span className="footer-item">{state.sessionName}</span> : null}
			<span className="footer-spacer" />
			{[...store.statuses].map(([key, text]) => (
				<span className="footer-item" key={key}>
					<Ansi text={text} />
				</span>
			))}
			{usage ? (
				<span
					className={percent !== undefined && percent > 80 ? "footer-item warning" : "footer-item"}
					title={`${usage.tokens ?? "?"} / ${usage.contextWindow} tokens`}
				>
					{percent !== undefined ? `${percent.toFixed(0)}%` : "?"} of {formatTokens(usage.contextWindow)}
				</span>
			) : null}
			{stats && stats.cost > 0 ? <span className="footer-item">${stats.cost.toFixed(3)}</span> : null}
			<button type="button" className="footer-button" onClick={() => void store.openModels()} title="Choose model">
				{state.model ? `${state.model.provider}/${state.model.id}` : "no model"}
			</button>
			{store.thinkingLevels.length > 1 ? (
				<select
					className="footer-select"
					value={state.thinkingLevel}
					title="Thinking level"
					onChange={(event) => {
						const level = store.thinkingLevels.find((candidate) => candidate === event.target.value);
						if (level) void store.setThinkingLevel(level);
					}}
				>
					{store.thinkingLevels.map((level) => (
						<option key={level} value={level}>
							thinking: {level}
						</option>
					))}
				</select>
			) : null}
		</div>
	);
}
