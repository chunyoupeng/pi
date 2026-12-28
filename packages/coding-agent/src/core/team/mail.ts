// Private bodies live outside the shared board. Neither snapshots nor diagnostic events contain them.
export type Priority = "normal" | "urgent";

export interface MailHeader {
	kind: "mention" | "announcement" | "direct";
	seq: number;
	author: string;
	time: number;
	priority: Priority;
	summary?: string;
}

interface Letter {
	header: MailHeader;
	privateText?: string;
	recipients: Set<string>;
	opened: Set<string>;
}

export class Mailboxes {
	private letters = new Map<number, Letter>();

	send(header: MailHeader, names: string[], privateText?: string): void {
		this.letters.set(header.seq, { header, privateText, recipients: new Set(names), opened: new Set() });
	}

	list(name: string, after = 0): MailHeader[] {
		const headers: MailHeader[] = [];
		for (const { header, recipients, opened } of this.letters.values()) {
			if (header.seq > after && recipients.has(name) && !opened.has(name)) headers.push(header);
			if (headers.length === 30) break;
		}
		return headers;
	}

	privatePage(name: string, seq: number, start: number) {
		const letter = this.letters.get(seq);
		if (letter?.privateText === undefined || !(letter.recipients.has(name) || letter.header.author === name))
			throw new Error("No such message in your inbox.");
		return { ...letter.header, ...textPage(letter.privateText, start) };
	}

	markOpened(name: string, seq: number): boolean {
		const letter = this.letters.get(seq);
		if (!letter || !letter.recipients.has(name) || letter.opened.has(name)) return false;
		letter.opened.add(name);
		return true;
	}

	unopened(name: string, seq: number): boolean {
		const letter = this.letters.get(seq);
		return !!letter && letter.recipients.has(name) && !letter.opened.has(name);
	}
}

// Keep each single-line JSON result under the ACP inline limit (46 KiB), including escaping.
export const pageBytes = 40 * 1024;

export function textPage(text: string, start: number) {
	if (start >= text.length) throw new Error("Invalid message position.");
	const rest = text.slice(start);
	if (Buffer.byteLength(JSON.stringify(rest)) <= pageBytes - 1024) return { text: rest };
	// Even a six-byte JSON escape fits. Never split a surrogate pair.
	let end = start + 6000;
	if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
	return { text: text.slice(start, end), nextStart: end };
}
