import { Consensus, type Resolution } from "./consensus.ts";

const names = [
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
];
export const founders = names.slice(0, 3);
export const humanAuthor = "彭总";
export const messageLimit = 4000;

function isMentioned(text: string, target: string): boolean {
	const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const tail = /\w$/.test(target) ? "(?!\\w)" : "";
	return new RegExp(`(?:^|[^\\w@])@${escaped}${tail}`, "i").test(text);
}

export interface Member {
	name: string;
	parent?: string;
	children: number;
	state: "running" | "idle" | "sleeping" | "killed";
	activity?: string;
	wakeAt?: number;
	offset: number;
}

export interface BoardEntry {
	seq: number;
	time: number;
	author: string;
	kind: "goal" | "message" | "lifecycle" | "consensus" | "system";
	text: string;
}

export interface TeamHost {
	create(name: string): void;
	deliver(name: string, text: string): void;
	pause(name: string): void;
	stop(name: string): void;
	record(entry: BoardEntry): void;
	ended(): void;
}

export function checkedText(value?: string): string {
	const text = value?.trim();
	if (!text || text.length > messageLimit) throw new Error(`Expected 1–${messageLimit} characters.`);
	return text;
}

export class Team {
	readonly goal: string;
	private readonly host: TeamHost;
	private readonly members = new Map<string, Member>();
	private readonly entries: BoardEntry[] = [];
	private readonly consensus = new Consensus();
	private readonly alarms = new Map<string, NodeJS.Timeout>();
	private ballotTimer?: NodeJS.Timeout;
	private nudged = false;
	private awaitingAnswer = false;
	private status: "active" | "waiting" | "completed" | "terminated" = "active";

	constructor(goal: string, host: TeamHost) {
		this.goal = checkedText(goal);
		this.host = host;
	}

	start(): void {
		for (const name of founders) this.add(name);
		const goal = this.append(humanAuthor, "goal", this.goal);
		this.append("System", "lifecycle", `${founders.map((name) => `@${name}`).join(", ")} joined.`);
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

	snapshot(after?: number) {
		return {
			goal: this.goal,
			status: this.status,
			latest: this.entries.length,
			members: [...this.members.values()],
			entries: after === undefined ? [] : this.entries.slice(after, after + 200),
			proposal: this.consensus.proposal,
		};
	}

	private add(name: string, parent?: string): void {
		this.host.create(name);
		this.members.set(name, { name, parent, children: 0, state: "running", offset: 0 });
	}

	private member(name: string): Member {
		const member = this.members.get(name);
		if (!member || member.state === "killed") throw new Error("Not a living member.");
		return member;
	}

	private append(author: string, kind: BoardEntry["kind"], text: string): BoardEntry {
		if (!this.active) throw new Error("Team has ended.");
		const entry = { seq: this.entries.length + 1, time: Date.now(), author, kind, text };
		this.entries.push(entry);
		this.host.record(entry);
		return entry;
	}

	/** A queued notification may reach the model after the previous turn requested sleep. */
	wake(name: string): void {
		const member = this.member(name);
		clearTimeout(this.alarms.get(name));
		this.alarms.delete(name);
		member.state = "running";
		member.wakeAt = undefined;
	}

	private notify(member: Member, entry: BoardEntry): void {
		this.wake(member.name);
		// Direct delivery must not skip any older unread board lines.
		const goal = entry.kind === "lifecycle" && member.offset === 0 ? `${humanAuthor}的初始目标：${this.goal}\n` : "";
		this.host.deliver(member.name, `${goal}Team board #${entry.seq} · ${entry.author}: ${entry.text}`);
	}

	private broadcast(entry: BoardEntry): void {
		for (const member of this.living) this.notify(member, entry);
	}

	human(text: string): void {
		const message = checkedText(text);
		if (!this.active) throw new Error("Team has ended.");
		this.status = "active";
		this.awaitingAnswer = false;
		this.cancelBallot(`${humanAuthor} input changed the context.`);
		this.nudged = false;
		this.broadcast(this.append(humanAuthor, "message", message));
	}

	post(name: string, text: string): number {
		this.member(name);
		const entry = this.append(name, "message", checkedText(text));
		for (const member of this.living) {
			if (name !== member.name && isMentioned(entry.text, member.name)) this.notify(member, entry);
		}
		return entry.seq;
	}

	read(name: string, after?: number, query?: string, author?: string) {
		const member = this.member(name);
		const search = query?.toLowerCase();
		const sequential = after === undefined && !search && !author;
		let cursor = after ?? (sequential ? member.offset : 0);
		const entries: BoardEntry[] = [];
		let size = 0;
		while (cursor < this.entries.length && entries.length < 30) {
			const entry = this.entries[cursor];
			if (
				(!author || entry.author.toLowerCase() === author.toLowerCase()) &&
				(!search || entry.text.toLowerCase().includes(search))
			) {
				if (size && size + entry.text.length > 12000) break;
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
		if (parent.children >= 3 || this.living.length >= 8 || this.members.size >= names.length) {
			throw new Error("Spawn limit: 3 per member, 8 living, 20 total.");
		}
		const child = names[this.members.size];
		this.add(child, name);
		this.cancelBallot("Membership changed.");
		parent.children++;
		this.nudged = false;
		const entry = this.append(
			"System",
			"lifecycle",
			`@${child} joined via @${name}. Read the board and decide how to help.`,
		);
		this.notify(this.member(child), entry);
		return child;
	}

	activity(name: string, tool?: string): void {
		const member = this.members.get(name);
		if (member?.state === "running") member.activity = tool;
	}

	ask(name: string, question: string): void {
		this.member(name);
		const text = checkedText(question);
		if (this.consensus.proposal?.kind === "complete") this.cancelBallot(`Waiting for ${humanAuthor} input.`);
		this.awaitingAnswer = true;
		this.append(name, "message", text);
	}

	settled(name: string, interrupted = false): void {
		const member = this.members.get(name);
		if (member?.state !== "running") return;
		member.state = "idle";
		member.activity = undefined;
		if (interrupted) this.nudged = true;
		this.checkIdle();
	}

	private checkIdle(): void {
		if (!this.running || this.consensus.proposal || !this.living.every((member) => member.state === "idle")) return;
		if (this.awaitingAnswer || this.nudged) {
			this.status = "waiting";
			this.append("System", "lifecycle", `Team is waiting for ${humanAuthor}. Send a message to continue.`);
			return;
		}
		// Do not turn an idle check into an endless conversation between idle agents.
		this.nudged = true;
		this.broadcast(
			this.append(
				"System",
				"system",
				`@everyone Check ${humanAuthor}'s full goal. Continue unblocked work. If blocked, report to ${humanAuthor} and idle. Propose completion only if every requested outcome is verified.`,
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
				this.notify(member, this.append("System", "lifecycle", `@${name} Your sleep timer elapsed.`));
			}, seconds * 1000),
		);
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
		member.state = "killed";
		member.wakeAt = undefined;
		member.activity = undefined;
		this.host.stop(member.name);
	}

	propose(name: string, kind: "decision" | "complete", text: string): void {
		if (kind === "complete" && this.awaitingAnswer)
			throw new Error(`Waiting for ${humanAuthor} input. Continue unblocked work or idle.`);
		const opening = this.consensus.propose(
			this.entries.length + 1,
			name,
			kind,
			checkedText(text),
			this.living.map((member) => member.name),
		);
		this.openRound(this.append("System", "consensus", opening.text));
	}

	vote(name: string, id: number, round: number, approve: boolean, reason: string): void {
		this.resolve(this.consensus.vote(id, round, name, approve, checkedText(reason)));
	}

	private cancelBallot(reason: string): void {
		if (this.consensus.proposal) this.resolve(this.consensus.cancel(reason));
	}

	private openRound(entry: BoardEntry): void {
		this.ballotTimer = setTimeout(() => this.resolve(this.consensus.expire()), 120000);
		this.broadcast(entry);
	}

	private resolve(result: Resolution): void {
		const entry = this.append("System", "consensus", result.text);
		if (result.kind === "pending") return;
		clearTimeout(this.ballotTimer);
		if (result.complete) {
			this.status = "completed";
			for (const member of this.living) {
				clearTimeout(this.alarms.get(member.name));
				member.wakeAt = undefined;
				member.activity = undefined;
				member.state = "idle";
				this.host.pause(member.name);
			}
			this.alarms.clear();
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
		this.append("System", "lifecycle", "Team terminated.");
		this.status = "terminated";
		this.host.ended();
	}
}
