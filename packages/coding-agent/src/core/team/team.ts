import { posix } from "node:path";
import { Consensus, type Proposal, type Resolution } from "./consensus.ts";
import { Mailboxes, type Priority, pageBytes, textPage } from "./mail.ts";

const defaultNames = [
	"小张",
	"小王",
	"小周",
	"小李",
	"小陈",
	"小刘",
	"小赵",
	"小孙",
	"小吴",
	"小徐",
	"小郑",
	"小林",
	"小何",
	"小郭",
	"小马",
	"小罗",
	"小梁",
	"小宋",
	"小唐",
	"小许",
	"小韩",
	"小冯",
	"小董",
	"小萧",
	"小程",
	"小曹",
	"小袁",
	"小邓",
	"小傅",
	"小沈",
];
export const founders = defaultNames.slice(0, 3);
export const humanAuthor = "彭总";
export const messageLimit = 16000;
export const defaultBallotTimeoutMs = 300000;
export const defaultMaxTurnsPerRound = 0;
export const maxChildrenPerMember = 8;
export const maxLivingMembers = 16;
const maxBallotExtensions = 6;
const claimKeyLimit = 160;
const claimNoteLimit = 400;

export function isMentioned(text: string, target: string): boolean {
	const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const tail = /\w$/.test(target) ? "(?!\\w)" : "";
	return new RegExp(`(?:^|[^\\w@])@${escaped}${tail}`, "i").test(text);
}

export interface MemberUsage {
	turns: number;
	inputTokens: number;
	outputTokens: number;
	cost: number;
}

export interface Member {
	name: string;
	parent?: string;
	children: number;
	state: "running" | "idle" | "sleeping" | "killed";
	departure?: "retired" | "dismissed";
	activity?: string;
	wakeAt?: number;
	offset: number;
	nextStart?: number;
	unopened: number;
	lastProgress: number;
	stalled?: boolean;
	model?: string;
	thinkingLevel?: string;
	usage: MemberUsage;
}

export interface Claim {
	key: string;
	owner: string;
	note?: string;
	claimedAt: number;
}

export interface BoardEntry {
	seq: number;
	time: number;
	author: string;
	kind: "goal" | "message" | "mention" | "announcement" | "direct" | "claim" | "lifecycle" | "consensus" | "system";
	text: string;
	mentions?: string[];
	departed?: string;
}

export type TeamEvent =
	| { event: "member"; name: string; sessionId: string }
	| { event: "fetched"; name: string; seq: number; start: number; nextStart?: number }
	| { event: "queued" | "notified" | "opened" | "skipped"; name: string; seq: number; priority?: Priority }
	| {
			event: "read";
			name: string;
			from: number;
			to: number;
			latest: number;
			count: number;
			bytes: number;
			history: boolean;
	  }
	| { event: "stalled" | "resumed" | "retry" | "failed"; name: string; since: number }
	| { event: "conflict"; name: string; key: string; owner: string };

export interface TeamHost {
	create(name: string): void;
	deliver(name: string, text: string, entry: BoardEntry, priority: Priority): void;
	trace?(event: TeamEvent): void;
	pause(name: string): void;
	stop(name: string): void;
	record(entry: BoardEntry): void;
	ended(): void;
	changed?(): void;
	hasPendingWork?(): boolean;
	checkClaim?(key: string): void;
	posted?(author: string, text: string): void;
	asked?(entry: BoardEntry): void;
	completed?(summary: string): void;
	waiting?(reason: "budget" | "idle"): void;
}

export interface TeamOptions {
	humanAuthor?: string;
	names?: readonly string[];
	ballotTimeoutMs?: number;
	maxTurnsPerRound?: number;
}

export interface ProposalSnapshot extends Proposal {
	voted: string[];
	total: number;
	deadlineAt?: number;
	extended?: boolean;
}

export interface TeamUsageSnapshot extends MemberUsage {
	roundTurns: number;
	maxTurnsPerRound: number;
}

export function checkedText(value?: string): string {
	const text = value?.trim();
	if (!text || text.length > messageLimit) throw new Error(`Expected 1–${messageLimit} characters.`);
	return text;
}

function checkedClaimKey(value: string): string {
	const key = posix.normalize(value.replaceAll("\\", "/").trim()).replace(/\/$/, "");
	if (!key || key === "." || key === ".." || key.startsWith("../") || key.length > claimKeyLimit)
		throw new Error(`Claim key must be 1–${claimKeyLimit} characters.`);
	return key;
}

export function scopesOverlap(a: string, b: string): boolean {
	return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function checkedClaimNote(value?: string): string | undefined {
	if (value === undefined) return undefined;
	const note = value.trim();
	if (!note) return undefined;
	if (note.length > claimNoteLimit) throw new Error(`Claim note must be at most ${claimNoteLimit} characters.`);
	return note;
}

export function teamNames(names?: readonly string[]): readonly string[] {
	if (!names?.length) return defaultNames;
	const unique: string[] = [];
	for (const raw of names) {
		const trimmed = raw.trim();
		if (trimmed && !unique.includes(trimmed)) unique.push(trimmed);
	}
	return unique.length >= 3 ? unique : defaultNames;
}

export class Team {
	readonly goal: string;
	readonly humanAuthor: string;
	readonly rosterNames: readonly string[];
	readonly founders: readonly string[];
	private readonly ballotTimeoutMs: number;
	private readonly maxTurnsPerRound: number;
	private readonly host: TeamHost;
	private readonly members = new Map<string, Member>();
	private readonly claims = new Map<string, Claim>();
	private readonly entries: BoardEntry[] = [];
	private readonly mail = new Mailboxes();
	private readonly consensus = new Consensus();
	private readonly alarms = new Map<string, NodeJS.Timeout>();
	private ballotTimer?: NodeJS.Timeout;
	private ballotDeadlineAt?: number;
	private ballotExtensions = 0;
	private roundTurns = 0;
	private nudged = false;
	private targetedRound = false;
	private questions: BoardEntry[] = [];
	private status: "active" | "waiting" | "completed" | "terminated" = "active";

	constructor(goal: string, host: TeamHost, options?: TeamOptions) {
		this.goal = checkedText(goal);
		this.host = host;
		this.humanAuthor = options?.humanAuthor?.trim() || humanAuthor;
		this.rosterNames = teamNames(options?.names);
		this.founders = this.rosterNames.slice(0, 3);
		this.ballotTimeoutMs =
			options?.ballotTimeoutMs && options.ballotTimeoutMs >= 1000 ? options.ballotTimeoutMs : defaultBallotTimeoutMs;
		this.maxTurnsPerRound =
			options?.maxTurnsPerRound !== undefined && options.maxTurnsPerRound >= 0
				? Math.floor(options.maxTurnsPerRound)
				: defaultMaxTurnsPerRound;
	}

	start(): void {
		for (const name of this.founders) this.add(name);
		const goal = this.append(this.humanAuthor, "goal", this.goal);
		this.append("System", "lifecycle", `${this.founders.map((name) => `@${name}`).join(", ")} joined.`);
		this.broadcast(goal);
	}

	get pendingQuestions(): readonly BoardEntry[] {
		return this.questions;
	}

	/** The board still accepts Human input, including after a completion vote. */
	get active(): boolean {
		return this.status !== "terminated";
	}

	get running(): boolean {
		return this.status === "active";
	}

	private get living(): Member[] {
		return [...this.members.values()].filter((member) => member.state !== "killed");
	}

	private emitChange(): void {
		this.host.changed?.();
	}

	snapshot(after?: number) {
		const baseProposal = this.consensus.proposal;
		const proposal: ProposalSnapshot | undefined = baseProposal
			? {
					...baseProposal,
					deadlineAt: this.ballotDeadlineAt,
					extended: this.ballotExtensions > 0 ? true : undefined,
				}
			: undefined;
		let turns = 0;
		let inputTokens = 0;
		let outputTokens = 0;
		let cost = 0;
		for (const member of this.members.values()) {
			turns += member.usage.turns;
			inputTokens += member.usage.inputTokens;
			outputTokens += member.usage.outputTokens;
			cost += member.usage.cost;
		}
		const usage: TeamUsageSnapshot = {
			turns,
			roundTurns: this.roundTurns,
			maxTurnsPerRound: this.maxTurnsPerRound,
			inputTokens,
			outputTokens,
			cost,
		};
		return {
			goal: this.goal,
			humanAuthor: this.humanAuthor,
			status: this.status,
			latest: this.entries.length,
			members: [...this.members.values()],
			claims: [...this.claims.values()],
			entries: after === undefined ? [] : this.entries.slice(after, after + 200),
			proposal,
			usage,
		};
	}

	private add(name: string, parent?: string): void {
		this.members.set(name, {
			name,
			parent,
			children: 0,
			state: "running",
			offset: 0,
			unopened: 0,
			lastProgress: Date.now(),
			usage: { turns: 0, inputTokens: 0, outputTokens: 0, cost: 0 },
		});
		try {
			this.host.create(name);
		} catch (error) {
			this.members.delete(name);
			throw error;
		}
	}

	private member(name: string): Member {
		const member = this.members.get(name);
		if (!member || member.state === "killed") throw new Error("Not a living member.");
		return member;
	}

	private append(
		author: string,
		kind: BoardEntry["kind"],
		text: string,
		mentions?: string[],
		departed?: string,
	): BoardEntry {
		if (!this.active) throw new Error("Team has ended.");
		const entry: BoardEntry = {
			seq: this.entries.length + 1,
			time: Date.now(),
			author,
			kind,
			text,
			...(mentions?.length ? { mentions } : {}),
			...(departed ? { departed } : {}),
		};
		this.entries.push(entry);
		this.host.record(entry);
		this.emitChange();
		return entry;
	}

	setMemberProfile(name: string, profile: { model?: string; thinkingLevel?: string }): void {
		const member = this.members.get(name);
		if (!member) return;
		member.model = profile.model;
		member.thinkingLevel = profile.thinkingLevel;
		this.emitChange();
	}

	/** Record one assistant turn's usage and pause the team if the per-round turn budget is exhausted. */
	recordTurn(name: string, usage?: { inputTokens?: number; outputTokens?: number; cost?: number }): boolean {
		const member = this.members.get(name);
		if (!member || member.state === "killed") return false;
		member.usage.turns++;
		if (usage?.inputTokens) member.usage.inputTokens += usage.inputTokens;
		if (usage?.outputTokens) member.usage.outputTokens += usage.outputTokens;
		if (usage?.cost) member.usage.cost += usage.cost;
		this.roundTurns++;
		this.emitChange();
		if (this.maxTurnsPerRound > 0 && this.roundTurns >= this.maxTurnsPerRound && this.running) {
			this.cancelBallot("Round turn budget reached.");
			this.pauseAll();
			this.status = "waiting";
			this.nudged = true;
			this.host.waiting?.("budget");
			this.append(
				"System",
				"lifecycle",
				`已达到本轮协作上限（${this.roundTurns}/${this.maxTurnsPerRound} 轮），团队已暂停以控制成本。用 @名字 或 @all 开启新一轮。`,
			);
			return true;
		}
		return false;
	}

	/** A queued notification may reach the model after the previous turn requested sleep. */
	wake(name: string): void {
		const member = this.member(name);
		clearTimeout(this.alarms.get(name));
		this.alarms.delete(name);
		const changed = member.state !== "running" || member.wakeAt !== undefined;
		member.state = "running";
		member.wakeAt = undefined;
		if (changed) this.emitChange();
	}

	trace(event: TeamEvent): void {
		this.host.trace?.(event);
	}

	progress(name: string): void {
		const member = this.members.get(name);
		if (!member || member.state === "killed") return;
		if (member.stalled) {
			this.trace({ event: "resumed", name, since: member.lastProgress });
			member.stalled = false;
			this.emitChange();
		}
		member.lastProgress = Date.now();
	}

	stalled(name: string): void {
		const member = this.member(name);
		member.stalled = true;
		this.trace({ event: "stalled", name, since: member.lastProgress });
		this.emitChange();
	}

	needsNotice(name: string, entry: BoardEntry): boolean {
		if (entry.kind === "direct" || entry.kind === "mention" || entry.kind === "announcement")
			return this.mail.unopened(name, entry.seq);
		return true;
	}

	private notify(member: Member, entry: BoardEntry): void {
		this.wake(member.name);
		this.trace({ event: "queued", name: member.name, seq: entry.seq });
		let prefix = "";
		if (entry.kind === "lifecycle" && member.parent && entry.text.includes("joined via")) {
			const instructions = this.entries
				.filter(
					(e) =>
						e.author === this.humanAuthor &&
						(e.kind === "message" || e.kind === "mention" || e.kind === "announcement"),
				)
				.slice(-5);
			const claims = [...this.claims.values()].map((c) => [c.key, c.owner]);
			prefix = `${this.humanAuthor}的初始目标：${this.goal}\n最新公开指令编号（先用 read + id 逐条取原文）：${instructions.map((e) => e.seq).join(", ") || "无"}。当前认领：${JSON.stringify(claims)}。旧讨论按需检索，不必从头翻页。\n`;
		}
		this.host.deliver(
			member.name,
			`${prefix}Team board #${entry.seq} · ${entry.author}: ${entry.text}`,
			entry,
			entry.author === this.humanAuthor ? "urgent" : "normal",
		);
	}

	private broadcast(entry: BoardEntry): void {
		for (const member of this.living) this.notify(member, entry);
	}

	/** Stop all active work, retaining sessions and claims for an addressed follow-up. */
	pause(): void {
		if (!this.running) throw new Error("只能暂停工作中的团队。");
		this.cancelBallot("Team paused.");
		this.status = "waiting";
		this.pauseAll();
		this.append("System", "lifecycle", "团队已暂停，点名成员或 @all 继续。");
	}

	private pauseAll(): void {
		for (const member of this.living) {
			clearTimeout(this.alarms.get(member.name));
			member.wakeAt = undefined;
			member.activity = undefined;
			member.state = "idle";
			this.host.pause(member.name);
		}
		this.alarms.clear();
	}

	private recipients(message: string, sender: string): string[] | "all" {
		let all = false;
		let named = false;
		const targets = new Set<string>();
		if (!/(?:^|[^\w@])@/.test(message)) return [];
		const names = [...this.rosterNames].sort((a, b) => b.length - a.length);
		for (const match of message.matchAll(/(?<![\w@])@([^\s@]+)/gu)) {
			if (/^all(?![\w-])/i.test(match[1])) {
				if (this.rosterNames.some((name) => name.toLowerCase() === "all"))
					throw new Error("@all conflicts with a member name.");
				all = true;
				continue;
			}
			named = true;
			const target = names.find((name) => isMentioned(`@${match[1]}`, name));
			if (!target) throw new Error("Unknown @ recipient. Use a living member's exact name.");
			this.member(target);
			if (target !== sender) targets.add(target);
		}
		if (all && named) throw new Error("不能混用 @all 和指定成员，请分开发送。");
		if (all) return "all";
		if (!targets.size) throw new Error("Specify another living @ recipient.");
		return [...targets];
	}

	private publish(
		author: string,
		message: string,
		options: { priority?: Priority; summary?: string; targeted?: boolean; urgent?: boolean; relay?: boolean },
	): number {
		const dm = /^(?:[!！]\s*)?\/dm(?=\s|$)/i.exec(message);
		const text = dm ? checkedText(message.slice(dm[0].length)) : message;
		const recipients = this.recipients(text, author);
		const direct = !!dm || options.targeted;
		if (direct && (recipients === "all" || !recipients.length))
			throw new Error("Private messages require a living @ recipient.");
		if (options.urgent && !recipients.length) throw new Error("紧急提醒需要 @名字 或 @all。");

		const isHuman = author === this.humanAuthor;
		if (isHuman || options.relay) {
			if (!this.active) throw new Error("Team has ended.");
			this.cancelBallot(`${author} input changed the context.`);
		}
		// A plain note is durable even in a paused round. It must not consume a wake or reset a timer.
		if (recipients !== "all" && recipients.length === 0) {
			if (!isHuman) this.nudged = false;
			return this.append(author, "message", text).seq;
		}

		const all = recipients === "all";
		if (isHuman || options.relay) {
			this.targetedRound = !all && (!this.running || this.targetedRound);
			this.status = "active";
			if (isHuman) this.questions = all ? [] : this.questions.filter((q) => !recipients.includes(q.author));
			this.roundTurns = 0;
		}
		this.nudged = false;
		const targets = all ? this.living.filter((m) => m.name !== author).map((m) => m.name) : recipients;
		const summary = options.summary?.trim() || /【([^】\n]{1,80})】/.exec(text)?.[1];
		const urgent =
			options.urgent ||
			options.priority === "urgent" ||
			/^(?:!|！|紧急)/.test(message) ||
			/^(?:!|！|紧急)/.test(text) ||
			/^紧急/.test(summary ?? "") ||
			/^@\S+\s+紧急/.test(text);
		const priority = urgent ? "urgent" : "normal";
		const kind = direct ? "direct" : all ? "announcement" : "mention";
		const body = direct ? `${urgent ? "紧急" : ""}私信 → ${targets.map((n) => `@${n}`).join(" ")}` : text;
		const entry = this.append(author, kind, body, all ? undefined : targets);
		const { seq, time } = entry;
		this.mail.send({ seq, author, time, kind, priority, summary }, targets, direct ? text : undefined);
		const label = direct ? "私信" : all ? "全员提醒" : "公开点名";
		const notice = `${label} #${seq} · ${author} · ${urgent ? "紧急" : "普通"}${summary ? ` · ${summary}` : ""}。按需 team read id=${seq} 查看。`;
		for (const name of targets) {
			this.member(name).unopened++;
			this.wake(name);
			this.trace({ event: "queued", name, seq, priority });
			this.host.deliver(name, notice, entry, priority);
		}
		this.emitChange();
		return seq;
	}

	human(text: string, options?: { targeted?: boolean; urgent?: boolean }): void {
		this.publish(this.humanAuthor, checkedText(text), options ?? {});
	}

	/** A secretary can wake peers, but cannot supply Human authorization or answer a pending approval. */
	relay(text: string): void {
		const author = this.humanAuthor === "秘书" ? "Org 秘书" : "秘书";
		this.publish(author, checkedText(text), { relay: true });
	}

	post(name: string, text: string, priority: Priority = "normal", summary?: string): number {
		this.member(name);
		const seq = this.publish(name, checkedText(text), { priority, summary });
		const entry = this.entries[seq - 1];
		if (entry.kind === "message") this.host.posted?.(name, entry.text);
		return seq;
	}

	// Preserve the original author for filters, routing and the append-only transcript.
	private byline<T extends { author: string }>(entry: T) {
		return this.members.get(entry.author)?.departure ? { ...entry, authorLabel: `${entry.author}（已离职）` } : entry;
	}

	inbox(name: string, after?: number) {
		return {
			unopened: this.member(name).unopened,
			messages: this.mail.list(name, after).map((header) => this.byline(header)),
		};
	}

	private markOpened(member: Member, seq: number): void {
		if (!this.mail.markOpened(member.name, seq)) return;
		member.unopened--;
		this.trace({ event: "opened", name: member.name, seq });
		this.emitChange();
	}

	open(name: string, seq: number, start = 0) {
		const member = this.member(name);
		const entry = this.entries[seq - 1];
		const page =
			entry && entry.kind !== "direct"
				? { seq, author: entry.author, kind: entry.kind, ...textPage(entry.text, start) }
				: this.mail.privatePage(name, seq, start);
		this.markOpened(member, seq);
		this.trace({ event: "fetched", name, seq, start, nextStart: page.nextStart });
		return this.byline(page);
	}

	/** Preview public messages without advancing the board cursor or opening pending notices. */
	index(after = 0) {
		const entries = [];
		for (let i = after; i < this.entries.length && entries.length < 30; i++) {
			const { seq, author, kind, text, mentions } = this.entries[i];
			if (kind === "direct" || kind === "claim" || kind === "lifecycle") continue;
			entries.push(this.byline({ seq, author, kind, mentions, preview: text.slice(0, 80) }));
		}
		return { entries, latest: this.entries.length };
	}

	/** Atomically claim a task or file scope key so concurrent peers avoid duplicate work or overlapping edits. */
	claim(name: string, key: string, note?: string): Claim {
		this.member(name);
		const normalizedKey = checkedClaimKey(key);
		const normalizedNote = checkedClaimNote(note);
		for (const existing of this.claims.values()) {
			if (existing.owner === name) {
				if (existing.key === normalizedKey && existing.note === normalizedNote) return existing;
				continue;
			}
			if (!scopesOverlap(existing.key, normalizedKey)) continue;
			this.trace({ event: "conflict", name, key: normalizedKey, owner: existing.owner });
			const reason = existing.note ? ` (${existing.note})` : "";
			throw new Error(`Scope "${existing.key}" is already claimed by @${existing.owner}${reason}.`);
		}
		this.host.checkClaim?.(normalizedKey);
		const claim: Claim = {
			key: normalizedKey,
			owner: name,
			...(normalizedNote ? { note: normalizedNote } : {}),
			claimedAt: Date.now(),
		};
		this.claims.set(normalizedKey, claim);
		this.nudged = false;
		this.append(name, "claim", `认领 \`${normalizedKey}\`${normalizedNote ? ` — ${normalizedNote}` : ""}`);
		return claim;
	}

	release(name: string, key: string): void {
		this.member(name);
		const normalizedKey = checkedClaimKey(key);
		const existing = this.claims.get(normalizedKey);
		if (!existing) throw new Error(`Scope "${normalizedKey}" is not claimed.`);
		if (existing.owner !== name) throw new Error(`Scope "${normalizedKey}" belongs to @${existing.owner}.`);
		this.claims.delete(normalizedKey);
		this.append(name, "claim", `释放 \`${normalizedKey}\``);
	}

	/** Safely post a sanitized session error notice without resetting team-wide idle checks. */
	reportError(name: string, detail?: string): void {
		if (!this.running) return;
		const member = this.members.get(name);
		if (!member || member.state === "killed") return;
		this.trace({ event: "failed", name, since: member.lastProgress });
		const summary = detail?.replace(/\s+/g, " ").trim().slice(0, 160);
		const suffix = summary ? `（${summary}）` : "";
		this.append(
			name,
			"message",
			`抱歉${this.humanAuthor}，我这边刚刚会话出了点异常${suffix}，@我一下我就马上重新接上。`,
		);
	}

	read(name: string, after?: number, query?: string, author?: string, start?: number) {
		const member = this.member(name);
		const search = query?.toLowerCase();
		const sequential = after === undefined && !search && !author;
		let cursor = after ?? (sequential ? member.offset : 0);
		const from = cursor;
		let nextStart = sequential ? member.nextStart : start;
		const entries: BoardEntry[] = [];
		let size = 256;
		while (cursor < this.entries.length && entries.length < 50) {
			const entry = this.entries[cursor];
			if (
				entry.kind !== "direct" &&
				(!author || entry.author.toLowerCase() === author.toLowerCase()) &&
				(!search || entry.text.toLowerCase().includes(search))
			) {
				const page = textPage(entry.text, nextStart ?? 0);
				const item = this.byline({ ...entry, text: page.text });
				const bytes = Buffer.byteLength(JSON.stringify(item)) + 1;
				if (size + bytes > pageBytes) break;
				entries.push(item);
				this.markOpened(member, entry.seq);
				size += bytes;
				nextStart = page.nextStart;
				if (nextStart !== undefined) break;
			}
			cursor++;
		}
		if (sequential) {
			member.offset = cursor;
			member.nextStart = nextStart;
			this.emitChange();
		}
		const result = { entries, cursor, offset: member.offset, latest: this.entries.length, nextStart };
		this.trace({
			event: "read",
			name,
			from,
			to: cursor,
			latest: result.latest,
			count: entries.length,
			bytes: Buffer.byteLength(JSON.stringify(result)),
			history: !sequential,
		});
		return result;
	}

	spawn(name: string): string {
		const parent = this.member(name);
		if (
			parent.children >= maxChildrenPerMember ||
			this.living.length >= maxLivingMembers ||
			this.members.size >= this.rosterNames.length
		) {
			throw new Error(
				`Spawn limit: ${maxChildrenPerMember} per member, ${maxLivingMembers} living, ${this.rosterNames.length} total.`,
			);
		}
		const child = this.rosterNames[this.members.size];
		this.add(child, name);
		this.cancelBallot("Membership changed.");
		parent.children++;
		this.nudged = false;
		const entry = this.append(
			"System",
			"lifecycle",
			`@${child} joined via @${name}. Read the board and decide how to help.`,
			[child],
		);
		this.notify(this.member(child), entry);
		return child;
	}

	activity(name: string, tool?: string): void {
		const member = this.members.get(name);
		if (member?.state === "running" && member.activity !== tool) {
			member.activity = tool;
			this.emitChange();
		}
	}

	ask(name: string, question: string): void {
		this.member(name);
		const text = checkedText(question);
		if (this.recipients(text, name).length) throw new Error("Use post for mentions, not a public question.");
		if (this.consensus.proposal?.kind === "complete") this.cancelBallot(`Waiting for ${this.humanAuthor} input.`);
		const entry = this.append(name, "message", text);
		this.questions = [...this.questions, entry];
		this.host.asked?.(entry);
		this.emitChange();
	}

	settled(name: string, interrupted = false): void {
		const member = this.members.get(name);
		if (member?.state !== "running") return;
		member.state = "idle";
		member.activity = undefined;
		if (interrupted) this.nudged = true;
		this.emitChange();
		this.checkIdle();
	}

	/** Delegating more work invalidates a completion ballot, even if voting already began. */
	workChanged(): void {
		if (this.consensus.proposal?.kind === "complete" && this.host.hasPendingWork?.())
			this.cancelBallot("Delegated work is still running.");
	}

	private checkIdle(): void {
		if (
			!this.running ||
			this.consensus.proposal ||
			this.host.hasPendingWork?.() ||
			!this.living.every((member) => member.state === "idle")
		)
			return;
		if (this.questions.length || this.nudged || this.targetedRound) {
			this.status = "waiting";
			if (!this.questions.length && !this.targetedRound) this.host.waiting?.("idle");
			this.append(
				"System",
				"lifecycle",
				`Team is waiting for ${this.humanAuthor}. Mention a member or @all to continue.`,
			);
			return;
		}
		// Do not turn an idle check into an endless conversation between idle agents.
		this.nudged = true;
		this.broadcast(
			this.append(
				"System",
				"system",
				`Check ${this.humanAuthor}'s full goal. Continue unblocked work. If blocked, report to ${this.humanAuthor} and idle. Propose completion only if every requested outcome is verified.`,
			),
		);
	}

	sleep(name: string, seconds: number): void {
		const member = this.member(name);
		member.state = "sleeping";
		member.activity = undefined;
		member.wakeAt = Date.now() + seconds * 1000;
		clearTimeout(this.alarms.get(name));
		this.alarms.set(
			name,
			setTimeout(() => {
				this.notify(member, this.append("System", "lifecycle", `@${name} Your sleep timer elapsed.`, [name]));
			}, seconds * 1000),
		);
		this.emitChange();
	}

	retire(name: string): void {
		const member = this.member(name);
		if (this.living.length === 1) {
			this.cancelBallot("Membership changed.");
			this.wake(name);
			this.settled(name, true);
			return;
		}
		this.depart(member, "retired");
	}

	/** Only the dashboard can dismiss another member. Keep the last peer for follow-up. */
	dismiss(name: string): boolean {
		const member = this.members.get(name);
		if (!member || member.state === "killed" || this.living.length === 1) return false;
		this.depart(member, "dismissed");
		return true;
	}

	private depart(member: Member, reason: NonNullable<Member["departure"]>): void {
		this.cancelBallot("Membership changed.");
		member.departure = reason;
		this.questions = this.questions.filter((q) => q.author !== member.name);
		this.remove(member);
		const message =
			reason === "dismissed" ? `${this.humanAuthor} 已辞退 @${member.name}。` : `@${member.name} 已主动离职。`;
		this.append("System", "lifecycle", message, undefined, member.name);
		this.checkIdle();
	}

	private remove(member: Member): void {
		clearTimeout(this.alarms.get(member.name));
		this.alarms.delete(member.name);
		for (const [key, claim] of this.claims) {
			if (claim.owner === member.name) this.claims.delete(key);
		}
		member.state = "killed";
		member.stalled = false;
		member.wakeAt = undefined;
		member.activity = undefined;
		this.host.stop(member.name);
	}

	propose(name: string, kind: "decision" | "complete", text: string): void {
		if (kind === "complete" && this.host.hasPendingWork?.()) throw new Error("Delegated work is still running.");
		if (kind === "complete" && this.questions.length)
			throw new Error(`Waiting for ${this.humanAuthor} input. Continue unblocked work or idle.`);
		this.nudged = false;
		const opening = this.consensus.propose(
			this.entries.length + 1,
			name,
			kind,
			checkedText(text),
			this.living.map((member) => member.name),
		);
		this.openRound(this.append("System", "consensus", opening.text));
	}

	vote(name: string, id: number, round: number, approve: boolean, reason: string, evidence?: string): void {
		const checkedEvidence = evidence !== undefined ? checkedText(evidence) : undefined;
		this.resolve(this.consensus.vote(id, round, name, approve, checkedText(reason), checkedEvidence));
	}

	private cancelBallot(reason: string): void {
		if (this.consensus.proposal) this.resolve(this.consensus.cancel(reason));
	}

	private scheduleBallotTimer(): void {
		clearTimeout(this.ballotTimer);
		this.ballotDeadlineAt = Date.now() + this.ballotTimeoutMs;
		this.ballotTimer = setTimeout(() => this.onBallotTimeout(), this.ballotTimeoutMs);
		this.emitChange();
	}

	private onBallotTimeout(): void {
		if (!this.consensus.proposal) return;
		const activeVerifier = this.consensus.pendingVoters.some((name) => {
			const member = this.members.get(name);
			return member?.state === "running" && member.activity !== undefined;
		});
		if (activeVerifier && this.ballotExtensions < maxBallotExtensions) {
			this.ballotExtensions++;
			this.scheduleBallotTimer();
			return;
		}
		this.resolve(this.consensus.expire());
	}

	private openRound(entry: BoardEntry): void {
		this.ballotExtensions = 0;
		this.scheduleBallotTimer();
		this.broadcast(entry);
	}

	private resolve(result: Resolution): void {
		const entry = this.append("System", "consensus", result.text);
		if (result.kind === "pending") return;
		clearTimeout(this.ballotTimer);
		this.ballotTimer = undefined;
		this.ballotDeadlineAt = undefined;
		this.ballotExtensions = 0;
		if (result.complete) {
			this.status = "completed";
			this.pauseAll();
			this.append(
				"System",
				"lifecycle",
				"Team completed this round. Mention a member or @all to continue, or /team stop to close.",
			);
			this.host.completed?.(result.text);
		} else if (result.kind === "round") {
			this.openRound(entry);
		} else if (result.kind !== "cancelled") {
			this.broadcast(entry);
		}
	}

	shutdown(): void {
		if (!this.active) return;
		this.cancelBallot("Session ended.");
		for (const member of this.living) this.remove(member);
		this.claims.clear();
		this.append("System", "lifecycle", "Team terminated.");
		this.status = "terminated";
		this.emitChange();
		this.host.ended();
	}
}
