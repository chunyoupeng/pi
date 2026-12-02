// Message rows: user prompts, assistant prose with collapsible thinking cards, extension messages, `!` bash,
// compaction and branch summaries, and notices.
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import type { CustomMessage } from "@earendil-works/pi-coding-agent/core/messages.ts";
import type { MemoryDreamMessageDetails } from "@earendil-works/pi-coding-agent/extensions/memory/dream.ts";
import type { SubagentNotificationDetails } from "@earendil-works/pi-coding-agent/extensions/subagent/types.ts";
import type { SwarmNotificationDetails } from "@earendil-works/pi-coding-agent/extensions/swarm/types.ts";
import { type ReactNode, useState } from "react";
import { formatDuration, formatTokens } from "../model/text.ts";
import type { AssistantItem, BashRun } from "../model/transcript.ts";
import { BrainIcon, ChevronDownIcon, ChevronRightIcon } from "./icons.tsx";
import { Markdown } from "./markdown.tsx";
import { OutputText, StatusBullet } from "./tool-block.tsx";
import { SubagentRun } from "./tool-views.tsx";

const BASH_PREVIEW_LINES = 20;

export function UserMessageView({ content }: { content: string | Array<TextContent | ImageContent> }): ReactNode {
	const blocks = typeof content === "string" ? [{ type: "text" as const, text: content }] : content;
	return (
		<div className="user-message">
			{blocks.map((block, index) =>
				block.type === "text" ? (
					// biome-ignore lint/suspicious/noArrayIndexKey: blocks are positional.
					<div className="user-text" key={index}>
						{block.text}
					</div>
				) : (
					// biome-ignore lint/suspicious/noArrayIndexKey: blocks are positional.
					<img className="user-image" key={index} src={`data:${block.mimeType};base64,${block.data}`} alt="" />
				),
			)}
		</div>
	);
}

/** A run of consecutive thinking blocks, or one text block. */
type SegmentPart =
	| { kind: "text"; index: number; text: string }
	| { kind: "thinking"; index: number; text: string; ms: number | undefined; active: boolean };

/**
 * The blocks `[from, to)` of an assistant message; the last segment also shows how the message ended badly.
 * Thinking blocks render as collapsible disclosure cards, defaulting open when `showThinking` is enabled.
 */
export function AssistantSegmentView({
	item,
	showThinking,
	hiddenThinkingLabel,
}: {
	item: AssistantItem;
	showThinking: boolean;
	/** Custom label for collapsed thinking when an extension sets one. */
	hiddenThinkingLabel: string | undefined;
}): ReactNode {
	const { live } = item;
	const parts: SegmentPart[] = [];
	const slice = live.message.content.slice(item.from, item.to);
	slice.forEach((block, offset) => {
		const index = item.from + offset;
		if (block.type === "text" && block.text.trim()) parts.push({ kind: "text", index, text: block.text });
		if (block.type !== "thinking" || !(block.thinking.trim() || block.redacted)) return;
		const text = block.redacted ? "(redacted)" : block.thinking.trim();
		const ms = live.thinkingMs.get(index);
		const active = live.streaming && index === live.message.content.length - 1 && ms === undefined;
		const previous = parts.at(-1);
		if (previous?.kind === "thinking") {
			previous.text = `${previous.text}\n\n${text}`;
			previous.ms = previous.ms === undefined || ms === undefined ? undefined : previous.ms + ms;
			previous.active = previous.active || active;
		} else {
			parts.push({ kind: "thinking", index, text, ms, active });
		}
	});
	const { stopReason, errorMessage } = live.message;
	const failure = item.to === undefined && !live.streaming && (stopReason === "error" || stopReason === "aborted");
	if (parts.length === 0 && !failure) return null;
	return (
		<div className="assistant-message">
			{parts.map((part) =>
				part.kind === "text" ? (
					<div className="assistant-text" key={part.index}>
						<Markdown text={part.text} />
					</div>
				) : (
					<ThinkingCard
						key={part.index}
						text={part.text}
						ms={part.ms}
						active={part.active}
						defaultOpen={showThinking}
						customLabel={hiddenThinkingLabel?.trim()}
					/>
				),
			)}
			{failure ? (
				<div className={stopReason === "aborted" ? "notice warning" : "notice error"}>
					{stopReason === "aborted" ? "Interrupted" : `Error: ${errorMessage ?? "unknown error"}`}
				</div>
			) : null}
		</div>
	);
}

function ThinkingCard({
	text,
	ms,
	active,
	defaultOpen,
	customLabel,
}: {
	text: string;
	ms: number | undefined;
	active: boolean;
	defaultOpen: boolean;
	customLabel: string | undefined;
}): ReactNode {
	const [override, setOverride] = useState<{ global: boolean; open: boolean } | undefined>(undefined);
	const open = override && override.global === defaultOpen ? override.open : defaultOpen;
	const label = active
		? "Thinking…"
		: ms !== undefined
			? `Thought for ${Math.max(1, Math.round(ms / 1000))}s`
			: customLabel || "Thought process";
	return (
		<div className={open ? "thinking-card open" : "thinking-card"}>
			<button
				type="button"
				className="thinking-toggle"
				onClick={() => setOverride({ global: defaultOpen, open: !open })}
			>
				<BrainIcon size={13} className="thinking-icon" />
				<span className="thinking-label">{label}</span>
				<span className="thinking-chevron">
					{open ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
				</span>
			</button>
			{open ? (
				<div className="thinking-body">
					<Markdown text={text} />
				</div>
			) : null}
		</div>
	);
}

/** A message an extension added; known types have their own views, others show their text. */
export function CustomMessageView({ message, expanded }: { message: CustomMessage; expanded: boolean }): ReactNode {
	const text = typeof message.content === "string" ? message.content : textOf(message.content);
	switch (message.customType) {
		case "subagent-notification": {
			const run = (message.details as SubagentNotificationDetails | undefined)?.run;
			if (run) {
				return (
					<div className="custom-message">
						<SubagentRun run={run} expanded={expanded} />
					</div>
				);
			}
			break;
		}
		case "memory-dream": {
			const details = message.details as MemoryDreamMessageDetails | undefined;
			if (details) {
				const meta: string[] = [details.trigger];
				if (details.decayedCount > 0) meta.push(`decayed ${details.decayedCount}`);
				if (details.brokenLinkCount > 0) meta.push(`${details.brokenLinkCount} broken link(s)`);
				return (
					<div className="custom-message">
						<div>
							<b className="accent">memory dream</b> <span className="dim">({meta.join(" · ")})</span>{" "}
							<span className="muted">consolidating session memories</span>
						</div>
						{expanded ? <pre className="tool-output dim">{text}</pre> : null}
					</div>
				);
			}
			break;
		}
		case "swarm-board-notification": {
			const details = message.details as SwarmNotificationDetails | undefined;
			if (details && details.posts.length > 0) {
				return (
					<div className="custom-message">
						<div>
							<b className="accent">[swarm board]</b>{" "}
							<span className="muted">
								{details.posts.length} new message{details.posts.length === 1 ? "" : "s"}
							</span>
						</div>
						{details.posts.map((post) => (
							<div key={post.seq}>
								<span className="dim">
									#{post.seq} [{new Date(post.timestamp).toLocaleTimeString()}]
								</span>{" "}
								<b className="success">@{post.author}</b>
								{post.mentions.length > 0 ? (
									<span className="dim"> → {post.mentions.map((mention) => `@${mention}`).join(" ")}</span>
								) : null}
								: {expanded ? post.body : (post.body.split("\n")[0] ?? "")}
							</div>
						))}
					</div>
				);
			}
			break;
		}
		default:
			break;
	}
	return (
		<div className="custom-message">
			<div className="custom-type">{message.customType}</div>
			<Markdown text={text} />
		</div>
	);
}

export function BashView({ bash, expanded }: { bash: BashRun; expanded: boolean }): ReactNode {
	const failed = !bash.running && (bash.cancelled || (bash.exitCode !== undefined && bash.exitCode !== 0));
	return (
		<div className="tool-block bash-run">
			<div className="tool-header static">
				<StatusBullet status={bash.running ? "running" : failed ? "error" : "done"} />
				<span className="tool-title-line">
					<span className="bash-prompt">{bash.excludeFromContext ? "!!" : "!"}</span> {bash.command}
					{bash.excludeFromContext ? <span className="dim"> (not in context)</span> : null}
				</span>
			</div>
			<div className="tool-body">
				{bash.output ? (
					<OutputText
						text={bash.output.trimEnd()}
						expanded={expanded}
						limit={BASH_PREVIEW_LINES}
						tone={failed ? "error" : "output"}
					/>
				) : null}
				{bash.cancelled ? <div className="warning">Cancelled</div> : null}
				{!bash.running && bash.exitCode !== undefined && bash.exitCode !== 0 ? (
					<div className="error">Exit code {bash.exitCode}</div>
				) : null}
				{bash.truncated && bash.fullOutputPath ? (
					<div className="dim">Full output: {bash.fullOutputPath}</div>
				) : null}
			</div>
		</div>
	);
}

export function SummaryView({
	title,
	summary,
	expanded,
}: {
	title: string;
	summary: string;
	expanded: boolean;
}): ReactNode {
	const [open, setOpen] = useState(false);
	const shown = open || expanded;
	return (
		<div className="summary-divider">
			<button type="button" className="summary-toggle" onClick={() => setOpen(!shown)}>
				<span className="disclosure">{shown ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}</span>
				<span>{title}</span>
			</button>
			{shown ? (
				<div className="summary-body">
					<Markdown text={summary} />
				</div>
			) : null}
		</div>
	);
}

export function compactionTitle(tokensBefore: number | undefined): string {
	return tokensBefore === undefined ? "Context compacted" : `Compacted ${formatTokens(tokensBefore)} tokens`;
}

export function NoticeView({ level, text }: { level: "info" | "warning" | "error"; text: string }): ReactNode {
	return <div className={`notice ${level}`}>{text}</div>;
}

/** `Worked for 12.3s · 42 tok/s`. */
export function runSummary(ms: number, outputTokens: number): string {
	const rate = ms > 0 && outputTokens > 0 ? ` · ${Math.round(outputTokens / (ms / 1000))} tok/s` : "";
	return `Worked for ${formatDuration(ms)}${rate}`;
}

function textOf(content: Array<TextContent | ImageContent>): string {
	return content
		.filter((block): block is TextContent => block.type === "text")
		.map((block) => block.text)
		.join("\n");
}
