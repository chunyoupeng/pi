// pi's theme in the window: theme token colors from `get_theme` become the stylesheet's CSS variables.
import type { RpcThemeColors } from "@earendil-works/pi-coding-agent";

/** CSS variable per pi theme token; tokens without a variable here have no counterpart in the window. */
const VARIABLE_BY_TOKEN: Readonly<Record<string, string>> = {
	accent: "--accent",
	success: "--success",
	warning: "--warning",
	error: "--error",
	muted: "--muted",
	dim: "--dim",
	text: "--text",
	borderMuted: "--border",
	toolTitle: "--tool-title",
	userMessageBg: "--user-bg",
	customMessageBg: "--custom-bg",
	selectedBg: "--bg-hover",
	syntaxKeyword: "--syntax-keyword",
	syntaxString: "--syntax-string",
	syntaxNumber: "--syntax-number",
	syntaxComment: "--syntax-comment",
	syntaxFunction: "--syntax-function",
	syntaxVariable: "--syntax-variable",
	syntaxType: "--syntax-type",
	toolDiffAdded: "--diff-added",
	toolDiffRemoved: "--diff-removed",
};

const DERIVED_VARIABLES = ["--bg", "--bg-raised", "--bg-sunken", "--bg-sidebar", "--bg-code", "--accent-soft"];

/** Applies a theme's colors over the stylesheet's defaults; the `system` theme (no colors) restores the defaults. */
export function applyTheme(theme: RpcThemeColors | undefined): void {
	const style = document.documentElement.style;
	for (const variable of [...Object.values(VARIABLE_BY_TOKEN), ...DERIVED_VARIABLES]) {
		style.removeProperty(variable);
	}
	const appearance = theme?.appearance ?? systemAppearance();
	document.documentElement.dataset.appearance = appearance;
	if (!theme?.colors) return;
	for (const [token, color] of Object.entries(theme.colors)) {
		const variable = VARIABLE_BY_TOKEN[token];
		// An empty color means "the terminal's default", which here is the stylesheet's own.
		if (variable && color) style.setProperty(variable, color);
	}
	const accent = theme.colors.accent;
	if (accent) {
		style.setProperty("--accent-soft", `color-mix(in srgb, ${accent} 14%, transparent)`);
	}
	const page = theme.exportColors?.pageBg;
	const card = theme.exportColors?.cardBg;
	if (page) {
		const mixBase = appearance === "light" ? "#000000" : "#000000";
		const sidebarRatio = appearance === "light" ? "96%" : "86%";
		const codeRatio = appearance === "light" ? "95%" : "82%";
		style.setProperty("--bg", page);
		style.setProperty("--bg-sunken", `color-mix(in srgb, ${page} ${sidebarRatio}, ${mixBase})`);
		style.setProperty("--bg-sidebar", `color-mix(in srgb, ${page} ${sidebarRatio}, ${mixBase})`);
		style.setProperty("--bg-code", `color-mix(in srgb, ${page} ${codeRatio}, ${mixBase})`);
	}
	if (card) style.setProperty("--bg-raised", card);
}

/** The window's appearance, which picks between the two themes of a `light/dark` setting. */
export function systemAppearance(): "light" | "dark" {
	return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
