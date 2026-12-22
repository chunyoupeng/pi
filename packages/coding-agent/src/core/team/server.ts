import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { teamPage } from "./page.ts";
import type { Team } from "./team.ts";

/** One unguessable, loopback-only URL per team. Never expose the private session transcripts. */
export async function serveTeam(team: Team) {
	const prefix = `/${randomBytes(24).toString("hex")}/`;
	const page = teamPage();
	let host: string;
	const server = createServer((req, res) => {
		res.setHeader("Cache-Control", "no-store");
		res.setHeader("Referrer-Policy", "no-referrer");
		res.setHeader("X-Content-Type-Options", "nosniff");
		res.setHeader(
			"Content-Security-Policy",
			"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
		);
		const [path, query] = (req.url ?? "").split("?");
		if (
			req.headers.host !== host ||
			!path.startsWith(prefix) ||
			(req.headers.origin && req.headers.origin !== `http://${host}`)
		) {
			res.writeHead(403).end();
		} else if (req.method === "GET" && path === prefix) {
			res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page);
		} else if (req.method === "GET" && path === `${prefix}state`) {
			const after = Number(new URLSearchParams(query).get("after"));
			if (!Number.isSafeInteger(after) || after < 0) return res.writeHead(400).end();
			res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(team.snapshot(after)));
		} else if (req.method === "POST" && path === `${prefix}message`) {
			if (
				req.headers.origin !== `http://${host}` ||
				req.headers["content-type"]?.split(";")[0] !== "application/json"
			) {
				return res.writeHead(403).end();
			}
			void receive(req, res, team);
		} else {
			res.writeHead(404).end();
		}
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve());
	});
	server.unref();
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Missing Team HTTP address.");
	host = `127.0.0.1:${address.port}`;
	return {
		url: `http://${host}${prefix}`,
		close() {
			server.close();
			server.closeAllConnections();
		},
	};
}

async function receive(req: IncomingMessage, res: ServerResponse, team: Team): Promise<void> {
	try {
		let body = "";
		req.setEncoding("utf8");
		for await (const chunk of req) {
			body += chunk;
			if (body.length > 25000) {
				res.writeHead(413).end();
				return;
			}
		}
		const data: unknown = JSON.parse(body);
		if (!data || typeof data !== "object" || !("text" in data) || typeof data.text !== "string") {
			res.writeHead(400).end();
			return;
		}
		if (!team.active) {
			res.writeHead(409).end();
			return;
		}
		team.human(data.text);
		res.writeHead(204).end();
	} catch {
		res.writeHead(400).end();
	}
}
