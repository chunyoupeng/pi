export type Resolution = {
	kind: "pending" | "round" | "approved" | "rejected" | "cancelled";
	text: string;
	complete: boolean;
};

export interface Proposal {
	id: number;
	text: string;
	kind: "decision" | "complete";
	round: number;
}

interface ActiveProposal extends Proposal {
	voters: Set<string>;
	ballots: Map<string, { approve: boolean; reason: string }>;
}

/** Living Majority: the caller supplies the living roster and cancels on any membership change or human intervention. */
export class Consensus {
	private active?: ActiveProposal;
	private lastId = 0;

	/** Participation is public, but ballots stay sealed until the round closes. */
	get proposal(): (Proposal & { voted: string[]; total: number }) | undefined {
		if (!this.active) return undefined;
		const { id, text, kind, round, voters, ballots } = this.active;
		return { id, text, kind, round, voted: [...ballots.keys()], total: voters.size };
	}

	propose(id: number, author: string, kind: Proposal["kind"], text: string, voters: string[]): Resolution {
		if (this.active) throw new Error(`Proposal #${this.active.id} is already open.`);
		if (!Number.isSafeInteger(id) || id <= this.lastId) throw new Error("Expected a new proposal ID.");
		text = text.trim();
		if (!text) throw new Error("Proposal text is required.");
		const electorate = new Set(voters);
		if (electorate.size !== voters.length || voters.some((name) => !name || name !== name.trim())) {
			throw new Error("Voters must have unique, nonempty names.");
		}
		if (!electorate.has(author)) throw new Error("Only a voter can propose.");
		if (kind === "complete" && electorate.size < 2) {
			throw new Error("Completion requires an independent peer. Invite one with spawn before proposing.");
		}

		this.lastId = id;
		this.active = { id, kind, text, round: 1, voters: electorate, ballots: new Map() };
		return {
			kind: "pending",
			text: `Proposal #${id} (${kind}) by ${author}, round 1. Everyone, including the proposer, should vote. Approval requires a majority of all members.\n${text}`,
			complete: false,
		};
	}

	vote(id: number, round: number, author: string, approve: boolean, reason: string): Resolution {
		const proposal = this.requireActive();
		if (id !== proposal.id || round !== proposal.round) {
			throw new Error(`Stale vote. Expected proposal #${proposal.id}, round ${proposal.round}.`);
		}
		const { voters, ballots } = proposal;
		if (!voters.has(author)) throw new Error(`${author} is not a voter.`);
		if (ballots.has(author)) throw new Error(`${author} already voted in this round.`);
		reason = reason.trim();
		if (!reason) throw new Error("A vote reason is required.");

		ballots.set(author, { approve, reason });
		if (ballots.size === voters.size) return this.closeRound(proposal);
		return {
			kind: "pending",
			text: `Proposal #${id}, round ${round}: ${author} voted (${ballots.size}/${voters.size}).`,
			complete: false,
		};
	}

	cancel(reason: string): Resolution {
		const { id } = this.requireActive();
		reason = reason.trim();
		if (!reason) throw new Error("A cancellation reason is required.");
		this.active = undefined;
		return { kind: "cancelled", text: `Proposal #${id} cancelled: ${reason}`, complete: false };
	}

	expire(): Resolution {
		return this.closeRound(this.requireActive());
	}

	private requireActive(): ActiveProposal {
		if (!this.active) throw new Error("No proposal is open.");
		return this.active;
	}

	private closeRound(proposal: ActiveProposal): Resolution {
		const { id, kind, round, voters, ballots } = proposal;
		let yes = 0;
		const results: string[] = [];
		for (const name of voters) {
			const ballot = ballots.get(name);
			if (ballot?.approve) yes++;
			results.push(
				ballot ? `${name}: ${ballot.approve ? "yes" : "no"} - ${ballot.reason}` : `${name}: did not vote`,
			);
		}
		const deadline = ballots.size < voters.size ? " expired" : "";
		const summary = `Proposal #${id} (${kind}), round ${round}${deadline}: ${yes}/${voters.size} in favor.\n${results.join("\n")}`;

		// Silence counts against a majority but only an explicit objection opens a second round.
		if (round === 1 && yes < ballots.size) {
			proposal.round = 2;
			ballots.clear();
			return {
				kind: "round",
				text: `${summary}\nReview the objections and vote again on proposal #${id} in round 2 (final).`,
				complete: false,
			};
		}

		this.active = undefined;
		const outcome = yes > voters.size / 2 ? "approved" : "rejected";
		return {
			kind: outcome,
			text: `${summary}\nProposal #${id} ${outcome}.`,
			complete: outcome === "approved" && kind === "complete",
		};
	}
}
