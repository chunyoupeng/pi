import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emitSessionShutdownEvent } from "../../src/core/extensions/runner.ts";
import { builtInExtensions } from "../../src/extensions/index.ts";
import teamExtension from "../../src/extensions/team/index.ts";
import { createHarness, createTestUiContext, getMessageText, type Harness } from "./harness.ts";

let harness: Harness;
let url: string;

async function setup() {
	url = "";
	harness = await createHarness({ extensionFactories: [teamExtension] });
	await harness.session.bindExtensions({
		uiContext: createTestUiContext({
			notify(text) {
				if (text.startsWith("Team: http")) url = text.slice(6);
			},
		}),
	});
	return harness;
}

afterEach(async () => {
	await emitSessionShutdownEvent(harness.session.extensionRunner, { type: "session_shutdown", reason: "quit" });
	harness.cleanup();
});

async function state(): Promise<unknown> {
	return (await fetch(`${url}state`)).json();
}

function call(action: string, params: Record<string, string | boolean | number> = {}) {
	return fauxAssistantMessage(fauxToolCall("team", { action, ...params }), { stopReason: "toolUse" });
}

describe("built-in Team", () => {
	it("uses the current session, broadcasts terminal input once, and restores normal tools after completion", async () => {
		const { session, setResponses } = await setup();
		expect(builtInExtensions).toContainEqual({
			name: "team",
			factory: teamExtension,
			builtin: true,
			replaceable: true,
		});
		const tools = session.getActiveToolNames();
		expect(tools).not.toContain("team");
		setResponses([
			call("sleep", { seconds: 300 }),
			call("propose", { kind: "complete", text: "Tests passed" }),
			call("vote", { id: 3, round: 1, approve: true, text: "Checked" }),
		]);
		await session.prompt("/team Check this workspace");
		expect(url).toMatch(/^http:\/\/127\.0\.0\.1:/);
		await vi.waitFor(async () =>
			expect(await state()).toMatchObject({ members: [{ name: "Atlas", state: "sleeping" }] }),
		);
		expect(session.getActiveToolNames()).toContain("team");
		await session.prompt("Confirm the results");
		await vi.waitFor(async () =>
			expect(await state()).toMatchObject({ status: "completed", members: [{ name: "Atlas", state: "killed" }] }),
		);
		await session.waitForIdle();
		expect(session.getActiveToolNames()).toEqual(tools);
		expect((await (await fetch(`${url}state?after=1`)).text()).match(/Confirm the results/g)).toHaveLength(1);
		expect(
			session.sessionManager
				.getEntries()
				.some((entry) => entry.type === "custom" && entry.customType === "team-board"),
		).toBe(true);
	});

	it("does not resurrect the temporary Team tool when resuming a session", async () => {
		const { session, setResponses, sessionManager } = await setup();
		setResponses([call("sleep", { seconds: 300 })]);
		await session.prompt("/team Wait");
		await session.waitForIdle();
		await emitSessionShutdownEvent(session.extensionRunner, { type: "session_shutdown", reason: "quit" });
		const resumed = await createHarness({ sessionManager, extensionFactories: [teamExtension] });
		try {
			expect(resumed.session.getActiveToolNames()).toContain("team");
			await resumed.session.bindExtensions({});
			expect(resumed.session.getActiveToolNames()).not.toContain("team");
		} finally {
			resumed.cleanup();
		}
	});

	it("starts an independent peer on the same goal, keeps it alive after Atlas retires, then closes with Pi", async () => {
		const { session, setResponses } = await setup();
		const peerPrompts: string[] = [];
		let atlasCalls = 0;
		const route = async (context: { messages: unknown[] }) => {
			const text = context.messages.map(getMessageText).join("\n");
			if (text.includes("@Nova joined via @Atlas")) {
				peerPrompts.push(text);
				if (peerPrompts.length === 1) return call("post", { text: "Independently verified" });
				return call("sleep", { seconds: 300 });
			}
			return ++atlasCalls === 1 ? call("spawn") : call("retire");
		};
		setResponses([fauxAssistantMessage("Private host context"), route, route, route, route, route]);
		await session.prompt("Private prompt");
		await session.prompt("/team Shared goal");
		await vi.waitFor(async () =>
			expect(await state()).toMatchObject({
				status: "active",
				members: [
					{ name: "Atlas", state: "killed" },
					{ name: "Nova", state: "sleeping" },
				],
			}),
		);
		expect(peerPrompts[0]).toContain("Shared goal");
		expect(peerPrompts[0]).not.toContain("Private");
		expect(await state()).toMatchObject({
			entries: expect.arrayContaining([expect.objectContaining({ author: "Nova", text: "Independently verified" })]),
		});
		await session.prompt("@Nova please check again");
		await vi.waitFor(() => expect(peerPrompts).toHaveLength(3));
		expect(peerPrompts[2]).toContain("please check again");
		expect(atlasCalls).toBe(2);
		await emitSessionShutdownEvent(session.extensionRunner, { type: "session_shutdown", reason: "new" });
		await expect(fetch(url)).rejects.toThrow();
	});
});
