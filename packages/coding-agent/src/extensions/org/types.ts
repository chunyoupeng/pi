import type { BoardEntry, Team } from "../../core/team/team.ts";
import type { OrgWorkerSnapshot } from "./delegation.ts";

export interface OrgTeamSnapshot {
	id: string;
	name: string;
	url: string;
	team: ReturnType<Team["snapshot"]>;
	swarms: OrgWorkerSnapshot[];
	questions: BoardEntry[];
}

export interface OrgSnapshot {
	teams: OrgTeamSnapshot[];
}
