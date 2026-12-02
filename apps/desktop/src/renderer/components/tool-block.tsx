// The card frame every tool row shares: a refined status dot, clickable header, and subtle body container.
import type { ReactNode } from "react";
import type { ToolOutput, ToolRun } from "../model/transcript.ts";
import { ChevronDownIcon, ChevronRightIcon } from "./icons.tsx";

export type ToolStatus = "running" | "done" | "error";

/** Paths are shown relative to the session's folder, or under `~`. */
export interface PathContext {
	cwd: string;
	home: string | undefined;
}

/** A tool row card; clicking the header toggles its expanded state. */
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
	const hasBody = Boolean(children);
	return (
		<div className={hasBody ? "tool-block has-body" : "tool-block"}>
			<button type="button" className="tool-header" onClick={onToggle}>
				<StatusBullet status={status} />
				<span className="tool-title-line">{header}</span>
				{onToggle ? (
					<span className="tool-chevron">
						{hasBody ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
					</span>
				) : null}
			</button>
			{hasBody ? <div className="tool-body">{children}</div> : null}
		</div>
	);
}

/** Clean CSS status dot: pulsing warm accent while running, subtle green when done, red on error. */
export function StatusBullet({ status, blank = false }: { status: ToolStatus | "blink"; blank?: boolean }): ReactNode {
	if (blank) return <span className="status-slot" />;
	const kind = status === "running" || status === "blink" ? "running" : status === "error" ? "error" : "done";
	return (
		<span className="status-slot">
			<span className={`status-dot ${kind}`} />
		</span>
	);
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
