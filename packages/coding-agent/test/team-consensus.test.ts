import { describe, expect, it } from "vitest";
import { Consensus } from "../src/core/team/consensus.ts";

const roster = ["Atlas", "Nova", "Echo"];

describe("Living Majority", () => {
	it("cannot self-certify completion after all peers leave", () => {
		const consensus = new Consensus();
		expect(() => consensus.propose(1, "Atlas", "complete", "Ready", ["Atlas"])).toThrow(/independent peer/);
		expect(consensus.proposal).toBeUndefined();
		consensus.propose(2, "Atlas", "complete", "Ready", ["Atlas", "Nova"]);
		expect(consensus.vote(2, 1, "Atlas", true, "Verified").complete).toBe(false);
		expect(consensus.expire().complete).toBe(false);
	});

	it("reveals participation only, even when enough votes for approval have arrived", () => {
		const consensus = new Consensus();
		const names = [...roster];
		consensus.propose(4, "Atlas", "decision", "Use A", names);
		names.pop();
		consensus.vote(4, 1, "Nova", true, "Tested");
		const pending = consensus.vote(4, 1, "Atlas", true, "Faster");
		expect(pending).toEqual({ kind: "pending", text: "Proposal #4, round 1: Atlas voted (2/3).", complete: false });
		expect(consensus.proposal).toEqual({
			id: 4,
			author: "Atlas",
			kind: "decision",
			text: "Use A",
			round: 1,
			voted: ["Nova", "Atlas"],
			total: 3,
		});
		expect(consensus.pendingVoters).toEqual(["Echo"]);
		const result = consensus.vote(4, 1, "Echo", true, "Cheaper");
		expect(result).toMatchObject({ kind: "approved", complete: false });
		for (const reason of ["Tested", "Faster", "Cheaper"]) expect(result.text).toContain(reason);
		expect(consensus.proposal).toBeUndefined();
	});

	it("publishes dissent before one fresh vote, then accepts a strict majority despite an objection", () => {
		const consensus = new Consensus();
		consensus.propose(1, "Atlas", "complete", "Finish", roster);
		const hidden = consensus.vote(1, 1, "Nova", false, "Missing test");
		expect(hidden.text).not.toMatch(/no\b|Missing test/i);
		consensus.vote(1, 1, "Echo", true, "Checked");
		const review = consensus.vote(1, 1, "Atlas", true, "Ready");
		expect(review).toMatchObject({ kind: "round", complete: false });
		expect(review.text).toContain("Nova: no - Missing test");
		expect(consensus.proposal).toMatchObject({ id: 1, round: 2, voted: [], total: 3 });
		expect(() => consensus.vote(1, 1, "Nova", true, "Late")).toThrow(/stale/i);
		consensus.vote(1, 2, "Nova", true, "Covered");
		consensus.vote(1, 2, "Atlas", false, "Still unsure");
		const result = consensus.vote(1, 2, "Echo", true, "Verified");
		expect(result).toMatchObject({ kind: "approved", complete: true });
		expect(result.text).toContain("Still unsure");
		expect(result.text).not.toContain("Missing test");
		expect(consensus.proposal).toBeUndefined();
	});

	it("opens a final round on expiry with dissent and rejects a final tie", () => {
		const consensus = new Consensus();
		consensus.propose(1, "Atlas", "complete", "Finish", ["Atlas", "Nova"]);
		consensus.vote(1, 1, "Nova", false, "Not ready");
		const review = consensus.expire();
		expect(review.kind).toBe("round");
		expect(review.text).toContain("Not ready");
		expect(review.text).toContain("Atlas: did not vote");
		consensus.vote(1, 2, "Atlas", true, "Fixed");
		expect(consensus.vote(1, 2, "Nova", false, "Broken")).toMatchObject({ kind: "rejected", complete: false });
		expect(consensus.proposal).toBeUndefined();
	});

	it.each([0, 1, 2, 3])("counts %i approvals against the entire electorate at expiry", (count) => {
		const consensus = new Consensus();
		consensus.propose(1, "Atlas", "complete", "Finish", [...roster, "Sky"]);
		for (const name of roster.slice(0, count)) consensus.vote(1, 1, name, true, "Ready");
		const result = consensus.expire();
		expect(result).toMatchObject({ kind: count > 2 ? "approved" : "rejected", complete: count > 2 });
		expect(result.text).toContain("Sky: did not vote");
		expect(consensus.proposal).toBeUndefined();
	});

	it("cancels without revealing ballots and refuses stale votes against a new electorate", () => {
		const consensus = new Consensus();
		consensus.propose(1, "Atlas", "complete", "Finish", roster);
		consensus.vote(1, 1, "Atlas", false, "Private");
		const result = consensus.cancel("Roster changed");
		expect(result).toMatchObject({ kind: "cancelled", complete: false });
		expect(result.text).toContain("Roster changed");
		expect(result.text).not.toContain("Private");
		expect(consensus.proposal).toBeUndefined();
		expect(() => consensus.expire()).toThrow();
		expect(() => consensus.cancel("Human intervened")).toThrow();
		expect(() => consensus.vote(1, 1, "Nova", true, "Late")).toThrow();
		expect(() => consensus.propose(1, "Atlas", "decision", "Again", roster)).toThrow();
		consensus.propose(2, "Nova", "decision", "Continue", ["Nova"]);
		expect(() => consensus.vote(1, 1, "Nova", true, "Late")).toThrow(/stale/i);
		expect(consensus.proposal?.voted).toEqual([]);
	});

	it("rejects invalid operations without losing or overwriting votes", () => {
		const consensus = new Consensus();
		expect(() => consensus.propose(1, "Atlas", "decision", "  ", roster)).toThrow();
		expect(() => consensus.propose(1, "Human", "decision", "Start", roster)).toThrow();
		expect(() => consensus.propose(1, "Atlas", "decision", "Start", [])).toThrow();
		expect(() => consensus.propose(1, "Atlas", "decision", "Start", [...roster, "Nova"])).toThrow();
		consensus.propose(1, "Atlas", "decision", "Start", roster);
		consensus.vote(1, 1, "Nova", true, "Original");
		expect(() => consensus.propose(2, "Atlas", "decision", "Override", roster)).toThrow();
		expect(() => consensus.vote(1, 1, "Nova", false, "Changed")).toThrow(/already voted/);
		expect(() => consensus.vote(1, 1, "Human", false, "Override")).toThrow();
		expect(() => consensus.vote(1, 1, "Atlas", false, " ")).toThrow();
		expect(consensus.proposal?.voted).toEqual(["Nova"]);
		expect(consensus.expire().text).toContain("Original");
	});

	it("blocks completion on an evidence-backed veto in round 2 while keeping decisions majority-based", () => {
		const consensus = new Consensus();
		consensus.propose(1, "Atlas", "complete", "Ship release", roster);
		consensus.vote(1, 1, "Atlas", true, "Looks good", "tsc clean");
		consensus.vote(1, 1, "Echo", true, "Verified", "build ok");
		const round2 = consensus.vote(1, 1, "Nova", false, "Tests fail", "vitest: 2 failed");
		expect(round2.kind).toBe("round");
		expect(round2.text).toContain("[evidence: vitest: 2 failed]");

		consensus.vote(1, 2, "Atlas", true, "Still looks fine", "tsc clean");
		consensus.vote(1, 2, "Echo", true, "Ship it", "build ok");
		const blocked = consensus.vote(1, 2, "Nova", false, "Still failing", "vitest: 2 failed");
		expect(blocked).toMatchObject({ kind: "rejected", complete: false });
		expect(blocked.text).toContain("Blocked by evidence-backed veto from Nova");

		consensus.propose(2, "Atlas", "decision", "Use SQLite", roster);
		consensus.vote(2, 1, "Atlas", true, "Simple");
		consensus.vote(2, 1, "Echo", true, "Fast");
		consensus.vote(2, 1, "Nova", false, "Prefer Postgres", "bench: 2x writes");
		consensus.vote(2, 2, "Atlas", true, "Enough for local");
		consensus.vote(2, 2, "Echo", true, "Agreed");
		const approved = consensus.vote(2, 2, "Nova", false, "Prefer Postgres", "bench: 2x writes");
		expect(approved).toMatchObject({ kind: "approved", complete: false });
	});
});
