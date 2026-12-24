import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, ToolResultMessage, Usage } from "@earendil-works/pi-ai";
import { Container, type MarkdownTheme, Text, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { AgentSessionEvent } from "../src/core/agent-session.ts";
import type { SessionEntry } from "../src/core/session-manager.ts";
import { SettingsManager } from "../src/core/settings-manager.ts";
import { type ToolRenderers, withBuiltInRenderers } from "../src/core/tools/renderers/index.ts";
import { codemodeRenderers } from "../src/extensions/codemode/renderer.ts";
import type { CodemodeNestedCall, CodemodeToolDetails } from "../src/extensions/codemode/tool.ts";
import { AssistantMessageComponent } from "../src/modes/interactive/components/assistant-message.ts";
import { CodemodeGroupComponent } from "../src/modes/interactive/components/codemode-group.ts";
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

function makeNestedCalls(names: readonly string[]): CodemodeNestedCall[] {
	return names.map((name, index) => ({
		id: `nested-${index}`,
		name,
		args: "{}",
		status: "ok",
	}));
}

function makeCodemodeResult(
	output: string,
	nestedToolNames: readonly string[],
	options: { isError?: boolean; durationMs?: number } = {},
) {
	const details: CodemodeToolDetails = { calls: makeNestedCalls(nestedToolNames) };
	return {
		content: [{ type: "text" as const, text: output }],
		details,
		isError: options.isError ?? false,
		durationMs: options.durationMs,
	};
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
	resetThinkingStatus(): void;
	applyThinkingTransition(event: unknown): void;
	endThinkingRun(): boolean;
	startRequestInputPhase(): void;
	isFirstOutputTokenEvent(event: unknown): boolean;
	addMessageToChat(message: AgentMessage): void;
	renderSessionItems: (items: AgentMessage[]) => void;
	hasVisibleAssistantText: (message: AssistantMessage) => boolean;
	addToolOutputDivider: () => void;
	addToolOutputDividerBefore: (component: unknown) => void;
	clearStatusIndicator(kind?: string): void;
	clearLiveOutputTokens(): void;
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
	customCodemodeRenderer?: ToolRenderers;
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
		getRegisteredToolDefinition: (toolName: string) => {
			if (toolName === "codemode") {
				return options?.customCodemodeRenderer ?? codemodeRenderers;
			}
			return withBuiltInRenderers(toolName, undefined);
		},
		getMarkdownThemeWithSettings: proto.getMarkdownThemeWithSettings,
		getMarkdownTransformers: () => [],
		resetThinkingStatus: vi.fn(),
		applyThinkingTransition: vi.fn(),
		endThinkingRun: () => false,
		startRequestInputPhase: vi.fn(),
		isFirstOutputTokenEvent: () => false,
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
		clearLiveOutputTokens: vi.fn(),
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

function createCodemodeToolResult(
	id: string,
	output: string,
	nestedToolNames: readonly string[],
	isError = false,
): ToolResultMessage<CodemodeToolDetails> {
	return {
		role: "toolResult",
		toolCallId: id,
		toolName: "codemode",
		content: [{ type: "text", text: output }],
		details: { calls: makeNestedCalls(nestedToolNames) },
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

describe("CodemodeGroupComponent", () => {
	beforeAll(() => {
		initTheme("dark");
	});

	it("keeps individual scripts/outputs visible before collapse, then merges into Option C header + └─ detail line when collapsed", () => {
		const ui = createFakeTui();
		const group = new CodemodeGroupComponent({ showImages: false }, ui, "/repo");

		const first = group.addCall("c1", { code: "const FIRST_SCRIPT = 1;" }, codemodeRenderers);
		first.updateResult(makeCodemodeResult("FIRST_OUT", ["read", "read", "edit"], { durationMs: 1200 }));

		const second = group.addCall("c2", { code: "const SECOND_SCRIPT = 2;" }, codemodeRenderers);
		second.updateResult(
			makeCodemodeResult("SECOND_OUT", ["read", "read", "bash", "edit", "edit", "edit", "edit"], {
				durationMs: 2000,
			}),
		);

		// Uncollapsed: both scripts and outputs are rendered normally
		const liveOutput = renderComponent(group);
		expect(liveOutput).toContain("FIRST_SCRIPT");
		expect(liveOutput).toContain("FIRST_OUT");
		expect(liveOutput).toContain("SECOND_SCRIPT");
		expect(liveOutput).toContain("SECOND_OUT");

		// Collapsed: header with run count + └─ line with semantic colors and total duration
		group.setPreviewCollapsed(true);
		const collapsedLines = group.render(120);
		const collapsedOutput = stripAnsi(collapsedLines.join("\n"));
		expect(collapsedOutput).toContain("⏺ Codemode · 2 runs");
		expect(collapsedOutput).toContain("└─ read ×4 · edit ×5 · bash ×1  (3.2s)");
		expect(collapsedOutput.match(/Codemode/g)).toHaveLength(1);
		expect(collapsedOutput).not.toContain("FIRST_SCRIPT");
		expect(collapsedOutput).not.toContain("SECOND_OUT");
		expect(collapsedLines.find((line) => stripAnsi(line).includes("⏺"))).toContain(theme.fg("success", "⏺"));
		const detailLine = collapsedLines.find((line) => stripAnsi(line).includes("└─"))!;
		expect(detailLine).toContain(theme.fg("accent", "read"));
		expect(detailLine).toContain(theme.fg("warning", "edit"));
		expect(detailLine).toContain(theme.fg("bashMode", "bash"));

		// Expand via setExpanded -> full scripts & outputs return; collapse -> back to summary
		group.setExpanded(true);
		const expandedOutput = renderComponent(group);
		expect(expandedOutput).toContain("FIRST_SCRIPT");
		expect(expandedOutput).toContain("SECOND_OUT");

		group.setExpanded(false);
		expect(renderComponent(group)).toContain("⏺ Codemode · 2 runs");
		expect(renderComponent(group)).toContain("└─ read ×4 · edit ×5 · bash ×1  (3.2s)");
		expect(renderComponent(group)).not.toContain("FIRST_SCRIPT");

		// Click toggles expanded -> shows full output; second click collapses back to summary
		const width = 120;
		const lines = group.render(width);
		const summaryRow = lines.findIndex((line) => stripAnsi(line).includes("Codemode"));
		expect(summaryRow).toBeGreaterThanOrEqual(0);
		const clickEvent: TuiMouseEvent = {
			type: "click",
			button: "left",
			x: 4,
			y: summaryRow,
			screenX: 4,
			screenY: summaryRow,
			width,
			height: lines.length,
			shift: false,
			alt: false,
			ctrl: false,
			clickCount: 1,
		};
		expect(group.handleMouse(clickEvent)?.handled).toBe(true);
		expect(renderComponent(group)).toContain("FIRST_SCRIPT");

		expect(group.handleMouse(clickEvent)?.handled).toBe(true);
		expect(renderComponent(group)).toContain("⏺ Codemode · 2 runs");
		expect(renderComponent(group)).not.toContain("FIRST_SCRIPT");

		group.dispose();
	});

	it("distinguishes nested skill reads from ordinary files before and after folding", () => {
		const group = new CodemodeGroupComponent({}, createFakeTui(), "/repo");
		const script = group.addCall("c1", { code: "return readBoth();" }, codemodeRenderers);
		const result = makeCodemodeResult("done", ["read", "read"]);
		result.details.calls[0]!.args = '{"path":"/repo/.agents/skills/review/SKILL.md"}';
		result.details.calls[1]!.args = '{"path":"notes.md"}';
		script.updateResult(result);
		expect(renderComponent(group)).toContain("[skill] review");
		group.setPreviewCollapsed(true);
		const folded = renderComponent(group);
		expect(folded).toContain("[skill] review");
		expect(folded).toContain("read ×1");
		group.dispose();
	});

	it("keeps every applied diff while running, collapsed, and expanded after a script fails", () => {
		const group = new CodemodeGroupComponent({ showImages: false }, createFakeTui(), "/repo");
		const first = group.addCall("c1", { code: "FIRST_SCRIPT" }, codemodeRenderers);
		const firstResult = makeCodemodeResult("FIRST_OUT", ["edit"]);
		firstResult.details.calls[0]!.fileChanges = [{ path: "one.ts", diff: "-1 oldOne\n+1 newOne" }];
		first.updateResult(firstResult, true);
		expect(renderComponent(group)).toContain("+1 newOne");
		first.updateResult(firstResult);

		const second = group.addCall("c2", { code: "SECOND_SCRIPT" }, codemodeRenderers);
		const secondResult = makeCodemodeResult("Script error: boom", ["edit"], { isError: true });
		secondResult.details.calls[0]!.fileChanges = [{ path: "two.ts", diff: "-1 oldTwo\n+1 newTwo" }];
		second.updateResult(secondResult);
		group.setPreviewCollapsed(true);
		for (const expanded of [false, true, false]) {
			group.setExpanded(expanded);
			const text = renderComponent(group);
			expect(text.match(/\+1 newOne/g)).toHaveLength(1);
			expect(text.match(/\+1 newTwo/g)).toHaveLength(1);
			expect(text).toContain("one.ts");
			expect(text).toContain("two.ts");
			expect(text).toContain("Added 1 line, removed 1 line");
			if (!expanded) {
				expect(text).toContain("Codemode · 2 runs");
				expect(text).not.toContain("FIRST_SCRIPT");
			}
		}
		group.dispose();
	});

	it("shows bare Codemode for single script with no nested calls, run count + failure summary on error", () => {
		const ui = createFakeTui();

		const single = new CodemodeGroupComponent({ showImages: false }, ui, "/repo");
		const h1 = single.addCall("c1", { code: "return 1;" }, codemodeRenderers);
		h1.updateResult(makeCodemodeResult("1", []));
		single.setPreviewCollapsed(true);
		expect(renderComponent(single).trim()).toBe("⏺ Codemode");

		const multi = new CodemodeGroupComponent({ showImages: false }, ui, "/repo");
		const m1 = multi.addCall("m1", { code: "return 1;" }, codemodeRenderers);
		const m2 = multi.addCall("m2", { code: "throw new Error('boom');" }, codemodeRenderers);
		m1.updateResult(makeCodemodeResult("1", [], { durationMs: 250 }));
		m2.updateResult(makeCodemodeResult("boom", [], { isError: true, durationMs: 150 }));
		multi.setPreviewCollapsed(true);
		const multiPlain = renderComponent(multi);
		expect(multiPlain).toContain("⏺ Codemode · 2 runs");
		expect(multiPlain).toContain("└─ 1 failed  (400ms)");
		expect(multi.render(120).find((line) => stripAnsi(line).includes("⏺"))).toContain(theme.fg("error", "⏺"));

		single.dispose();
		multi.dispose();
	});
});

describe("InteractiveMode consecutive codemode grouping", () => {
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

	it("folds each finished codemode call immediately and keeps the next running script visible", async () => {
		const ctx = createFakeInteractiveContext({ collapseToolOutput: true });

		await handleEvent.call(ctx, { type: "agent_start" });

		// Turn 1: codemode with read x2, bash x1
		const msg1 = createAssistantMessage([
			{ type: "thinking", thinking: "Step 1" },
			{ type: "toolCall", id: "c1", name: "codemode", arguments: { code: "const CM_ONE = 1;" } },
		]);
		await handleEvent.call(ctx, { type: "message_start", message: msg1 });
		await handleEvent.call(ctx, { type: "message_update", message: msg1 } as unknown as AgentSessionEvent);
		await handleEvent.call(ctx, { type: "message_end", message: msg1 });
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "c1",
			toolName: "codemode",
			args: { code: "const CM_ONE = 1;" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "c1",
			toolName: "codemode",
			result: makeCodemodeResult("OUT_ONE", ["read", "read", "bash"]),
			isError: false,
		});

		const first = renderComponent(ctx.chatContainer);
		expect(first).toContain("└─ read ×2 · bash ×1");
		expect(first).not.toContain("CM_ONE");
		expect(first).not.toContain("OUT_ONE");

		// Turn 2: consecutive codemode (hidden thinking only) with read x2, edit x5
		const msg2 = createAssistantMessage([
			{ type: "thinking", thinking: "Step 2" },
			{ type: "toolCall", id: "c2", name: "codemode", arguments: { code: "const CM_TWO = 2;" } },
		]);
		await handleEvent.call(ctx, { type: "message_start", message: msg2 });
		await handleEvent.call(ctx, { type: "message_update", message: msg2 } as unknown as AgentSessionEvent);
		await handleEvent.call(ctx, { type: "message_end", message: msg2 });
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "c2",
			toolName: "codemode",
			args: { code: "const CM_TWO = 2;" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_update",
			toolCallId: "c2",
			toolName: "codemode",
			args: { code: "const CM_TWO = 2;" },
			partialResult: makeCodemodeResult("", ["edit"]),
		});
		const running = renderComponent(ctx.chatContainer);
		expect(running).toContain("└─ read ×2 · bash ×1");
		expect(running).not.toContain("CM_ONE");
		expect(running).not.toContain("2 runs");
		expect(running).toContain("CM_TWO");
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "c2",
			toolName: "codemode",
			result: makeCodemodeResult("OUT_TWO", ["read", "read", "edit", "edit", "edit", "edit", "edit"]),
			isError: false,
		});

		const finished = renderComponent(ctx.chatContainer);
		expect(finished).toContain("⏺ Codemode · 2 runs");
		expect(finished).toContain("└─ read ×4 · bash ×1 · edit ×5");
		expect(finished).not.toContain("CM_TWO");
		expect(finished).not.toContain("OUT_TWO");

		// Break continuity with bash, then another codemode
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "b1",
			toolName: "bash",
			args: { command: "echo hi" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "b1",
			toolName: "bash",
			result: { content: [{ type: "text", text: "hi" }], details: undefined },
			isError: false,
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "c3",
			toolName: "codemode",
			args: { code: "const CM_THREE = 3;" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "c3",
			toolName: "codemode",
			result: makeCodemodeResult("OUT_THREE", ["grep"]),
			isError: false,
		});

		await handleEvent.call(ctx, { type: "agent_end", messages: [], willRetry: false });

		const groups = ctx.chatContainer.children.filter((c) => c instanceof CodemodeGroupComponent);
		expect(groups).toHaveLength(2);
		expect(renderComponent(groups[0]!)).toContain("⏺ Codemode · 2 runs");
		expect(renderComponent(groups[0]!)).toContain("└─ read ×4 · bash ×1 · edit ×5");
		expect(renderComponent(groups[1]!)).toContain("⏺ Codemode");
		expect(renderComponent(groups[1]!)).not.toContain("runs");
		expect(renderComponent(groups[1]!)).toContain("└─ grep ×1");

		// Ctrl+O expands both groups
		ctx.setToolsExpanded(true);
		const expandedChat = renderComponent(ctx.chatContainer);
		expect(expandedChat).toContain("CM_ONE");
		expect(expandedChat).toContain("CM_TWO");
		expect(expandedChat).toContain("CM_THREE");
	});

	it("keeps finished scripts visible when automatic collapsing is off", async () => {
		const ctx = createFakeInteractiveContext({ collapseToolOutput: false });
		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "c1",
			toolName: "codemode",
			args: { code: "return 42;" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "c1",
			toolName: "codemode",
			result: makeCodemodeResult("OUT_ONE", ["read"]),
			isError: false,
		});
		const output = renderComponent(ctx.chatContainer);
		expect(output).toContain("return 42;");
		expect(output).toContain("OUT_ONE");
	});

	it("groups consecutive historical codemode calls on session replay only when collapsed", () => {
		const entries = createEntries([
			createAssistantMessage([
				{ type: "thinking", thinking: "Step 1" },
				{ type: "toolCall", id: "c1", name: "codemode", arguments: { code: "const H_ONE = 1;" } },
			]),
			createCodemodeToolResult("c1", "H_OUT_1", ["read", "read"]),
			createAssistantMessage([
				{ type: "toolCall", id: "c2", name: "codemode", arguments: { code: "const H_TWO = 2;" } },
			]),
			createCodemodeToolResult("c2", "H_OUT_2", ["read", "edit", "edit"]),
			createAssistantMessage([{ type: "text", text: "Done inspecting." }]),
			createAssistantMessage([
				{ type: "toolCall", id: "c3", name: "codemode", arguments: { code: "const H_THREE = 3;" } },
			]),
			createCodemodeToolResult("c3", "H_OUT_3", ["bash"]),
		]);

		const collapsedCtx = createFakeInteractiveContext({ collapseToolOutput: true });
		renderSessionEntries.call(collapsedCtx, entries);
		const collapsedGroups = collapsedCtx.chatContainer.children.filter((c) => c instanceof CodemodeGroupComponent);
		expect(collapsedGroups).toHaveLength(2);
		expect(renderComponent(collapsedGroups[0]!)).toContain("⏺ Codemode · 2 runs");
		expect(renderComponent(collapsedGroups[0]!)).toContain("└─ read ×3 · edit ×2");
		expect(renderComponent(collapsedGroups[1]!)).toContain("⏺ Codemode");
		expect(renderComponent(collapsedGroups[1]!)).toContain("└─ bash ×1");
		expect(renderComponent(collapsedCtx.chatContainer)).not.toContain("H_ONE");

		const uncollapsedCtx = createFakeInteractiveContext({ collapseToolOutput: false });
		renderSessionEntries.call(uncollapsedCtx, entries);
		const uncollapsedOutput = renderComponent(uncollapsedCtx.chatContainer);
		expect(uncollapsedOutput).toContain("H_ONE");
		expect(uncollapsedOutput).toContain("H_TWO");
		expect(uncollapsedOutput).toContain("H_THREE");
	});

	it("replays applied diffs from saved codemode details with previews collapsed", () => {
		const result = createCodemodeToolResult("c1", "Script error: boom", ["edit"], true);
		result.details!.calls[0]!.fileChanges = [{ path: "saved.ts", diff: "-1 before\n+1 after" }];
		const entries = createEntries([
			createAssistantMessage([
				{ type: "toolCall", id: "c1", name: "codemode", arguments: { code: "HIDDEN_SCRIPT" } },
			]),
			result,
		]);
		const ctx = createFakeInteractiveContext({ collapseToolOutput: true });
		renderSessionEntries.call(ctx, entries);
		const text = renderComponent(ctx.chatContainer);
		expect(text).toContain("saved.ts");
		expect(text).toContain("-1 before");
		expect(text).toContain("+1 after");
		expect(text).not.toContain("HIDDEN_SCRIPT");
	});

	it("preserves custom extension codemode renderers via ToolExecutionComponent", async () => {
		const ctx = createFakeInteractiveContext({
			customCodemodeRenderer: {
				renderCall: () => new Text("CUSTOM_CM_CALL", 0, 0),
				renderResult: () => new Text("CUSTOM_CM_RESULT", 0, 0),
			},
		});

		await handleEvent.call(ctx, {
			type: "tool_execution_start",
			toolCallId: "c1",
			toolName: "codemode",
			args: { code: "return 1;" },
		});
		await handleEvent.call(ctx, {
			type: "tool_execution_end",
			toolCallId: "c1",
			toolName: "codemode",
			result: makeCodemodeResult("1", ["read"]),
			isError: false,
		});

		expect(ctx.chatContainer.children.some((c) => c instanceof CodemodeGroupComponent)).toBe(false);
		expect(ctx.chatContainer.children.some((c) => c instanceof ToolExecutionComponent)).toBe(true);
		expect(renderComponent(ctx.chatContainer)).toContain("CUSTOM_CM_CALL");
	});
});
