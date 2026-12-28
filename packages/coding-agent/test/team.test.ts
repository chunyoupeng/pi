import { afterEach, describe, expect, it, vi } from "vitest";
import { serveTeam } from "../src/core/team/server.ts";
import { defaultBallotTimeoutMs, maxChildrenPerMember, maxLivingMembers, Team } from "../src/core/team/team.ts";

function setup() {
	const host = {
		trace: vi.fn(),
		create: vi.fn(),
		deliver: vi.fn(),
		pause: vi.fn(),
		stop: vi.fn(),
		record: vi.fn(),
		ended: vi.fn(),
	};
	const team = new Team("Shared objective", host);
	team.start();
	return { team, host };
}

afterEach(() => {
	vi.useRealTimers();
});

describe("Team board", () => {
	it("keeps independent contiguous offsets across mentions, searches and historical reads", () => {
		const { team, host } = setup();
		expect(host.create.mock.calls).toEqual([["小张"], ["小王"], ["小周"]]);
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["小张", "小王", "小周"]);
		expect(team.read("小王").offset).toBe(2);
		team.settled("小王");
		host.deliver.mockClear();
		for (let i = 0; i < 202; i++) team.post("小张", `note ${i}`);
		expect(host.deliver).not.toHaveBeenCalled();
		team.post("小张", "验收：@小王看这里 @小王 foo@小周");
		expect(host.deliver).toHaveBeenCalledTimes(1);
		expect(host.deliver.mock.calls[0].slice(0, 2)).toEqual(["小王", expect.stringContaining("#205")]);
		expect(team.read("小王", undefined, "验收", "小张")).toMatchObject({
			offset: 2,
			entries: [{ seq: 205, kind: "mention" }],
		});
		expect(team.open("小王", 205).text).toContain("验收");
		expect(team.read("小王", 203).offset).toBe(2);
		expect(team.read("小王").entries[0].seq).toBe(3);
		expect(team.read("小张").entries[0].seq).toBe(1);
		expect(team.snapshot(0).entries).toHaveLength(200);
		expect(team.snapshot(200).entries).toHaveLength(5);
	});

	it("wakes sleepers on time or human broadcast and issues only one all-idle check per burst", () => {
		vi.useFakeTimers();
		const { team, host } = setup();
		team.settled("小周");
		team.sleep("小王", 5);
		team.settled("小王");
		team.settled("小张");
		expect(team.snapshot(0).members[1].state).toBe("sleeping");
		vi.advanceTimersByTime(5000);
		expect(host.deliver.mock.calls.at(-1)?.slice(0, 2)).toEqual(["小王", expect.stringContaining("elapsed")]);
		team.settled("小王");
		team.settled("小张");
		team.settled("小王");
		team.settled("小周");
		expect(team.snapshot(0).entries.filter((e) => e.kind === "system")).toHaveLength(1);
		expect(team.snapshot(0).entries.find((e) => e.kind === "system")?.text).not.toContain("@everyone");
		team.sleep("小王", 10);
		host.deliver.mockClear();
		team.human("@all new requirement");
		vi.advanceTimersByTime(11000);
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["小张", "小王", "小周"]);
		team.shutdown();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("caps descendants and keeps the last member available for follow-up", () => {
		const { team, host } = setup();
		for (let i = 0; i < maxChildrenPerMember; i++) team.spawn("小张");
		team.retire("小周");
		expect(() => team.spawn("小张")).toThrow(/limit/);
		team.retire("小张");
		expect(() => team.post("小张", "ghost")).toThrow();
		const remainingToLivingCap =
			maxLivingMembers - team.snapshot().members.filter((m) => m.state !== "killed").length;
		for (let i = 0; i < remainingToLivingCap; i++) team.spawn("小王");
		expect(() => team.spawn("小李")).toThrow(/limit/);
		for (const member of team.snapshot(0).members) if (member.state !== "killed") team.retire(member.name);
		expect(team.snapshot().status).toBe("waiting");
		expect(host.ended).not.toHaveBeenCalled();
		host.deliver.mockClear();
		team.human("@all Continue");
		expect(host.deliver).toHaveBeenCalledTimes(1);
		expect(team.snapshot().status).toBe("active");
	});

	it("labels departed authors for late readers without rewriting posts or exposing mail", () => {
		const { team, host } = setup();
		const post = team.post("小王", "@小张 请接手");
		const dm = team.post("小王", "/dm @小张 私密交接");
		team.post("小周", "已核验");
		team.retire("小王");
		expect(team.dismiss("小周")).toBe(true);
		const newcomer = team.spawn("小张");
		const author = { author: "小王", authorLabel: "小王（已离职）" };
		expect(team.read(newcomer, 0, undefined, "小王").entries).toMatchObject([
			{ ...author, seq: post, text: "@小张 请接手" },
		]);
		expect(team.index(2).entries).toMatchObject([author, { authorLabel: "小周（已离职）" }]);
		expect(team.open(newcomer, post)).toMatchObject(author);
		expect(team.inbox("小张").messages).toMatchObject([author, author]);
		expect(team.open("小张", dm)).toMatchObject({ ...author, text: "@小张 私密交接" });
		expect(() => team.open(newcomer, dm)).toThrow(/inbox/);
		expect(host.record.mock.calls[post - 1][0]).not.toHaveProperty("authorLabel");
		expect(() => team.human("@小周 继续")).toThrow(/living/);
		expect(() => team.post("小周", "late")).toThrow(/living/);
		team.shutdown();
		expect(team.snapshot().members.map((m) => m.departure)).toEqual([undefined, "retired", "dismissed", undefined]);
	});

	it("dismissal cancels ballots, clears stalls, claims and alarms and does not wake a dismissed peer", () => {
		vi.useFakeTimers();
		const { team, host } = setup();
		team.claim("小张", "src");
		team.propose("小张", "decision", "Ship?");
		team.stalled("小张");
		team.sleep("小周", 10);
		expect(team.dismiss("小张")).toBe(true);
		expect(team.snapshot().proposal).toBeUndefined();
		expect(team.snapshot().claims).toEqual([]);
		expect(team.snapshot().members[0]).toMatchObject({ state: "killed", stalled: false });
		expect(team.dismiss("小周")).toBe(true);
		expect(vi.getTimerCount()).toBe(0);
		expect(host.stop.mock.calls).toEqual([["小张"], ["小周"]]);
		host.deliver.mockClear();
		team.human("@all 接手");
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["小王"]);
	});

	it("enforces atomic CAS claims and releases them on retire", () => {
		const { team } = setup();
		expect(team.claim("小张", "src/auth.ts", "login fix")).toMatchObject({
			key: "src/auth.ts",
			owner: "小张",
			note: "login fix",
		});
		expect(() => team.claim("小王", "src/auth.ts")).toThrow(/already claimed by @小张/);
		expect(() => team.release("小王", "src/auth.ts")).toThrow(/belongs to @小张/);
		expect(team.snapshot().claims).toHaveLength(1);
		team.retire("小张");
		expect(team.snapshot().claims).toHaveLength(0);
		expect(team.claim("小王", "src/auth.ts").owner).toBe("小王");
		team.release("小王", "src/auth.ts");
		expect(team.snapshot().claims).toHaveLength(0);
	});

	it("supports targeted human wakeups and records mention targets", () => {
		const { team, host } = setup();
		host.deliver.mockClear();
		team.human("@小王 请复核边界条件", { targeted: true });
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["小王"]);
		expect(team.snapshot(2).entries[0].mentions).toEqual(["小王"]);
		host.deliver.mockClear();
		expect(() => team.human("没有点名", { targeted: true })).toThrow(/recipient/);
		expect(() => team.human("@不存在 私信")).toThrow(/recipient/);
		expect(host.deliver).not.toHaveBeenCalled();
		team.human("没有点名则只留在白板");
		expect(host.deliver).not.toHaveBeenCalled();
		team.human("@all 全员通知");
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["小张", "小王", "小周"]);
	});

	it("shares public and @all history with newcomers but only notifies current peers for @all", () => {
		const { team, host } = setup();
		host.deliver.mockClear();
		const note = team.post("小王", "公开进度");
		expect(host.deliver).not.toHaveBeenCalled();
		team.sleep("小周", 60);
		const all = team.post("小王", "@all 公开正文", "urgent", "交接提醒");
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["小张", "小周"]);
		for (const [, notice, , priority] of host.deliver.mock.calls) {
			expect(notice).toContain("交接提醒");
			expect(notice).not.toContain("公开正文");
			expect(priority).toBe("urgent");
		}
		const dm = team.post("小王", "/dm @小张 私密正文");
		const newcomer = team.spawn("小周");
		for (const name of [...team.founders, newcomer]) {
			expect(team.open(name, note).text).toBe("公开进度");
			expect(team.open(name, all).text).toBe("@all 公开正文");
			const page = team.read(name);
			expect(page.entries.map((e) => e.seq)).toContain(all);
			expect(page.entries.map((e) => e.seq)).not.toContain(dm);
			expect(team.needsNotice(name, team.snapshot(all - 1).entries[0])).toBe(false);
			if (name === "小张" || name === "小王") expect(team.open(name, dm).text).toContain("私密正文");
			else expect(() => team.open(name, dm)).toThrow(/inbox/);
		}
		expect(team.inbox("小张").unopened).toBe(0);
		expect(team.inbox(newcomer).unopened).toBe(0);
		team.shutdown();
	});

	it("keeps mentions public for peers and late joiners, using the same ID for the recipient's reminder", () => {
		const { team, host } = setup();
		host.deliver.mockClear();
		team.sleep("小王", 300);
		team.sleep("小周", 300);
		team.human("公开留言");
		expect(host.deliver).not.toHaveBeenCalled();
		expect(
			team
				.snapshot()
				.members.slice(1)
				.map((m) => m.state),
		).toEqual(["sleeping", "sleeping"]);
		const id = team.post("小张", "@小王 【人物线】第十二章已揭晓身份");
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["小王"]);
		expect(host.deliver.mock.calls[0][1]).not.toContain("揭晓");
		expect(team.inbox("小王")).toMatchObject({
			unopened: 1,
			messages: [{ kind: "mention", seq: id, summary: "人物线" }],
		});
		expect(team.inbox("小周").unopened).toBe(0);
		expect(team.index(2).entries.map((e) => e.seq)).toEqual([3, id]);
		expect(team.open("小周", id).text).toContain("揭晓");
		expect(team.read(team.spawn("小张"), 0, "揭晓").entries[0].seq).toBe(id);
		expect(team.inbox("小王").unopened).toBe(1);
		expect(team.read("小王").entries.at(-2)?.seq).toBe(id);
		expect(team.inbox("小王").unopened).toBe(0);
		expect(team.needsNotice("小王", team.snapshot(id - 1).entries[0])).toBe(false);
		team.shutdown();
	});

	it("does not wake or reset a waiting team for unaddressed notes", () => {
		const { team, host } = setup();
		team.ask("小张", "Ready?");
		for (const name of team.founders) team.settled(name);
		host.deliver.mockClear();
		team.human("留给下次");
		expect(team.snapshot().status).toBe("waiting");
		expect(host.deliver).not.toHaveBeenCalled();
		team.human("@小王 查一下");
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["小王"]);
		expect(team.read("小周").entries.at(-1)?.text).toContain("查一下");
		expect(() => team.human("/dm 没有名字")).toThrow(/recipient/);
		expect(() => team.human("/dm @all 禁止公开")).toThrow(/recipient/);
		expect(() => team.post("小王", "/dm @all 禁止公开")).toThrow(/recipient/);
	});

	it("accepts human announcements but rejects ambiguous broadcasts before publishing", () => {
		const { team, host } = setup();
		host.deliver.mockClear();
		expect(() => team.human("@all @小王 私事")).toThrow(/混用/);
		expect(() => team.post("小周", "@小王、@ALL 私事")).toThrow(/混用/);
		expect(() => team.human("@all 私事", { targeted: true })).toThrow(/recipient/);
		expect(() => team.post("小周", "@allison 私事")).toThrow(/recipient/);
		expect(() => team.post("小周", "@all-hands 私事")).toThrow(/recipient/);
		expect(host.deliver).not.toHaveBeenCalled();
		expect(team.snapshot().latest).toBe(2);
		team.human("! @all 【全员停笔】详细要求");
		expect(host.deliver).toHaveBeenCalledTimes(3);
		expect(host.deliver.mock.calls[0][1]).toContain("全员停笔");
		expect(host.deliver.mock.calls[0][1]).not.toContain("详细要求");
		expect(team.snapshot(2).entries[0].kind).toBe("announcement");
	});

	it("separates notification, public cursor, private access and open events", () => {
		const { team, host } = setup();
		host.deliver.mockClear();
		const id = team.post("小张", "/dm @小王 @小周 保密正文", "urgent", "检查交接");
		expect(host.deliver.mock.calls.map(([n]) => n)).toEqual(["小王", "小周"]);
		expect(host.deliver.mock.calls[0][1]).toContain("检查交接");
		expect(JSON.stringify([host.deliver.mock.calls, host.record.mock.calls, team.snapshot(0)])).not.toContain(
			"保密正文",
		);
		expect(team.read("小王").offset).toBe(id);
		expect(team.inbox("小王")).toMatchObject({ unopened: 1, messages: [{ seq: id, priority: "urgent" }] });
		const child = team.spawn("小周");
		expect(team.read(child, 0, "保密")).toMatchObject({ entries: [] });
		expect(() => team.open(child, id)).toThrow(/inbox/);
		expect(() => team.open("小王", id, 999)).toThrow(/position/);
		expect(team.inbox("小王").unopened).toBe(1);
		expect(team.open("小王", id).text).toContain("保密正文");
		expect(team.open("小王", id).text).toContain("保密正文");
		expect(team.inbox("小王").unopened).toBe(0);
		expect(team.inbox("小周").unopened).toBe(1);
		expect(host.trace.mock.calls.filter(([e]) => e.event === "opened")).toHaveLength(1);
		expect(JSON.stringify(host.trace.mock.calls)).not.toContain("保密正文");
		team.human("! /dm @小王 【停笔】不要继续写");
		expect(host.deliver.mock.calls.at(-1)?.[1]).toContain("紧急");
		expect(host.deliver.mock.calls.at(-1)?.[1]).not.toContain("不要继续写");
		expect(team.inbox("小王").messages[0].summary).toBe("停笔");
	});

	it("does not wake the rest of a waiting team after a private follow-up", () => {
		const { team, host } = setup();
		team.ask("小周", "Confirm?");
		for (const name of team.founders) team.settled(name);
		expect(team.snapshot().status).toBe("waiting");
		host.deliver.mockClear();
		team.human("/dm @小王 【文档】仅检查一处");
		team.claim("小王", "doc");
		team.release("小王", "doc");
		team.settled("小王");
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["小王"]);
		expect(team.snapshot().status).toBe("waiting");
		team.human("@all Continue together");
		expect(host.deliver).toHaveBeenCalledTimes(4);
	});

	it("shows new peers recent public instructions and locks but not private messages", () => {
		const { team, host } = setup();
		team.human("Correct the task");
		team.human("/dm @小周 【内部】私信正文");
		team.claim("小张", "docs");
		team.spawn("小王");
		const prompt = host.deliver.mock.calls.at(-1)?.[1];
		expect(prompt).toContain("3。当前认领");
		expect(prompt).toContain("docs");
		expect(prompt).not.toContain("私信正文");
		expect(team.open("小李", 3).text).toBe("Correct the task");
		expect(() => team.open("小李", 4)).toThrow(/inbox/);
	});

	it("pages actual UTF-8 and escaped JSON without dropping partial entries", () => {
		const { team } = setup();
		team.read("小周");
		const posts = [
			"中".repeat(16000),
			'\\"\n'.repeat(5000),
			"\u0001".repeat(16000),
			...Array.from({ length: 52 }, () => "测".repeat(540)),
		];
		for (const text of posts) team.post("小王", text);
		const received = new Map<number, string>();
		for (let i = 0; i < 20; i++) {
			const page = team.read("小周");
			expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(46 * 1024);
			for (const entry of page.entries) received.set(entry.seq, (received.get(entry.seq) ?? "") + entry.text);
			if (i === 0) expect(page.offset).toBe(2);
			if (page.offset === page.latest) break;
		}
		expect([...received.values()]).toEqual(posts.map((t) => t.trim()));
		const body = `@小周 ${"章".repeat(15995)}`;
		const id = team.post("小张", body);
		const part = team.open("小周", id);
		expect(part.nextStart).toBeDefined();
		expect(part.text + team.open("小周", id, part.nextStart).text).toBe(body);
	});

	it("locks path components, not string prefixes, and avoids duplicate claims", () => {
		const { team } = setup();
		const lock = team.claim("小张", "./src//lib/");
		expect(team.claim("小张", "src/lib")).toBe(lock);
		expect(team.snapshot().latest).toBe(3);
		expect(() => team.claim("小王", "src/lib/file.ts")).toThrow(/小张/);
		expect(() => team.claim("小王", "src")).toThrow(/小张/);
		expect(team.claim("小王", "src/library").owner).toBe("小王");
		team.release("小张", "src/lib/");
		expect(team.claim("小周", "src/lib/file.ts").owner).toBe("小周");
	});

	it("does not pause by default when turns exceed 40", () => {
		const { team } = setup();
		for (let i = 0; i < 50; i++) {
			expect(team.recordTurn("小张", { inputTokens: 10, outputTokens: 5 })).toBe(false);
		}
		expect(team.snapshot().status).toBe("active");
		expect(team.snapshot().usage).toMatchObject({ roundTurns: 50, maxTurnsPerRound: 0 });
	});

	it("tracks usage, pauses on per-round turn budget, and recovers idle checks after peer progress", () => {
		const host = {
			create: vi.fn(),
			deliver: vi.fn(),
			pause: vi.fn(),
			stop: vi.fn(),
			record: vi.fn(),
			ended: vi.fn(),
		};
		const team = new Team("Budget test", host, { maxTurnsPerRound: 3 });
		team.start();
		team.reportError("小张", "rate limit");
		team.settled("小张", true);
		team.post("小王", "Working on task");
		team.settled("小王");
		team.settled("小周");
		expect(team.snapshot(0).entries.filter((e) => e.kind === "system")).toHaveLength(1);

		expect(team.recordTurn("小王", { inputTokens: 100, outputTokens: 50, cost: 0.01 })).toBe(false);
		expect(team.recordTurn("小周", { inputTokens: 200, outputTokens: 80, cost: 0.02 })).toBe(false);
		expect(team.recordTurn("小王", { inputTokens: 150, outputTokens: 40, cost: 0.01 })).toBe(true);
		expect(team.snapshot().status).toBe("waiting");
		expect(team.snapshot().usage).toMatchObject({
			turns: 3,
			roundTurns: 3,
			maxTurnsPerRound: 3,
			inputTokens: 450,
			outputTokens: 170,
		});
		team.human("@all Continue");
		expect(team.snapshot().status).toBe("active");
		expect(team.snapshot().usage.roundTurns).toBe(0);
	});
});

describe("Team ballot lifecycle", () => {
	it("cancels stale ballots on joins, departures and human messages, even with a majority", () => {
		vi.useFakeTimers();
		const { team } = setup();
		team.propose("小张", "complete", "Done?");
		team.vote("小王", 3, 1, true, "Checked");
		team.spawn("小王");
		expect(() => team.vote("小张", 3, 1, true, "Yes")).toThrow();
		team.propose("小张", "complete", "Done?");
		team.vote("小王", 7, 1, true, "Checked");
		team.vote("小张", 7, 1, true, "Verified");
		team.retire("小周");
		expect(team.snapshot(0).proposal).toBeUndefined();
		team.propose("小王", "decision", "Change the API?");
		team.human("Keep the API.");
		expect(vi.getTimerCount()).toBe(0);
		expect(team.active).toBe(true);
	});

	it("keeps unblocked work running but prevents completion while waiting for an answer", () => {
		const { team, host } = setup();
		team.propose("小王", "complete", "Finished?");
		team.ask("小张", "May we stop the server?");
		team.settled("小张");
		expect(team.snapshot().proposal).toBeUndefined();
		expect(team.snapshot().status).toBe("active");
		team.post("小周", "Finished offline checks");
		expect(() => team.propose("小王", "complete", "Offline checks done")).toThrow(/彭总/);
		team.settled("小王");
		team.settled("小周");
		expect(team.snapshot().status).toBe("waiting");
		expect(host.deliver).toHaveBeenCalledTimes(6);
		team.human("@all No. Use a local server.");
		expect(team.snapshot().status).toBe("active");
		team.propose("小王", "complete", "Now verified");
		team.shutdown();
	});

	it("wakes everyone for a decision and pauses after a completion majority", () => {
		vi.useFakeTimers();
		const { team, host } = setup();
		team.sleep("小周", 1000);
		host.deliver.mockClear();
		team.propose("小王", "decision", "Break API?");
		expect(host.deliver).toHaveBeenCalledTimes(3);
		team.vote("小张", 3, 1, true, "Good");
		team.vote("小王", 3, 1, true, "Good");
		vi.advanceTimersByTime(defaultBallotTimeoutMs);
		expect(team.snapshot(0).proposal).toBeUndefined();
		expect(team.active).toBe(true);
		team.propose("小周", "complete", "Ready");
		for (const round of [1, 2]) {
			team.vote("小王", 7, round, true, "Verified");
			team.vote("小周", 7, round, true, "Verified");
			team.vote("小张", 7, round, false, "Concern");
		}
		expect(team.snapshot(0).status).toBe("completed");
		expect(host.stop).not.toHaveBeenCalled();
		expect(host.pause).toHaveBeenCalledTimes(3);
		expect(vi.getTimerCount()).toBe(0);
		expect(team.snapshot().members.every((m) => m.state === "idle")).toBe(true);
		host.deliver.mockClear();
		team.human("Leave a note for tomorrow.");
		expect(team.snapshot().status).toBe("completed");
		expect(host.deliver).not.toHaveBeenCalled();
		team.human("@all Another task");
		expect(team.snapshot().status).toBe("active");
		expect(host.create).toHaveBeenCalledTimes(3);
		expect(host.deliver).toHaveBeenCalledTimes(3);
		team.shutdown();
		expect(host.stop).toHaveBeenCalledTimes(3);
	});

	it("extends ballot deadline while a non-voted peer is running a tool before expiring", () => {
		vi.useFakeTimers();
		const { team } = setup();
		team.propose("小张", "complete", "Ready");
		team.vote("小张", 3, 1, true, "Checked");
		team.vote("小王", 3, 1, true, "Checked");
		team.activity("小周", "bash");
		vi.advanceTimersByTime(defaultBallotTimeoutMs);
		expect(team.snapshot().proposal).toMatchObject({ id: 3, extended: true });
		expect(team.snapshot().status).toBe("active");
		team.activity("小周", undefined);
		vi.advanceTimersByTime(defaultBallotTimeoutMs);
		expect(team.snapshot().proposal).toBeUndefined();
		expect(team.snapshot().status).toBe("completed");
		team.shutdown();
	});
});

it("only accepts human posts via the private loopback page and same-origin JSON", async () => {
	const { team } = setup();
	const server = await serveTeam(team);
	try {
		const origin = new URL(server.url).origin;
		expect((await fetch(server.url)).status).toBe(200);
		expect((await fetch(`${origin}/state`)).status).toBe(403);
		const post = (source: string, text: string) =>
			fetch(`${server.url}message`, {
				method: "POST",
				headers: { origin: source, "content-type": "application/json" },
				body: JSON.stringify({ text }),
			});
		expect((await post("https://example.org", "fail")).status).toBe(403);
		expect((await post(origin, "  ")).status).toBe(400);
		expect((await post(origin, "Hello")).status).toBe(204);
		expect(await (await fetch(`${server.url}state?after=2`)).json()).toMatchObject({
			entries: [{ author: "彭总", text: "Hello" }],
		});
		team.propose("小张", "complete", "Ready");
		for (const name of ["小张", "小王", "小周"]) team.vote(name, 4, 1, true, "Verified");
		expect(team.snapshot().status).toBe("completed");
		expect((await post(origin, "Continue")).status).toBe(204);
		expect(team.snapshot().status).toBe("completed");
		expect((await post(origin, "@all Continue")).status).toBe(204);
		expect(team.snapshot().status).toBe("active");
		team.shutdown();
		expect((await post(origin, "late")).status).toBe(409);
	} finally {
		server.close();
	}
});

it("accepts dismissal only from the dashboard and rejects stale requests and the last peer", async () => {
	const { team, host } = setup();
	const server = await serveTeam(team);
	try {
		const dismiss = (name: string, origin = new URL(server.url).origin, type = "application/json") =>
			fetch(`${server.url}dismiss`, {
				method: "POST",
				headers: { origin, "content-type": type },
				body: JSON.stringify({ name }),
			});
		expect((await dismiss("小王", "https://example.org")).status).toBe(403);
		expect((await dismiss("小王", undefined, "text/plain")).status).toBe(403);
		expect((await dismiss("")).status).toBe(400);
		expect((await dismiss("未知")).status).toBe(409);
		expect(host.stop).not.toHaveBeenCalled();
		expect((await dismiss("小王")).status).toBe(204);
		expect((await dismiss("小王")).status).toBe(409);
		expect((await dismiss("小周")).status).toBe(204);
		expect((await dismiss("小张")).status).toBe(409);
		expect(host.stop).toHaveBeenCalledTimes(2);
		team.shutdown();
		expect((await dismiss("小张")).status).toBe(409);
	} finally {
		server.close();
	}
});

it("supports SSE updates and same-origin POST stop on the dashboard server", async () => {
	const { team } = setup();
	const server = await serveTeam(team);
	try {
		const origin = new URL(server.url).origin;
		const sse = await fetch(`${server.url}events`);
		expect(sse.status).toBe(200);
		expect(sse.headers.get("content-type")).toContain("text/event-stream");
		const reader = sse.body!.getReader();
		const first = new TextDecoder().decode((await reader.read()).value);
		expect(first).toContain("event: update");
		await reader.cancel();

		const badStop = await fetch(`${server.url}stop`, {
			method: "POST",
			headers: { origin: "https://example.org", "content-type": "application/json" },
			body: "{}",
		});
		expect(badStop.status).toBe(403);
		const stop = await fetch(`${server.url}stop`, {
			method: "POST",
			headers: { origin, "content-type": "application/json" },
			body: "{}",
		});
		expect(stop.status).toBe(204);
		expect(team.snapshot().status).toBe("terminated");
	} finally {
		server.close();
	}
});
