import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, ToolResultMessage, Usage } from "@earendil-works/pi-ai";
import {
	Container,
	type MarkdownTheme,
	setKeybindings,
	Text,
	type TUI,
	type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { AgentSessionEvent } from "../src/core/agent-session.ts";
import { KeybindingsManager } from "../src/core/keybindings.ts";
import type { SessionEntry } from "../src/core/session-manager.ts";
import { SettingsManager } from "../src/core/settings-manager.ts";
import { type ToolRenderers, withBuiltInRenderers } from "../src/core/tools/renderers/index.ts";
import { AssistantMessageComponent } from "../src/modes/interactive/components/assistant-message.ts";
import { ReadGroupComponent } from "../src/modes/interactive/components/read-group.ts";
import { type ToolCallHandle, ToolExecutionComponent } from "../src/modes/interactive/components/tool-execution.ts";
import { UserMessageComponent } from "../src/modes/interactive/components/user-message.ts";
import { InteractiveMode } from "../src/modes/interactive/interactive-mode.ts";
import { initTheme, theme } from "../src/modes/interactive/theme/theme.ts";
import { stripAnsi } from "../src/utils/ansi.ts";

const EMPTY_USAGE: Usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		total: 0,
	},
};

function renderComponent(component: { render(width: number): readonly string[] }, width = 120): string {
	return stripAnsi(component.render(width).join("\n"));
}

function createFakeTui(): TUI {
	return { requestRender: vi.fn() } as unknown as TUI;
}

type FakeInteractiveContext = {
	pendingTools: Map<string, ToolCallHandle>;
	turnTools: Set<ToolCallHandle>;
	chatContainer: Container;
	loadedResourcesContainer: Container;
	pendingMessagesContainer: Container;
	footer: { invalidate(): void; setLiveOutputTokens(tokens: number): void };
	programStatus: { handleEvent(): void };
	ui: TUI;
	settingsManager: SettingsManager;
	sessionManager: { getCwd(): string; getEntries(): SessionEntry[] };
	session: { retryAttempt: number; modelRuntime: { getAvailableSnapshot(): unknown[] } };
	toolOutputExpanded: boolean;
	hideThinkingBlock: boolean;
	hiddenThinkingLabel: string;
	outputPad: number;
	isInitialized: boolean;
	streamingComponent: AssistantMessageComponent | undefined;
	streamingMessage: AssistantMessage | undefined;
	agentStartedAt: number | undefined;
	completedAgentOutputTokens: number;
	defaultWorkingMessage: string;
	addToolOutputDividerBeforeNextAssistant: boolean;
	retryEscapeHandler: undefined;
	customHeader: undefined;
	builtInHeader: undefined;
	updateEditorBorderColor(): void;
	getRegisteredToolDefinition(toolName: string): ToolRenderers | undefined;
	getMarkdownThemeWithSettings(): MarkdownTheme;
	getMarkdownTransformers(): readonly [];
	addMessageToChat(message: AgentMessage): void;
	renderSessionItems: (items: AgentMessage[]) => void;
	hasVisibleAssistantText: (message: AssistantMessage) => boolean;
	addToolOutputDivider: () => void;
	addToolOutputDividerBefore: (component: unknown) => void;
	clearStatusIndicator(kind?: string): void;
	resetThinkingStatus(): void;
	applyThinkingTransition(event: unknown): void;
	endThinkingRun(): boolean;
	clearLiveOutputTokens(): void;
	startRequestInputPhase(): void;
	isFirstOutputTokenEvent(event: unknown): boolean;
	updateLiveOutputTokens(message: AssistantMessage): void;
	updateWorkingOutputTokenLabel(tokens: number): void;
	maybeShowThinkingDropNotice(message: AssistantMessage): void;
	maybeShowCacheMissNotice(message: AssistantMessage): void;
	showStatus(message: string): void;
	showLoadedResources(options?: { force?: boolean; showDiagnosticsWhenQuiet?: boolean }): void;
	setToolsExpanded: (expanded: boolean) => void;
	maybeShowInstallChangeWarning(): void;
	updatePendingMessagesDisplay(): void;
};

function createFakeInteractiveContext(options?: {
	customReadRenderer?: ToolRenderers;
	customBashRenderer?: ToolRenderers;
	collapseToolOutput?: boolean;
}): FakeInteractiveContext {
	const chatContainer = new Container();
	const settingsManager = SettingsManager.inMemory({ collapseToolOutput: options?.collapseToolOutput });
	const proto = InteractiveMode.prototype as unknown as {
		renderSessionItems: (items: AgentMessage[]) => void;
		setToolsExpanded: (expanded: boolean) => void;
		hasVisibleAssistantText: (message: AssistantMessage) => boolean;
		addToolOutputDivider: () => void;
		addToolOutputDividerBefore: (component: unknown) => void;
		getMarkdownThemeWithSettings: () => MarkdownTheme;
	};
	return {
		pendingTools: new Map<string, ToolCallHandle>(),
		turnTools: new Set<ToolCallHandle>(),
		chatContainer,
		loadedResourcesContainer: new Container(),
		pendingMessagesContainer: new Container(),
		footer: { invalidate: vi.fn(), setLiveOutputTokens: vi.fn() },
		programStatus: { handleEvent: vi.fn() },
		ui: createFakeTui(),
		settingsManager,
		sessionManager: { getCwd: () => "/repo", getEntries: () => [] },
		session: { retryAttempt: 0, modelRuntime: { getAvailableSnapshot: () => [] } },
		toolOutputExpanded: false,
		hideThinkingBlock: false,
		hiddenThinkingLabel: "Thinking...",
		outputPad: 1,
		isInitialized: true,
		streamingComponent: undefined,
		streamingMessage: undefined,
		agentStartedAt: undefined,
		completedAgentOutputTokens: 0,
		defaultWorkingMessage: "Working",
		addToolOutputDividerBeforeNextAssistant: false,
		retryEscapeHandler: undefined,
		customHeader: undefined,
		builtInHeader: undefined,
		updateEditorBorderColor: vi.fn(),
		getRegisteredToolDefinition: (toolName: string) =>
			toolName === "read" && options?.customReadRenderer
				? options.customReadRenderer
				: toolName === "bash" && options?.customBashRenderer
					? options.customBashRenderer
					: withBuiltInRenderers(toolName, undefined),
		getMarkdownThemeWithSettings: proto.getMarkdownThemeWithSettings,
		getMarkdownTransformers: () => [],
		addMessageToChat(message: AgentMessage) {
			if (message.role === "assistant") {
				const component = new AssistantMessageComponent(message, this.hideThinkingBlock);
				component.setExpanded(this.toolOutputExpanded);
				chatContainer.addChild(component);
			} else if (message.role === "user") {
				const text =
					typeof message.content === "string"
						? message.content
						: message.content
								.filter((c) => c.type === "text")
								.map((c) => c.text)
								.join("");
				chatContainer.addChild(new UserMessageComponent(text));
			}
		},
		renderSessionItems: proto.renderSessionItems,
		hasVisibleAssistantText: proto.hasVisibleAssistantText,
		addToolOutputDivider: proto.addToolOutputDivider,
		addToolOutputDividerBefore: proto.addToolOutputDividerBefore,
		clearStatusIndicator: vi.fn(),
		resetThinkingStatus: vi.fn(),
		applyThinkingTransition: vi.fn(),
		endThinkingRun: () => false,
		clearLiveOutputTokens: vi.fn(),
		startRequestInputPhase: vi.fn(),
		isFirstOutputTokenEvent: () => false,
		updateLiveOutputTokens: vi.fn(),
		updateWorkingOutputTokenLabel: vi.fn(),
		maybeShowThinkingDropNotice: vi.fn(),
		maybeShowCacheMissNotice: vi.fn(),
		showStatus: vi.fn(),
		showLoadedResources: vi.fn(),
		setToolsExpanded: proto.setToolsExpanded,
		maybeShowInstallChangeWarning: vi.fn(),
		updatePendingMessagesDisplay: vi.fn(),
	};
}

function createAssistantMessage(content: AssistantMessage["content"]): AssistantMessage {
	return {
		role: "assistant",
		content,
		api: "test-api",
		provider: "test-provider",
		model: "test-model",
		usage: EMPTY_USAGE,
		stopReason: "toolUse",
		timestamp: Date.now(),
	};
}

function createToolResult(id: string, toolName: string, text: string, isError = false): ToolResultMessage {
	return {
		role: "toolResult",
		toolCallId: id,
		toolName,
		content: [{ type: "text", text }],
		isError,
		timestamp: Date.now(),
	};
}

function createEntries(messages: AgentMessage[]): SessionEntry[] {
	let parentId: string | null = null;
	return messages.map((message, index) => {
		const entry: SessionEntry = {
			type: "message",
			id: `entry-${index}`,
			parentId,
			timestamp: new Date().toISOString(),
			message,
		};
		parentId = entry.id;
		return entry;
	});
}

describe("ReadGroupComponent", () => {
	beforeAll(() => {
		initTheme("dark");
		setKeybindings(new KeybindingsManager());
	});

	it("renders Reading N files... with a blinking bullet and 1000ms rolling dwell, then Read N files without body preview", () => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
		try {
			const ui = createFakeTui();
			const group = new ReadGroupComponent({ showImages: false }, ui, "/repo");

			const first = group.addCall("r1", { path: "src/a.ts", offset: 1, limit: 20 });
			first.markExecutionStarted();
			const onLines = group.render(120);
			const onHeader = onLines.find((line) => stripAnsi(line).includes("Reading 1 file..."))!;
			expect(onHeader).toContain(theme.fg("dim", "⏺"));
			expect(renderComponent(group)).toContain("└─ src/a.ts:1-20");
			const firstFileLine = onLines.find((line) => stripAnsi(line).includes("src/a.ts:1-20"));
			expect(firstFileLine).toContain(theme.fg("muted", "src/a.ts"));
			expect(firstFileLine).toContain(theme.fg("muted", ":1-20"));
			expect(firstFileLine).not.toContain(theme.getFgAnsi("accent"));
			expect(firstFileLine).not.toContain(theme.getFgAnsi("warning"));

			// The bullet blinks off at 500ms, while the first call stays in the rolling slot for 1000ms.
			const second = group.addCall("r2", { path: "src/b.ts" });
			second.markExecutionStarted();
			expect(renderComponent(group)).toContain("Reading 2 files...");
			expect(renderComponent(group)).toContain("└─ src/a.ts:1-20");
			expect(renderComponent(group)).not.toContain("src/b.ts");

			vi.advanceTimersByTime(500);
			const offLines = group.render(120);
			expect(offLines.some((line) => stripAnsi(line).includes("⏺"))).toBe(false);
			expect(renderComponent(group)).toContain("└─ src/a.ts:1-20");
			expect(renderComponent(group)).not.toContain("src/b.ts");

			vi.advanceTimersByTime(500);
			const nextLines = group.render(120);
			expect(renderComponent(group)).toContain("Reading 2 files...");
			expect(renderComponent(group)).not.toContain("src/a.ts");
			expect(renderComponent(group)).toContain("└─ src/b.ts");
			expect(nextLines.filter((line) => stripAnsi(line).includes("└─"))).toHaveLength(1);

			first.updateResult({ content: [{ type: "text", text: "FIRST_FILE_BODY" }], isError: false });
			// Still in progress until second finishes
			expect(renderComponent(group)).toContain("Reading 2 files...");
			expect(renderComponent(group)).not.toContain("FIRST_FILE_BODY");

			second.updateResult({ content: [{ type: "text", text: "SECOND_FILE_BODY" }], isError: false });
			vi.advanceTimersByTime(1000);
			// While still open (unsealed), keeps blinking until the next non-groupable tool, text, or turn end.
			const stillActiveLines = group.render(120);
			expect(stillActiveLines.find((line) => stripAnsi(line).includes("Read 2 files"))).toContain(
				theme.fg("dim", "⏺"),
			);
			const doneOutput = renderComponent(group);
			expect(doneOutput).toContain("Read 2 files (ctrl+o to expand)");
			expect(doneOutput).not.toContain("Reading 2 files...");
			// The latest call stays listed until previews collapse at turn end.
			expect(doneOutput).not.toContain("src/a.ts");
			expect(doneOutput).toContain("└─ src/b.ts");
			expect(doneOutput).not.toContain("FIRST_FILE_BODY");
			expect(doneOutput).not.toContain("SECOND_FILE_BODY");
			group.seal();
			expect(group.render(120).some((line) => stripAnsi(line).includes("⏺"))).toBe(false);
			group.setPreviewCollapsed(true);
			expect(renderComponent(group)).not.toContain("└─");
			const renderedLines = group.render(120);
			// Once settled, the header has no status bullet and aligns in the assistant text column.
			expect(renderedLines.some((line) => stripAnsi(line).includes("⏺"))).toBe(false);
			const headerLine = renderedLines.find((line) => stripAnsi(line).includes("Read 2 files"))!;
			expect(stripAnsi(headerLine).indexOf("Read")).toBe(3);
			expect(headerLine).toContain(theme.fg("dim", theme.bold("2")));
			expect(headerLine).not.toContain(theme.getFgAnsi("toolTitle"));

			group.dispose();
		} finally {
			vi.useRealTimers();
		}
	});

	it("summarizes mixed read, ls, grep, find and shell calls in one Claude-style header", () => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
		try {
			const ui = createFakeTui();
			const group = new ReadGroupComponent({ showImages: false }, ui, "/repo");

			const read = group.addCall("r1", { path: "src/a.ts" }, "read");
			const ls = group.addCall("l1", { path: "src" }, "ls");
			const grep = group.addCall("g1", { pattern: "TODO", path: "src" }, "grep");
			const find = group.addCall("f1", { pattern: "*.test.ts" }, "find");
			const bash = group.addCall("b1", { command: "npm test\n--watch=false" }, "bash");
			expect(ls.getToolName()).toBe("ls");
			expect(bash.getToolName()).toBe("bash");

			for (const handle of [read, ls, grep, find]) {
				handle.markExecutionStarted();
				handle.updateResult({ content: [{ type: "text", text: "HIDDEN_BODY" }], isError: false });
			}
			bash.markExecutionStarted();
			bash.updateResult(
				{
					content: [{ type: "text", text: "line 1\nline 2\nPROGRESS_5\nPROGRESS_6\nPROGRESS_7\nPROGRESS_8" }],
					isError: false,
				},
				true,
			);

			// Step past the 4 earlier calls at 1000ms each to reach the running shell command.
			for (let step = 0; step < 4; step++) {
				vi.advanceTimersByTime(1000);
				group.render(120);
			}

			const running = renderComponent(group);
			expect(running).toContain(
				"Read 1 file, listed 1 directory, searched for 2 patterns, running 1 shell command...",
			);
			expect(running).not.toContain("└─ src/a.ts");
			expect(running).not.toContain("└─ /TODO/ in src");
			expect(running).toContain("└─ $ npm test …");
			// Live tail keeps the last four non-empty lines only.
			expect(running).toContain("PROGRESS_8");
			expect(running).toContain("PROGRESS_5");
			expect(running).not.toContain("line 2");
			expect(running).not.toContain("HIDDEN_BODY");

			bash.updateResult(
				{ content: [{ type: "text", text: "FAILED_OUTPUT\n\nCommand exited with code 2" }], isError: true },
				false,
			);
			// The failed command is the latest call, so its output tail shows until previews collapse.
			expect(renderComponent(group)).toContain("FAILED_OUTPUT");
			group.setPreviewCollapsed(true);
			const done = renderComponent(group);
			expect(done).toContain("Read 1 file, listed 1 directory, searched for 2 patterns, ran 1 shell command");
			expect(done).not.toContain("...");
			expect(done).not.toContain("└─ src/a.ts");
			expect(done).toContain("└─ $ npm test … exit 2");
			expect(done).not.toContain("FAILED_OUTPUT");

			group.setExpanded(true);
			const expanded = renderComponent(group);
			expect(expanded).toContain("├─ src/a.ts");
			expect(expanded).toContain("├─ src");
			expect(expanded).toContain("│  HIDDEN_BODY");
			expect(expanded).toContain("└─ $ npm test …");
			expect(expanded).toContain("FAILED_OUTPUT");

			group.dispose();
		} finally {
			vi.useRealTimers();
		}
	});

	it("keeps the latest shell command's output tail until previews collapse and marks failures without exit codes", () => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
		try {
			const ui = createFakeTui();
			const group = new ReadGroupComponent({ showImages: false }, ui, "/repo");
			const bash = group.addCall("b1", { command: "echo hi" }, "bash");
			bash.markExecutionStarted();
			bash.updateResult({ content: [{ type: "text", text: "SHELL_OUT" }], isError: false }, true);
			expect(renderComponent(group)).toContain("Running 1 shell command...");
			expect(renderComponent(group)).toContain("SHELL_OUT");

			bash.updateResult({ content: [{ type: "text", text: "SHELL_OUT" }], isError: false });
			expect(renderComponent(group)).toContain("Ran 1 shell command");
			expect(renderComponent(group)).toContain("└─ $ echo hi");
			expect(renderComponent(group)).toContain("SHELL_OUT");

			// A newer call replaces the line and its tail after the 1000ms dwell.
			vi.advanceTimersByTime(1000);
			const failing = group.addCall("b2", { command: "false" }, "bash");
			failing.updateResult({ content: [{ type: "text", text: "Operation aborted" }], isError: true });
			expect(renderComponent(group)).toContain("Ran 2 shell commands");
			expect(renderComponent(group)).toContain("└─ $ false failed");
			expect(renderComponent(group)).not.toContain("SHELL_OUT");

			group.setPreviewCollapsed(true);
			expect(renderComponent(group)).not.toContain("└─ $ echo hi");
			expect(renderComponent(group)).toContain("└─ $ false failed");
			group.dispose();
		} finally {
			vi.useRealTimers();
		}
	});

	it("lists only the latest call besides failures and folds into the header when previews collapse", () => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
		try {
			const ui = createFakeTui();
			const group = new ReadGroupComponent({ showImages: false }, ui, "/repo");
			const read = group.addCall("r1", { path: "src/a.ts" }, "read");
			const bash = group.addCall("b1", { command: "npm test" }, "bash");
			read.markExecutionStarted();
			bash.markExecutionStarted();
			read.updateResult({ content: [{ type: "text", text: "BODY" }], isError: false });
			const failing = group.addCall("b2", { command: "false" }, "bash");
			failing.updateResult({ content: [{ type: "text", text: "Command exited with code 1" }], isError: true });
			bash.updateResult({ content: [{ type: "text", text: "TICK" }], isError: false }, true);

			// Advance past r1 -> b1 -> b2, then fall back to still-running b1 while keeping failed b2 listed.
			for (let step = 0; step < 3; step++) {
				vi.advanceTimersByTime(1000);
				group.render(120);
			}

			// While running: the failure stays listed and the one unfinished call shows its live tail.
			const during = renderComponent(group);
			expect(during).toContain("Read 1 file, running 2 shell commands...");
			expect(during).not.toContain("src/a.ts");
			expect(during).toContain("├─ $ npm test");
			expect(during).toContain("│  TICK");
			expect(during).toContain("└─ $ false exit 1");

			// Finished: the latest call (the failure) stays; turn end folds the rest into the header.
			bash.updateResult({ content: [{ type: "text", text: "TICK\nCommand exited with code 0" }], isError: false });
			group.setPreviewCollapsed(true);
			const folded = renderComponent(group);
			expect(folded).toContain("Read 1 file, ran 2 shell commands (ctrl+o to expand)");
			expect(folded).not.toContain("src/a.ts");
			expect(folded).not.toContain("$ npm test");
			expect(folded).not.toContain("TICK");
			expect(folded).toContain("└─ $ false exit 1");

			// Ctrl+O shows everything again with continuous tree branches (and no read body).
			group.setExpanded(true);
			const expanded = renderComponent(group);
			expect(expanded).toContain("├─ src/a.ts");
			expect(expanded).not.toContain("BODY");
			expect(expanded).toContain("├─ $ npm test");
			expect(expanded).toContain("└─ $ false");
			group.dispose();
		} finally {
			vi.useRealTimers();
		}
	});

	it("keeps a finished shell command that changed files listed with each file's diff", () => {
		const ui = createFakeTui();
		const group = new ReadGroupComponent({ showImages: false }, ui, "/repo");
		const diff = ["-1 old", "+1 new", ...Array.from({ length: 12 }, (_, i) => `+${i + 2} line ${i + 2}`)].join("\n");
		const edit = group.addCall("b1", { command: "sed -i '' s/old/new/ src/a.ts" }, "bash");
		edit.markExecutionStarted();
		edit.updateResult({
			content: [{ type: "text", text: "(no output)" }],
			details: { fileChanges: [{ path: "/repo/src/a.ts", diff }] },
			isError: false,
		});
		const quiet = group.addCall("b2", { command: "git status" }, "bash");
		quiet.markExecutionStarted();
		quiet.updateResult({ content: [{ type: "text", text: "clean" }], isError: false });

		group.setPreviewCollapsed(true);
		const collapsed = renderComponent(group);
		expect(collapsed).toContain("Ran 2 shell commands");
		expect(collapsed).toContain("└─ $ sed -i '' s/old/new/ src/a.ts");
		expect(collapsed).not.toContain("└─ $ git status");
		expect(collapsed).toContain("src/a.ts · Added 13 lines, removed 1 line");
		expect(collapsed).toContain("line 9");
		expect(collapsed).not.toContain("line 10");
		expect(collapsed).toContain("... (4 more lines, ctrl+o to expand)");

		group.setExpanded(true);
		const expanded = renderComponent(group);
		expect(expanded).toContain("line 13");
		expect(expanded).not.toContain("more lines");
		group.dispose();
	});

	it("updates streamed arguments and expands/collapses read paths without dumping file contents via setExpanded and click", () => {
		const ui = createFakeTui();
		const group = new ReadGroupComponent({ showImages: false }, ui, "/repo");

		const handle = group.addCall("r1", {});
		expect(renderComponent(group)).toContain("└─ ...");

		handle.updateArgs({ path: "src/streamed.ts" });
		expect(renderComponent(group)).toContain("└─ src/streamed.ts");

		handle.updateResult({ content: [{ type: "text", text: "export const SECRET_BODY = 42;" }], isError: false });
		group.setPreviewCollapsed(true);
		expect(renderComponent(group)).not.toContain("src/streamed.ts");
		expect(renderComponent(group)).not.toContain("SECRET_BODY");

		// Expand via Ctrl+O (setExpanded): lists the read path without dumping file contents
		group.setExpanded(true);
		expect(renderComponent(group)).toContain("└─ src/streamed.ts");
		expect(renderComponent(group)).not.toContain("SECRET_BODY");

		// Collapse via setExpanded
		group.setExpanded(false);
		expect(renderComponent(group)).not.toContain("src/streamed.ts");

		// Left-click toggles expanded -> reveals path; second click collapses again
		const width = 120;
		const lines = group.render(width);
		const headerRow = lines.findIndex((line) => stripAnsi(line).includes("Read 1 file"));
		expect(headerRow).toBeGreaterThanOrEqual(0);
		const clickEvent: TuiMouseEvent = {
			type: "click",
			button: "left",
			x: 4,
			y: headerRow,
			screenX: 4,
			screenY: headerRow,
			width,
			height: lines.length,
			shift: false,
			alt: false,
			ctrl: false,
			clickCount: 1,
		};
		expect(group.handleMouse(clickEvent)?.handled).toBe(true);
		expect(renderComponent(group)).toContain("└─ src/streamed.ts");
		expect(renderComponent(group)).not.toContain("SECRET_BODY");

		expect(group.handleMouse(clickEvent)?.handled).toBe(true);
		expect(renderComponent(group)).not.toContain("src/streamed.ts");
		group.dispose();
	});

	it("labels streamed skills by name and keeps them out of the folded file count", () => {
		const group = new ReadGroupComponent({}, createFakeTui(), "/repo");
		const skill = group.addCall("r1", {});
		skill.updateArgs({ path: ".agents/skills/review/SKILL.md", offset: 2, limit: 4 });
		expect(renderComponent(group)).toContain("[skill] review:2-5");
		expect(renderComponent(group)).not.toContain("Reading 1 file");
		skill.updateResult({ content: [{ type: "text", text: "SKILL_BODY" }], isError: false });
		expect(renderComponent(group)).toContain("[skill] review:2-5 (ctrl+o to expand)");

		const file = group.addCall("r2", { path: ".agents/skills/review/references/guide.md" });
		file.updateResult({ content: [], isError: false });
		group.seal();
		group.setPreviewCollapsed(true);
		const folded = renderComponent(group);
		expect(folded).toContain("[skill] review:2-5");
		expect(folded).toContain("Read 1 file");
		expect(folded).not.toContain("SKILL_BODY");
		expect(folded).not.toContain("guide.md");
		group.setExpanded(true);
		expect(renderComponent(group)).toContain(".agents/skills/review/SKILL.md:2-5");
		expect(renderComponent(group)).toContain("references/guide.md");
		group.dispose();
	});

	it("shows a concise red error summary on the failed call's line when a read fails", () => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
		try {
			const ui = createFakeTui();
			const group = new ReadGroupComponent({ showImages: false }, ui, "/repo");

			const ok = group.addCall("r1", { path: "src/ok.ts" });
			const bad = group.addCall("r2", { path: "src/missing.ts" });
			ok.updateResult({ content: [{ type: "text", text: "ok content" }], isError: false });
			bad.updateResult({ content: [{ type: "text", text: "ENOENT: no such file\nstack line" }], isError: true });

			vi.advanceTimersByTime(1000);
			group.seal();
			const rendered = group.render(120);
			expect(rendered.some((line) => stripAnsi(line).includes("⏺"))).toBe(false);
			expect(rendered.find((line) => stripAnsi(line).includes("src/missing.ts"))).toContain(
				theme.fg("error", "ENOENT: no such file"),
			);
			const plain = stripAnsi(rendered.join("\n"));
			expect(plain).toContain("Read 2 files");
			expect(plain).toContain("└─ src/missing.ts ENOENT: no such file");
			expect(plain).not.toContain("stack line");

			group.setExpanded(true);
			const expanded = renderComponent(group);
			expect(expanded).toContain("├─ src/ok.ts");
			expect(expanded).toContain("└─ src/missing.ts ENOENT: no such file");
			expect(expanded).not.toContain("ok content");
			expect(expanded).not.toContain("stack line");
			group.dispose();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("InteractiveMode consecutive read grouping", () => {
	beforeAll(() => {
		initTheme("dark");
	});

	const handleEvent = (
		InteractiveMode.prototype as unknown as {
			handleEvent: (this: FakeInteractiveContext, event: AgentSessionEvent) => Promise<void>;
		}
	).handleEvent;

	const renderSessionEntries = (
		InteractiveMode.prototype as unknown as {
			renderSessionEntries: (this: FakeInteractiveContext, entries: SessionEntry[]) => void;
		}
	).renderSessionEntries;

	it("joins consecutive read, bash and ls calls into one activity group", async () => {
		const ctx = createFakeInteractiveContext();
		await handleEvent.call(ctx, { type: "agent_start" });
		const calls = [
			{ id: "r1", name: "read", args: { path: "src/a.ts" } },
			{ id: "b1", name: "bash", args: { command: "git status" } },
			{ id: "l1", name: "ls", args: { path: "src" } },
		];
		for (const call of calls) {
			await handleEvent.call(ctx, {
				type: "tool_execution_start",
				toolCallId: call.id,
				toolName: call.name,
				args: call.args,
			});
			await handleEvent.call(ctx, {
				type: "tool_execution_end",
				toolCallId: call.id,
				toolName: call.name,
				result: { content: [{ type: "text", text: "OK" }], details: undefined },
				isError: false,
			});
		}
		const groups = ctx.chatContainer.children.filter((c) => c instanceof ReadGroupComponent);
		expect(groups).toHaveLength(1);
		expect(ctx.chatContainer.children.some((c) => c instanceof ToolExecutionComponent)).toBe(false);
		expect(renderComponent(groups[0]!)).toContain("Read 1 file, ran 1 shell command, listed 1 directory");
	});

	it("keeps a bash call with an extension renderer out of the activity group", async () => {
		const ctx = createFakeInteractiveContext({
			customBashRenderer: { renderCall: () => new Text("CUSTOM_BASH", 0, 0) },
		});
		await handleEvent.call(ctx, { type: "agent_start" });
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "b1",
			toolName: "bash",
			args: { command: "echo hi" },
		});
		expect(ctx.chatContainer.children.some((c) => c instanceof ReadGroupComponent)).toBe(false);
		expect(ctx.chatContainer.children.some((c) => c instanceof ToolExecutionComponent)).toBe(true);
		expect(renderComponent(ctx.chatContainer)).toContain("CUSTOM_BASH");
	});

	it("groups consecutive reads across turns (N+1) and resets to 1 when broken by another tool, text, or agent_end", async () => {
		const ctx = createFakeInteractiveContext();

		await handleEvent.call(ctx, { type: "agent_start" });

		// Turn 1: thinking (hidden) + read a.ts
		const msg1 = createAssistantMessage([
			{ type: "thinking", thinking: "Let me inspect a.ts" },
			{ type: "toolCall", id: "r1", name: "read", arguments: { path: "src/a.ts" } },
		]);
		await handleEvent.call(ctx, { type: "message_start", message: msg1 });
		await handleEvent.call(ctx, { type: "message_update", message: msg1 } as unknown as AgentSessionEvent);
		await handleEvent.call(ctx, { type: "message_end", message: msg1 });
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "r1",
			toolName: "read",
			args: { path: "src/a.ts" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "r1",
			toolName: "read",
			result: { content: [{ type: "text", text: "A_BODY" }], details: undefined },
			isError: false,
		});

		// Turn 2: thinking (hidden) + parallel read b.ts & c.ts -> joins group -> N = 3
		const msg2 = createAssistantMessage([
			{ type: "thinking", thinking: "Now check b.ts and c.ts" },
			{ type: "toolCall", id: "r2", name: "read", arguments: { path: "src/b.ts" } },
			{ type: "toolCall", id: "r3", name: "read", arguments: { path: "src/c.ts" } },
		]);
		await handleEvent.call(ctx, { type: "message_start", message: msg2 });
		await handleEvent.call(ctx, { type: "message_update", message: msg2 } as unknown as AgentSessionEvent);
		await handleEvent.call(ctx, { type: "message_end", message: msg2 });
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "r2",
			toolName: "read",
			args: { path: "src/b.ts" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "r3",
			toolName: "read",
			args: { path: "src/c.ts" },
		});

		expect(renderComponent(ctx.chatContainer)).toContain("Reading 3 files...");

		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "r2",
			toolName: "read",
			result: { content: [{ type: "text", text: "B_BODY" }], details: undefined },
			isError: false,
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "r3",
			toolName: "read",
			result: { content: [{ type: "text", text: "C_BODY" }], details: undefined },
			isError: false,
		});

		// Turn 3: write (not an exploration tool) breaks continuity and folds the sealed earlier group immediately.
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "w1",
			toolName: "write",
			args: { path: "src/out.ts", content: "hi" },
		});
		const firstGroupBeforeAgentEnd = ctx.chatContainer.children.find((c) => c instanceof ReadGroupComponent)!;
		expect(renderComponent(firstGroupBeforeAgentEnd)).toContain("Read 3 files");
		expect(renderComponent(firstGroupBeforeAgentEnd)).not.toContain("└─");
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "w1",
			toolName: "write",
			result: { content: [{ type: "text", text: "Wrote 1 line" }], details: undefined },
			isError: false,
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "r4",
			toolName: "read",
			args: { path: "src/d.ts" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "r4",
			toolName: "read",
			result: { content: [{ type: "text", text: "D_BODY" }], details: undefined },
			isError: false,
		});
		const secondGroupWhileOpen = ctx.chatContainer.children.filter((c) => c instanceof ReadGroupComponent)[1]!;
		expect(renderComponent(secondGroupWhileOpen)).toContain("└─ src/d.ts");

		// Turn 4: visible assistant text breaks continuity and folds the sealed earlier group immediately,
		// while keeping the new group after the text open until turn end.
		const msg4 = createAssistantMessage([
			{ type: "text", text: "Checking one more file." },
			{ type: "toolCall", id: "r5", name: "read", arguments: { path: "src/e.ts" } },
		]);
		await handleEvent.call(ctx, { type: "message_start", message: msg4 });
		await handleEvent.call(ctx, { type: "message_update", message: msg4 } as unknown as AgentSessionEvent);
		await handleEvent.call(ctx, { type: "message_end", message: msg4 });
		expect(renderComponent(secondGroupWhileOpen)).not.toContain("└─");
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "r5",
			toolName: "read",
			args: { path: "src/e.ts" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "r5",
			toolName: "read",
			result: { content: [{ type: "text", text: "E_BODY" }], details: undefined },
			isError: false,
		});
		const thirdGroupWhileOpen = ctx.chatContainer.children.filter((c) => c instanceof ReadGroupComponent)[2]!;
		expect(renderComponent(thirdGroupWhileOpen)).toContain("└─ src/e.ts");

		await handleEvent.call(ctx, { type: "agent_end", messages: [], willRetry: false });

		// New agent turn after agent_end also restarts from 1 even without an intervening user message
		await handleEvent.call(ctx, { type: "agent_start" });
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "r6",
			toolName: "read",
			args: { path: "src/f.ts" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "r6",
			toolName: "read",
			result: { content: [{ type: "text", text: "F_BODY" }], details: undefined },
			isError: false,
		});

		const readGroups = ctx.chatContainer.children.filter((c) => c instanceof ReadGroupComponent);
		expect(readGroups).toHaveLength(4);
		expect(renderComponent(readGroups[0]!)).toContain("Read 3 files");
		expect(renderComponent(readGroups[1]!)).toContain("Read 1 file");
		expect(renderComponent(readGroups[2]!)).toContain("Read 1 file");
		expect(renderComponent(readGroups[3]!)).toContain("Read 1 file");

		// Finished groups collapse to their header: no paths and no file bodies.
		const fullChat = renderComponent(ctx.chatContainer);
		expect(fullChat).not.toContain("└─ src/a.ts");
		expect(fullChat).not.toContain("A_BODY");
		expect(fullChat).not.toContain("D_BODY");

		// Global expand (Ctrl+O) reveals each group's paths with continuous tree branches (without dumping file bodies)
		ctx.setToolsExpanded(true);
		const expandedChat = renderComponent(ctx.chatContainer);
		expect(renderComponent(readGroups[0]!)).toContain("├─ src/a.ts");
		expect(renderComponent(readGroups[0]!)).toContain("├─ src/b.ts");
		expect(renderComponent(readGroups[0]!)).toContain("└─ src/c.ts");
		expect(renderComponent(readGroups[1]!)).toContain("└─ src/d.ts");
		expect(renderComponent(readGroups[2]!)).toContain("└─ src/e.ts");
		expect(renderComponent(readGroups[3]!)).toContain("└─ src/f.ts");
		expect(expandedChat).not.toContain("A_BODY");
		expect(expandedChat).not.toContain("D_BODY");
	});

	it("keeps skill names and read failures visible when replaying a folded group", () => {
		const ctx = createFakeInteractiveContext({ collapseToolOutput: true });
		renderSessionEntries.call(
			ctx,
			createEntries([
				createAssistantMessage([
					{ type: "toolCall", id: "r1", name: "read", arguments: { file_path: "/repo/.pi/skills/release.md" } },
					{ type: "toolCall", id: "r2", name: "read", arguments: { path: "review/SKILL.md" } },
				]),
				createToolResult("r1", "read", "SKILL_BODY"),
				createToolResult("r2", "read", "ENOENT: no such file", true),
			]),
		);
		const replay = renderComponent(ctx.chatContainer);
		expect(replay).toContain("[skill] release");
		expect(replay).toContain("[skill] review");
		expect(replay).toContain("ENOENT: no such file");
		expect(replay).not.toContain("Read 2 files");
	});

	it("groups consecutive reads identically when replaying session entries", () => {
		const ctx = createFakeInteractiveContext();
		const entries = createEntries([
			createAssistantMessage([
				{ type: "thinking", thinking: "Step 1" },
				{ type: "toolCall", id: "r1", name: "read", arguments: { path: "a.ts" } },
			]),
			createToolResult("r1", "read", "A_TEXT"),
			createAssistantMessage([
				{ type: "thinking", thinking: "Step 2" },
				{ type: "toolCall", id: "r2", name: "read", arguments: { path: "b.ts" } },
			]),
			createToolResult("r2", "read", "B_TEXT"),
			createAssistantMessage([{ type: "text", text: "Found it" }]),
			{ role: "user", content: "Check c.ts too", timestamp: Date.now() },
			createAssistantMessage([{ type: "toolCall", id: "r3", name: "read", arguments: { path: "c.ts" } }]),
			createToolResult("r3", "read", "C_TEXT"),
		]);

		renderSessionEntries.call(ctx, entries);

		const readGroups = ctx.chatContainer.children.filter((c) => c instanceof ReadGroupComponent);
		expect(readGroups).toHaveLength(2);
		expect(renderComponent(readGroups[0]!)).toContain("Read 2 files");
		expect(renderComponent(readGroups[1]!)).toContain("Read 1 file");
		expect(renderComponent(ctx.chatContainer)).not.toContain("└─ a.ts");
		expect(renderComponent(ctx.chatContainer)).not.toContain("A_TEXT");
		ctx.setToolsExpanded(true);
		expect(renderComponent(readGroups[0]!)).toContain("├─ a.ts");
		expect(renderComponent(readGroups[0]!)).toContain("└─ b.ts");
		expect(renderComponent(readGroups[1]!)).toContain("└─ c.ts");
	});

	it("preserves custom extension read renderers via ToolExecutionComponent", async () => {
		const ctx = createFakeInteractiveContext({
			customReadRenderer: {
				renderCall: () => new Text("CUSTOM_READ_CALL", 0, 0),
				renderResult: () => new Text("CUSTOM_READ_RESULT", 0, 0),
			},
		});

		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "r1",
			toolName: "read",
			args: { path: "src/a.ts" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "r1",
			toolName: "read",
			result: { content: [{ type: "text", text: "body" }], details: undefined },
			isError: false,
		});

		expect(ctx.chatContainer.children.some((c) => c instanceof ReadGroupComponent)).toBe(false);
		expect(ctx.chatContainer.children.some((c) => c instanceof ToolExecutionComponent)).toBe(true);
		expect(renderComponent(ctx.chatContainer)).toContain("CUSTOM_READ_CALL");
	});
});
