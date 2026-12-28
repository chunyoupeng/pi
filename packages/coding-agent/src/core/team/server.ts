import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { teamPage } from "./page.ts";
import type { Team } from "./team.ts";

/** One unguessable, loopback-only URL per team. Never expose the private session transcripts. */
export async function serveTeam(team: Team) {
	const prefix = `/${randomBytes(24).toString("hex")}/`;
	const page = teamPage();
	const clients = new Set<ServerResponse>();
	let host: string;
	const heartbeat = setInterval(() => {
		for (const client of clients) client.write(": ping\n\n");
	}, 25000);
	heartbeat.unref();

	function notify(): void {
		if (clients.size === 0) return;
		const payload = `event: update\ndata: ${JSON.stringify({ latest: team.snapshot().latest })}\n\n`;
		for (const client of clients) client.write(payload);
	}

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
		} else if (req.method === "GET" && path === `${prefix}events`) {
			res.writeHead(200, {
				"Content-Type": "text/event-stream; charset=utf-8",
				Connection: "keep-alive",
			});
			res.write(`event: update\ndata: ${JSON.stringify({ latest: team.snapshot().latest })}\n\n`);
			clients.add(res);
			req.on("close", () => {
				clients.delete(res);
			});
		} else if (req.method === "POST" && (path === `${prefix}message` || path === `${prefix}dismiss`)) {
			if (!isSameOriginJson(req, host)) return res.writeHead(403).end();
			void receive(req, res, team, path === `${prefix}dismiss` ? "dismiss" : "message");
		} else if (req.method === "POST" && path === `${prefix}stop`) {
			if (!isSameOriginJson(req, host)) return res.writeHead(403).end();
			if (!team.active) return res.writeHead(409).end();
			team.shutdown();
			notify();
			res.writeHead(204).end();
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
		notify,
		close() {
			clearInterval(heartbeat);
			for (const client of clients) client.end();
			clients.clear();
			server.close();
			server.closeAllConnections();
		},
	};
}

function isSameOriginJson(req: IncomingMessage, host: string): boolean {
	return req.headers.origin === `http://${host}` && req.headers["content-type"]?.split(";")[0] === "application/json";
}

async function receive(
	req: IncomingMessage,
	res: ServerResponse,
	team: Team,
	action: "message" | "dismiss",
): Promise<void> {
	try {
		let body = "";
		req.setEncoding("utf8");
		for await (const chunk of req) {
			body += chunk;
			if (body.length > 65536) {
				res.writeHead(413).end();
				return;
			}
		}
		const data: unknown = JSON.parse(body);
		if (!data || typeof data !== "object") return void res.writeHead(400).end();
		if (!team.active) return void res.writeHead(409).end();
		if (action === "dismiss") {
			if (!("name" in data) || typeof data.name !== "string" || !data.name) return void res.writeHead(400).end();
			res.writeHead(team.dismiss(data.name) ? 204 : 409).end();
			return;
		}
		if (!("text" in data) || typeof data.text !== "string") return void res.writeHead(400).end();
		const targeted = "targeted" in data && data.targeted === true;
		team.human(data.text, { targeted, urgent: "urgent" in data && data.urgent === true });
		res.writeHead(204).end();
	} catch {
		res.writeHead(400).end();
	}
}
