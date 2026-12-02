// The prompt editor: Enter sends (a steer while pi runs), Option+Enter queues a follow-up, `/` completes commands,
// `!` runs a shell command, pasted or dropped images attach to the prompt, Esc stops the run.
import type { ImageContent } from "@earendil-works/pi-ai";
import {
	type ClipboardEvent,
	type DragEvent,
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import { allCommands, type SlashCommand } from "../model/commands.ts";
import { Ansi } from "./ansi.tsx";
import { useStore } from "./hooks.ts";
import { EditorSurface, SurfaceSlot } from "./surfaces.tsx";

const MAX_COMPLETIONS = 12;

export function Composer(): ReactNode {
	const store = useStore();
	const [text, setText] = useState("");
	const [images, setImages] = useState<ImageContent[]>([]);
	const [selected, setSelected] = useState(0);
	const input = useRef<HTMLTextAreaElement>(null);
	const streaming = store.isStreaming;

	// An extension asked to put text in the editor.
	const editorText = store.editorText;
	useEffect(() => {
		if (editorText === undefined) return;
		setText(store.takeEditorText() ?? "");
		input.current?.focus();
	}, [editorText, store]);

	useEffect(() => {
		const element = input.current;
		if (!element) return;
		element.style.height = "auto";
		element.style.height = `${Math.min(element.scrollHeight, 320)}px`;
	});

	// An extension's custom editor replaces the text field; pi runs it and submits through `editorSubmit`.
	const editorSurface = [...store.surfaces.values()].find((surface) => surface.kind === "editor");
	const completions = editorSurface ? [] : completionsFor(text, allCommands(store));
	const completing = completions.length > 0;

	const submit = async (mode: "steer" | "followUp") => {
		const value = text;
		if (!value.trim() && images.length === 0) return;
		setText("");
		setImages([]);
		if (mode === "steer") await store.submitText(value, images);
		else await store.submit(value, images, mode);
	};

	const complete = (command: SlashCommand) => {
		setText(`/${command.name} `);
		setSelected(0);
		input.current?.focus();
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.nativeEvent.isComposing) return;
		if (completing) {
			if (event.key === "ArrowDown" || event.key === "ArrowUp") {
				event.preventDefault();
				const step = event.key === "ArrowDown" ? 1 : -1;
				setSelected((selected + step + completions.length) % completions.length);
				return;
			}
			if (
				event.key === "Tab" ||
				(event.key === "Enter" && !event.shiftKey && text.trim() !== `/${completions[selected]?.name}`)
			) {
				event.preventDefault();
				complete(completions[selected] ?? completions[0]!);
				return;
			}
		}
		if (event.key === "Enter" && !event.shiftKey) {
			event.preventDefault();
			void submit(event.altKey ? "followUp" : "steer");
			return;
		}
		if (event.key === "Escape" && streaming) {
			event.preventDefault();
			void store.abort();
		}
	};

	const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
		const files = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"));
		if (files.length === 0) return;
		event.preventDefault();
		void readImages(files).then((read) => setImages((current) => [...current, ...read]));
	};

	const onDrop = (event: DragEvent<HTMLTextAreaElement>) => {
		const files = [...event.dataTransfer.files].filter((file) => file.type.startsWith("image/"));
		if (files.length === 0) return;
		event.preventDefault();
		void readImages(files).then((read) => setImages((current) => [...current, ...read]));
	};

	const restoreQueue = async () => {
		const queued = await store.clearQueue();
		if (queued.length > 0) setText([...queued, text].filter(Boolean).join("\n\n"));
	};

	const above = [...store.widgets].filter(([, widget]) => widget.placement === "aboveEditor");
	const below = [...store.widgets].filter(([, widget]) => widget.placement === "belowEditor");
	return (
		<div className="composer-area">
			{above.map(([key, widget]) => (
				<Widget key={key} lines={widget.lines} />
			))}
			<SurfaceSlot kind="widget" placement="aboveEditor" />
			{store.queue.steering.length + store.queue.followUp.length > 0 ? (
				<div className="queue">
					{store.queue.steering.map((message, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: queue entries are positional.
						<div key={`s${index}`} className="queued">
							<span className="dim">steer</span> {message}
						</div>
					))}
					{store.queue.followUp.map((message, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: queue entries are positional.
						<div key={`f${index}`} className="queued">
							<span className="dim">follow-up</span> {message}
						</div>
					))}
					<button type="button" className="link-button" onClick={() => void restoreQueue()}>
						Edit queued messages
					</button>
				</div>
			) : null}
			{completing ? (
				<div className="completions">
					{completions.map((command, index) => (
						<button
							type="button"
							key={`${command.source}:${command.name}`}
							className={index === selected ? "completion selected" : "completion"}
							onMouseDown={(event) => {
								event.preventDefault();
								complete(command);
							}}
						>
							<span className="completion-name">/{command.name}</span>
							<span className="completion-description">{command.description}</span>
							<span className="completion-source">{command.source}</span>
						</button>
					))}
				</div>
			) : null}
			<div className={text.startsWith("!") ? "composer bash-mode" : "composer"}>
				{images.length > 0 ? (
					<div className="attachments">
						{images.map((image, index) => (
							<button
								type="button"
								// biome-ignore lint/suspicious/noArrayIndexKey: attachments are positional.
								key={index}
								className="attachment"
								title="Remove"
								onClick={() => setImages(images.filter((_, other) => other !== index))}
							>
								<img src={`data:${image.mimeType};base64,${image.data}`} alt="" />
							</button>
						))}
					</div>
				) : null}
				{editorSurface ? <EditorSurface surface={editorSurface} /> : null}
				<textarea
					ref={input}
					value={text}
					rows={1}
					placeholder={streaming ? "Steer the agent (⌥↵ queues a follow-up)…" : "Message pi…"}
					onChange={(event) => {
						setText(event.target.value);
						setSelected(0);
					}}
					hidden={editorSurface !== undefined}
					onKeyDown={onKeyDown}
					onPaste={onPaste}
					onDragOver={(event) => event.preventDefault()}
					onDrop={onDrop}
					// biome-ignore lint/a11y/noAutofocus: the composer is the window's main input.
					autoFocus
				/>
				<div className="composer-actions">
					{streaming ? (
						<button type="button" className="stop-button" onClick={() => void store.abort()} title="Stop (Esc)">
							■
						</button>
					) : null}
					<button
						type="button"
						className="send-button"
						disabled={!text.trim() && images.length === 0}
						onClick={() => void submit("steer")}
						title="Send (↵)"
					>
						↑
					</button>
				</div>
			</div>
			{below.map(([key, widget]) => (
				<Widget key={key} lines={widget.lines} />
			))}
			<SurfaceSlot kind="widget" placement="belowEditor" />
		</div>
	);
}

function Widget({ lines }: { lines: string[] }): ReactNode {
	return (
		<pre className="widget">
			<Ansi text={lines.join("\n")} />
		</pre>
	);
}

/** Commands matching a `/name` prefix while no argument has been typed. */
function completionsFor(text: string, commands: SlashCommand[]): SlashCommand[] {
	const match = /^\/(\S*)$/u.exec(text);
	if (!match) return [];
	const prefix = match[1]!.toLowerCase();
	const starts = commands.filter((command) => command.name.toLowerCase().startsWith(prefix));
	const contains = commands.filter(
		(command) => !command.name.toLowerCase().startsWith(prefix) && command.name.toLowerCase().includes(prefix),
	);
	return [...starts, ...contains].slice(0, MAX_COMPLETIONS);
}

function readImages(files: File[]): Promise<ImageContent[]> {
	return Promise.all(
		files.map(
			(file) =>
				new Promise<ImageContent>((resolve, reject) => {
					const reader = new FileReader();
					reader.onload = () => {
						const url = String(reader.result);
						resolve({ type: "image", data: url.slice(url.indexOf(",") + 1), mimeType: file.type });
					};
					reader.onerror = () => reject(reader.error);
					reader.readAsDataURL(file);
				}),
		),
	);
}
