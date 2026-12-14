/**
 * Shared utility for truncating text to visual lines (accounting for line wrapping).
 * Used by tool renderers and bash-execution.ts for consistent behavior.
 */

import { type Component, Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

/** Default collapsed preview lines for Claude-style tool output. */
export const TOOL_PREVIEW_LINES = 3;

/** Default max visual lines for tool call headers like `Bash(cmd)`. */
export const TOOL_CALL_HEADER_LINES = 2;

export interface VisualTruncateResult {
	/** The visual lines to display */
	visualLines: readonly string[];
	/** Number of visual lines that were skipped (hidden) */
	skippedCount: number;
}

function renderVisualLines(text: string, width: number, paddingX: number): readonly string[] {
	if (!text) {
		return [];
	}
	const tempText = new Text(text, paddingX, 0);
	return tempText.render(width);
}

/**
 * Truncate text to a maximum number of visual lines.
 * This accounts for line wrapping based on terminal width.
 *
 * @param text - The text content (may contain newlines)
 * @param maxVisualLines - Maximum number of visual lines to show
 * @param width - Terminal/render width
 * @param paddingX - Horizontal padding for Text component (default 0).
 *                   Use 0 when result will be placed in a Box (Box adds its own padding).
 *                   Use 1 when result will be placed in a plain Container.
 * @param keep - Which visual lines to keep: the last ones (default) or the first ones.
 * @returns The truncated visual lines and count of skipped lines
 */
export function truncateToVisualLines(
	text: string,
	maxVisualLines: number,
	width: number,
	paddingX: number = 0,
	keep: "start" | "end" = "end",
): VisualTruncateResult {
	const allVisualLines = renderVisualLines(text, width, paddingX);
	if (allVisualLines.length <= maxVisualLines) {
		return { visualLines: allVisualLines, skippedCount: 0 };
	}

	const truncatedLines =
		keep === "start" ? allVisualLines.slice(0, maxVisualLines) : allVisualLines.slice(-maxVisualLines);
	const skippedCount = allVisualLines.length - maxVisualLines;

	return { visualLines: truncatedLines, skippedCount };
}

/**
 * Truncate text to a maximum number of visual lines (from the start).
 * `marker` replaces the cut so the reader can tell lines were skipped; pass `"…)"` for
 * `Name(args)` headers so the truncated form still reads as a complete call.
 */
export function truncateToVisualLinesFromStart(
	text: string,
	maxVisualLines: number,
	width: number,
	paddingX: number = 0,
	marker: string = "…",
): VisualTruncateResult {
	// Rendering pads every line out to the full width; trailing blanks would
	// defeat the ellipsis below, so trim before measuring.
	const allVisualLines = renderVisualLines(text, width, paddingX).map((line) => line.trimEnd());
	if (allVisualLines.length <= maxVisualLines) {
		return { visualLines: allVisualLines, skippedCount: 0 };
	}

	const truncatedLines = allVisualLines.slice(0, maxVisualLines);
	if (truncatedLines.length > 0) {
		// Reserve room for the marker so it never wraps or clips.
		const maxWidth = Math.max(1, width - paddingX * 2);
		const markerWidth = visibleWidth(marker);
		const last = truncatedLines[truncatedLines.length - 1]!;
		const clipped =
			visibleWidth(last) > maxWidth - markerWidth ? truncateToWidth(last, maxWidth - markerWidth, "", false) : last;
		truncatedLines[truncatedLines.length - 1] = `${clipped}${marker}`;
	}
	return {
		visualLines: truncatedLines,
		skippedCount: allVisualLines.length - maxVisualLines,
	};
}

export interface FoldOptions {
	/** Horizontal padding the caller will add around each line. */
	paddingX?: number;
	/** Keep the last N lines instead of the first N. */
	fromEnd?: boolean;
}

/**
 * Fold text down to a preview of at most `maxVisualLines` rendered lines.
 *
 * Folding is measured in visual lines (post-wrap) rather than logical lines so a
 * preview always occupies the same height regardless of how long each line is.
 * Hiding a single line would cost as much vertical space to announce as to show,
 * so that case renders in full instead.
 */
export function foldToVisualLines(
	text: string,
	maxVisualLines: number,
	width: number,
	options: FoldOptions = {},
): VisualTruncateResult {
	const paddingX = options.paddingX ?? 0;
	// Rendering pads every line out to the full width; the caller re-wraps these
	// lines as text, where that padding would only add trailing blanks.
	const allVisualLines = renderVisualLines(text, width, paddingX).map((line) => line.trimEnd());
	if (allVisualLines.length <= maxVisualLines + 1) {
		return { visualLines: allVisualLines, skippedCount: 0 };
	}
	return {
		visualLines: options.fromEnd ? allVisualLines.slice(-maxVisualLines) : allVisualLines.slice(0, maxVisualLines),
		skippedCount: allVisualLines.length - maxVisualLines,
	};
}

export interface VisualLinePreviewOptions {
	/** Styled text; may contain newlines. */
	text: string;
	maxVisualLines: number;
	/** Wrap at this many columns even in wider terminals. */
	maxWidth?: number;
	/** Which visual lines to keep. The hint goes before kept end lines and after kept start lines. */
	keep: "start" | "end";
	/** Styled hint line for the given number of hidden visual lines. */
	formatHint: (hidden: number) => string;
}

/**
 * Collapsed tool output limited to a number of visual lines, like bash output. Limiting logical
 * lines instead lets a single long line (such as minified JSON) wrap across the whole screen.
 * Caches its lines per width, since it renders on every frame for every result in the transcript.
 */
export class VisualLinePreview implements Component {
	private options: VisualLinePreviewOptions;
	private cachedWidth: number | undefined;
	private cachedLines: readonly string[] | undefined;

	constructor(options: VisualLinePreviewOptions) {
		this.options = options;
	}

	render(width: number): readonly string[] {
		if (this.cachedLines === undefined || this.cachedWidth !== width) {
			const { text, maxVisualLines, maxWidth, keep, formatHint } = this.options;
			const preview = truncateToVisualLines(text, maxVisualLines, Math.min(width, maxWidth ?? width), 0, keep);
			const lines = preview.visualLines;
			if (preview.skippedCount > 0) {
				const hint = truncateToWidth(formatHint(preview.skippedCount), width, "...");
				this.cachedLines = keep === "start" ? [...lines, hint] : [hint, ...lines];
			} else {
				this.cachedLines = lines;
			}
			this.cachedWidth = width;
		}
		return this.cachedLines;
	}

	invalidate(): void {
		this.cachedWidth = undefined;
		this.cachedLines = undefined;
	}
}
