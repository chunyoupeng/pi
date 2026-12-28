// Codemode rendering: nested edit diffs survive preview folding, partial updates, and later script failures.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { CodemodeToolDetails } from "@earendil-works/pi-coding-agent";
import { buildSync } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CodemodeGroupView } from "../src/renderer/components/codemode-group.tsx";
import type { CodemodeItem, ToolRun } from "../src/renderer/model/transcript.ts";

// node:test strips TypeScript but not JSX. Bundle the view, keeping React shared with the server renderer.
const appDirectory = fileURLToPath(new URL("../", import.meta.url));
const temporaryDirectory = mkdtempSync(join(appDirectory, ".codemode-test-"));
let View: typeof CodemodeGroupView;
try {
	const outfile = join(temporaryDirectory, "view.cjs");
	buildSync({
		entryPoints: [join(appDirectory, "src/renderer/components/codemode-group.tsx")],
		outfile,
		bundle: true,
		platform: "node",
		format: "cjs",
		packages: "external",
	});
	View = (createRequire(import.meta.url)(outfile) as { CodemodeGroupView: typeof CodemodeGroupView })
		.CodemodeGroupView;
} finally {
	rmSync(temporaryDirectory, { recursive: true, force: true });
}

const diff = ["-1 before", ...Array.from({ length: 15 }, (_, index) => `+${index + 1} after-${index + 1}`)].join("\n");

function details(id = "edit", path = "src/example.ts", change = diff): CodemodeToolDetails {
	return {
		calls: [{ id, name: "edit", args: "{}", status: "ok", fileChanges: [{ path, diff: change }] }],
	};
}

function run(id: string, output: CodemodeToolDetails): ToolRun {
	return {
		id,
		name: "codemode",
		args: { code: "await tools.edit({ edits: [] });" },
		argsComplete: true,
		result: { content: [{ type: "text", text: "script output" }], details: output, isError: false },
		durationMs: 12,
	};
}

function render(runs: ToolRun[], previewCollapsed = false, expanded = false): string {
	const item: CodemodeItem = { type: "codemode", key: "group", rev: 1, runs, sealed: true, previewCollapsed };
	return renderToStaticMarkup(createElement(View, { item, expanded, onToggle: () => {} }));
}

function assertFullDiff(html: string): void {
	assert.match(html, /src\/example\.ts/);
	assert.match(html, /Added 15 lines, removed 1 line/);
	assert.match(html, /diff-removed/);
	assert.match(html, /before/);
	assert.match(html, /diff-added/);
	assert.match(html, /after-15/);
	assert.doesNotMatch(html, /more lines/);
}

describe("codemode nested edit diffs", () => {
	it("keeps complete diffs from every run beside the collapsed call summary", () => {
		const html = render(
			[run("one", details()), run("two", details("other-edit", "src/other.ts", "+1 another change"))],
			true,
		);
		assertFullDiff(html);
		assert.match(html, /2 runs/);
		assert.match(html, /edit ×2/);
		assert.match(html, /src\/other\.ts/);
		assert.match(html, /another change/);
		assert.doesNotMatch(html, /script output/);
	});

	it("shows complete diffs in normal and expanded script views", () => {
		const runs = [run("one", details())];
		for (const expanded of [false, true]) {
			const html = render(runs, false, expanded);
			assertFullDiff(html);
			assert.match(html, /script output/);
		}
		assertFullDiff(render(runs, true, true));
	});

	it("shows edits as partial output updates arrive, then uses the final result", () => {
		const running = run("one", { calls: [] });
		running.partial = running.result;
		running.result = undefined;
		assert.doesNotMatch(render([running], true), /file-diff/);
		running.partial = { content: [], details: details(), isError: false };
		assertFullDiff(render([running], true));
		running.result = {
			content: [],
			details: details("final", "src/final.ts", "+1 final change"),
			isError: false,
		};
		const html = render([running]);
		assert.match(html, /src\/final\.ts/);
		assert.doesNotMatch(html, /src\/example\.ts/);
	});

	it("keeps successful earlier edits when the script later fails", () => {
		const failed = run("one", details());
		failed.result = {
			content: [{ type: "text", text: "later script failure" }],
			details: details(),
			isError: true,
		};
		for (const previewCollapsed of [false, true]) {
			const html = render([failed], previewCollapsed);
			assertFullDiff(html);
			assert.match(html, /status-dot error/);
		}
		assert.match(render([failed]), /later script failure/);
		assert.match(render([failed], true), /1 failed/);
	});

	it("renders repeated edits of one path without dropping either diff", () => {
		const output = details("first", "same.ts", "+1 first change");
		output.calls.push(...details("second", "same.ts", "+1 second change").calls);
		const html = render([run("one", output)], true);
		assert.equal(html.match(/file-diff-header/g)?.length, 2);
		assert.match(html, /first change/);
		assert.match(html, /second change/);
	});

	it("does not invent diffs for calls without file changes", () => {
		const output: CodemodeToolDetails = {
			calls: [{ id: "read", name: "read", args: "{}", status: "ok" }],
		};
		for (const previewCollapsed of [false, true]) {
			assert.doesNotMatch(render([run("one", output)], previewCollapsed), /file-diff/);
		}
	});
});
