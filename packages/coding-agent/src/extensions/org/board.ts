// Secretary reads are observations, never a peer's read receipt or a coordinator's acknowledgement.
import { pageBytes, textPage } from "../../core/team/mail.ts";
import type { BoardEntry, Team } from "../../core/team/team.ts";
import type { SwarmBoardPost } from "../swarm/types.ts";

export interface BoardQuery {
	author?: string;
	query?: string;
	after?: number;
	start?: number;
	limit?: number;
}

type Board = { kind: "team"; team: Team } | { kind: "swarm"; posts: readonly SwarmBoardPost[] };

type PublicPost = Pick<BoardEntry, "seq" | "time" | "author" | "text"> & {
	kind: Exclude<BoardEntry["kind"], "direct"> | "brief" | "post";
};

export interface BoardPage {
	entries: PublicPost[];
	next?: { after: number; start?: number };
}

/** Return a byte-bounded page. Pass next back with the same board and filters to continue. */
export function readBoard(board: Board, options: BoardQuery): BoardPage {
	const { after = 0, start = 0, limit = 30 } = options;
	const author = options.author?.trim().replace(/^@/, "").toLowerCase();
	const query = options.query?.toLowerCase();
	const entries: PublicPost[] = [];
	let bytes = 256;
	for (const post of publicPosts(board, after)) {
		if (author && post.author.toLowerCase() !== author) continue;
		if (query && !post.text.toLowerCase().includes(query)) continue;
		if (entries.length === limit) return { entries, next: { after: post.seq - 1 } };
		const page = textPage(post.text, post.seq === after + 1 ? start : 0);
		const item = { ...post, text: page.text };
		bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
		if (bytes > pageBytes) return { entries, next: { after: post.seq - 1 } };
		entries.push(item);
		if (page.nextStart !== undefined) return { entries, next: { after: post.seq - 1, start: page.nextStart } };
	}
	return { entries };
}

function* publicPosts(board: Board, after: number): Generator<PublicPost> {
	if (board.kind === "swarm") {
		// Automatic system posts may quote a worker's private final response and raw provider errors.
		for (const { seq, timestamp, author, kind, body } of board.posts) {
			if (seq > after && (kind === "brief" || kind === "post"))
				yield { seq, time: timestamp, author, kind, text: body };
		}
		return;
	}
	// Team snapshots expose a bounded slice without moving a member's cursor or opening mail.
	let cursor = after;
	while (true) {
		const { entries, latest } = board.team.snapshot(cursor);
		for (const { seq, time, author, kind, text } of entries) {
			if (kind !== "direct") yield { seq, time, author, kind, text };
		}
		cursor += entries.length;
		if (cursor >= latest) return;
	}
}
