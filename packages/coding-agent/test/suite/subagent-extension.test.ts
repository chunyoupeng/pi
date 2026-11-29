import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getSystemMessageText, type TranscriptContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { builtInExtensions } from "../../src/extensions/index.ts";
import subagentExtension from "../../src/extensions/subagent/index.ts";
import { createHarness, getAssistantTexts, getMessageText, getToolResult, type Harness } from "./harness.ts";

/** The system prompt text and declared tool names of a request. */
function requestInfo(context: TranscriptContext): { system: string; tools: string[]; text: string } {
	const systemMessages = context.messages.filter((message) => message.role === "system");
	return {
		system: systemMessages.map((message) => getSystemMessageText(message)).join("\n"),
		tools: systemMessages.flatMap((message) => message.toolsAdded?.map((tool) => tool.name) ?? []),
		text: context.messages.map(getMessageText).join("\n"),
	};
}

function isSubagentRequest(context: TranscriptContext): boolean {
	return requestInfo(context).system.includes("<subagent>");
}

describe("subagent built-in extension", () => {
	const harnesses: Harness[] = [];
	let agentDir: string;

	beforeEach(() => {
		// Agent files are read from the agent dir, so each test gets an empty one.
		agentDir = mkdtempSync(join(tmpdir(), "pi-subagent-agent-dir-"));
		vi.stubEnv(ENV_AGENT_DIR, agentDir);
	});

	afterEach(() => {
		while (harnesses.length > 0) harnesses.pop()!.cleanup();
		vi.unstubAllEnvs();
		rmSync(agentDir, { recursive: true, force: true });
	});

	async function setup(): Promise<Harness> {
		const harness = await createHarness({
			extensionFactories: [subagentExtension],
			models: [
				{ id: "model-a", name: "Model Alpha", reasoning: false },
				{ id: "model-b", name: "Model Beta", reasoning: true },
			],
		});
		harnesses.push(harness);
		return harness;
	}

	function writeAgentFile(name: string, content: string): void {
		mkdirSync(join(agentDir, "agents"), { recursive: true });
		writeFileSync(join(agentDir, "agents", `${name}.md`), content);
	}

	function delegate(args: Record<string, unknown>) {
		return fauxAssistantMessage(
			fauxToolCall("agent", {
				description: "Do the task",
				prompt: "Do the task.",
				run_in_background: false,
				...args,
			}),
			{ stopReason: "toolUse" },
		);
	}

	function waitForSettledRuns(harness: Harness, count: number, timeoutMs = 5_000): Promise<void> {
		return new Promise((resolve, reject) => {
			const check = (): void => {
				if (harness.eventsOfType("agent_settled").length >= count && !harness.session.isStreaming) {
					cleanup();
					resolve();
				}
			};
			const timer = setTimeout(() => {
				cleanup();
				reject(new Error(`Timed out waiting for ${count} settled runs`));
			}, timeoutMs);
			const unsubscribe = harness.session.subscribe(() => check());
			const cleanup = (): void => {
				clearTimeout(timer);
				unsubscribe();
			};
			check();
		});
	}

	it("is registered in builtInExtensions as replaceable", () => {
		expect(builtInExtensions).toContainEqual({
			name: "subagent",
			factory: subagentExtension,
			replaceable: true,
			builtin: true,
		});
	});

	it("runs in the background by default and wakes the main agent with the report", async () => {
		const harness = await setup();
		const subagentTexts: string[] = [];
		// Main and subagent requests interleave nondeterministically, so every step routes by request.
		const route = (context: TranscriptContext) => {
			const info = requestInfo(context);
			if (isSubagentRequest(context)) {
				subagentTexts.push(info.text);
				return fauxAssistantMessage("Found the parser in src/parse.ts:42.");
			}
			if (info.text.includes("[Subagent completed: agent-1 (Explore)]")) {
				expect(info.text).toContain("Found the parser in src/parse.ts:42.");
				return fauxAssistantMessage("The parser lives in src/parse.ts:42.");
			}
			if (info.text.includes("started in the background")) return fauxAssistantMessage("Waiting for the subagent.");
			return fauxAssistantMessage(
				fauxToolCall("agent", {
					description: "Find the parser",
					prompt: "Find where the parser is defined.",
					subagent_type: "Explore",
				}),
				{ stopReason: "toolUse" },
			);
		};
		harness.setResponses([route, route, route, route]);

		await harness.session.prompt("Where is the parser?");
		await waitForSettledRuns(harness, 2);

		expect(getAssistantTexts(harness).filter(Boolean)).toEqual([
			"Waiting for the subagent.",
			"The parser lives in src/parse.ts:42.",
		]);
		expect(subagentTexts).toHaveLength(1);
		// The subagent sees only the prompt, none of the main conversation.
		expect(subagentTexts[0]).toContain("Find where the parser is defined.");
		expect(subagentTexts[0]).not.toContain("Where is the parser?");
	});

	it("returns the report as the tool result when run_in_background is false", async () => {
		const harness = await setup();
		let subagentTools: string[] = [];
		harness.setResponses([
			fauxAssistantMessage(
				fauxToolCall("agent", {
					description: "Fix the typo",
					prompt: "Fix the typo in README.md.",
					run_in_background: false,
				}),
				{ stopReason: "toolUse" },
			),
			(context) => {
				expect(isSubagentRequest(context)).toBe(true);
				subagentTools = requestInfo(context).tools;
				return fauxAssistantMessage("Fixed the typo in README.md line 3.");
			},
			(context) => {
				expect(isSubagentRequest(context)).toBe(false);
				return fauxAssistantMessage("Done.");
			},
		]);

		await harness.session.prompt("Fix the README typo");
		await waitForSettledRuns(harness, 1);

		expect(getMessageText(getToolResult(harness, "agent"))).toBe("Fixed the typo in README.md line 3.");
		expect(subagentTools.sort()).toEqual(["bash", "edit", "find", "grep", "ls", "read", "write"]);
		expect(harness.eventsOfType("agent_settled")).toHaveLength(1);
	});

	it("gives Explore read-only tools and its own system prompt", async () => {
		const harness = await setup();
		let info: { system: string; tools: string[] } | undefined;
		harness.setResponses([
			fauxAssistantMessage(
				fauxToolCall("agent", {
					description: "Survey tests",
					prompt: "List the test files.",
					subagent_type: "Explore",
					run_in_background: false,
				}),
				{ stopReason: "toolUse" },
			),
			(context) => {
				info = requestInfo(context);
				return fauxAssistantMessage("No test files.");
			},
			fauxAssistantMessage("Done."),
		]);

		await harness.session.prompt("Survey the tests");
		await waitForSettledRuns(harness, 1);

		expect(info?.tools.sort()).toEqual(["bash", "find", "grep", "ls", "read"]);
		expect(info?.system).toContain("read-only search subagent");
		expect(info?.system).not.toContain("agent:");
	});

	it("lets an agent file override a built-in's model and thinking level", async () => {
		const harness = await setup();
		const modelB = harness.getModel("model-b")!;
		writeAgentFile("Explore", `---\nmodel: ${modelB.provider}/${modelB.id}\nthinkingLevel: high\n---\n`);
		const served: Array<{ subagent: boolean; model: string; reasoning: string | undefined }> = [];
		const record = (
			context: TranscriptContext,
			options: { reasoning?: string } | undefined,
			model: { id: string },
		) => {
			served.push({ subagent: isSubagentRequest(context), model: model.id, reasoning: options?.reasoning });
		};
		harness.setResponses([
			(context, options, _state, model) => {
				record(context, options, model);
				return delegate({ subagent_type: "Explore" });
			},
			(context, options, _state, model) => {
				record(context, options, model);
				// The override keeps the built-in prompt and tools.
				expect(requestInfo(context).system).toContain("read-only search subagent");
				return fauxAssistantMessage("Explored.");
			},
			(context, options, _state, model) => {
				record(context, options, model);
				return fauxAssistantMessage("Done.");
			},
		]);

		await harness.session.prompt("Explore it");
		await waitForSettledRuns(harness, 1);

		expect(served.map(({ subagent, model }) => ({ subagent, model }))).toEqual([
			{ subagent: false, model: "model-a" },
			{ subagent: true, model: "model-b" },
			{ subagent: false, model: "model-a" },
		]);
		expect(served[1]?.reasoning).toBe("high");
		expect(getMessageText(getToolResult(harness, "agent"))).toBe("Explored.");
	});

	it("adds a custom agent from a file and lists it to the main agent", async () => {
		const harness = await setup();
		writeAgentFile(
			"reviewer",
			"---\ndescription: Reviews diffs for bugs.\ntools: read, grep\n---\nYou review code and report bugs only.\n",
		);
		let mainSystem = "";
		let subagent: { system: string; tools: string[] } | undefined;
		harness.setResponses([
			(context) => {
				mainSystem = requestInfo(context).system;
				return delegate({ subagent_type: "reviewer" });
			},
			(context) => {
				subagent = requestInfo(context);
				return fauxAssistantMessage("No bugs.");
			},
			fauxAssistantMessage("Done."),
		]);

		await harness.session.prompt("Review the diff");
		await waitForSettledRuns(harness, 1);

		expect(mainSystem).toContain('"reviewer": Reviews diffs for bugs.');
		expect(subagent?.tools.sort()).toEqual(["grep", "read"]);
		expect(subagent?.system).toContain("You review code and report bugs only.");
		expect(subagent?.system).toContain("the only thing that agent sees");
	});

	it("falls back to the main model with a warning when the configured model is unknown", async () => {
		const harness = await setup();
		writeAgentFile("general-purpose", "---\nmodel: nowhere/missing-model\n---\n");
		let subagentModel = "";
		harness.setResponses([
			delegate({}),
			(_context, _options, _state, model) => {
				subagentModel = model.id;
				return fauxAssistantMessage("Did it.");
			},
			fauxAssistantMessage("Done."),
		]);

		await harness.session.prompt("Do it");
		await waitForSettledRuns(harness, 1);

		expect(subagentModel).toBe("model-a");
		const text = getMessageText(getToolResult(harness, "agent"));
		expect(text).toContain("Warning: Model 'nowhere/missing-model'");
		expect(text).toContain("was not found");
		expect(text).toContain("Did it.");
	});

	it("removes an agent whose file sets disabled: true", async () => {
		const harness = await setup();
		writeAgentFile("Explore", "---\ndisabled: true\n---\n");
		writeAgentFile("planner", "---\ndescription: Plans.\ndisabled: true\n---\n");
		harness.setResponses([delegate({ subagent_type: "Explore" }), fauxAssistantMessage("Done.")]);

		await harness.session.prompt("Delegate");
		await waitForSettledRuns(harness, 1);

		expect(getMessageText(getToolResult(harness, "agent"))).toContain(
			"Unknown subagent 'Explore'. Available: general-purpose",
		);
	});

	it("rejects an unknown subagent type with the available names", async () => {
		const harness = await setup();
		harness.setResponses([delegate({ subagent_type: "nope" }), fauxAssistantMessage("Done.")]);

		await harness.session.prompt("Delegate");
		await waitForSettledRuns(harness, 1);

		const result = getToolResult(harness, "agent");
		expect(result.isError).toBe(true);
		expect(getMessageText(result)).toContain("Unknown subagent 'nope'. Available: general-purpose, Explore");
	});
});
