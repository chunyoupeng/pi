import {
	Box,
	type Component,
	Container,
	getCapabilities,
	Image,
	MouseRegion,
	Spacer,
	Text,
	type TUI,
	type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import type { ToolDefinition, ToolRenderContext, ToolRenderers } from "../../../core/extensions/types.ts";

/** What this component needs from a tool: how to draw it, without executing it. */
export type { ToolRenderers };

import { formatToolCallWithArgs, getTextOutput as getRenderedTextOutput } from "../../../core/tools/render-utils.ts";
import { ensurePngTranscoder } from "../../../utils/image-convert.ts";
import { theme } from "../theme/theme.ts";
import { Gutter } from "./gutter.ts";
import { keyHint, keyText } from "./keybinding-hints.ts";

const FALLBACK_PREVIEW_LINES = 10;

export interface ToolExecutionOptions {
	showImages?: boolean;
	imageWidthCells?: number;
	outputPad?: number;
}

export interface ToolExecutionResult {
	content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
	details?: any;
	isError: boolean;
	/** Execution time of a final result. */
	durationMs?: number;
}

export interface ToolCallHandle {
	getToolName(): string;
	updateArgs(args: any): void;
	markExecutionStarted(): void;
	setArgsComplete(): void;
	updateResult(result: ToolExecutionResult, isPartial?: boolean): void;
	setExpanded(expanded: boolean): void;
	setPreviewCollapsed(collapsed: boolean): void;
}

/** Keep one glyph for every state: text circles with different outlines do not share a terminal-cell centre. */
const STATUS_BULLET = "⏺";
/** While the tool executes, the bullet blinks: dim for one interval, blank for the next. */
const RUNNING_BULLET_INTERVAL_MS = 500;
const RESULT_BRANCH = "└─";
const CALL_GUTTER_WIDTH = 2;
const RESULT_GUTTER_WIDTH = 5;

export class ToolExecutionComponent extends Container implements ToolCallHandle {
	private contentBox: Box;
	private contentText: Text;
	private contentTextRegion: MouseRegion;
	private selfRenderContainer: Container;
	private selfRenderHeight = 0;
	private callRendererComponent?: Component;
	private resultRendererComponent?: Component;
	private rendererState: any = {};
	private imageComponents: Image[] = [];
	/** Inputs of imageComponents, so updateDisplay can reuse images and keep their converted PNG data. */
	private imageSources: Array<{ data: string; mimeType: string; widthCells: number }> = [];
	private imageSpacers: Spacer[] = [];
	private toolName: string;
	private toolCallId: string;
	private args: any;
	private expanded = false;
	private hovered = false;
	private hoveredRegion: MouseRegion | undefined;
	private previewCollapsed = false;
	private showImages: boolean;
	private imageWidthCells: number;
	private outputPad: number;
	private isPartial = true;
	private toolDefinition?: ToolRenderers;
	private ui: TUI;
	private cwd: string;
	private executionStarted = false;
	private argsComplete = false;
	private callGutter: Gutter;
	private resultGutter: Gutter;
	/** `updateArgs()` ran since the last display update; the next render applies it. */
	private argsPending = false;
	private result?: ToolExecutionResult;
	private hideComponent = false;
	private blinkInterval: NodeJS.Timeout | undefined;

	constructor(
		toolName: string,
		toolCallId: string,
		args: any,
		options: ToolExecutionOptions = {},
		toolDefinition: ToolRenderers | ToolDefinition<any, any, any> | undefined,
		ui: TUI,
		cwd: string,
	) {
		super();
		this.toolName = toolName;
		this.toolCallId = toolCallId;
		this.args = args;
		this.toolDefinition = toolDefinition;
		this.showImages = options.showImages ?? true;
		this.imageWidthCells = options.imageWidthCells ?? 60;
		this.outputPad = options.outputPad ?? 1;
		this.ui = ui;
		this.cwd = cwd;

		this.addChild(new Spacer(1));

		// Always create all shell variants. contentBox is used for default renderer-based composition.
		// selfRenderContainer is used when the tool renders its own framing.
		// contentText is reserved for generic fallback rendering when no tool definition exists.
		// No background fills for tools (Claude-style); errors use red foreground text.
		// paddingX is 0 because the gutters below own the horizontal offset.
		this.contentBox = new Box(0, 0);
		this.contentText = new Text("", 1, 1);
		this.contentTextRegion = this.createResultRegion(this.contentText);
		this.selfRenderContainer = new Container();
		this.callGutter = new Gutter({ width: CALL_GUTTER_WIDTH, marker: () => this.renderStatusBullet() });
		this.resultGutter = new Gutter({
			width: RESULT_GUTTER_WIDTH,
			marker: () => `  ${theme.fg(this.hovered && !this.expanded ? "muted" : "dim", RESULT_BRANCH)}`,
		});

		if (this.hasRendererDefinition()) {
			if (this.getRenderShell() === "self") {
				this.callGutter.setChild(this.selfRenderContainer);
				this.addChild(this.callGutter);
			} else {
				this.addChild(this.contentBox);
			}
		} else {
			this.addChild(this.contentTextRegion);
		}

		this.updateDisplay();
	}

	private getCallRenderer(): ToolDefinition<any, any>["renderCall"] | undefined {
		return this.toolDefinition?.renderCall;
	}

	private getResultRenderer(): ToolDefinition<any, any>["renderResult"] | undefined {
		return this.toolDefinition?.renderResult;
	}

	private hasRendererDefinition(): boolean {
		return this.toolDefinition !== undefined;
	}

	private getRenderShell(): "default" | "self" {
		return this.toolDefinition?.renderShell ?? "default";
	}

	private getRenderContext(lastComponent: Component | undefined): ToolRenderContext {
		return {
			args: this.args,
			toolCallId: this.toolCallId,
			invalidate: () => {
				this.invalidate();
				this.ui.requestRender();
			},
			lastComponent,
			state: this.rendererState,
			cwd: this.cwd,
			executionStarted: this.executionStarted,
			argsComplete: this.argsComplete,
			isPartial: this.isPartial,
			expanded: this.expanded,
			hovered: this.hovered && !this.expanded,
			previewCollapsed: this.isPreviewHidden(),
			showImages: this.showImages,
			isError: this.result?.isError ?? false,
			durationMs: this.isPartial ? undefined : this.result?.durationMs,
			outputPad: this.outputPad,
			keyText,
			keyHint: (action, description) => keyHint(action, description, this.hovered && !this.expanded),
		};
	}

	/** Bullet color tracks the call's outcome: pending (blue), running (dim blink), done (green), or failed (red). */
	private renderStatusBullet(): string {
		if (this.isRunning()) {
			const on = Math.floor(Date.now() / RUNNING_BULLET_INTERVAL_MS) % 2 === 0;
			return on ? theme.fg("dim", STATUS_BULLET) : " ";
		}
		if (!this.result) {
			return theme.fg("border", STATUS_BULLET);
		}
		return theme.fg(this.result.isError ? "error" : "success", STATUS_BULLET);
	}

	/** A tool is running once execution started and no final result has arrived yet. */
	private isRunning(): boolean {
		return this.executionStarted && (!this.result || this.isPartial);
	}

	private startBlink(): void {
		if (this.blinkInterval || !this.isRunning()) return;
		this.blinkInterval = setInterval(() => this.ui.requestRender(), RUNNING_BULLET_INTERVAL_MS);
	}

	private stopBlink(): void {
		if (this.blinkInterval) {
			clearInterval(this.blinkInterval);
			this.blinkInterval = undefined;
			this.ui.requestRender();
		}
	}

	private createCallFallback(): Component {
		return new Text(
			formatToolCallWithArgs(this.toolName, this.args, theme, this.expanded, this.hovered && !this.expanded),
			0,
			0,
		);
	}

	private createResultFallback(): Component | undefined {
		const output = this.getTextOutput();
		if (!output) {
			return undefined;
		}

		const lines = output.split("\n");
		const displayLines = this.expanded ? lines : lines.slice(0, FALLBACK_PREVIEW_LINES);
		const remaining = lines.length - displayLines.length;
		let text = displayLines.map((line) => theme.fg("toolOutput", line)).join("\n");
		if (remaining > 0) {
			const hovered = this.hovered && !this.expanded;
			const mutedColor = hovered ? "text" : "muted";
			text += `${theme.fg(mutedColor, `\n... (${remaining} more lines,`)} ${keyHint("app.tools.expand", "to expand", hovered)}${theme.fg(mutedColor, ")")}`;
		}
		return new Text(text, 0, 0);
	}

	private setHoveredRegion(region: MouseRegion, hovered: boolean): boolean {
		if (hovered) {
			this.hoveredRegion = region;
			if (this.hovered) return false;
			this.hovered = true;
			this.updateDisplay();
			return true;
		}
		if (this.hoveredRegion !== region) return false;
		this.hoveredRegion = undefined;
		if (!this.hovered) return false;
		this.hovered = false;
		this.updateDisplay();
		return true;
	}

	private createResultRegion(component: Component): MouseRegion {
		const region = new MouseRegion(component, (event) => {
			if (event.type === "move") {
				if (!this.result || this.expanded) return undefined;
				return { handled: true, render: this.setHoveredRegion(region, true) };
			}
			if (event.type === "leave") {
				return { handled: true, render: this.setHoveredRegion(region, false) };
			}
			if (!this.result || event.type !== "click" || event.button !== "left") return undefined;
			this.setExpanded(!this.expanded);
			return { handled: true };
		});
		return region;
	}

	/**
	 * Show new partial arguments. Applied at the next render, so a call streaming many argument deltas between two
	 * frames runs its renderer once per frame, not once per delta (#9265).
	 */
	updateArgs(args: any): void {
		this.args = args;
		this.argsPending = true;
		this.ui.requestRender();
	}

	markExecutionStarted(): void {
		this.executionStarted = true;
		this.updateDisplay();
		this.startBlink();
		this.ui.requestRender();
	}

	setArgsComplete(): void {
		this.argsComplete = true;
		this.updateDisplay();
		this.ui.requestRender();
	}

	updateResult(result: ToolExecutionResult, isPartial = false): void {
		this.result = result;
		this.isPartial = isPartial;
		if (!this.isRunning()) {
			this.stopBlink();
		}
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

	getToolName(): string {
		return this.toolName;
	}

	setPreviewCollapsed(collapsed: boolean): void {
		if (this.previewCollapsed === collapsed) return;
		this.previewCollapsed = collapsed;
		this.updateDisplay();
	}

	private isPreviewHidden(): boolean {
		return this.previewCollapsed && !this.expanded;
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
		if (this.argsPending) this.updateDisplay();
		if (this.hideComponent) {
			return [];
		}

		if (this.hasRendererDefinition() && this.getRenderShell() === "self") {
			const contentLines = this.callGutter.render(width);
			this.selfRenderHeight = contentLines.length;
			if (contentLines.length === 0 && this.imageComponents.length === 0) {
				return [];
			}

			const lines: string[] = [];
			if (contentLines.length > 0) {
				// Append in a loop: spreading hundreds of thousands of wrapped lines exceeds V8's argument limit.
				for (const line of contentLines) lines.push(line);
			}
			for (let i = 0; i < this.imageComponents.length; i++) {
				const spacer = this.imageSpacers[i];
				if (spacer) {
					lines.push(...spacer.render(width));
				}
				const imageComponent = this.imageComponents[i];
				if (imageComponent) {
					lines.push(...imageComponent.render(width));
				}
			}
			return lines;
		}

		return super.render(width);
	}

	override handleMouse(event: TuiMouseEvent): ReturnType<Container["handleMouse"]> {
		if (!this.hasRendererDefinition() || this.getRenderShell() !== "self") return super.handleMouse(event);
		if (event.y < 0 || event.y >= this.selfRenderHeight) return undefined;
		return this.callGutter.handleMouse(event);
	}

	private updateDisplay(): void {
		this.argsPending = false;
		let hasContent = false;
		this.hideComponent = false;
		if (this.hasRendererDefinition()) {
			// Tools that frame themselves compose call and result as one block, so they
			// get a single bullet; default-shell tools get the bullet/branch pair.
			const selfShell = this.getRenderShell() === "self";
			const renderContainer = selfShell ? this.selfRenderContainer : this.contentBox;
			if (renderContainer instanceof Box) {
				renderContainer.setBgFn(undefined);
				renderContainer.setPaddingX(this.outputPad);
			}
			renderContainer.clear();

			const addCall = (component: Component): void => {
				component = this.createResultRegion(component);
				if (selfShell) {
					this.selfRenderContainer.addChild(component);
				} else {
					this.callGutter.setChild(component);
					this.contentBox.addChild(this.callGutter);
				}
			};
			const addResult = (component: Component): void => {
				component = this.createResultRegion(component);
				if (selfShell) {
					this.selfRenderContainer.addChild(component);
				} else {
					this.resultGutter.setChild(component);
					this.contentBox.addChild(this.resultGutter);
				}
			};

			const callRenderer = this.getCallRenderer();
			if (!callRenderer) {
				addCall(this.createCallFallback());
				hasContent = true;
			} else {
				try {
					const component = callRenderer(this.args, theme, this.getRenderContext(this.callRendererComponent));
					if (component && typeof component.render === "function") {
						this.callRendererComponent = component;
						addCall(component);
					} else {
						this.callRendererComponent = undefined;
						addCall(this.createCallFallback());
					}
					hasContent = true;
				} catch {
					this.callRendererComponent = undefined;
					addCall(this.createCallFallback());
					hasContent = true;
				}
			}

			if (this.result && !this.isPreviewHidden()) {
				const resultRenderer = this.getResultRenderer();
				if (!resultRenderer) {
					const component = this.createResultFallback();
					if (component) {
						addResult(component);
						hasContent = true;
					}
				} else {
					try {
						const component = resultRenderer(
							{ content: this.result.content as any, details: this.result.details },
							{ expanded: this.expanded, isPartial: this.isPartial },
							theme,
							this.getRenderContext(this.resultRendererComponent),
						);
						if (component && typeof component.render === "function") {
							this.resultRendererComponent = component;
							addResult(component);
							hasContent = true;
						} else {
							this.resultRendererComponent = undefined;
							const fallback = this.createResultFallback();
							if (fallback) {
								addResult(fallback);
								hasContent = true;
							}
						}
					} catch {
						this.resultRendererComponent = undefined;
						const component = this.createResultFallback();
						if (component) {
							addResult(component);
							hasContent = true;
						}
					}
				}
			}
		} else {
			this.contentText.setCustomBgFn(undefined);
			this.contentText.setPaddingX(this.outputPad);
			this.contentText.setText(this.formatToolExecution());
			hasContent = true;
		}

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

		if (this.result && !this.isPreviewHidden()) {
			const imageBlocks = this.result.content.filter((c) => c.type === "image");
			const caps = getCapabilities();
			for (const img of imageBlocks) {
				if (caps.images && this.showImages && img.data && img.mimeType) {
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

		if (this.hasRendererDefinition() && !hasContent && this.imageComponents.length === 0) {
			this.hideComponent = true;
		}
	}

	private getTextOutput(): string {
		return getRenderedTextOutput(this.result, this.showImages);
	}

	private formatToolExecution(): string {
		if (this.isPreviewHidden()) {
			return formatToolCallWithArgs(this.toolName, this.args, theme, false, this.hovered);
		}
		let text = theme.fg("toolTitle", theme.bold(this.toolName));
		const content = JSON.stringify(this.args, null, 2);
		if (content) {
			text += `\n\n${content}`;
		}
		const output = this.getTextOutput();
		if (output) {
			text += `\n${output}`;
		}
		return text;
	}
}
