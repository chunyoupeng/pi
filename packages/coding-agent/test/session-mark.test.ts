import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/compat";
import { setKeybindings } from "@earendil-works/pi-tui";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { KeybindingsManager } from "../src/core/keybindings.ts";
import { type SessionInfo, SessionManager } from "../src/core/session-manager.ts";
import { BUILTIN_SLASH_COMMANDS } from "../src/core/slash-commands.ts";
import autoSessionNameExtension from "../src/extensions/auto-session-name/index.ts";
import { SessionSelectorComponent } from "../src/modes/interactive/components/session-selector.ts";
import { initTheme } from "../src/modes/interactive/theme/theme.ts";
import { createHarness, type Harness } from "./suite/harness.ts";

async function flushPromises(): Promise<void> {
	await new Promise<void>((resolve) => {
		setImmediate(resolve);
	});
}

function stripAnsi(text: string): string {
	return text.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "");
}

function makeSession(overrides: Partial<SessionInfo> & { id: string }): SessionInfo {
	return {
		path: overrides.path ?? `/tmp/${overrides.id}.jsonl`,
		id: overrides.id,
		cwd: overrides.cwd ?? "",
		name: overrides.name,
		marked: overrides.marked,
		parentSessionPath: overrides.parentSessionPath,
		created: overrides.created ?? new Date(0),
		modified: overrides.modified ?? new Date(0),
		messageCount: overrides.messageCount ?? 1,
		firstMessage: overrides.firstMessage ?? "hello",
		allMessagesText: overrides.allMessagesText ?? "hello",
	};
}

describe("session mark", () => {
	const tempDirs: string[] = [];
	const harnesses: Harness[] = [];

	beforeAll(() => {
		initTheme("dark");
	});

	beforeEach(() => {
		setKeybindings(new KeybindingsManager());
	});

	afterEach(() => {
		while (harnesses.length > 0) {
			harnesses.pop()?.cleanup();
		}
		for (const dir of tempDirs.splice(0)) {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("registers /mark in BUILTIN_SLASH_COMMANDS", () => {
		const cmd = BUILTIN_SLASH_COMMANDS.find((entry) => entry.name === "mark");
		expect(cmd).toBeDefined();
	});

	it("persists mark state independently from session name and exposes it via SessionManager.list", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pi-session-mark-"));
		tempDirs.push(dir);
		const cwd = join(dir, "work");
		const sessionDir = join(dir, "sessions");

		const manager = SessionManager.create(cwd, sessionDir);
		expect(manager.isSessionMarked()).toBe(false);

		manager.appendMessage({
			role: "user",
			content: [{ type: "text", text: "investigate auth bug" }],
			timestamp: Date.now(),
		});
		manager.appendSessionInfo("Auth investigation");
		manager.appendSessionMark(true);

		expect(manager.isSessionMarked()).toBe(true);
		expect(manager.getSessionName()).toBe("Auth investigation");

		// Renaming or clearing the name must not clear the mark.
		manager.appendSessionInfo("Auth fix");
		expect(manager.isSessionMarked()).toBe(true);
		expect(manager.getSessionName()).toBe("Auth fix");

		manager.appendSessionInfo("");
		expect(manager.isSessionMarked()).toBe(true);
		expect(manager.getSessionName()).toBeUndefined();

		manager.appendSessionInfo("Auth final");
		const file = manager.getSessionFile();
		expect(file).toBeDefined();

		const reopened = SessionManager.open(file!, sessionDir);
		expect(reopened.isSessionMarked()).toBe(true);
		expect(reopened.getSessionName()).toBe("Auth final");

		const listedMarked = await SessionManager.list(cwd, sessionDir);
		expect(listedMarked).toHaveLength(1);
		expect(listedMarked[0]?.marked).toBe(true);
		expect(listedMarked[0]?.name).toBe("Auth final");

		// Unmarking must not clear the session name.
		reopened.appendSessionMark(false);
		expect(reopened.isSessionMarked()).toBe(false);
		expect(reopened.getSessionName()).toBe("Auth final");

		const listedUnmarked = await SessionManager.list(cwd, sessionDir);
		expect(listedUnmarked).toHaveLength(1);
		expect(listedUnmarked[0]?.marked).toBeUndefined();
		expect(listedUnmarked[0]?.name).toBe("Auth final");
	});

	it("emits session_info_changed on setSessionMarked and does not block auto-session-name", async () => {
		const harness = await createHarness({ extensionFactories: [autoSessionNameExtension] });
		harnesses.push(harness);

		harness.session.setSessionMarked(true);
		expect(harness.session.sessionMarked).toBe(true);
		expect(harness.eventsOfType("session_info_changed")).toEqual([
			{ type: "session_info_changed", name: undefined, marked: true },
		]);

		for (let i = 1; i <= 3; i++) {
			harness.setResponses([fauxAssistantMessage(`Reply ${i}`)]);
			await harness.session.prompt(`Question ${i}`);
		}
		harness.setResponses([fauxAssistantMessage("Reply 4"), fauxAssistantMessage("Marked auto title")]);
		await harness.session.prompt("Question 4");

		expect(harness.sessionManager.getSessionName()).toBe("Marked auto title");
		expect(harness.sessionManager.isSessionMarked()).toBe(true);
	});

	it("renders a star marker for marked sessions in SessionSelectorComponent", async () => {
		const parentPath = "/tmp/parent.jsonl";
		const sessions = [
			makeSession({
				id: "marked-root",
				path: parentPath,
				name: "Important session",
				marked: true,
				modified: new Date("2026-01-02T00:00:00.000Z"),
			}),
			makeSession({
				id: "marked-child",
				path: "/tmp/child.jsonl",
				parentSessionPath: parentPath,
				firstMessage: "forked task",
				marked: true,
				modified: new Date("2026-01-02T00:01:00.000Z"),
			}),
			makeSession({
				id: "unmarked",
				path: "/tmp/unmarked.jsonl",
				firstMessage: "regular session",
				modified: new Date("2026-01-01T00:00:00.000Z"),
			}),
		];

		const keybindings = new KeybindingsManager();
		const selector = new SessionSelectorComponent(
			async () => sessions,
			async () => [],
			() => {},
			() => {},
			() => {},
			() => {},
			{ keybindings },
		);
		await flushPromises();

		const lines = selector.render(100).map(stripAnsi);
		const rootLine = lines.find((line) => line.includes("Important session"));
		const childLine = lines.find((line) => line.includes("forked task"));
		const unmarkedLine = lines.find((line) => line.includes("regular session"));

		expect(rootLine).toBeDefined();
		expect(rootLine).toContain("★ Important session");
		expect(childLine).toBeDefined();
		expect(childLine).toContain("└─ ★ forked task");
		expect(unmarkedLine).toBeDefined();
		expect(unmarkedLine).not.toContain("★");
	});
});
