import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import { createCodemodeExtension } from "../../src/extensions/codemode/index.ts";
import type { CodemodeToolDetails } from "../../src/extensions/codemode/tool.ts";
import { createHarness, getMessageText, getToolResult, type Harness, type HarnessOptions } from "./harness.ts";

describe("codemode applied edit diffs", () => {
	const harnesses: Harness[] = [];
	afterEach(() => {
		for (const harness of harnesses.splice(0)) harness.cleanup();
	});

	async function setup(extensionFactories: HarnessOptions["extensionFactories"] = []) {
		const harness = await createHarness({
			initialActiveToolNames: ["codemode", "edit", "bash"],
			extensionFactories: [createCodemodeExtension(), ...extensionFactories],
		});
		harnesses.push(harness);
		return harness;
	}

	async function run(harness: Harness, code: string) {
		harness.setResponses([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		await harness.session.prompt("go");
		return getToolResult(harness, "codemode");
	}

	it.each([false, true])("retains parallel edits without printing them, including after failure: %s", async (fail) => {
		const harness = await setup();
		const before = `before_${"x".repeat(300)}`;
		const paths = ["first.ts", "second.ts"].map((file) => join(harness.tempDir, file));
		for (const path of paths) writeFileSync(path, `${before}\n`);
		const result = await run(
			harness,
			`
			await Promise.all(${JSON.stringify(paths)}.map(path => tools.Edit({
				edits: [{ oldText: ${JSON.stringify(before)}, newText: "after" }], path,
			})));
			${fail ? 'throw new Error("later failure");' : 'return "done";'}
		`,
		);
		expect(result.isError).toBe(fail);
		const details = result.details as unknown as CodemodeToolDetails;
		expect(details.calls).toHaveLength(2);
		for (const [index, call] of details.calls.entries()) {
			expect(call.name).toBe("edit");
			expect(call.status).toBe("ok");
			expect(call.args).not.toContain(paths[index]);
			expect(call.fileChanges).toEqual([{ path: paths[index], diff: expect.stringContaining(before) }]);
			expect(call.fileChanges![0]!.diff).toContain("after");
			expect(readFileSync(paths[index]!, "utf8")).toBe("after\n");
		}
		const updates = harness
			.eventsOfType("tool_execution_update")
			.filter((event) => event.toolName === "codemode")
			.map((event) => event.partialResult.details as CodemodeToolDetails);
		expect(updates.some((update) => update.calls.some((call) => call.fileChanges?.length))).toBe(true);
		expect(getMessageText(result)).not.toContain(before);
		expect(harness.session.messages.filter((message) => message.role === "toolResult")).toHaveLength(1);
		const saved = harness.sessionManager
			.getBranch()
			.findLast(
				(entry) =>
					entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === "codemode",
			);
		expect(saved).toMatchObject({ message: { details } });
	});

	it.each([0, 1])("retains shell changes even when the command exits with %s", async (exitCode) => {
		const harness = await setup();
		execFileSync("git", ["init", "-q"], { cwd: harness.tempDir });
		const result = await run(
			harness,
			`return (await tools.bash({ command: "echo changed > shell.txt; exit ${exitCode}" })).exit_code;`,
		);
		const details = result.details as unknown as CodemodeToolDetails;
		expect(details.calls[0]!.status).toBe(exitCode === 0 ? "ok" : "error");
		expect(details.calls[0]!.fileChanges).toEqual([
			{ path: expect.stringMatching(/shell\.txt$/), diff: expect.stringContaining("+1 changed") },
		]);
		expect(getMessageText(result)).not.toContain("changed");
	});

	it("does not report applied diffs for failed or blocked edits", async () => {
		const harness = await setup([
			(pi) => {
				pi.on("tool_call", (event) =>
					event.toolName === "edit" && event.input.path === "blocked.ts"
						? { block: true, reason: "blocked for test" }
						: undefined,
				);
			},
		]);
		const path = join(harness.tempDir, "unchanged.ts");
		writeFileSync(path, "before\n");
		const result = await run(
			harness,
			`
			await Promise.allSettled([
				tools.edit({ path: ${JSON.stringify(path)}, edits: [{ oldText: "missing", newText: "after" }] }),
				tools.edit({ path: "blocked.ts", edits: [{ oldText: "before", newText: "after" }] }),
			]);
		`,
		);
		const details = result.details as unknown as CodemodeToolDetails;
		expect(details.calls.map((call) => call.status)).toEqual(["error", "error"]);
		expect(details.calls.every((call) => call.fileChanges === undefined)).toBe(true);
		expect(readFileSync(path, "utf8")).toBe("before\n");
	});

	it.each([undefined, null, {}, { diff: 123 }, { diff: "-1 redactedOld\n+1 redactedNew" }])(
		"uses post-hook display details rather than reconstructing edits: %j",
		async (replacement) => {
			const harness = await setup([
				(pi) => {
					pi.on("tool_result", (event) => (event.toolName === "edit" ? { details: replacement } : undefined));
				},
			]);
			const path = join(harness.tempDir, "hook.ts");
			writeFileSync(path, "before\n");
			const result = await run(
				harness,
				`await tools.edit({ path: ${JSON.stringify(path)}, edits: [{ oldText: "before", newText: "after" }] });`,
			);
			const details = result.details as unknown as CodemodeToolDetails;
			expect(details.calls[0]!.status).toBe("ok");
			if (replacement === null || replacement === undefined) {
				expect(details.calls[0]!.fileChanges).toEqual([{ path, diff: "-1 before\n+1 after" }]);
			} else if (typeof replacement.diff === "string") {
				expect(details.calls[0]!.fileChanges).toEqual([{ path, diff: replacement.diff }]);
			} else {
				expect(details.calls[0]!.fileChanges).toBeUndefined();
			}
		},
	);
});
