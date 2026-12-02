/**
 * Extension components in RPC mode. `custom()`, `setFooter()`, `setHeader()` and component widgets each get a
 * headless TUI: the component renders to styled lines that go to the client as `surface` UI requests, and the
 * client's key input comes back as `extension_ui_surface_input`, encoded as a terminal would send it.
 */
import { type Component, CURSOR_MARKER, type Terminal, type TUI, TuiBase } from "@earendil-works/pi-tui";
import type { RpcExtensionUIRequest, RpcSurfaceKind } from "./rpc-types.ts";

/** Size used until the client reports its own with `extension_ui_surface_size`. */
const DEFAULT_COLUMNS = 100;
const DEFAULT_ROWS = 40;

/** A terminal without a screen: the client reports its size and sends key input; output goes as lines instead. */
class ClientTerminal implements Terminal {
	columns = DEFAULT_COLUMNS;
	rows = DEFAULT_ROWS;
	readonly kittyProtocolActive = false;
	private onInput: ((data: string) => void) | undefined;
	private onResize: (() => void) | undefined;

	start(onInput: (data: string) => void, onResize: () => void): void {
		this.onInput = onInput;
		this.onResize = onResize;
	}

	stop(): void {
		this.onInput = undefined;
		this.onResize = undefined;
	}

	async drainInput(): Promise<void> {}

	/** Key input from the client. */
	input(data: string): void {
		this.onInput?.(data);
	}

	resize(columns: number, rows: number): void {
		this.columns = columns;
		this.rows = rows;
		this.onResize?.();
	}

	// Rendering goes to the client as whole frames, so terminal writes and cursor control have nothing to do.
	write(): void {}
	moveBy(): void {}
	hideCursor(): void {}
	showCursor(): void {}
	clearLine(): void {}
	clearFromCursor(): void {}
	clearScreen(): void {}
	setTitle(): void {}
	setProgress(): void {}
	setProgramStatus(): void {}
}

/** A TUI whose frames are the rendered lines of its components, published to the client. */
class SurfaceTui extends TuiBase {
	readonly mode = "regular" as const;
	private readonly clientTerminal: ClientTerminal;
	private readonly publish: (lines: string[]) => void;

	constructor(terminal: ClientTerminal, publish: (lines: string[]) => void) {
		super(terminal);
		this.clientTerminal = terminal;
		this.publish = publish;
	}

	protected doRender(): void {
		if (this.stopped) return;
		const { columns, rows } = this.clientTerminal;
		const rendered = this.hasOverlay()
			? this.compositeOverlays([...this.render(columns)], columns, rows)
			: this.render(columns);
		// Cursors become reverse-video cells; the client has no hardware cursor to place.
		this.publish(this.resolveFakeCursors(rendered).map((line) => line.replace(CURSOR_MARKER, "")));
	}
}

/** One shown component; `close` stops it and tells the client. */
export interface RpcSurface {
	/** The TUI handed to the extension's component factory. */
	readonly tui: TUI;
	/** Shows `component` and gives it key input. */
	mount(component: Component & { dispose?(): void }): void;
	close(): void;
}

/**
 * The surfaces shown to the client, by id. Surfaces are off until the client reports its size, which is how a
 * client says it renders them; a footer, header or widget set before that is shown then.
 */
export class RpcSurfaces {
	private readonly surfaces = new Map<string, { terminal: ClientTerminal; surface: RpcSurface }>();
	/** Surfaces that replace each other: the footer, the header, a widget key. */
	private readonly keyed = new Map<string, string>();
	/** Keyed surfaces set before the client enabled surfaces. */
	private readonly deferred = new Map<string, () => void>();
	private size: { columns: number; rows: number } | undefined;
	private nextId = 0;
	private readonly output: (request: RpcExtensionUIRequest) => void;

	constructor(output: (request: RpcExtensionUIRequest) => void) {
		this.output = output;
	}

	/** Whether the client renders surfaces. */
	get enabled(): boolean {
		return this.size !== undefined;
	}

	/** Shows a footer, header or widget made by `create`, replacing the one before it with the same `key`. */
	show(
		kind: Exclude<RpcSurfaceKind, "custom">,
		key: string | undefined,
		placement: "aboveEditor" | "belowEditor" | undefined,
		create: (tui: TUI) => Component & { dispose?(): void },
	): void {
		const slot = `${kind}:${key ?? ""}`;
		const show = () => {
			const surface = this.open(kind, key, placement, slot);
			surface.mount(create(surface.tui));
		};
		if (this.enabled) show();
		else this.deferred.set(slot, show);
	}

	/** Opens a surface for one `custom()` call; only while surfaces are enabled. */
	openCustom(): RpcSurface {
		return this.open("custom", undefined, undefined, undefined);
	}

	/** Closes the footer, header or widget with `key`, shown or still deferred. */
	closeKeyed(kind: Exclude<RpcSurfaceKind, "custom">, key?: string): void {
		const slot = `${kind}:${key ?? ""}`;
		this.deferred.delete(slot);
		const id = this.keyed.get(slot);
		if (id) this.surfaces.get(id)?.surface.close();
	}

	/** Key input for surface `id`; input for a closed surface is dropped. */
	input(id: string, data: string): void {
		this.surfaces.get(id)?.terminal.input(data);
	}

	/** The client's size in cells. The first report enables surfaces; every surface renders again at the new size. */
	resize(columns: number, rows: number): void {
		this.size = { columns, rows };
		for (const { terminal } of this.surfaces.values()) terminal.resize(columns, rows);
		for (const show of this.deferred.values()) show();
		this.deferred.clear();
	}

	closeAll(): void {
		this.deferred.clear();
		for (const { surface } of [...this.surfaces.values()]) surface.close();
	}

	private open(
		kind: RpcSurfaceKind,
		key: string | undefined,
		placement: "aboveEditor" | "belowEditor" | undefined,
		slot: string | undefined,
	): RpcSurface {
		const replaced = slot === undefined ? undefined : this.keyed.get(slot);
		if (replaced) this.surfaces.get(replaced)?.surface.close();

		const id = `surface-${++this.nextId}`;
		const terminal = new ClientTerminal();
		terminal.columns = this.size?.columns ?? DEFAULT_COLUMNS;
		terminal.rows = this.size?.rows ?? DEFAULT_ROWS;
		let previous: string[] | undefined;
		const publish = (lines: string[] | undefined) => {
			if (lines && previous && sameLines(lines, previous)) return;
			previous = lines;
			this.output({ type: "extension_ui_request", id, method: "surface", kind, key, placement, lines });
		};
		const tui = new SurfaceTui(terminal, publish);
		let component: (Component & { dispose?(): void }) | undefined;
		let closed = false;
		const surface: RpcSurface = {
			tui,
			mount: (mounted) => {
				if (closed) return;
				component = mounted;
				tui.addChild(mounted);
				tui.setFocus(mounted);
				tui.start();
			},
			close: () => {
				if (closed) return;
				closed = true;
				tui.stop();
				component?.dispose?.();
				this.surfaces.delete(id);
				if (slot !== undefined && this.keyed.get(slot) === id) this.keyed.delete(slot);
				publish(undefined);
			},
		};
		this.surfaces.set(id, { terminal, surface });
		if (slot !== undefined) this.keyed.set(slot, id);
		return surface;
	}
}

function sameLines(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((line, index) => line === b[index]);
}
