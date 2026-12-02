// The working indicator above the composer and the quiet status strip below it: extension statuses, context meter, cost.
import type { ReactNode } from "react";
import { formatDuration, formatTokens } from "../model/text.ts";
import type { TranscriptItem } from "../model/transcript.ts";
import { Ansi } from "./ansi.tsx";
import { useNow, useStore } from "./hooks.ts";
import { runSummary } from "./messages.tsx";

/** How long "Thought for 3s" stays after a thinking run ends. */
const THOUGHT_NOTICE_MS = 2000;

export function WorkingLine(): ReactNode {
	const store = useStore();
	const { activity } = store;
	const running = activity.runStartedAt !== undefined || activity.compacting === true;
	const thoughtFresh = activity.thought !== undefined && Date.now() - activity.thought.at < THOUGHT_NOTICE_MS;
	const now = useNow(running || thoughtFresh, 100);
	if (store.piStatus?.kind === "starting") {
		return (
			<div className="working-line">
				<span className="status-dot running" />
				<span className="muted">Starting pi…</span>
			</div>
		);
	}
	if (!activity.visible) return null;
	if (!running) {
		return activity.lastRun ? (
			<div className="working-line idle">
				<span className="dim">{runSummary(activity.lastRun.ms, activity.lastRun.outputTokens)}</span>
			</div>
		) : null;
	}
	const customFrames = activity.indicator?.frames;
	const customSpinner =
		customFrames && customFrames.length > 0
			? customFrames[Math.floor(now / (activity.indicator?.intervalMs ?? 80)) % customFrames.length]
			: undefined;
	let label = activity.message ?? "Working…";
	if (activity.compacting) label = "Compacting context…";
	else if (activity.retry) {
		label = `Retrying (${activity.retry.attempt}/${activity.retry.maxAttempts}): ${activity.retry.errorMessage}`;
	} else if (activity.thought && now - activity.thought.at < THOUGHT_NOTICE_MS) {
		label = `Thought for ${Math.max(1, Math.round(activity.thought.ms / 1000))}s`;
	} else if (isThinking(store.transcript.items.at(-1))) label = "Thinking…";
	const elapsed = activity.runStartedAt !== undefined ? formatDuration(now - activity.runStartedAt) : undefined;
	return (
		<div className="working-line active">
			{customSpinner !== undefined ? (
				<span className="accent">{customSpinner}</span>
			) : customFrames?.length === 0 ? null : (
				<span className="status-dot running" />
			)}
			<span className="working-label">{label}</span>
			{elapsed ? <span className="dim">· {elapsed}</span> : null}
			<span className="dim working-hint">Esc to stop</span>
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
	if (!state) return null;
	const usage = stats?.contextUsage;
	const percent = usage?.percent ?? undefined;
	const statuses = [...store.statuses];
	const hasCost = stats !== undefined && stats.cost > 0;
	if (statuses.length === 0 && !usage && !hasCost) {
		return (
			<div className="footer">
				<span className="dim">Enter to send · Shift+Enter for newline · / for commands · ! for shell</span>
			</div>
		);
	}
	const clamped = percent === undefined ? 0 : Math.min(100, Math.max(0, percent));
	const warn = percent !== undefined && percent > 80;
	return (
		<div className="footer">
			<div className="footer-left">
				{statuses.map(([key, text]) => (
					<span className="footer-status" key={key}>
						<Ansi text={text} />
					</span>
				))}
			</div>
			<div className="footer-right">
				{usage ? (
					<button
						type="button"
						className={warn ? "context-meter warning" : "context-meter"}
						title={`${usage.tokens ?? "?"} / ${usage.contextWindow} tokens — click for session stats`}
						onClick={() => void store.openStats()}
					>
						<span className="context-bar">
							<span className="context-bar-fill" style={{ width: `${clamped}%` }} />
						</span>
						<span>
							{percent !== undefined ? `${percent.toFixed(0)}%` : "?"} · {formatTokens(usage.contextWindow)}
						</span>
					</button>
				) : null}
				{hasCost ? (
					<button
						type="button"
						className="footer-stat-btn"
						title="Session statistics"
						onClick={() => void store.openStats()}
					>
						${stats.cost.toFixed(3)}
					</button>
				) : null}
			</div>
		</div>
	);
}
