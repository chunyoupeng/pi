import { request } from "node:http";
import { Script } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { Team } from "../src/core/team/team.ts";
import { serveOrg } from "../src/extensions/org/dashboard.ts";

const snapshot = () => ({ teams: [] });

describe("Org dashboard", () => {
	it("keeps live data out of the offline shell and streams invalidations, not transcripts", async () => {
		const team = new Team("</script><script>window.injected = true</script>", {
			create: vi.fn(),
			deliver: vi.fn(),
			pause: vi.fn(),
			stop: vi.fn(),
			record: vi.fn(),
			ended: vi.fn(),
		});
		team.start();
		team.human("/dm @小王 private subject");
		const server = await serveOrg({
			snapshot: () => ({
				teams: [{ id: "t1", name: "开发", url: "", team: team.snapshot(), swarms: [], questions: [] }],
			}),
			send: vi.fn(),
		});
		try {
			expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}\/$/);
			const response = await fetch(server.url);
			expect(response.headers.get("cache-control")).toBe("no-store");
			expect(response.headers.get("referrer-policy")).toBe("no-referrer");
			expect(response.headers.get("content-security-policy")).toContain("connect-src 'self'");
			const html = await response.text();
			expect(html).toContain("秘书 · 当前会话");
			expect(html).not.toContain(team.goal);
			expect(html).not.toContain("innerHTML");
			const script = html.match(/<script>([\s\S]+)<\/script>/);
			expect(script).not.toBeNull();
			expect(() => new Script(script![1])).not.toThrow();

			const stream = await fetch(`${server.url}events`);
			expect(stream.headers.get("content-type")).toContain("text/event-stream");
			const reader = stream.body!.getReader();
			const next = async () => new TextDecoder().decode((await reader.read()).value);
			expect(await next()).toContain("event: update");
			team.claim("小张", "ui");
			server.notify();
			expect(await next()).toBe("event: update\ndata: {}\n\n");
			await reader.cancel();
			const state = await (await fetch(`${server.url}state`)).text();
			expect(state).not.toContain("private subject");
			expect(JSON.parse(state)).toMatchObject({
				teams: [{ id: "t1", team: { goal: team.goal, claims: [{ owner: "小张", key: "ui" }] } }],
			});
		} finally {
			server.close();
			team.shutdown();
		}
	});

	it("restricts state and actions to the private host and exact token", async () => {
		const server = await serveOrg({ snapshot, send: vi.fn() });
		try {
			const origin = new URL(server.url).origin;
			expect((await fetch(`${origin}/state`)).status).toBe(403);
			expect((await fetch(`${server.url}state`, { headers: { origin: "https://example.org" } })).status).toBe(403);
			const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
				request(server.url, { headers: { host: "example.org" } }, (res) => {
					res.resume();
					resolve(res.statusCode);
				})
					.on("error", reject)
					.end();
			});
			expect(wrongHost).toBe(403);
			for (const action of ["dismiss", "stop", "constructor"]) {
				const res = await fetch(server.url + action, {
					method: "POST",
					headers: { origin, "content-type": "application/json" },
					body: "{}",
				});
				expect(res.status).toBe(404);
			}
		} finally {
			server.close();
		}
	});

	it("routes only same-origin public messages to the selected team", async () => {
		const send = vi.fn();
		const server = await serveOrg({ snapshot, send });
		try {
			const origin = new URL(server.url).origin;
			const post = (body: string, source = origin, type = "application/json") =>
				fetch(`${server.url}message`, { method: "POST", headers: { origin: source, "content-type": type }, body });
			const reply = JSON.stringify({ id: "t2", text: "@小王 可以继续" });
			expect((await post(reply, "https://example.org")).status).toBe(403);
			expect((await post(reply, "")).status).toBe(403);
			expect((await post(reply, origin, "text/plain")).status).toBe(403);
			expect((await post("x".repeat(65537))).status).toBe(413);
			expect((await post("{")).status).toBe(400);
			expect((await post(JSON.stringify({ text: "@all missing id" }))).status).toBe(400);
			for (const text of [
				12,
				"",
				"  ",
				"no recipient",
				" /dm @小王 private",
				"！ /DM @小王 private",
				`@all ${"x".repeat(16001)}`,
			]) {
				expect((await post(JSON.stringify({ id: "t2", text }))).status).toBe(400);
			}
			expect(send).not.toHaveBeenCalled();
			expect((await post(reply)).status).toBe(204);
			expect(send).toHaveBeenCalledWith("t2", "@小王 可以继续");
			expect((await post(JSON.stringify({ id: "t1", text: "@all 开始" }))).status).toBe(204);
			expect(send).toHaveBeenLastCalledWith("t1", "@all 开始");
		} finally {
			server.close();
		}
	});
});
