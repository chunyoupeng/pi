// The frame every tool row shares: a status bullet, a clickable header, and a body under a `⎿` gutter.
import type { ReactNode } from "react";
import type { ToolOutput, ToolRun } from "../model/transcript.ts";
import { blinkOn, useNow } from "./hooks.ts";

export type ToolStatus = "running" | "done" | "error";

/** Paths are shown relative to the session's folder, or under `~`. */
export interface PathContext {
	cwd: string;
	home: string | undefined;
}

/** A tool row; clicking the header toggles its expanded state. */
export function ToolBlock({
	status,
	header,
	children,
	onToggle,
}: {
	status: ToolStatus;
	header: ReactNode;
	children?: ReactNode;
	onToggle?: () => void;
}): ReactNode {
	return (
		<div className="tool-block">
			<button type="button" className="tool-header" onClick={onToggle}>
				<StatusBullet status={status} />
				<span className="tool-title-line">{header}</span>
			</button>
			{children ? <div className="tool-body">{children}</div> : null}
		</div>
	);
}

/** `⏺` in the bullet column: blinking while running, green when done, red on error. */
export function StatusBullet({ status, blank = false }: { status: ToolStatus | "blink"; blank?: boolean }): ReactNode {
	const blinking = status === "running" || status === "blink";
	const now = useNow(blinking, 500);
	if (blank) return <span className="bullet" />;
	if (blinking) return <span className="bullet dim">{blinkOn(now) ? "⏺" : ""}</span>;
	return <span className={`bullet ${status === "error" ? "error" : "success"}`}>⏺</span>;
}

/** Status of a pi tool run from its result. */
export function runStatus(run: ToolRun): ToolStatus {
	if (!run.result) return "running";
	return run.result.isError ? "error" : "done";
}

/** The text blocks of a tool output joined by newlines. */
export function outputText(output: ToolOutput | undefined): string {
	if (!output) return "";
	return output.content
		.filter((block) => block.type === "text")
		.map((block) => block.text)
		.join("\n");
}

/** Images a tool returned, as data URLs. */
export function OutputImages({ output }: { output: ToolOutput | undefined }): ReactNode {
	const images = output?.content.filter((block) => block.type === "image") ?? [];
	if (images.length === 0) return null;
	return (
		<div className="tool-images">
			{images.map((image, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: images are positional.
				<img key={index} src={`data:${image.mimeType};base64,${image.data}`} alt="" />
			))}
		</div>
	);
}

/** Output text limited to `limit` lines unless `expanded`, with a hint for the rest. */
export function OutputText({
	text,
	expanded,
	limit,
	tone = "output",
}: {
	text: string;
	expanded: boolean;
	limit: number;
	tone?: "output" | "error" | "dim";
}): ReactNode {
	const lines = text.replace(/\r/gu, "").replace(/\t/gu, "   ").split("\n");
	const shown = expanded ? lines : lines.slice(0, limit);
	const hidden = lines.length - shown.length;
	return (
		<pre className={`tool-output ${tone}`}>
			{shown.join("\n")}
			{hidden > 0 ? <span className="more-hint">{`\n… ${hidden} more lines (⌘E to expand)`}</span> : null}
		</pre>
	);
}
