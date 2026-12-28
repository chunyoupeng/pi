// Coalesce updates from all Teams. Ordinary work never starts a polling loop in the host chat.
import type { ExtensionAPI } from "../../core/extensions/types.ts";
import { stripAnsi } from "../../utils/ansi.ts";
import { sanitizeBinaryOutput } from "../../utils/shell.ts";

export function orgReports(pi: ExtensionAPI) {
	const pending = new Map<string, Map<string, string>>();
	let timer: NodeJS.Timeout | undefined;
	let urgent = false;
	let turnActive = false;
	let closed = false;

	function take() {
		clearTimeout(timer);
		timer = undefined;
		urgent = false;
		const updates = Array.from(pending, ([name, items]) => `【Org · ${name}】\n${[...items.values()].join("\n")}`);
		pending.clear();
		return {
			customType: "org-report",
			display: true,
			content: sanitizeBinaryOutput(stripAnsi(updates.join("\n\n"))),
		};
	}

	function flush() {
		if (turnActive || !pending.size) return;
		pi.sendMessage(take(), { triggerTurn: true, deliverAs: "followUp" });
	}

	pi.on("turn_start", () => {
		turnActive = true;
	});
	pi.on("turn_end", (event) => {
		turnActive = false;
		if (!urgent || !pending.size) return;
		return {
			entries: [...event.entries, { type: "custom_message", ...take() }],
			continue: event.outcome === "completed",
		};
	});
	pi.on("session_shutdown", () => {
		closed = true;
		clearTimeout(timer);
		pending.clear();
	});

	return {
		queue(name: string, text: string, progressAuthor?: string) {
			if (closed) return;
			let items = pending.get(name);
			if (!items) {
				items = new Map();
				pending.set(name, items);
			}
			if (progressAuthor) items.set(`progress:${progressAuthor}`, `${progressAuthor}：${text.slice(0, 500)}`);
			else items.set(`report:${items.size}`, text);
			if (urgent || (timer && progressAuthor)) return;
			clearTimeout(timer);
			urgent = !progressAuthor;
			timer = setTimeout(
				() => {
					urgent = true;
					flush();
				},
				urgent ? 250 : 60_000,
			);
			timer.unref();
		},
		forget(name: string) {
			pending.delete(name);
			if (!pending.size) {
				clearTimeout(timer);
				timer = undefined;
				urgent = false;
			}
		},
	};
}
