// Claude-style prompt composer: elevated rounded card with bottom toolbar (image attach, thinking level popover,
// model selector, stop/send), `/` command completion, `!` shell badge, and pasted/dropped/picked images.
import type { ImageContent } from "@earendil-works/pi-ai";
import {
	type ChangeEvent,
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
import {
	ArrowUpIcon,
	BrainIcon,
	CheckIcon,
	ChevronDownIcon,
	CloseIcon,
	PaperclipIcon,
	StopIcon,
	TerminalIcon,
} from "./icons.tsx";
import { EditorSurface, SurfaceSlot } from "./surfaces.tsx";

const MAX_COMPLETIONS = 12;

export function Composer(): ReactNode {
	const store = useStore();
	const [text, setText] = useState("");
	const [images, setImages] = useState<ImageContent[]>([]);
	const [selected, setSelected] = useState(0);
	const [thinkingMenuOpen, setThinkingMenuOpen] = useState(false);
	const input = useRef<HTMLTextAreaElement>(null);
	const fileInput = useRef<HTMLInputElement>(null);
	const thinkingMenuRef = useRef<HTMLDivElement>(null);
	const streaming = store.isStreaming;
	const state = store.state;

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
		element.style.height = `${Math.min(element.scrollHeight, 280)}px`;
	});

	useEffect(() => {
		if (!thinkingMenuOpen) return;
		const onMouseDown = (event: MouseEvent) => {
			if (!thinkingMenuRef.current?.contains(event.target as Node)) setThinkingMenuOpen(false);
		};
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape") setThinkingMenuOpen(false);
		};
		window.addEventListener("mousedown", onMouseDown);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("mousedown", onMouseDown);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, [thinkingMenuOpen]);

	// An extension's custom editor replaces the text field; pi runs it and submits through `editorSubmit`.
	const editorSurface = [...store.surfaces.values()].find((surface) => surface.kind === "editor");
	const completions = editorSurface ? [] : completionsFor(text, allCommands(store));
	const completing = completions.length > 0;
	const isBash = text.startsWith("!");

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

	const attachFiles = (fileList: Iterable<File>) => {
		const files = [...fileList].filter((file) => file.type.startsWith("image/"));
		if (files.length === 0) return;
		void readImages(files).then((read) => setImages((current) => [...current, ...read]));
	};

	const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
		const files = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"));
		if (files.length === 0) return;
		event.preventDefault();
		attachFiles(files);
	};

	const onDrop = (event: DragEvent<HTMLDivElement>) => {
		const files = [...event.dataTransfer.files].filter((file) => file.type.startsWith("image/"));
		if (files.length === 0) return;
		event.preventDefault();
		attachFiles(files);
	};

	const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
		if (event.target.files) attachFiles(event.target.files);
		event.target.value = "";
	};

	const restoreQueue = async () => {
		const queued = await store.clearQueue();
		if (queued.length > 0) setText([...queued, text].filter(Boolean).join("\n\n"));
	};

	const above = [...store.widgets].filter(([, widget]) => widget.placement === "aboveEditor");
	const below = [...store.widgets].filter(([, widget]) => widget.placement === "belowEditor");
	const modelLabel = state?.model ? state.model.name || state.model.id : "Select model";
	const modelTooltip = state?.model ? `${state.model.provider}/${state.model.id}` : "Choose model";
	const canSend = Boolean(text.trim() || images.length > 0);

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
							<span className="queue-badge">steer</span>
							<span>{message}</span>
						</div>
					))}
					{store.queue.followUp.map((message, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: queue entries are positional.
						<div key={`f${index}`} className="queued">
							<span className="queue-badge">follow-up</span>
							<span>{message}</span>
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

			{/* biome-ignore lint/a11y/noStaticElementInteractions: drop target for image attachments. */}
			<div
				className={isBash ? "composer bash-mode" : "composer"}
				onDragOver={(event) => event.preventDefault()}
				onDrop={onDrop}
			>
				{images.length > 0 ? (
					<div className="attachments">
						{images.map((image, index) => (
							<div
								// biome-ignore lint/suspicious/noArrayIndexKey: attachments are positional.
								key={index}
								className="attachment"
							>
								<img src={`data:${image.mimeType};base64,${image.data}`} alt="" />
								<button
									type="button"
									className="attachment-remove"
									title="Remove image"
									onClick={() => setImages(images.filter((_, other) => other !== index))}
								>
									<CloseIcon size={11} />
								</button>
							</div>
						))}
					</div>
				) : null}

				{isBash ? (
					<div className="bash-mode-chip">
						<TerminalIcon size={12} />
						<span>{text.startsWith("!!") ? "Shell · excluded from context" : "Shell command"}</span>
					</div>
				) : null}

				{editorSurface ? <EditorSurface surface={editorSurface} /> : null}
				<textarea
					ref={input}
					value={text}
					rows={1}
					placeholder={streaming ? "Steer the agent (⌥↵ queues a follow-up)…" : "Reply to pi…"}
					onChange={(event) => {
						setText(event.target.value);
						setSelected(0);
					}}
					hidden={editorSurface !== undefined}
					onKeyDown={onKeyDown}
					onPaste={onPaste}
					// biome-ignore lint/a11y/noAutofocus: the composer is the window's main input.
					autoFocus
				/>

				<div className="composer-toolbar">
					<div className="composer-toolbar-left">
						<input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={onFileChange} />
						<button
							type="button"
							className="composer-tool-btn"
							title="Attach image"
							onClick={() => fileInput.current?.click()}
						>
							<PaperclipIcon size={15} />
						</button>

						{state && store.thinkingLevels.length > 1 ? (
							<div className="popover-anchor" ref={thinkingMenuRef}>
								<button
									type="button"
									className={state.thinkingLevel !== "off" ? "composer-pill active" : "composer-pill"}
									title="Thinking effort"
									onClick={() => setThinkingMenuOpen((open) => !open)}
								>
									<BrainIcon size={13} />
									<span>
										{state.thinkingLevel === "off" ? "Thinking off" : `Thinking: ${state.thinkingLevel}`}
									</span>
									<ChevronDownIcon size={12} />
								</button>
								{thinkingMenuOpen ? (
									<div className="popover-menu upward left">
										<div className="popover-section-label">Thinking effort</div>
										{store.thinkingLevels.map((level) => (
											<button
												type="button"
												key={level}
												className={level === state.thinkingLevel ? "popover-item selected" : "popover-item"}
												onClick={() => {
													setThinkingMenuOpen(false);
													void store.setThinkingLevel(level);
												}}
											>
												<span className="popover-check">
													{level === state.thinkingLevel ? <CheckIcon size={13} /> : null}
												</span>
												<span>{level}</span>
											</button>
										))}
									</div>
								) : null}
							</div>
						) : null}
					</div>

					<div className="composer-toolbar-right">
						<button
							type="button"
							className="composer-model-btn"
							onClick={() => void store.openModels()}
							title={modelTooltip}
						>
							<span className="composer-model-name">{modelLabel}</span>
							<ChevronDownIcon size={12} />
						</button>

						{streaming ? (
							<button
								type="button"
								className="stop-button"
								onClick={() => void store.abort()}
								title="Stop (Esc)"
							>
								<StopIcon size={13} />
							</button>
						) : null}
						<button
							type="button"
							className="send-button"
							disabled={!canSend}
							onClick={() => void submit("steer")}
							title={streaming ? "Steer (↵)" : "Send (↵)"}
						>
							<ArrowUpIcon size={16} />
						</button>
					</div>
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
