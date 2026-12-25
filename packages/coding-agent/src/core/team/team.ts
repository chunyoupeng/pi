import { Consensus, type Proposal, type Resolution } from "./consensus.ts";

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
	activity?: string;
	wakeAt?: number;
	offset: number;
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
	kind: "goal" | "message" | "claim" | "lifecycle" | "consensus" | "system";
	text: string;
	mentions?: string[];
}

export interface TeamHost {
	create(name: string): void;
	deliver(name: string, text: string): void;
	pause(name: string): void;
	stop(name: string): void;
	record(entry: BoardEntry): void;
	ended(): void;
	changed?(): void;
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

function checkedClaimKey(value?: string): string {
	const key = value?.trim();
	if (!key || key.length > claimKeyLimit) throw new Error(`Claim key must be 1–${claimKeyLimit} characters.`);
	return key;
}

function checkedClaimNote(value?: string): string | undefined {
	if (value === undefined) return undefined;
	const note = value.trim();
	if (!note) return undefined;
	if (note.length > claimNoteLimit) throw new Error(`Claim note must be at most ${claimNoteLimit} characters.`);
	return note;
}

function normalizeNames(names?: readonly string[]): readonly string[] {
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
	private readonly consensus = new Consensus();
	private readonly alarms = new Map<string, NodeJS.Timeout>();
	private ballotTimer?: NodeJS.Timeout;
	private ballotDeadlineAt?: number;
	private ballotExtensions = 0;
	private roundTurns = 0;
	private nudged = false;
	private awaitingAnswer = false;
	private status: "active" | "waiting" | "completed" | "terminated" = "active";

	constructor(goal: string, host: TeamHost, options?: TeamOptions) {
		this.goal = checkedText(goal);
		this.host = host;
		this.humanAuthor = options?.humanAuthor?.trim() || humanAuthor;
		this.rosterNames = normalizeNames(options?.names);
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

	private append(author: string, kind: BoardEntry["kind"], text: string, mentions?: string[]): BoardEntry {
		if (!this.active) throw new Error("Team has ended.");
		const entry: BoardEntry = {
			seq: this.entries.length + 1,
			time: Date.now(),
			author,
			kind,
			text,
			...(mentions?.length ? { mentions } : {}),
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
		if (!member) return false;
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
			this.append(
				"System",
				"lifecycle",
				`已达到本轮协作上限（${this.roundTurns}/${this.maxTurnsPerRound} 轮），团队已暂停以控制成本。发送消息即可开启新一轮。`,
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

	private notify(member: Member, entry: BoardEntry): void {
		this.wake(member.name);
		// Direct delivery must not skip any older unread board lines.
		const goal =
			entry.kind === "lifecycle" && member.offset === 0 ? `${this.humanAuthor}的初始目标：${this.goal}\n` : "";
		this.host.deliver(member.name, `${goal}Team board #${entry.seq} · ${entry.author}: ${entry.text}`);
	}

	private broadcast(entry: BoardEntry): void {
		for (const member of this.living) this.notify(member, entry);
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

	human(text: string, options?: { targeted?: boolean }): void {
		const message = checkedText(text);
		if (!this.active) throw new Error("Team has ended.");
		this.status = "active";
		this.awaitingAnswer = false;
		this.roundTurns = 0;
		this.cancelBallot(`${this.humanAuthor} input changed the context.`);
		this.nudged = false;
		const mentioned = this.living.filter((member) => isMentioned(message, member.name));
		const entry = this.append(
			this.humanAuthor,
			"message",
			message,
			mentioned.length ? mentioned.map((member) => member.name) : undefined,
		);
		if (options?.targeted && mentioned.length > 0) {
			for (const member of mentioned) this.notify(member, entry);
		} else {
			this.broadcast(entry);
		}
	}

	post(name: string, text: string): number {
		this.member(name);
		const message = checkedText(text);
		this.nudged = false;
		const targets = this.living.filter((member) => name !== member.name && isMentioned(message, member.name));
		const entry = this.append(
			name,
			"message",
			message,
			targets.length ? targets.map((member) => member.name) : undefined,
		);
		for (const member of targets) this.notify(member, entry);
		return entry.seq;
	}

	/** Atomically claim a task or file scope key so concurrent peers avoid duplicate work or overlapping edits. */
	claim(name: string, key: string, note?: string): Claim {
		this.member(name);
		const normalizedKey = checkedClaimKey(key);
		const normalizedNote = checkedClaimNote(note);
		const existing = this.claims.get(normalizedKey);
		if (existing && existing.owner !== name) {
			const owner = this.members.get(existing.owner);
			if (owner && owner.state !== "killed") {
				const reason = existing.note ? ` (${existing.note})` : "";
				throw new Error(`Scope "${normalizedKey}" is already claimed by @${existing.owner}${reason}.`);
			}
		}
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
		const summary = detail?.replace(/\s+/g, " ").trim().slice(0, 160);
		const suffix = summary ? `（${summary}）` : "";
		this.append(
			name,
			"message",
			`抱歉${this.humanAuthor}，我这边刚刚会话出了点异常${suffix}，@我一下我就马上重新接上。`,
		);
	}

	read(name: string, after?: number, query?: string, author?: string) {
		const member = this.member(name);
		const search = query?.toLowerCase();
		const sequential = after === undefined && !search && !author;
		let cursor = after ?? (sequential ? member.offset : 0);
		const entries: BoardEntry[] = [];
		let size = 0;
		while (cursor < this.entries.length && entries.length < 50) {
			const entry = this.entries[cursor];
			if (
				(!author || entry.author.toLowerCase() === author.toLowerCase()) &&
				(!search || entry.text.toLowerCase().includes(search))
			) {
				if (size && size + entry.text.length > 32000) break;
				entries.push(entry);
				size += entry.text.length;
			}
			cursor++;
		}
		if (sequential) member.offset = cursor;
		return { entries, cursor, offset: member.offset, latest: this.entries.length };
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
		if (this.consensus.proposal?.kind === "complete") this.cancelBallot(`Waiting for ${this.humanAuthor} input.`);
		this.awaitingAnswer = true;
		this.append(name, "message", text);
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

	private checkIdle(): void {
		if (!this.running || this.consensus.proposal || !this.living.every((member) => member.state === "idle")) return;
		if (this.awaitingAnswer || this.nudged) {
			this.status = "waiting";
			this.append("System", "lifecycle", `Team is waiting for ${this.humanAuthor}. Send a message to continue.`);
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
		this.cancelBallot("Membership changed.");
		if (this.living.length === 1) {
			this.wake(name);
			this.settled(name, true);
			return;
		}
		this.remove(member);
		this.append("System", "lifecycle", `@${name} retired.`);
		this.checkIdle();
	}

	private remove(member: Member): void {
		clearTimeout(this.alarms.get(member.name));
		this.alarms.delete(member.name);
		for (const [key, claim] of this.claims) {
			if (claim.owner === member.name) this.claims.delete(key);
		}
		member.state = "killed";
		member.wakeAt = undefined;
		member.activity = undefined;
		this.host.stop(member.name);
	}

	propose(name: string, kind: "decision" | "complete", text: string): void {
		if (kind === "complete" && this.awaitingAnswer)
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
				"Team completed this round. Send a message to continue, or /team stop to close.",
			);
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
