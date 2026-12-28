import { serveDashboard } from "../../core/dashboard-server.ts";
import { orgPage } from "./page.ts";
import { addressedMessage } from "./run.ts";
import type { OrgSnapshot } from "./types.ts";

/** Only the organization's public view and public messages cross this boundary. */
export function serveOrg(source: { snapshot(): OrgSnapshot; send(id: string, text: string): void }) {
	return serveDashboard({
		page: orgPage(),
		snapshot: () => source.snapshot(),
		actions: {
			message(data) {
				if (!("id" in data) || typeof data.id !== "string" || !data.id.trim()) return 400;
				if (!("text" in data) || typeof data.text !== "string") return 400;
				source.send(data.id, addressedMessage(data.text));
				return 204;
			},
		},
	});
}
