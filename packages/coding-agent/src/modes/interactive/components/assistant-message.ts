import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
	type Component,
	Container,
	Markdown,
	type MarkdownTheme,
	MouseRegion,
	Spacer,
	Text,
	truncateToWidth,
	visibleWidth,
} from "@earendil-works/pi-tui";
import type { MarkdownTransformer } from "../../../core/extensions/types.ts";
import { stripAnsi } from "../../../utils/ansi.ts";
import { getMarkdownTheme, theme } from "../theme/theme.ts";
import { createMarkdownTransform } from "./markdown-transform.ts";

const OSC133_ZONE_START = "\x1b]133;A\x07";
const OSC133_ZONE_END = "\x1b]133;B\x07";
const OSC133_ZONE_FINAL = "\x1b]133;C\x07";

/** Throttle interval for streamed Markdown flushes. */
const STREAM_FLUSH_MS = 2024;
const THINKING_OPEN_TAG = "<thinking>";
const THINKING_CLOSE_TAG = "</thinking>";

/** Remove raw thinking-tag blocks accidentally emitted as ordinary assistant text. */
export function stripThinkingTagBlocks(text: string, isStreaming = false): string {
	const lowerText = text.toLowerCase();
	let output = "";
	let cursor = 0;

	while (cursor < text.length) {
		const openIndex = lowerText.indexOf(THINKING_OPEN_TAG, cursor);
		const closeIndex = lowerText.indexOf(THINKING_CLOSE_TAG, cursor);

		if (closeIndex !== -1 && (openIndex === -1 || closeIndex < openIndex)) {
			output += text.slice(cursor, closeIndex);
			cursor = closeIndex + THINKING_CLOSE_TAG.length;
			continue;
		}
		if (openIndex === -1) {
			output += text.slice(cursor);
			break;
		}

		output += text.slice(cursor, openIndex);
		const endIndex = lowerText.indexOf(THINKING_CLOSE_TAG, openIndex + THINKING_OPEN_TAG.length);
		if (endIndex === -1) {
			return output;
		}
		cursor = endIndex + THINKING_CLOSE_TAG.length;
	}

	if (isStreaming) {
		const lowerOutput = output.toLowerCase();
		for (let length = Math.min(THINKING_OPEN_TAG.length - 1, output.length); length > 0; length--) {
			if (lowerOutput.endsWith(THINKING_OPEN_TAG.slice(0, length))) {
				return output.slice(0, -length);
			}
		}
	}
	return output;
}

/**
 * A Markdown block of the last update. The next update reuses it at the same position for the same kind of content, so
 * a streamed answer keeps the blocks it already rendered, also once the stream ends.
 */
interface MarkdownSlot {
	kind: "text" | "thinking";
	markdown: Markdown;
}

/**
 * Component that renders a complete assistant message
 */
export class AssistantMessageComponent extends Container {
	private contentContainer: Container;
	private hideThinkingBlock: boolean;
	private markdownTheme: MarkdownTheme;
	private outputPad: number;
	private hiddenThinkingLabel: string;
	private markdownTransformers: readonly MarkdownTransformer[];
	private lastMessage?: AssistantMessage;
	private hasToolCalls = false;
	private thinkingExpanded = false;
	private isStreaming = false;
	private flushTimer: ReturnType<typeof setTimeout> | undefined;
	private pendingFlush = false;
	private messageId?: string;
	private timestamp?: string;
	private thinkingVisibilityOverrides = new Map<number, boolean>();
	private hoveredThinkingRun: number | undefined;
	private hoveredThinkingRegion: MouseRegion | undefined;
	private markdownSlots: MarkdownSlot[] = [];
	/** First content block rendered; earlier blocks were already shown by a component split off mid-stream. */
	private contentStart = 0;
	private renderCache?: {
		source: readonly string[];
		width: number;
		outputPad: number;
		hasToolCalls: boolean;
		lines: readonly string[];
	};

	constructor(
		message?: AssistantMessage,
		hideThinkingBlock = false,
		markdownTheme: MarkdownTheme = getMarkdownTheme(),
		hiddenThinkingLabel = "Thinking...",
		outputPad = 1,
		markdownTransformers: readonly MarkdownTransformer[] = [],
		messageId?: string,
		timestamp?: string,
	) {
		super();

		this.hideThinkingBlock = hideThinkingBlock;
		this.markdownTheme = markdownTheme;
		this.outputPad = outputPad;
		this.hiddenThinkingLabel = hiddenThinkingLabel;
		this.markdownTransformers = markdownTransformers;
		this.messageId = messageId;
		this.timestamp = timestamp;

		// Container for text/thinking content
		this.contentContainer = new Container();
		this.addChild(this.contentContainer);

		if (message) {
			this.updateContent(message);
		}
	}

	override invalidate(): void {
		super.invalidate();
		this.renderCache = undefined;
		if (this.lastMessage) {
			this.applyContent(this.lastMessage);
		}
	}

	setExpanded(expanded: boolean): void {
		if (this.thinkingExpanded === expanded) return;
		this.thinkingExpanded = expanded;
		if (this.lastMessage) {
			this.applyContent(this.lastMessage);
		}
	}

	setHideThinkingBlock(hide: boolean): void {
		this.hideThinkingBlock = hide;
		this.thinkingVisibilityOverrides.clear();
		if (this.lastMessage) {
			this.applyContent(this.lastMessage);
		}
	}

	setHiddenThinkingLabel(label: string): void {
		this.hiddenThinkingLabel = label;
		if (this.lastMessage) this.applyContent(this.lastMessage);
	}

	setOutputPad(padding: number): void {
		this.outputPad = padding;
		// Markdown takes its padding at construction.
		this.markdownSlots = [];
		if (this.lastMessage) {
			this.applyContent(this.lastMessage);
		}
	}

	/** Render only content blocks from `index` onward. */
	setContentStart(index: number): void {
		this.contentStart = index;
		if (this.lastMessage) {
			this.applyContent(this.lastMessage);
		}
	}

	/** True when this message currently renders at least one visible block (text, thinking, or error notice). */
	hasVisibleContent(): boolean {
		return this.contentContainer.children.length > 0;
	}

	/** Mark whether this component is receiving live stream updates. */
	setStreaming(streaming: boolean): void {
		this.isStreaming = streaming;
		if (!streaming) {
			this.flushPending(true);
		}
	}

	override render(width: number): readonly string[] {
		const prefixSymbol = "⏺";
		const prefixString = `${theme.fg("text", prefixSymbol)} `;
		const prefixWidth = visibleWidth(prefixSymbol) + 1;
		const maxPadding = Math.max(0, Math.floor((width - prefixWidth) / 2));
		const outputPad = Math.min(this.outputPad, maxPadding);
		const contentWidth = Math.max(1, width - outputPad * 2 - prefixWidth);

		const childLines = this.contentContainer.render(contentWidth);
		if (childLines.length === 0) {
			return [];
		}

		if (
			this.renderCache &&
			this.renderCache.source === childLines &&
			this.renderCache.width === width &&
			this.renderCache.outputPad === outputPad &&
			this.renderCache.hasToolCalls === this.hasToolCalls
		) {
			return this.renderCache.lines;
		}

		const leftPad = " ".repeat(outputPad);
		const rightPad = " ".repeat(outputPad);
		const continuationIndent = " ".repeat(prefixWidth);

		const lines: string[] = [];
		let firstContentSeen = false;
		for (let i = 0; i < childLines.length; i++) {
			const raw = childLines[i];
			if (!firstContentSeen) {
				if (stripAnsi(raw).trim().length === 0) {
					lines.push(truncateToWidth(`${leftPad}${raw}${rightPad}`, width));
					continue;
				}
				firstContentSeen = true;
				lines.push(truncateToWidth(`${leftPad}${prefixString}${raw}${rightPad}`, width));
			} else {
				lines.push(truncateToWidth(`${leftPad}${continuationIndent}${raw}${rightPad}`, width));
			}
		}

		if (!this.hasToolCalls && lines.length > 0) {
			if (lines.length === 1) {
				lines[0] = OSC133_ZONE_START + OSC133_ZONE_END + OSC133_ZONE_FINAL + lines[0];
			} else {
				lines[0] = OSC133_ZONE_START + lines[0];
				lines[lines.length - 1] = OSC133_ZONE_END + OSC133_ZONE_FINAL + lines[lines.length - 1];
			}
		}

		this.renderCache = {
			source: childLines,
			width,
			outputPad,
			hasToolCalls: this.hasToolCalls,
			lines,
		};
		return lines;
	}

	/**
	 * Update displayed content. While streaming, flushes are throttled.
	 * Pass isStreaming=false (or call setStreaming(false)) to flush immediately.
	 */
	updateContent(message: AssistantMessage, isStreaming = this.isStreaming): void {
		this.lastMessage = message;
		this.isStreaming = isStreaming;

		if (!this.isStreaming) {
			this.flushPending(true);
			this.applyContent(message);
			return;
		}

		this.pendingFlush = true;
		const shouldFlushNow = this.shouldFlushForMessage(message);
		if (shouldFlushNow) {
			this.flushPending(true);
			return;
		}

		if (this.flushTimer === undefined) {
			this.flushTimer = setTimeout(() => {
				this.flushTimer = undefined;
				this.flushPending(false);
			}, STREAM_FLUSH_MS);
		}
	}

	dispose(): void {
		if (this.flushTimer !== undefined) {
			clearTimeout(this.flushTimer);
			this.flushTimer = undefined;
		}
	}

	private shouldFlushForMessage(message: AssistantMessage): boolean {
		if (message.content.some((c) => c.type === "toolCall")) {
			return true;
		}
		if (message.stopReason === "length" || message.stopReason === "error" || message.stopReason === "aborted") {
			return true;
		}
		// const text = message.content
		// 	.filter((c): c is Extract<typeof c, { type: "text" }> => c.type === "text")
		// 	.map((c) => c.text)
		// 	.join("");
		// return text.endsWith("\n\n") || text.endsWith("\n");
		return false;
	}

	private flushPending(force: boolean): void {
		if (this.flushTimer !== undefined) {
			clearTimeout(this.flushTimer);
			this.flushTimer = undefined;
		}
		if (!this.pendingFlush && !force) {
			return;
		}
		this.pendingFlush = false;
		if (this.lastMessage) {
			this.applyContent(this.lastMessage);
		}
	}

	private applyContent(message: AssistantMessage): void {
		this.contentContainer.clear();
		const previousSlots = this.markdownSlots;
		this.markdownSlots = [];
		const markdownBlock = (kind: MarkdownSlot["kind"], text: string, create: () => Markdown): Markdown => {
			const slot = previousSlots[this.markdownSlots.length];
			const markdown = slot?.kind === kind ? slot.markdown : create();
			markdown.setText(text);
			this.markdownSlots.push({ kind, markdown });
			return markdown;
		};

		const showThinking = !this.hideThinkingBlock && this.thinkingExpanded;
		const displayText = (text: string) => stripThinkingTagBlocks(text, this.isStreaming);

		// Spacers are added lazily, right before the next visible content block. This puts a blank
		// line before the first visible block and after each visible thinking run that is followed
		// by more visible content, while hidden thinking runs without a label contribute nothing.
		let needsSpacer = true;
		const addVisibleChild = (child: Component) => {
			if (needsSpacer) {
				this.contentContainer.addChild(new Spacer(1));
				needsSpacer = false;
			}
			this.contentContainer.addChild(child);
		};

		// Render content in order
		let thinkingRunIndex = 0;
		for (let i = this.contentStart; i < message.content.length; i++) {
			const content = message.content[i];
			if (content.type === "text") {
				const text = displayText(content.text).trim();
				if (!text) continue;
				// Assistant text messages with no background - trim the text
				// Set paddingY=0 to avoid extra spacing before tool executions
				addVisibleChild(
					markdownBlock(
						"text",
						text,
						() =>
							new Markdown(text, 0, 0, this.markdownTheme, undefined, {
								transform: createMarkdownTransform(
									"assistant",
									() => this.isStreaming,
									this.markdownTransformers,
									this.messageId,
									this.timestamp,
								),
							}),
					),
				);
			} else if (content.type === "thinking") {
				const thinkingBlocks: string[] = [];
				for (; i < message.content.length; i++) {
					const thinkingContent = message.content[i];
					if (thinkingContent.type !== "thinking") {
						break;
					}
					const thinking = thinkingContent.thinking.trim();
					if (thinking) {
						thinkingBlocks.push(thinking);
					}
				}
				i--;

				if (thinkingBlocks.length === 0) {
					continue;
				}

				// Thinking body is hidden by default. Only show when the user has
				// disabled hideThinkingBlock and expanded thinking.
				if (!showThinking) {
					continue;
				}

				const runIndex = thinkingRunIndex++;
				const hidden = this.thinkingVisibilityOverrides.get(runIndex) ?? this.hideThinkingBlock;
				// A hidden run with an empty label renders nothing, including no spacing.
				if (hidden && !this.hiddenThinkingLabel.trim()) {
					continue;
				}
				const thinking = thinkingBlocks.join("\n\n");
				const thinkingHovered = hidden && this.hoveredThinkingRun === runIndex;
				const thinkingComponent = hidden
					? new Text(
							theme.italic(theme.fg(thinkingHovered ? "text" : "thinkingText", this.hiddenThinkingLabel)),
							0,
							0,
						)
					: markdownBlock(
							"thinking",
							thinking,
							() =>
								new Markdown(
									thinking,
									0,
									0,
									this.markdownTheme,
									{
										color: (text: string) => theme.fg("thinkingText", text),
										italic: true,
									},
									{
										transform: createMarkdownTransform(
											"assistant-thinking",
											() => this.isStreaming,
											this.markdownTransformers,
											this.messageId,
											this.timestamp,
										),
									},
								),
						);
				const region = new MouseRegion(thinkingComponent, (event) => {
					if (event.type === "move") {
						if (!hidden) return undefined;
						this.hoveredThinkingRegion = region;
						if (this.hoveredThinkingRun === runIndex) return { handled: true, render: false };
						this.hoveredThinkingRun = runIndex;
						if (this.lastMessage) this.applyContent(this.lastMessage);
						return { handled: true, render: true };
					}
					if (event.type === "leave") {
						if (this.hoveredThinkingRegion !== region) return { handled: true, render: false };
						this.hoveredThinkingRegion = undefined;
						if (this.hoveredThinkingRun !== runIndex) return { handled: true, render: false };
						this.hoveredThinkingRun = undefined;
						if (this.lastMessage) this.applyContent(this.lastMessage);
						return { handled: true, render: true };
					}
					if (event.type !== "click" || event.button !== "left") return undefined;
					if (this.hoveredThinkingRun === runIndex) {
						this.hoveredThinkingRun = undefined;
						this.hoveredThinkingRegion = undefined;
					}
					this.thinkingVisibilityOverrides.set(runIndex, !hidden);
					if (this.lastMessage) this.applyContent(this.lastMessage);
					return { handled: true };
				});
				addVisibleChild(region);
				// Add spacing only when another visible assistant content block follows.
				// This avoids a superfluous blank line before separately-rendered tool execution blocks.
				needsSpacer = true;
			}
		}

		// Check if incomplete/failed - show after partial content.
		// For aborted/error tool calls, tool execution components show the error.
		// Length stops can happen before a tool call is complete, so surface them here too.
		const hasToolCalls = message.content.some((c) => c.type === "toolCall");
		this.hasToolCalls = hasToolCalls;
		if (message.stopReason === "length") {
			this.contentContainer.addChild(new Spacer(1));
			this.contentContainer.addChild(new Text(theme.fg("error", "Response was truncated before completion."), 0, 0));
		} else if (!hasToolCalls) {
			if (message.stopReason === "aborted") {
				const abortMessage =
					message.errorMessage && message.errorMessage !== "Request was aborted"
						? message.errorMessage
						: "Operation aborted";
				this.contentContainer.addChild(new Spacer(1));
				this.contentContainer.addChild(new Text(theme.fg("error", abortMessage), 0, 0));
			} else if (message.stopReason === "error") {
				const errorMsg = message.errorMessage || "Unknown error";
				this.contentContainer.addChild(new Spacer(1));
				this.contentContainer.addChild(new Text(theme.fg("error", `Error: ${errorMsg}`), 0, 0));
			}
		}
	}
}

/** Estimate tokens from streamed assistant content blocks (chars/4 heuristic). */
export function estimateAssistantContentTokens(message: AssistantMessage): number {
	let chars = 0;
	for (const block of message.content) {
		if (block.type === "text") {
			chars += block.text.length;
		} else if (block.type === "thinking") {
			chars += block.thinking.length;
		} else if (block.type === "toolCall") {
			chars += block.name.length + JSON.stringify(block.arguments ?? {}).length;
		}
	}
	return Math.ceil(chars / 4);
}

/** Estimate output tokens from streamed assistant content (chars/4 heuristic). */
export function estimateAssistantOutputTokens(message: AssistantMessage): number {
	if (message.usage?.output && message.usage.output > 0) {
		return message.usage.output;
	}
	return estimateAssistantContentTokens(message);
}
