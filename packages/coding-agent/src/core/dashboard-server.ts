import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

type ActionResult = number | { status: number; body?: unknown };
type Action = (data: object) => ActionResult | Promise<ActionResult>;

/** Serve a public snapshot behind a private loopback URL. Only same-origin JSON can trigger an action. */
export async function serveDashboard(options: {
	page: string;
	snapshot(after: number, params: URLSearchParams): unknown;
	latest?(): number;
	actions: Record<string, Action>;
}) {
	const prefix = `/${randomBytes(24).toString("hex")}/`;
	const actions = new Map(Object.entries(options.actions));
	const clients = new Set<ServerResponse>();
	let host: string;

	function update(): string {
		return `event: update\ndata: ${JSON.stringify({ latest: options.latest?.() })}\n\n`;
	}

	function notify(): void {
		if (clients.size === 0) return;
		const payload = update();
		for (const client of clients) {
			// A stalled tab can reconnect for a fresh snapshot rather than buffering every update.
			if (!client.write(payload)) client.destroy();
		}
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
			res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(options.page);
		} else if (req.method === "GET" && path === `${prefix}state`) {
			const searchParams = new URLSearchParams(query);
			const after = Number(searchParams.get("after"));
			if (!Number.isSafeInteger(after) || after < 0) return res.writeHead(400).end();
			res.writeHead(200, { "Content-Type": "application/json" }).end(
				JSON.stringify(options.snapshot(after, searchParams)),
			);
		} else if (req.method === "GET" && path === `${prefix}events`) {
			res.writeHead(200, {
				"Content-Type": "text/event-stream; charset=utf-8",
				Connection: "keep-alive",
			});
			res.write(update());
			clients.add(res);
			req.on("close", () => {
				clients.delete(res);
			});
		} else if (req.method === "POST") {
			const action = actions.get(path.slice(prefix.length));
			if (!action) return res.writeHead(404).end();
			if (
				req.headers.origin !== `http://${host}` ||
				req.headers["content-type"]?.split(";")[0] !== "application/json"
			) {
				return res.writeHead(403).end();
			}
			void receive(req, res, action, notify);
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
	if (!address || typeof address === "string") throw new Error("Missing dashboard HTTP address.");
	host = `127.0.0.1:${address.port}`;
	const heartbeat = setInterval(() => {
		for (const client of clients) client.write(": ping\n\n");
	}, 25000);
	heartbeat.unref();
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

async function receive(req: IncomingMessage, res: ServerResponse, action: Action, notify: () => void): Promise<void> {
	try {
		let body = "";
		req.setEncoding("utf8");
		for await (const chunk of req) {
			body += chunk;
			if (body.length > 65536) return void res.writeHead(413).end();
		}
		// The Team stop action also accepts an empty request body.
		const data: unknown = body.length ? JSON.parse(body) : {};
		if (!data || typeof data !== "object") return void res.writeHead(400).end();
		const result = await action(data);
		if (typeof result === "number") {
			if (result === 204) notify();
			res.writeHead(result).end();
		} else {
			if (result.status >= 200 && result.status < 300) notify();
			if (result.body !== undefined) {
				res.writeHead(result.status, { "Content-Type": "application/json" }).end(JSON.stringify(result.body));
			} else {
				res.writeHead(result.status).end();
			}
		}
	} catch {
		res.writeHead(400).end();
	}
}
