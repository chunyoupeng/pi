// Key presses as the bytes a terminal sends for them, for extension components that read terminal input.

/** The parts of a DOM keyboard event a terminal encoding needs. */
export interface KeyPress {
	key: string;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	metaKey: boolean;
}

const NAMED_KEYS: Readonly<Record<string, string>> = {
	Enter: "\r",
	Escape: "\x1b",
	Tab: "\t",
	Backspace: "\x7f",
	Delete: "\x1b[3~",
	ArrowUp: "\x1b[A",
	ArrowDown: "\x1b[B",
	ArrowRight: "\x1b[C",
	ArrowLeft: "\x1b[D",
	Home: "\x1b[H",
	End: "\x1b[F",
	PageUp: "\x1b[5~",
	PageDown: "\x1b[6~",
};

/** The bytes a terminal sends for a key press, or undefined for keys that send nothing (a lone modifier). */
export function terminalKey(event: KeyPress): string | undefined {
	if (event.metaKey) return undefined;
	if (event.key === "Tab" && event.shiftKey) return "\x1b[Z";
	const named = NAMED_KEYS[event.key];
	if (named) return event.altKey ? `\x1b${named}` : named;
	if (event.key.length !== 1) return undefined;
	if (event.ctrlKey) {
		const code = event.key.toLowerCase().charCodeAt(0);
		if (code >= 97 && code <= 122) return String.fromCharCode(code - 96);
		return undefined;
	}
	return event.altKey ? `\x1b${event.key}` : event.key;
}
