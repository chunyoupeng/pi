import { Box, type Component, Markdown, type MarkdownTheme, MouseRegion, rgbColor, Text } from "@earendil-works/pi-tui";
import type { MarkdownTransformer } from "../../../core/extensions/types.ts";
import type { CompactionSummaryMessage } from "../../../core/messages.ts";
import { getMarkdownTheme, theme } from "../theme/theme.ts";
import { Gutter } from "./gutter.ts";
import { keyText } from "./keybinding-hints.ts";
import { createMarkdownTransform } from "./markdown-transform.ts";

/**
 * Component that renders a compaction message with collapsed/expanded state.
 * Styled after Claude Code transcripts using a white status bullet gutter
 * without a full-width background block.
 */
export class CompactionSummaryMessageComponent extends Box {
	private expanded = false;
	private hovered = false;
	private hoveredRegion: MouseRegion | undefined;
	private message: CompactionSummaryMessage;
	private markdownTheme: MarkdownTheme;
	private markdownTransformers: readonly MarkdownTransformer[];
	private messageId?: string;
	private timestamp?: string;

	constructor(
		message: CompactionSummaryMessage,
		markdownTheme: MarkdownTheme = getMarkdownTheme(),
		outputPad = 1,
		markdownTransformers: readonly MarkdownTransformer[] = [],
		messageId?: string,
		timestamp?: string,
	) {
		super(outputPad, 0);
		this.message = message;
		this.markdownTheme = markdownTheme;
		this.markdownTransformers = markdownTransformers;
		this.messageId = messageId;
		this.timestamp = timestamp;
		this.updateDisplay();
	}

	setExpanded(expanded: boolean): void {
		this.expanded = expanded;
		if (expanded) {
			this.hovered = false;
			this.hoveredRegion = undefined;
		}
		this.updateDisplay();
	}

	setOutputPad(outputPad: number): void {
		this.setPaddingX(outputPad);
	}

	override invalidate(): void {
		super.invalidate();
		this.updateDisplay();
	}

	/** Rough estimate of what the context shrank to, based on the summary length. */
	private estimateTokensAfter(): number {
		return Math.ceil(this.message.summary.length / 4);
	}

	private updateDisplay(): void {
		this.clear();

		const tokenStr = this.message.tokensBefore.toLocaleString();
		const tokenDetail =
			this.message.tokensBefore > 0 ? `${tokenStr} → ~${this.estimateTokensAfter().toLocaleString()} tokens · ` : "";
		let child: Component;

		if (this.expanded) {
			const header =
				this.message.tokensBefore > 0
					? `**Conversation compacted** (${tokenStr} → ~${this.estimateTokensAfter().toLocaleString()} tokens)\n\n`
					: "**Conversation compacted**\n\n";
			const transform = createMarkdownTransform(
				"summary",
				() => false,
				this.markdownTransformers,
				this.messageId,
				this.timestamp,
			);
			child = new Markdown(
				this.message.summary,
				0,
				0,
				this.markdownTheme,
				undefined,
				// Transformers see only the summary content, not Pi's header.
				{ transform: (markdown, width) => header + transform(markdown, width) },
			);
		} else {
			child = new Text(
				theme.fg(this.hovered ? "text" : "muted", "Conversation compacted") +
					" " +
					theme.fg(this.hovered ? "muted" : "dim", `(${tokenDetail}${keyText("app.tools.expand")} to expand)`),
				0,
				0,
			);
		}

		const gutter = new Gutter(
			{
				width: 2,
				marker: () => theme.style("⏺", { fg: rgbColor(255, 255, 255) }),
			},
			child,
		);

		const region = new MouseRegion(gutter, (event) => {
			if (event.type === "move") {
				if (this.expanded) return undefined;
				this.hoveredRegion = region;
				if (this.hovered) return { handled: true, render: false };
				this.hovered = true;
				this.updateDisplay();
				return { handled: true, render: true };
			}
			if (event.type === "leave") {
				if (this.hoveredRegion !== region) return { handled: true, render: false };
				this.hoveredRegion = undefined;
				if (!this.hovered) return { handled: true, render: false };
				this.hovered = false;
				this.updateDisplay();
				return { handled: true, render: true };
			}
			if (event.type !== "click" || event.button !== "left") return undefined;
			this.setExpanded(!this.expanded);
			return { handled: true };
		});
		this.addChild(region);
	}
}
