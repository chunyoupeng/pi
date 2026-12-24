import { isAbsolute, relative } from "node:path";
import {
	Box,
	Container,
	getCapabilities,
	Image,
	MouseRegion,
	Spacer,
	Text,
	type TUI,
	truncateToWidth,
} from "@earendil-works/pi-tui";
import type { BashToolDetails } from "../../../core/tools/bash.ts";
import {
	getTextOutput as getRenderedTextOutput,
	renderToolPath,
	shortenPath,
	str,
} from "../../../core/tools/render-utils.ts";
import { formatDiffSummary } from "../../../core/tools/renderers/edit.ts";
import { formatSkillLabel, type ReadRenderArgs, styledReadLineRange } from "../../../core/tools/renderers/read.ts";
import { skillReadName } from "../../../core/tools/skill-read.ts";
import { ensurePngTranscoder } from "../../../utils/image-convert.ts";
import { theme } from "../theme/theme.ts";
import { renderDiff } from "./diff.ts";
import { Gutter } from "./gutter.ts";
import { keyHint, keyText } from "./keybinding-hints.ts";
import type { ToolCallHandle, ToolExecutionOptions, ToolExecutionResult } from "./tool-execution.ts";

/** Re-render interval while a call runs or steps through queued calls, matching tool-execution's blink cadence. */
const RUNNING_REFRESH_INTERVAL_MS = 500;
/** Minimum time each call stays in a collapsed group's rolling slot before the next call replaces it. */
const ROLLING_DWELL_MS = 1000;
const STATUS_BULLET = "⏺";
const CALL_GUTTER_WIDTH = 2;
const FILE_GUTTER_WIDTH = 5;
const FILE_BRANCH_MID = "├─";
const FILE_BRANCH_LAST = "└─";
const FILE_TRUNK = "│";
const ERROR_SUMMARY_MAX_WIDTH = 80;
const SHELL_COMMAND_MAX_WIDTH = 100;
/** Output lines shown under a shell command while its preview is visible. */
const SHELL_PREVIEW_LINES = 4;
/** Diff lines shown per file a shell command changed, until the group is expanded. */
const FILE_CHANGE_PREVIEW_LINES = 10;

/** What a grouped call did, which decides its verb and noun in the group header. */
export type ActivityKind = "read" | "list" | "search" | "shell";

/** Built-in tools that join an activity group, by the kind of activity they count as. */
export const ACTIVITY_KIND_BY_TOOL: Readonly<Record<string, ActivityKind>> = {
	read: "read",
	ls: "list",
	grep: "search",
	find: "search",
	bash: "shell",
	powershell: "shell",
};

const ACTIVITY_LABELS: Readonly<Record<ActivityKind, { done: string; running: string; one: string; many: string }>> = {
	read: { done: "Read", running: "Reading", one: "file", many: "files" },
	list: { done: "Listed", running: "Listing", one: "directory", many: "directories" },
	search: { done: "Searched for", running: "Searching for", one: "pattern", many: "patterns" },
	shell: { done: "Ran", running: "Running", one: "shell command", many: "shell commands" },
};

interface ActivityArgs {
	file_path?: unknown;
	path?: unknown;
	pattern?: unknown;
	command?: unknown;
}

interface ReadGroupEntry {
	readonly toolCallId: string;
	readonly toolName: string;
	readonly kind: ActivityKind;
	args: ReadRenderArgs | undefined;
	skillName?: string;
	executionStarted: boolean;
	argsComplete: boolean;
	isPartial: boolean;
	result?: ToolExecutionResult;
}

/**
 * Compact grouped display for consecutive built-in exploration calls (`read`, `ls`, `grep`, `find`, shell).
 *
 * Shows one summary header such as `Read 2 files, listed 1 directory, ran 3 shell commands` (with a blinking
 * dim status bullet while a call runs or steps through a burst) and a single `└─ <target>` line held for at
 * least `ROLLING_DWELL_MS` per call before the next call replaces it; a shell command also shows the tail of
 * its output. That line stays until previews collapse when the group is sealed or at turn end
 * (`collapseToolOutput`), which folds the group into its header. Failed calls and shell commands that changed
 * files in the git work tree, with each file's diff like an edit shows, stay listed. Toggling via `Ctrl+O` or
 * mouse click expands the group with
 * continuous `├─`/`└─` branches, listing every read file path without dumping file contents while showing full
 * results for non-read calls. Any assistant text between calls starts a new group, so a model that narrates
 * its steps gets one summary line per step.
 */
export class ReadGroupComponent extends Container {
	private readonly contentBox: Box;
	private readonly contentRegion: MouseRegion;
	private readonly callGutter: Gutter;
	private readonly ui: TUI;
	private readonly cwd: string;
	private readonly entries: ReadGroupEntry[] = [];
	private readonly handles: ToolCallHandle[] = [];
	private imageComponents: Image[] = [];
	private imageSources: Array<{ data: string; mimeType: string; widthCells: number }> = [];
	private imageSpacers: Spacer[] = [];
	private expanded = false;
	private hovered = false;
	private previewCollapsed = false;
	private showImages: boolean;
	private imageWidthCells: number;
	private outputPad: number;
	private argsPending = false;
	private sealed = false;
	private blinkInterval: NodeJS.Timeout | undefined;
	private shownIndex = 0;
	private shownSince: number | undefined;
	private renderedCurrent: ReadGroupEntry | undefined;

	constructor(options: ToolExecutionOptions = {}, ui: TUI, cwd: string) {
		super();
		this.showImages = options.showImages ?? true;
		this.imageWidthCells = options.imageWidthCells ?? 60;
		this.outputPad = options.outputPad ?? 1;
		this.ui = ui;
		this.cwd = cwd;

		this.addChild(new Spacer(1));
		this.contentBox = new Box(0, 0);
		this.callGutter = new Gutter({ width: CALL_GUTTER_WIDTH, marker: () => this.renderStatusBullet() });
		this.contentRegion = new MouseRegion(this.contentBox, (event) => {
			if (event.type === "move") {
				if (!this.hasAnyResult() || this.expanded) return undefined;
				if (this.hovered) return { handled: true, render: false };
				this.hovered = true;
				this.updateDisplay();
				return { handled: true, render: true };
			}
			if (event.type === "leave") {
				if (!this.hovered) return { handled: true, render: false };
				this.hovered = false;
				this.updateDisplay();
				return { handled: true, render: true };
			}
			if (!this.hasAnyResult() || event.type !== "click" || event.button !== "left") return undefined;
			this.setExpanded(!this.expanded);
			this.ui.requestRender();
			return { handled: true };
		});
		this.addChild(this.contentRegion);
	}

	addCall(toolCallId: string, args: unknown, toolName = "read"): ToolCallHandle {
		const entry: ReadGroupEntry = {
			toolCallId,
			toolName,
			kind: ACTIVITY_KIND_BY_TOOL[toolName] ?? "read",
			args: undefined,
			executionStarted: false,
			argsComplete: false,
			isPartial: true,
		};
		const setArgs = (value: unknown) => {
			entry.args = value as ReadRenderArgs | undefined;
			if (entry.kind === "read") {
				entry.skillName = skillReadName(entry.args?.file_path ?? entry.args?.path, this.cwd);
			}
		};
		setArgs(args);
		this.entries.push(entry);

		const handle: ToolCallHandle = {
			getToolName: () => entry.toolName,
			updateArgs: (nextArgs) => {
				setArgs(nextArgs);
				this.argsPending = true;
				this.ui.requestRender();
			},
			markExecutionStarted: () => {
				entry.executionStarted = true;
				this.updateDisplay();
				this.syncBlink();
				this.ui.requestRender();
			},
			setArgsComplete: () => {
				entry.argsComplete = true;
				this.updateDisplay();
				this.ui.requestRender();
			},
			updateResult: (result, isPartial = false) => {
				entry.result = result;
				entry.isPartial = isPartial;
				this.updateDisplay();
				this.syncBlink();
			},
			setExpanded: (expanded) => {
				this.setExpanded(expanded);
			},
			setPreviewCollapsed: (collapsed) => {
				this.setPreviewCollapsed(collapsed);
			},
		};
		this.handles.push(handle);
		this.updateDisplay();
		this.syncBlink();
		return handle;
	}

	seal(): void {
		if (this.sealed) return;
		this.sealed = true;
		this.syncBlink();
	}

	isSealed(): boolean {
		return this.sealed;
	}

	isActiveInTurn(turnTools: ReadonlySet<ToolCallHandle>): boolean {
		return this.handles.some((handle) => turnTools.has(handle));
	}

	setExpanded(expanded: boolean): void {
		if (this.expanded === expanded) return;
		this.expanded = expanded;
		if (expanded) this.hovered = false;
		this.updateDisplay();
		this.syncBlink();
	}

	setPreviewCollapsed(collapsed: boolean): void {
		if (collapsed) {
			this.shownIndex = Math.max(0, this.entries.length - 1);
			this.shownSince = Date.now();
		}
		if (this.previewCollapsed === collapsed) {
			this.syncBlink();
			return;
		}
		this.previewCollapsed = collapsed;
		this.updateDisplay();
		this.syncBlink();
	}

	/**
	 * Moves the rolling slot to the newest call. Replayed history ends here at once: the dwell that keeps a live
	 * burst readable does not apply to calls that finished before the session was loaded.
	 */
	showLatestCall(): void {
		this.shownIndex = Math.max(0, this.entries.length - 1);
		this.shownSince = Date.now();
		this.updateDisplay();
		this.syncBlink();
	}

	setOutputPad(outputPad: number): void {
		this.outputPad = outputPad;
		this.updateDisplay();
	}

	setShowImages(show: boolean): void {
		this.showImages = show;
		this.updateDisplay();
	}

	setImageWidthCells(width: number): void {
		this.imageWidthCells = Math.max(1, Math.floor(width));
		this.updateDisplay();
	}

	dispose(): void {
		this.stopBlink();
	}

	override invalidate(): void {
		super.invalidate();
		this.updateDisplay();
	}

	override render(width: number): readonly string[] {
		const now = Date.now();
		const nextCurrent = this.expanded ? undefined : this.currentEntry(now);
		if (this.argsPending || nextCurrent !== this.renderedCurrent) {
			this.updateDisplay(now, nextCurrent);
		}
		if (!this.isBlinking()) {
			this.stopBlink();
		}
		if (this.entries.length === 0) return [];
		return super.render(width);
	}

	/**
	 * Picks the single call shown in a collapsed group's rolling slot, holding each call for at least
	 * `ROLLING_DWELL_MS` so fast reads and shell commands remain readable as they step past. Once caught up to
	 * the newest call, falls back to any still-running earlier parallel call; folds to `undefined` once every
	 * call has finished and previews collapse (when sealed or at turn end).
	 */
	private currentEntry(now = Date.now()): ReadGroupEntry | undefined {
		if (this.entries.length === 0) return undefined;
		const unfinished = this.entries.findLast((entry) => !entry.result || entry.isPartial);
		if (!unfinished && this.previewCollapsed) return undefined;

		if (this.shownIndex >= this.entries.length) this.shownIndex = this.entries.length - 1;
		if (this.shownSince === undefined) {
			this.shownSince = now;
			return this.entries[this.shownIndex];
		}
		if (now - this.shownSince < ROLLING_DWELL_MS) {
			return this.entries[this.shownIndex];
		}
		if (this.shownIndex < this.entries.length - 1) {
			this.shownIndex += 1;
			this.shownSince = now;
			return this.entries[this.shownIndex];
		}
		const current = this.entries[this.shownIndex]!;
		if (current.result && !current.isPartial && unfinished) return unfinished;
		return current;
	}

	private hasAnyResult(): boolean {
		return this.entries.some((entry) => entry.result !== undefined);
	}

	private isInProgress(): boolean {
		return this.entries.some((entry) => !entry.result || entry.isPartial);
	}

	private isRunning(): boolean {
		return this.entries.some((entry) => entry.executionStarted && (!entry.result || entry.isPartial));
	}

	private isRollingPending(): boolean {
		return !this.expanded && !this.previewCollapsed && this.shownIndex < this.entries.length - 1;
	}

	private isBlinking(): boolean {
		return this.isRunning() || this.isRollingPending() || (!this.sealed && !this.previewCollapsed);
	}

	private renderStatusBullet(): string {
		if (!this.isBlinking()) return "";
		const on = Math.floor(Date.now() / RUNNING_REFRESH_INTERVAL_MS) % 2 === 0;
		return on ? theme.fg("dim", STATUS_BULLET) : "";
	}

	private isPreviewHidden(): boolean {
		return this.previewCollapsed && !this.expanded;
	}

	private syncBlink(): void {
		if (this.isBlinking()) {
			this.startBlink();
		} else {
			this.stopBlink();
		}
	}

	private startBlink(): void {
		if (this.blinkInterval || !this.isBlinking()) return;
		this.blinkInterval = setInterval(() => this.ui.requestRender(), RUNNING_REFRESH_INTERVAL_MS);
		this.blinkInterval.unref?.();
	}

	private stopBlink(): void {
		if (this.blinkInterval) {
			clearInterval(this.blinkInterval);
			this.blinkInterval = undefined;
			this.ui.requestRender();
		}
	}

	/**
	 * `Read 2 files, ran 1 shell command` in dim text with bold counts, like a quiet status line rather than
	 * a tool title. Running kinds use the progressive verb and the header ends in `...`.
	 */
	private formatHeader(): string {
		const skills: string[] = [];
		const order: ActivityKind[] = [];
		const counts = new Map<ActivityKind, { total: number; running: boolean }>();
		for (const entry of this.entries) {
			if (entry.skillName) {
				skills.push(formatSkillLabel(entry.skillName, theme) + styledReadLineRange(entry.args, theme));
				continue;
			}
			let count = counts.get(entry.kind);
			if (!count) {
				count = { total: 0, running: false };
				counts.set(entry.kind, count);
				order.push(entry.kind);
			}
			count.total++;
			if (!entry.result || entry.isPartial) count.running = true;
		}
		const hovered = this.hovered && !this.expanded;
		const headerColor = hovered ? "muted" : "dim";
		const parts = order.map((kind, index) => {
			const { total, running } = counts.get(kind)!;
			const labels = ACTIVITY_LABELS[kind];
			const verb = running ? labels.running : labels.done;
			const shownVerb = index === 0 ? verb : verb.charAt(0).toLowerCase() + verb.slice(1);
			const noun = total === 1 ? labels.one : labels.many;
			return `${theme.fg(headerColor, `${shownVerb} `)}${theme.fg(headerColor, theme.bold(String(total)))}${theme.fg(headerColor, ` ${noun}`)}`;
		});
		const suffix = this.isInProgress() ? theme.fg(headerColor, "...") : "";
		const hint =
			!this.expanded && this.hasAnyResult()
				? theme.fg(hovered ? "text" : "dim", ` (${keyText("app.tools.expand")} to expand)`)
				: "";
		return `${[...skills, ...parts].join(theme.fg(headerColor, ", "))}${suffix}${hint}`;
	}

	private formatEntryTarget(entry: ReadGroupEntry): string {
		const args = entry.args as ActivityArgs | undefined;
		switch (entry.kind) {
			case "read":
				return `${renderToolPath(str(args?.file_path ?? args?.path), theme, this.cwd, { color: "muted" })}${styledReadLineRange(entry.args, theme, "muted")}`;
			case "list":
				return renderToolPath(str(args?.path), theme, this.cwd, { color: "muted", emptyFallback: "." });
			case "search": {
				const pattern = str(args?.pattern) ?? "";
				const shown = entry.toolName === "grep" ? `/${pattern}/` : pattern;
				const where = shortenPath(str(args?.path) || ".");
				return `${theme.fg("muted", shown)}${theme.fg("dim", ` in ${where}`)}`;
			}
			case "shell": {
				const command = str(args?.command) ?? "";
				const lines = command.split("\n");
				const firstLine = lines.length > 1 ? `${lines[0]} …` : command;
				const prompt = entry.toolName === "powershell" ? "PS>" : "$";
				return theme.fg("muted", truncateToWidth(`${prompt} ${firstLine || "..."}`, SHELL_COMMAND_MAX_WIDTH, "…"));
			}
		}
	}

	private formatEntryLine(entry: ReadGroupEntry): string {
		const text = this.formatEntryTarget(entry);
		if ((this.expanded && entry.kind !== "read") || !entry.result?.isError) return text;
		const output = getRenderedTextOutput(entry.result, this.showImages);
		if (entry.kind === "shell") {
			// Shell output can be long and noisy; the collapsed line only says how the command ended.
			const exitCode = output.match(/exited with code (\d+)/)?.[1];
			return `${text} ${theme.fg("error", exitCode !== undefined ? `exit ${exitCode}` : "failed")}`;
		}
		const firstErrorLine = output
			.split("\n")
			.map((line) => line.trim())
			.find((line) => line.length > 0);
		const summary = firstErrorLine ? truncateToWidth(firstErrorLine, ERROR_SUMMARY_MAX_WIDTH, "…") : "error";
		return `${text} ${theme.fg("error", summary)}`;
	}

	/** Tail of the current shell command's output, so long commands show progress without filling the screen. */
	private formatShellPreview(entry: ReadGroupEntry): string | undefined {
		if (entry.kind !== "shell" || !entry.result) return undefined;
		const lines = getRenderedTextOutput(entry.result, false)
			.split("\n")
			.filter((line) => line.trim().length > 0);
		if (lines.length === 0) return undefined;
		const color = entry.result.isError ? "error" : "dim";
		return lines
			.slice(-SHELL_PREVIEW_LINES)
			.map((line) => theme.fg(color, line))
			.join("\n");
	}

	/** Each file a finished shell command changed: path, `Added N lines` summary and its diff. */
	private formatFileChanges(entry: ReadGroupEntry): string | undefined {
		if (entry.kind !== "shell" || entry.isPartial) return undefined;
		const changes = (entry.result?.details as BashToolDetails | undefined)?.fileChanges;
		if (!changes || changes.length === 0) return undefined;
		return changes
			.map((change) => {
				const lines = change.diff.split("\n");
				const shown = this.expanded ? lines : lines.slice(0, FILE_CHANGE_PREVIEW_LINES);
				const hidden = lines.length - shown.length;
				// Shown relative to the session cwd when inside it, like the paths a model passes to edit.
				const inCwd = relative(this.cwd, change.path);
				const shownPath = inCwd && !inCwd.startsWith("..") && !isAbsolute(inCwd) ? inCwd : change.path;
				const header = `${renderToolPath(shownPath, theme, this.cwd, { color: "muted" })}${theme.fg("dim", " · ")}${formatDiffSummary(change.diff, theme)}`;
				const hovered = this.hovered && !this.expanded;
				const hintColor = hovered ? "text" : "muted";
				const hint =
					hidden > 0
						? `\n${theme.fg(hintColor, `... (${hidden} more lines,`)} ${keyHint("app.tools.expand", "to expand", hovered)}${theme.fg(hintColor, ")")}`
						: "";
				return `${header}\n${renderDiff(shown.join("\n"), { filePath: change.path })}${hint}`;
			})
			.join("\n");
	}

	private buildExpandedBody(result: ToolExecutionResult): Text {
		const output = getRenderedTextOutput(result, this.showImages).trimEnd();
		const color = result.isError ? "error" : "toolOutput";
		return new Text(output ? theme.fg(color, output) : theme.fg("dim", "(no output)"), 0, 0);
	}

	private updateDisplay(now = Date.now(), precomputedCurrent?: ReadGroupEntry | undefined): void {
		this.argsPending = false;
		this.contentBox.setBgFn(undefined);
		this.contentBox.setPaddingX(this.outputPad);
		this.contentBox.clear();

		if (this.entries.length > 0) {
			this.callGutter.setChild(new Text(this.formatHeader(), 0, 0));
			this.contentBox.addChild(this.callGutter);

			const current = this.expanded
				? undefined
				: precomputedCurrent !== undefined
					? precomputedCurrent
					: this.currentEntry(now);
			this.renderedCurrent = current;
			const visibleEntries = this.entries
				.map((entry) => ({ entry, fileChanges: this.formatFileChanges(entry) }))
				.filter(
					({ entry, fileChanges }) =>
						this.expanded ||
						(entry === current && !entry.skillName) ||
						Boolean(entry.result?.isError) ||
						Boolean(fileChanges),
				);

			for (const [index, { entry, fileChanges }] of visibleEntries.entries()) {
				const isLast = index === visibleEntries.length - 1;
				const branchMarker = () => `  ${theme.fg("dim", isLast ? FILE_BRANCH_LAST : FILE_BRANCH_MID)}`;
				const trunkMarker = () => (isLast ? "" : `  ${theme.fg("dim", FILE_TRUNK)}`);
				const fileGutter = new Gutter(
					{
						width: FILE_GUTTER_WIDTH,
						marker: branchMarker,
						continuation: trunkMarker,
					},
					new Text(this.formatEntryLine(entry), 0, 0),
				);
				this.contentBox.addChild(fileGutter);

				if (this.expanded && entry.result && entry.kind !== "read") {
					const body = this.buildExpandedBody(entry.result);
					this.contentBox.addChild(
						new Gutter({ width: FILE_GUTTER_WIDTH, marker: trunkMarker, continuation: trunkMarker }, body),
					);
				} else if (!this.expanded) {
					const tail = entry === current ? this.formatShellPreview(entry) : undefined;
					if (tail) {
						this.contentBox.addChild(
							new Gutter(
								{ width: FILE_GUTTER_WIDTH, marker: trunkMarker, continuation: trunkMarker },
								new Text(tail, 0, 0),
							),
						);
					}
				}
				if (fileChanges) {
					this.contentBox.addChild(
						new Gutter(
							{ width: FILE_GUTTER_WIDTH, marker: trunkMarker, continuation: trunkMarker },
							new Text(fileChanges, 0, 0),
						),
					);
				}
			}
		}

		this.updateImages();
	}

	private updateImages(): void {
		const previousImages = this.imageComponents;
		const previousSources = this.imageSources;
		for (const img of this.imageComponents) {
			this.removeChild(img);
		}
		this.imageComponents = [];
		this.imageSources = [];
		for (const spacer of this.imageSpacers) {
			this.removeChild(spacer);
		}
		this.imageSpacers = [];

		if (this.isPreviewHidden()) return;
		const caps = getCapabilities();
		if (!caps.images || !this.showImages) return;

		for (const entry of this.entries) {
			if (!entry.result) continue;
			const imageBlocks = entry.result.content.filter((c) => c.type === "image");
			for (const img of imageBlocks) {
				if (!img.data || !img.mimeType) continue;
				const spacer = new Spacer(1);
				this.addChild(spacer);
				this.imageSpacers.push(spacer);
				const source = { data: img.data, mimeType: img.mimeType, widthCells: this.imageWidthCells };
				const index = this.imageComponents.length;
				const previous = previousSources[index];
				const imageComponent =
					previous?.data === source.data &&
					previous.mimeType === source.mimeType &&
					previous.widthCells === source.widthCells
						? previousImages[index]
						: new Image(
								source.data,
								source.mimeType,
								{ fallbackColor: (s: string) => theme.fg("toolOutput", s) },
								{ maxWidthCells: source.widthCells },
							);
				if (source.mimeType !== "image/png") {
					ensurePngTranscoder(() => {
						this.invalidate();
						this.ui.requestRender();
					});
				}
				this.imageComponents.push(imageComponent);
				this.imageSources.push(source);
				this.addChild(imageComponent);
			}
		}
	}
}
