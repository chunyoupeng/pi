export type Resolution = {
	kind: "pending" | "round" | "approved" | "rejected" | "cancelled";
	text: string;
	complete: boolean;
};

export interface Proposal {
	id: number;
	author: string;
	text: string;
	kind: "decision" | "complete";
	round: number;
}

interface Ballot {
	approve: boolean;
	reason: string;
	evidence?: string;
}

interface ActiveProposal extends Proposal {
	voters: Set<string>;
	ballots: Map<string, Ballot>;
}

/** Living Majority: the caller supplies the living roster and cancels on any membership change or human intervention. */
export class Consensus {
	private active?: ActiveProposal;
	private lastId = 0;

	/** Participation is public, but ballots stay sealed until the round closes. */
	get proposal(): (Proposal & { voted: string[]; total: number }) | undefined {
		if (!this.active) return undefined;
		const { id, author, text, kind, round, voters, ballots } = this.active;
		return { id, author, text, kind, round, voted: [...ballots.keys()], total: voters.size };
	}

	/** Living voters who have not yet submitted a ballot in the current round. */
	get pendingVoters(): string[] {
		if (!this.active) return [];
		const { voters, ballots } = this.active;
		return [...voters].filter((name) => !ballots.has(name));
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
		this.active = { id, author, kind, text, round: 1, voters: electorate, ballots: new Map() };
		const rule =
			kind === "complete"
				? "Approval requires a majority of all members, independent verification, and zero unresolved evidence-backed vetoes."
				: "Approval requires a majority of all members.";
		return {
			kind: "pending",
			text: `Proposal #${id} (${kind}) by ${author}, round 1. Everyone, including the proposer, should vote. ${rule}\n${text}`,
			complete: false,
		};
	}

	vote(id: number, round: number, author: string, approve: boolean, reason: string, evidence?: string): Resolution {
		const proposal = this.requireActive();
		if (id !== proposal.id || round !== proposal.round) {
			throw new Error(`Stale vote. Expected proposal #${proposal.id}, round ${proposal.round}.`);
		}
		const { voters, ballots } = proposal;
		if (!voters.has(author)) throw new Error(`${author} is not a voter.`);
		if (ballots.has(author)) throw new Error(`${author} already voted in this round.`);
		reason = reason.trim();
		if (!reason) throw new Error("A vote reason is required.");
		const trimmedEvidence = evidence?.trim() || undefined;

		ballots.set(author, { approve, reason, evidence: trimmedEvidence });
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
		const { id, author, kind, round, voters, ballots } = proposal;
		let yes = 0;
		let independentYes = 0;
		const blockingVetoes: string[] = [];
		const results: string[] = [];
		for (const name of voters) {
			const ballot = ballots.get(name);
			if (ballot?.approve) {
				yes++;
				if (name !== author) independentYes++;
			} else if (ballot && !ballot.approve && ballot.evidence) {
				blockingVetoes.push(name);
			}
			if (!ballot) {
				results.push(`${name}: did not vote`);
			} else {
				const proof = ballot.evidence ? ` [evidence: ${ballot.evidence}]` : "";
				results.push(`${name}: ${ballot.approve ? "yes" : "no"} - ${ballot.reason}${proof}`);
			}
		}
		const deadline = ballots.size < voters.size ? " expired" : "";
		const summary = `Proposal #${id} (${kind}), round ${round}${deadline}: ${yes}/${voters.size} in favor.\n${results.join("\n")}`;

		// Silence counts against a majority, and any explicit objection opens one final review round.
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
		const vetoed = kind === "complete" && blockingVetoes.length > 0;
		const hasMajority = yes > voters.size / 2 && (kind !== "complete" || independentYes > 0);
		const outcome = !vetoed && hasMajority ? "approved" : "rejected";
		const vetoNote = vetoed
			? ` Blocked by evidence-backed veto from ${blockingVetoes.join(", ")}. Fix the defect and re-propose.`
			: "";
		return {
			kind: outcome,
			text: `${summary}\nProposal #${id} ${outcome}.${vetoNote}`,
			complete: outcome === "approved" && kind === "complete",
		};
	}
}
