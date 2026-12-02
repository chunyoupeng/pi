// Panels over the chat: model picker, command palette, session tree, memory, command output and session statistics.
import type { Api, Model } from "@earendil-works/pi-ai";
import type { SessionTreeNode } from "@earendil-works/pi-coding-agent";
import type { SessionStats } from "@earendil-works/pi-coding-agent/core/agent-session.ts";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { AppStore } from "../model/app-store.ts";
import { allCommands, appCommandFor } from "../model/commands.ts";
import { formatTokens } from "../model/text.ts";
import { Ansi } from "./ansi.tsx";
import { useStore } from "./hooks.ts";
import { CheckIcon, CloseIcon, SearchIcon } from "./icons.tsx";

export function PanelHost(): ReactNode {
	const store = useStore();
	const panel = store.panel;
	const open = panel !== undefined;
	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape") store.openPanel(undefined);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [open, store]);
	if (!panel) return null;
	const close = () => store.openPanel(undefined);
	let title: string;
	let body: ReactNode;
	switch (panel.kind) {
		case "models":
			title = "Model";
			body = <ModelPicker store={store} models={panel.models} />;
			break;
		case "commands":
			title = "Commands";
			body = <CommandPalette store={store} />;
			break;
		case "tree":
			title = "Session tree";
			body = <TreeView store={store} tree={panel.tree} leafId={panel.leafId} />;
			break;
		case "memory":
			title = "Memory";
			body = <MemoryPanel store={store} text={panel.text} />;
			break;
		case "output":
			title = panel.title;
			body = (
				<pre className="panel-output">
					<Ansi text={panel.text} />
				</pre>
			);
			break;
		case "stats":
			title = "Session";
			body = <StatsView stats={panel.stats} />;
			break;
		case "themes":
			title = "Theme";
			body = <ThemePicker store={store} setting={panel.setting} themes={panel.themes} />;
			break;
	}
	return (
		<div className="overlay">
			<button type="button" className="overlay-backdrop" aria-label="Close" onClick={close} />
			<div className="panel">
				<div className="panel-header">
					<span>{title}</span>
					<button type="button" className="icon-button" onClick={close} title="Close (Esc)">
						<CloseIcon size={15} />
					</button>
				</div>
				<div className="panel-body">{body}</div>
			</div>
		</div>
	);
}

/** A filter box with arrow-key selection over `items`; Enter picks the selected one. */
function FilterList<T>({
	items,
	label,
	detail,
	matches,
	onPick,
	placeholder,
	current,
}: {
	items: T[];
	label: (item: T) => ReactNode;
	detail?: (item: T) => ReactNode;
	matches: (item: T, query: string) => boolean;
	onPick: (item: T) => void;
	placeholder: string;
	current?: (item: T) => boolean;
}): ReactNode {
	const [query, setQuery] = useState("");
	const [selected, setSelected] = useState(0);
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => input.current?.focus(), []);
	const shown = items.filter((item) => matches(item, query.trim().toLowerCase()));
	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			setSelected((selected + step + shown.length) % Math.max(1, shown.length));
		} else if (event.key === "Enter" && shown[selected]) {
			event.preventDefault();
			onPick(shown[selected]);
		}
	};
	return (
		<>
			<div className="panel-search-wrap">
				<SearchIcon size={14} className="panel-search-icon" />
				<input
					ref={input}
					className="panel-filter"
					placeholder={placeholder}
					value={query}
					onChange={(event) => {
						setQuery(event.target.value);
						setSelected(0);
					}}
					onKeyDown={onKeyDown}
				/>
			</div>
			<div className="filter-list">
				{shown.map((item, index) => {
					const isCurrent = current?.(item) ?? false;
					return (
						<button
							type="button"
							// biome-ignore lint/suspicious/noArrayIndexKey: rows follow the filtered order.
							key={index}
							className={`filter-row${index === selected ? " selected" : ""}${isCurrent ? " current" : ""}`}
							onMouseEnter={() => setSelected(index)}
							onClick={() => onPick(item)}
						>
							<span className="filter-label">{label(item)}</span>
							{detail ? <span className="filter-detail">{detail(item)}</span> : null}
							{isCurrent ? (
								<span className="filter-check">
									<CheckIcon size={14} />
								</span>
							) : null}
						</button>
					);
				})}
			</div>
		</>
	);
}

function ModelPicker({ store, models }: { store: AppStore; models: Model<Api>[] }): ReactNode {
	const active = store.state?.model;
	return (
		<FilterList
			items={models}
			placeholder="Search models"
			label={(model) => `${model.provider}/${model.id}`}
			detail={(model) =>
				`${model.name}${model.reasoning ? " · reasoning" : ""} · ${formatTokens(model.contextWindow)}`
			}
			matches={(model, query) => `${model.provider}/${model.id} ${model.name}`.toLowerCase().includes(query)}
			current={(model) => model.provider === active?.provider && model.id === active?.id}
			onPick={(model) => {
				store.openPanel(undefined);
				void store.setModel(model);
			}}
		/>
	);
}

function CommandPalette({ store }: { store: AppStore }): ReactNode {
	return (
		<FilterList
			items={allCommands(store)}
			placeholder="Run a command"
			label={(command) => `/${command.name}`}
			detail={(command) => `${command.description} · ${command.source}`}
			matches={(command, query) => `${command.name} ${command.description}`.toLowerCase().includes(query)}
			onPick={(command) => {
				store.openPanel(undefined);
				const app = appCommandFor(`/${command.name}`);
				if (app) void app.command.run!(store, "");
				else store.fillEditor(`/${command.name} `);
			}}
		/>
	);
}

/** The session's entries as a tree; user messages offer a fork into a new session. */
function TreeView({
	store,
	tree,
	leafId,
}: {
	store: AppStore;
	tree: SessionTreeNode[];
	leafId: string | null;
}): ReactNode {
	const [summarize, setSummarize] = useState(false);
	return (
		<div className="tree">
			<p className="dim">
				Go to moves this session to an entry; at a user message, its text comes back into the composer. Fork starts
				a new session from a user message.
			</p>
			<label className="checkbox">
				<input type="checkbox" checked={summarize} onChange={(event) => setSummarize(event.target.checked)} />
				summarize the branch left behind
			</label>
			{tree.map((node) => (
				<TreeNode key={node.entry.id} node={node} store={store} leafId={leafId} depth={0} summarize={summarize} />
			))}
		</div>
	);
}

function TreeNode({
	node,
	store,
	leafId,
	depth,
	summarize,
}: {
	node: SessionTreeNode;
	store: AppStore;
	leafId: string | null;
	depth: number;
	summarize: boolean;
}): ReactNode {
	// Chains of single children stay at one depth; only real branches indent.
	const children = node.children;
	const nextDepth = children.length > 1 ? depth + 1 : depth;
	const line = treeLine(node);
	return (
		<>
			{line ? (
				<div
					className={node.entry.id === leafId ? "tree-row current" : "tree-row"}
					style={{ paddingLeft: depth * 16 }}
				>
					<span className={`tree-role ${line.role}`}>{line.role}</span>
					<span className="tree-text">{line.text}</span>
					{node.label ? <span className="accent"> [{node.label}]</span> : null}
					{node.entry.id !== leafId ? (
						<button
							type="button"
							className="link-button"
							onClick={() => void store.navigateTree(node.entry.id, summarize)}
						>
							go to
						</button>
					) : null}
					{line.role === "user" ? (
						<button
							type="button"
							className="link-button"
							onClick={() =>
								void store.fork(node.entry.id).then((text) => {
									store.openPanel(undefined);
									if (text !== undefined) store.fillEditor(text);
								})
							}
						>
							fork
						</button>
					) : null}
				</div>
			) : null}
			{children.map((child) => (
				<TreeNode
					key={child.entry.id}
					node={child}
					store={store}
					leafId={leafId}
					depth={nextDepth}
					summarize={summarize}
				/>
			))}
		</>
	);
}

function treeLine(node: SessionTreeNode): { role: string; text: string } | undefined {
	const entry = node.entry;
	if (entry.type === "compaction") return { role: "compaction", text: entry.summary.split("\n")[0] ?? "" };
	if (entry.type === "branch_summary") return { role: "branch", text: entry.summary.split("\n")[0] ?? "" };
	if (entry.type !== "message") return undefined;
	const message = entry.message;
	if (message.role === "user") {
		const text =
			typeof message.content === "string"
				? message.content
				: message.content.map((block) => (block.type === "text" ? block.text : "[image]")).join(" ");
		return { role: "user", text: text.split("\n")[0] ?? "" };
	}
	if (message.role === "assistant") {
		const text = message.content.find((block) => block.type === "text");
		const tools = message.content.filter((block) => block.type === "toolCall").map((block) => block.name);
		const summary = text?.type === "text" ? (text.text.split("\n")[0] ?? "") : "";
		return { role: "assistant", text: summary || (tools.length > 0 ? `→ ${tools.join(", ")}` : "") };
	}
	return undefined;
}

interface MemoryLine {
	id: string;
	category: string;
	pinned: boolean;
	title: string;
	global: boolean;
}

const MEMORY_LINE = /^(\[global\] )?\[([^\]]+)\] \(([a-z]+)(, pinned)?\) (.*)$/u;

/** The memory extension's `/memory` listing as rows, with its add, remove, decay and dream commands. */
function MemoryPanel({ store, text }: { store: AppStore; text: string | undefined }): ReactNode {
	const [draft, setDraft] = useState("");
	const [global, setGlobal] = useState(false);
	if (text === undefined) return <div className="dim">Loading…</div>;
	const lines: MemoryLine[] = [];
	for (const line of text.split("\n")) {
		const match = MEMORY_LINE.exec(line.trim());
		if (match) {
			lines.push({
				global: match[1] !== undefined,
				id: match[2]!,
				category: match[3]!,
				pinned: match[4] !== undefined,
				title: match[5]!,
			});
		}
	}
	const run = (args: string) => void store.runMemoryCommand(args);
	const section = (heading: string, rows: MemoryLine[]) =>
		rows.length > 0 ? (
			<div className="memory-section">
				<div className="memory-heading">
					{heading} <span className="dim">({rows.length})</span>
				</div>
				{rows.map((row) => (
					<div className="memory-row" key={`${row.global}:${row.id}`}>
						<span className="accent">{row.pinned ? "★" : " "}</span>
						<span className="accent">[{row.id}]</span>
						<span className="dim">({row.category})</span>
						<span className="memory-title">{row.title}</span>
						<button
							type="button"
							className="link-button"
							onClick={() => run(`${row.global ? "global " : ""}rm ${row.id}`)}
							title="Delete"
						>
							delete
						</button>
					</div>
				))}
			</div>
		) : null;
	return (
		<div className="memory-panel">
			<form
				className="memory-add"
				onSubmit={(event) => {
					event.preventDefault();
					if (!draft.trim()) return;
					run(`${global ? "global " : ""}add ${draft.trim()}`);
					setDraft("");
				}}
			>
				<input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Remember…" />
				<label className="checkbox">
					<input type="checkbox" checked={global} onChange={(event) => setGlobal(event.target.checked)} /> global
				</label>
				<button type="submit" className="primary-button">
					Add
				</button>
			</form>
			{lines.length === 0 ? <div className="dim">{text}</div> : null}
			{section(
				"Global memory",
				lines.filter((line) => line.global),
			)}
			{section(
				"Project memory",
				lines.filter((line) => !line.global),
			)}
			<div className="memory-actions">
				<button type="button" className="secondary-button" onClick={() => run("decay")}>
					Decay
				</button>
				<button type="button" className="secondary-button" onClick={() => run("dream")}>
					Dream
				</button>
				<button type="button" className="secondary-button" onClick={() => run("dream status")}>
					Dream status
				</button>
				<button type="button" className="secondary-button" onClick={() => run("path")}>
					Path
				</button>
			</div>
		</div>
	);
}

/** pi's themes; `system` follows the window's appearance, and the choice is saved as pi's `theme` setting. */
function ThemePicker({
	store,
	setting,
	themes,
}: {
	store: AppStore;
	setting: string | undefined;
	themes: string[];
}): ReactNode {
	return (
		<FilterList
			items={themes}
			placeholder="Search themes"
			label={(name) => name}
			matches={(name, query) => name.toLowerCase().includes(query)}
			current={(name) => name === (setting ?? "system")}
			onPick={(name) => {
				store.openPanel(undefined);
				void store.setTheme(name);
			}}
		/>
	);
}

function StatsView({ stats }: { stats: SessionStats }): ReactNode {
	const rows: Array<[string, string]> = [
		["Session", stats.sessionId],
		["File", stats.sessionFile ?? "(not saved)"],
		["Messages", `${stats.userMessages} user, ${stats.assistantMessages} assistant, ${stats.toolCalls} tool calls`],
		[
			"Tokens",
			`${formatTokens(stats.tokens.input)} in, ${formatTokens(stats.tokens.output)} out, ${formatTokens(stats.tokens.cacheRead)} cache read, ${formatTokens(stats.tokens.cacheWrite)} cache write`,
		],
		["Cost", `$${stats.cost.toFixed(4)}`],
	];
	if (stats.contextUsage) {
		const usage = stats.contextUsage;
		rows.push([
			"Context",
			`${usage.tokens === null ? "?" : formatTokens(usage.tokens)} / ${formatTokens(usage.contextWindow)}${usage.percent === null ? "" : ` (${usage.percent.toFixed(1)}%)`}`,
		]);
	}
	return (
		<table className="stats">
			<tbody>
				{rows.map(([name, value]) => (
					<tr key={name}>
						<th>{name}</th>
						<td>{value}</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}
