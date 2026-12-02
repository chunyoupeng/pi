// Extension dialogs (select, confirm, input, editor) answered over RPC, and the toast stack for notifications.
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { DialogRequest } from "../model/app-store.ts";
import { Ansi } from "./ansi.tsx";
import { useNow, useStore } from "./hooks.ts";

/** The oldest waiting extension dialog. */
export function DialogHost(): ReactNode {
	const store = useStore();
	const request = store.dialogs[0];
	if (!request) return null;
	return (
		<div className="overlay">
			<div className="panel dialog">
				<DialogBody key={request.id} request={request} answer={(answer) => store.answerDialog(answer)} />
			</div>
		</div>
	);
}

type Answer = { value: string } | { confirmed: boolean } | undefined;

function DialogBody({ request, answer }: { request: DialogRequest; answer: (answer: Answer) => void }): ReactNode {
	const [opened] = useState(() => Date.now());
	const timeout = "timeout" in request ? request.timeout : undefined;
	const now = useNow(timeout !== undefined, 1000);
	const remaining = timeout !== undefined ? Math.max(0, Math.ceil((opened + timeout - now) / 1000)) : undefined;
	const title = (
		<div className="panel-header">
			<span>
				<Ansi text={request.title} />
			</span>
			{remaining !== undefined ? <span className="dim">{remaining}s</span> : null}
		</div>
	);
	switch (request.method) {
		case "select":
			return (
				<>
					{title}
					<SelectBody options={request.options} answer={answer} />
				</>
			);
		case "confirm":
			return (
				<>
					{title}
					<div className="panel-body">
						<p className="dialog-message">
							<Ansi text={request.message} />
						</p>
						<DialogButtons
							onCancel={() => answer({ confirmed: false })}
							onOk={() => answer({ confirmed: true })}
							okLabel="Yes"
							cancelLabel="No"
						/>
					</div>
				</>
			);
		case "input":
			return (
				<>
					{title}
					<TextBody multiline={false} initial="" placeholder={request.placeholder} answer={answer} />
				</>
			);
		case "editor":
			return (
				<>
					{title}
					<TextBody multiline initial={request.prefill ?? ""} answer={answer} />
				</>
			);
	}
}

function SelectBody({ options, answer }: { options: string[]; answer: (answer: Answer) => void }): ReactNode {
	const [selected, setSelected] = useState(0);
	const list = useRef<HTMLDivElement>(null);
	useEffect(() => list.current?.focus(), []);
	return (
		<div
			className="panel-body filter-list"
			ref={list}
			role="listbox"
			tabIndex={-1}
			onKeyDown={(event) => {
				if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					event.preventDefault();
					setSelected((selected + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
				} else if (event.key === "Enter") answer({ value: options[selected]! });
				else if (event.key === "Escape") answer(undefined);
			}}
		>
			{options.map((option, index) => (
				<button
					type="button"
					// biome-ignore lint/suspicious/noArrayIndexKey: options are positional and may repeat.
					key={index}
					className={index === selected ? "filter-row selected" : "filter-row"}
					onMouseEnter={() => setSelected(index)}
					onClick={() => answer({ value: option })}
				>
					<Ansi text={option} />
				</button>
			))}
			<DialogButtons onCancel={() => answer(undefined)} />
		</div>
	);
}

function TextBody({
	multiline,
	initial,
	placeholder,
	answer,
}: {
	multiline: boolean;
	initial: string;
	placeholder?: string;
	answer: (answer: Answer) => void;
}): ReactNode {
	const [value, setValue] = useState(initial);
	return (
		<form
			className="panel-body"
			onSubmit={(event) => {
				event.preventDefault();
				answer({ value });
			}}
		>
			{multiline ? (
				<textarea
					className="dialog-editor"
					value={value}
					onChange={(event) => setValue(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) answer({ value });
						if (event.key === "Escape") answer(undefined);
					}}
					// biome-ignore lint/a11y/noAutofocus: a dialog's only field.
					autoFocus
				/>
			) : (
				<input
					className="panel-filter"
					value={value}
					placeholder={placeholder}
					onChange={(event) => setValue(event.target.value)}
					onKeyDown={(event) => event.key === "Escape" && answer(undefined)}
					// biome-ignore lint/a11y/noAutofocus: a dialog's only field.
					autoFocus
				/>
			)}
			<DialogButtons onCancel={() => answer(undefined)} okLabel={multiline ? "Save (⌘↵)" : "OK"} submit />
		</form>
	);
}

function DialogButtons({
	onCancel,
	onOk,
	okLabel = "OK",
	cancelLabel = "Cancel",
	submit = false,
}: {
	onCancel: () => void;
	onOk?: () => void;
	okLabel?: string;
	cancelLabel?: string;
	submit?: boolean;
}): ReactNode {
	return (
		<div className="dialog-buttons">
			<button type="button" className="secondary-button" onClick={onCancel}>
				{cancelLabel}
			</button>
			{onOk || submit ? (
				<button type={submit ? "submit" : "button"} className="primary-button" onClick={onOk}>
					{okLabel}
				</button>
			) : null}
		</div>
	);
}

export function Toasts(): ReactNode {
	const store = useStore();
	return (
		<div className="toasts">
			{store.toasts.map((toast) => (
				<button
					type="button"
					key={toast.id}
					className={`toast ${toast.level}`}
					onClick={() => store.dismissToast(toast.id)}
				>
					<Ansi text={toast.text} />
				</button>
			))}
		</div>
	);
}
