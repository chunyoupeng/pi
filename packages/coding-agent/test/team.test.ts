import { afterEach, describe, expect, it, vi } from "vitest";
import { serveTeam } from "../src/core/team/server.ts";
import { Team } from "../src/core/team/team.ts";

function setup() {
	const host = { create: vi.fn(), deliver: vi.fn(), stop: vi.fn(), record: vi.fn(), ended: vi.fn() };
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
		expect(host.create.mock.calls).toEqual([["Atlas"], ["Nova"], ["Echo"]]);
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["Atlas", "Nova", "Echo"]);
		expect(team.read("Nova").offset).toBe(2);
		team.settled("Nova");
		host.deliver.mockClear();
		for (let i = 0; i < 202; i++) team.post("Atlas", `note ${i}`);
		expect(host.deliver).not.toHaveBeenCalled();
		team.post("Atlas", "验收：@nova 看这里 @Nova");
		expect(host.deliver).toHaveBeenCalledTimes(1);
		expect(host.deliver).toHaveBeenCalledWith("Nova", expect.stringContaining("#205"));
		expect(team.read("Nova", undefined, "验收", "Atlas")).toMatchObject({ offset: 2, entries: [{ seq: 205 }] });
		expect(team.read("Nova", 203).offset).toBe(2);
		expect(team.read("Nova").entries[0].seq).toBe(3);
		expect(team.read("Atlas").entries[0].seq).toBe(1);
		expect(team.snapshot(0).entries).toHaveLength(200);
		expect(team.snapshot(200).entries).toHaveLength(5);
	});

	it("wakes sleepers on time or human broadcast and issues only one all-idle check per burst", () => {
		vi.useFakeTimers();
		const { team, host } = setup();
		team.settled("Echo");
		team.sleep("Nova", 5);
		team.settled("Nova");
		team.settled("Atlas");
		expect(team.snapshot(0).members[1].state).toBe("sleeping");
		vi.advanceTimersByTime(5000);
		expect(host.deliver).toHaveBeenLastCalledWith("Nova", expect.stringContaining("elapsed"));
		team.settled("Nova");
		team.settled("Atlas");
		team.settled("Nova");
		team.settled("Echo");
		expect(team.snapshot(0).entries.filter((e) => e.kind === "system")).toHaveLength(1);
		team.sleep("Nova", 10);
		host.deliver.mockClear();
		team.human("@Atlas new requirement");
		vi.advanceTimersByTime(11000);
		expect(host.deliver.mock.calls.map(([name]) => name)).toEqual(["Atlas", "Nova", "Echo"]);
		team.shutdown();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("caps descendants independently of founding peers and lets any founder leave", () => {
		const { team, host } = setup();
		for (let i = 0; i < 3; i++) team.spawn("Atlas");
		team.retire("Echo");
		expect(() => team.spawn("Atlas")).toThrow(/limit/);
		team.retire("Atlas");
		expect(() => team.post("Atlas", "ghost")).toThrow();
		for (let i = 0; i < 3; i++) team.spawn("Nova");
		team.spawn("Luna");
		expect(() => team.spawn("Sage")).toThrow(/limit/);
		for (const member of team.snapshot(0).members) if (member.state !== "killed") team.retire(member.name);
		expect(team.snapshot(0).status).toBe("extinct");
		expect(host.ended).toHaveBeenCalledTimes(1);
	});
});

describe("Team ballot lifecycle", () => {
	it("cancels stale ballots on joins, departures and human messages, even with a majority", () => {
		vi.useFakeTimers();
		const { team } = setup();
		team.propose("Atlas", "complete", "Done?");
		team.vote("Nova", 3, 1, true, "Checked");
		team.spawn("Nova");
		expect(() => team.vote("Atlas", 3, 1, true, "Yes")).toThrow();
		team.propose("Atlas", "complete", "Done?");
		team.vote("Nova", 7, 1, true, "Checked");
		team.vote("Atlas", 7, 1, true, "Verified");
		team.retire("Echo");
		expect(team.snapshot(0).proposal).toBeUndefined();
		team.propose("Nova", "decision", "Change the API?");
		team.human("Keep the API.");
		expect(vi.getTimerCount()).toBe(0);
		expect(team.active).toBe(true);
	});

	it("wakes everyone for a decision and ends only after a completion majority", () => {
		vi.useFakeTimers();
		const { team, host } = setup();
		team.sleep("Echo", 1000);
		host.deliver.mockClear();
		team.propose("Nova", "decision", "Break API?");
		expect(host.deliver).toHaveBeenCalledTimes(3);
		team.vote("Atlas", 3, 1, true, "Good");
		team.vote("Nova", 3, 1, true, "Good");
		vi.advanceTimersByTime(120000);
		expect(team.snapshot(0).proposal).toBeUndefined();
		expect(team.active).toBe(true);
		team.propose("Echo", "complete", "Ready");
		for (const round of [1, 2]) {
			team.vote("Nova", 7, round, true, "Verified");
			team.vote("Echo", 7, round, true, "Verified");
			team.vote("Atlas", 7, round, false, "Concern");
		}
		expect(team.snapshot(0).status).toBe("completed");
		expect(host.stop).toHaveBeenCalledTimes(3);
		expect(vi.getTimerCount()).toBe(0);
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
			entries: [{ author: "Human", text: "Hello" }],
		});
		team.shutdown();
		expect((await post(origin, "late")).status).toBe(409);
	} finally {
		server.close();
	}
});
