// Shows text styled with terminal SGR codes (extension statuses, widgets, themed notifications) as styled spans.
import type { CSSProperties, ReactNode } from "react";

interface Style {
	fg?: string;
	bg?: string;
	bold?: boolean;
	dim?: boolean;
	italic?: boolean;
	underline?: boolean;
	inverse?: boolean;
}

const BASIC_COLORS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
const SGR_PATTERN = /\x1b\[([0-9;:]*)m/gu;
const OTHER_ESCAPES = /\x1b\[[0-?]*[ -/]*[@-ln-~]|\x1b[\]_P^][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/gu;

/** Text with ANSI colors and attributes as spans; other escape sequences are dropped. */
export function Ansi({ text }: { text: string }): ReactNode {
	const parts: ReactNode[] = [];
	let style: Style = {};
	let last = 0;
	const source = text.replace(OTHER_ESCAPES, "");
	for (const match of source.matchAll(SGR_PATTERN)) {
		if (match.index > last) parts.push(span(source.slice(last, match.index), style, parts.length));
		style = applySgr(style, match[1]!);
		last = match.index + match[0].length;
	}
	if (last < source.length) parts.push(span(source.slice(last), style, parts.length));
	return <>{parts}</>;
}

function span(text: string, style: Style, key: number): ReactNode {
	if (!style.fg && !style.bg && !style.bold && !style.dim && !style.italic && !style.underline && !style.inverse) {
		return text;
	}
	const css: CSSProperties = {
		color: style.inverse ? style.bg : style.fg,
		backgroundColor: style.inverse ? (style.fg ?? "var(--text)") : style.bg,
		fontWeight: style.bold ? 600 : undefined,
		opacity: style.dim ? 0.6 : undefined,
		fontStyle: style.italic ? "italic" : undefined,
		textDecoration: style.underline ? "underline" : undefined,
	};
	return (
		<span key={key} style={css}>
			{text}
		</span>
	);
}

function applySgr(current: Style, params: string): Style {
	const codes = params === "" ? [0] : params.split(/[;:]/u).map((part) => Number(part) || 0);
	let style = { ...current };
	for (let i = 0; i < codes.length; i++) {
		const code = codes[i]!;
		if (code === 0) style = {};
		else if (code === 1) style.bold = true;
		else if (code === 2) style.dim = true;
		else if (code === 3) style.italic = true;
		else if (code === 4) style.underline = true;
		else if (code === 7) style.inverse = true;
		else if (code === 22) style = { ...style, bold: false, dim: false };
		else if (code === 23) style.italic = false;
		else if (code === 24) style.underline = false;
		else if (code === 27) style.inverse = false;
		else if (code >= 30 && code <= 37) style.fg = `var(--ansi-${BASIC_COLORS[code - 30]})`;
		else if (code >= 90 && code <= 97) style.fg = `var(--ansi-bright-${BASIC_COLORS[code - 90]})`;
		else if (code >= 40 && code <= 47) style.bg = `var(--ansi-${BASIC_COLORS[code - 40]})`;
		else if (code >= 100 && code <= 107) style.bg = `var(--ansi-bright-${BASIC_COLORS[code - 100]})`;
		else if (code === 39) style.fg = undefined;
		else if (code === 49) style.bg = undefined;
		else if (code === 38 || code === 48) {
			const [color, used] = extendedColor(codes, i + 1);
			if (code === 38) style.fg = color;
			else style.bg = color;
			i += used;
		}
	}
	return style;
}

/** A `5;n` (256-color) or `2;r;g;b` (true color) argument list starting at `start`; returns the color and codes used. */
function extendedColor(codes: number[], start: number): [string | undefined, number] {
	if (codes[start] === 2) return [`rgb(${codes[start + 1]}, ${codes[start + 2]}, ${codes[start + 3]})`, 4];
	if (codes[start] === 5) return [xterm256(codes[start + 1] ?? 0), 2];
	return [undefined, 0];
}

function xterm256(index: number): string {
	if (index < 8) return `var(--ansi-${BASIC_COLORS[index]})`;
	if (index < 16) return `var(--ansi-bright-${BASIC_COLORS[index - 8]})`;
	if (index >= 232) {
		const level = 8 + (index - 232) * 10;
		return `rgb(${level}, ${level}, ${level})`;
	}
	const cube = index - 16;
	const channel = (value: number) => (value === 0 ? 0 : 55 + value * 40);
	return `rgb(${channel(Math.floor(cube / 36))}, ${channel(Math.floor(cube / 6) % 6)}, ${channel(cube % 6)})`;
}
