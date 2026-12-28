import { serveDashboard } from "../dashboard-server.ts";
import { teamPage } from "./page.ts";
import type { Team } from "./team.ts";

/** One unguessable, loopback-only URL per team. Never expose the private session transcripts. */
export function serveTeam(team: Team) {
	return serveDashboard({
		page: teamPage(),
		snapshot: (after) => team.snapshot(after),
		latest: () => team.snapshot().latest,
		actions: {
			message(data) {
				if (!team.active) return 409;
				if (!("text" in data) || typeof data.text !== "string") return 400;
				const targeted = "targeted" in data && data.targeted === true;
				team.human(data.text, { targeted, urgent: "urgent" in data && data.urgent === true });
				return 204;
			},
			dismiss(data) {
				if (!team.active) return 409;
				if (!("name" in data) || typeof data.name !== "string" || !data.name) return 400;
				return team.dismiss(data.name) ? 204 : 409;
			},
			stop() {
				if (!team.active) return 409;
				team.shutdown();
				return 204;
			},
		},
	});
}
