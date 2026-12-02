// Markdown for assistant text and reports, and syntax highlighting for code blocks and file previews.
import hljs from "highlight.js/lib/core.js";
import bash from "highlight.js/lib/languages/bash.js";
import c from "highlight.js/lib/languages/c.js";
import cpp from "highlight.js/lib/languages/cpp.js";
import csharp from "highlight.js/lib/languages/csharp.js";
import css from "highlight.js/lib/languages/css.js";
import diff from "highlight.js/lib/languages/diff.js";
import go from "highlight.js/lib/languages/go.js";
import ini from "highlight.js/lib/languages/ini.js";
import java from "highlight.js/lib/languages/java.js";
import javascript from "highlight.js/lib/languages/javascript.js";
import json from "highlight.js/lib/languages/json.js";
import kotlin from "highlight.js/lib/languages/kotlin.js";
import lua from "highlight.js/lib/languages/lua.js";
import markdown from "highlight.js/lib/languages/markdown.js";
import php from "highlight.js/lib/languages/php.js";
import python from "highlight.js/lib/languages/python.js";
import ruby from "highlight.js/lib/languages/ruby.js";
import rust from "highlight.js/lib/languages/rust.js";
import scss from "highlight.js/lib/languages/scss.js";
import sql from "highlight.js/lib/languages/sql.js";
import swift from "highlight.js/lib/languages/swift.js";
import typescript from "highlight.js/lib/languages/typescript.js";
import xml from "highlight.js/lib/languages/xml.js";
import yaml from "highlight.js/lib/languages/yaml.js";
import { Marked, type Tokens } from "marked";
import { type MouseEvent, memo, type ReactNode, useMemo } from "react";

const LANGUAGES = {
	bash,
	c,
	cpp,
	csharp,
	css,
	diff,
	go,
	ini,
	java,
	javascript,
	json,
	kotlin,
	lua,
	markdown,
	php,
	python,
	ruby,
	rust,
	scss,
	sql,
	swift,
	typescript,
	xml,
	yaml,
};
for (const [name, language] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, language);

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
	ts: "typescript",
	tsx: "typescript",
	mts: "typescript",
	cts: "typescript",
	js: "javascript",
	jsx: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	py: "python",
	rb: "ruby",
	rs: "rust",
	go: "go",
	java: "java",
	kt: "kotlin",
	swift: "swift",
	c: "c",
	h: "c",
	cc: "cpp",
	cpp: "cpp",
	hpp: "cpp",
	cs: "csharp",
	json: "json",
	md: "markdown",
	yml: "yaml",
	yaml: "yaml",
	toml: "ini",
	ini: "ini",
	sh: "bash",
	bash: "bash",
	zsh: "bash",
	css: "css",
	scss: "scss",
	html: "xml",
	xml: "xml",
	svg: "xml",
	sql: "sql",
	php: "php",
	lua: "lua",
	diff: "diff",
};

/** The highlight.js language for a file path, by extension. */
export function languageForPath(path: string): string | undefined {
	const extension = path.split(".").at(-1)?.toLowerCase();
	return extension ? LANGUAGE_BY_EXTENSION[extension] : undefined;
}

/** `code` as highlighted HTML (escaped plain text when the language is unknown). */
export function highlightHtml(code: string, language: string | undefined): string {
	if (!language || !hljs.getLanguage(language)) return escapeHtml(code);
	return closePerLine(hljs.highlight(code, { language, ignoreIllegals: true }).value);
}

const marked = new Marked({
	gfm: true,
	breaks: false,
	renderer: {
		code({ text, lang }: Tokens.Code): string {
			const language = lang?.split(/\s/u)[0];
			const label = escapeHtml(language || "text");
			return `<div class="code-block-wrap"><div class="code-block-header"><span class="code-lang">${label}</span><button type="button" class="code-copy-btn">Copy</button></div><pre class="code-block"><code class="hljs">${highlightHtml(text, language)}</code></pre></div>`;
		},
		// Model output is never trusted markup.
		html({ text }: Tokens.HTML | Tokens.Tag): string {
			return escapeHtml(text);
		},
		link({ href, title, tokens }: Tokens.Link): string {
			const label = this.parser.parseInline(tokens);
			if (!/^(https?:|mailto:)/iu.test(href)) return label;
			const titleAttribute = title ? ` title="${escapeHtml(title)}"` : "";
			return `<a href="${escapeHtml(href)}"${titleAttribute} target="_blank" rel="noreferrer">${label}</a>`;
		},
		image({ href, text }: Tokens.Image): string {
			return /^data:image\//iu.test(href)
				? `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}">`
				: escapeHtml(text);
		},
	},
});

function handleMarkdownClick(event: MouseEvent<HTMLDivElement>): void {
	const target = event.target;
	if (!(target instanceof HTMLElement)) return;
	const button = target.closest<HTMLButtonElement>(".code-copy-btn");
	if (!button) return;
	const wrap = button.closest(".code-block-wrap");
	const code = wrap?.querySelector("code")?.textContent ?? "";
	void navigator.clipboard.writeText(code).then(() => {
		button.textContent = "Copied";
		button.classList.add("copied");
		setTimeout(() => {
			button.textContent = "Copy";
			button.classList.remove("copied");
		}, 1600);
	});
}

/** Rendered markdown; memoized by its text, so finished blocks of a streaming message are not parsed again. */
export const Markdown = memo(function Markdown({ text }: { text: string }): ReactNode {
	const html = useMemo(() => marked.parse(text, { async: false }), [text]);
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: delegated click handler for inner copy buttons.
		// biome-ignore lint/a11y/noStaticElementInteractions: delegated click handler for inner copy buttons.
		// biome-ignore lint/security/noDangerouslySetInnerHtml: marked output with raw HTML escaped and links filtered.
		<div className="markdown" onClick={handleMarkdownClick} dangerouslySetInnerHTML={{ __html: html }} />
	);
});

/** Highlighted code lines with line numbers starting at `firstLine`. */
export function CodeLines({
	code,
	language,
	firstLine = 1,
}: {
	code: string;
	language: string | undefined;
	firstLine?: number;
}): ReactNode {
	const html = useMemo(() => highlightHtml(code, language).split("\n"), [code, language]);
	return (
		<div className="code-lines">
			{html.map((line, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: lines are positional.
				<div className="code-line" key={index}>
					<span className="line-number">{firstLine + index}</span>
					{/* biome-ignore lint/security/noDangerouslySetInnerHtml: escaped highlighter output. */}
					<span className="line-text" dangerouslySetInnerHTML={{ __html: line || " " }} />
				</div>
			))}
		</div>
	);
}

export function escapeHtml(text: string): string {
	return text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");
}

/** Highlighter HTML with every span closed at a line end and reopened on the next line, so lines can be split. */
function closePerLine(html: string): string {
	const open: string[] = [];
	return html
		.split("\n")
		.map((line) => {
			const prefix = open.join("");
			for (const tag of line.matchAll(/<span[^>]*>|<\/span>/gu)) {
				if (tag[0] === "</span>") open.pop();
				else open.push(tag[0]);
			}
			return `${prefix}${line}${"</span>".repeat(open.length)}`;
		})
		.join("\n");
}
