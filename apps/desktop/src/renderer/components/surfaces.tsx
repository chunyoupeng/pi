// Extension components pi renders for this window: `custom()` dialogs over the chat, and footer, header and widget
// lines in their places. Keys typed into a dialog go back to pi as terminal input.
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import type { Surface } from "../model/app-store.ts";
import { terminalKey } from "../model/keys.ts";
import { Ansi } from "./ansi.tsx";
import { useStore, useStoreRef } from "./hooks.ts";

/** Rows reported to pi for surfaces; dialogs taller than this scroll. */
const SURFACE_ROWS = 40;

/** A surface's lines with their terminal styling. */
export function SurfaceLines({ surface }: { surface: Surface }): ReactNode {
	return (
		<pre className={`surface surface-${surface.kind}`}>
			<Ansi text={surface.lines.join("\n")} />
		</pre>
	);
}

/** Surfaces of one kind (and widget placement), in the order they opened. */
export function SurfaceSlot({
	kind,
	placement,
}: {
	kind: "footer" | "header" | "widget";
	placement?: "aboveEditor" | "belowEditor";
}): ReactNode {
	const store = useStore();
	const shown = [...store.surfaces.values()].filter(
		(surface) => surface.kind === kind && (kind !== "widget" || (surface.placement ?? "aboveEditor") === placement),
	);
	return shown.map((surface) => <SurfaceLines key={surface.id} surface={surface} />);
}

/** The newest `custom()` dialog, which takes the keyboard until it closes. */
export function CustomSurfaceHost(): ReactNode {
	const store = useStore();
	const surface = [...store.surfaces.values()].findLast((candidate) => candidate.kind === "custom");
	if (!surface) return null;
	return (
		<div className="overlay">
			<KeyboardSurface surface={surface} className="panel surface-dialog" label="Extension dialog">
				<div className="surface-hint dim">Keys go to the extension · Esc usually closes</div>
			</KeyboardSurface>
		</div>
	);
}

/** A custom editor an extension set, shown in place of the composer's text field. */
export function EditorSurface({ surface }: { surface: Surface }): ReactNode {
	return <KeyboardSurface surface={surface} className="editor-surface" label="Extension editor" />;
}

/** A surface that takes focus when it opens and sends key presses and pastes to pi as terminal input. */
function KeyboardSurface({
	surface,
	className,
	label,
	children,
}: {
	surface: Surface;
	className: string;
	label: string;
	children?: ReactNode;
}): ReactNode {
	const store = useStoreRef();
	const box = useRef<HTMLDivElement>(null);
	const { id } = surface;
	useEffect(() => {
		if (id) box.current?.focus();
	}, [id]);
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const data = terminalKey(event);
		if (data === undefined) return;
		event.preventDefault();
		store.surfaceInput(id, data);
	};
	return (
		<div
			className={className}
			ref={box}
			// It takes every key, as a terminal application does.
			role="application"
			aria-label={label}
			tabIndex={-1}
			onKeyDown={onKeyDown}
			onPaste={(event) => {
				event.preventDefault();
				// Bracketed paste, as a terminal sends it, so editors take the text as one paste.
				store.surfaceInput(id, `\x1b[200~${event.clipboardData.getData("text")}\x1b[201~`);
			}}
		>
			<SurfaceLines surface={surface} />
			{children}
		</div>
	);
}

/** Measures the chat column in monospace cells and reports it, so surfaces render at the width they show at. */
export function SurfaceSizeReporter(): ReactNode {
	const store = useStoreRef();
	const probe = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		const report = () => {
			const cell = probe.current?.getBoundingClientRect().width ?? 0;
			const column = document.querySelector(".transcript-inner");
			if (!cell || !column) return;
			const style = getComputedStyle(column);
			const width =
				column.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
			store.reportSurfaceSize(Math.max(40, Math.floor(width / (cell / 10))), SURFACE_ROWS);
		};
		report();
		const observer = new ResizeObserver(report);
		const column = document.querySelector(".transcript-inner");
		if (column) observer.observe(column);
		return () => observer.disconnect();
	}, [store]);
	return (
		<span ref={probe} className="surface cell-probe" aria-hidden>
			MMMMMMMMMM
		</span>
	);
}
