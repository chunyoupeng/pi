import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBashTool } from "../src/core/tools/bash.ts";
import { captureWorkspaceBaseline, collectWorkspaceChanges } from "../src/core/tools/workspace-changes.ts";

const tempDirs: string[] = [];

function createRepo(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "pi-ws-changes-")));
	tempDirs.push(dir);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
	git("init", "-q");
	git("config", "user.email", "test@example.com");
	git("config", "user.name", "Test");
	writeFileSync(join(dir, "clean.txt"), "one\ntwo\nthree\n");
	writeFileSync(join(dir, "dirty.txt"), "a\n");
	writeFileSync(join(dir, "untouched.txt"), "x\n");
	writeFileSync(join(dir, "gone.txt"), "bye\n");
	git("add", ".");
	git("commit", "-q", "-m", "init");
	// Dirty before the command: the baseline must hold this content, not the committed one.
	writeFileSync(join(dir, "dirty.txt"), "a\nb\n");
	writeFileSync(join(dir, "untouched.txt"), "x\ny\n");
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("workspace changes", () => {
	it("diffs files changed after the baseline and skips ones the command left alone", async () => {
		const dir = createRepo();
		const baseline = await captureWorkspaceBaseline(dir);
		expect(baseline).toBeDefined();

		writeFileSync(join(dir, "clean.txt"), "one\nTWO\nthree\n");
		writeFileSync(join(dir, "dirty.txt"), "a\nb\nc\n");
		writeFileSync(join(dir, "new.txt"), "fresh\n");
		unlinkSync(join(dir, "gone.txt"));

		const changes = await collectWorkspaceChanges(baseline!);
		const byName = new Map(changes.map((change) => [change.path.slice(dir.length + 1), change.diff]));
		expect([...byName.keys()].sort()).toEqual(["clean.txt", "dirty.txt", "gone.txt", "new.txt"]);
		expect(byName.get("clean.txt")).toContain("-2 two");
		expect(byName.get("clean.txt")).toContain("+2 TWO");
		// Only the command's own change to an already dirty file, measured from its content at the start.
		expect(byName.get("dirty.txt")).toContain("+3 c");
		expect(byName.get("dirty.txt")).not.toMatch(/^\+2 b/m);
		expect(byName.get("new.txt")).toContain("+1 fresh");
		expect(byName.get("gone.txt")).toContain("-1 bye");
	});

	it("does not track directories outside a git work tree", async () => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "pi-ws-nogit-")));
		tempDirs.push(dir);
		expect(await captureWorkspaceBaseline(dir)).toBeUndefined();
	});

	it("attaches the changes of a local bash command to its result details", async () => {
		const dir = createRepo();
		const bash = createBashTool(dir);
		const result = await bash.execute("ws-bash-1", { command: "printf 'one\\n2\\nthree\\n' > clean.txt" });
		expect(result.details?.fileChanges).toEqual([
			{ path: join(dir, "clean.txt"), diff: expect.stringContaining("+2 2") },
		]);

		const quiet = await bash.execute("ws-bash-2", { command: "cat clean.txt" });
		expect(quiet.details).toBeUndefined();
	});
});
