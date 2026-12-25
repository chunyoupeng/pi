import { afterEach, describe, expect, it, vi } from "vitest";
import { serveTeam } from "../src/core/team/server.ts";
import { defaultBallotTimeoutMs, maxChildrenPerMember, maxLivingMembers, Team } from "../src/core/team/team.ts";

function setup() {
	const host = { create: vi.fn(), deliver: vi.fn(), pause: vi.fn(), stop: vi.fn(), record: vi.fn(), ended: vi.fn() };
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
		expect(host.deliver).toHaveBeenCalledWith("小王", expect.stringContaining("#205"));
		expect(team.read("小王", undefined, "验收", "小张")).toMatchObject({ offset: 2, entries: [{ seq: 205 }] });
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
		expect(host.deliver).toHaveBeenLastCalledWith("小王", expect.stringContaining("elapsed"));
		team.settled("小王");
		team.settled("小张");
		team.settled("小王");
		team.settled("小周");
		expect(team.snapshot(0).entries.filter((e) => e.kind === "system")).toHaveLength(1);
		expect(team.snapshot(0).entries.find((e) => e.kind === "system")?.text).not.toContain("@everyone");
		team.sleep("小王", 10);
		host.deliver.mockClear();
		team.human("@小张 new requirement");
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
		team.human("Continue");
		expect(host.deliver).toHaveBeenCalledTimes(1);
		expect(team.snapshot().status).toBe("active");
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
		team.human("没有点名则默认广播", { targeted: true });
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["小张", "小王", "小周"]);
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
		team.human("Continue");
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
		team.human("No. Use a local server.");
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
		team.human("Another task");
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
		expect(team.snapshot().status).toBe("active");
		team.shutdown();
		expect((await post(origin, "late")).status).toBe(409);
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
