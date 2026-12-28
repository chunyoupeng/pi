import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { getSystemMessageText, type TranscriptContext } from "@earendil-works/pi-ai";
import { type FauxResponseStep, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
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

	async function setup(
		extraExtensions: NonNullable<Parameters<typeof createHarness>[0]>["extensionFactories"] = [],
	): Promise<Harness> {
		const harness = await createHarness({
			extensionFactories: [subagentExtension, ...(extraExtensions ?? [])],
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
				...args,
			}),
			{ stopReason: "toolUse" },
		);
	}

	function delegatePair() {
		return fauxAssistantMessage(
			[
				fauxToolCall("agent", { description: "Parser", prompt: "Find the parser" }),
				fauxToolCall("agent", { description: "Tests", prompt: "Find the tests" }),
			],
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

	it("delivers completed and failed subagents together before the next request in a tool loop", async () => {
		const harness = await setup();
		const release = Promise.withResolvers<void>();
		const requests: string[] = [];
		writeFileSync(join(harness.tempDir, "README.md"), "Project overview");
		const route = async (context: TranscriptContext) => {
			const { text } = requestInfo(context);
			if (isSubagentRequest(context)) {
				await release.promise;
				return text.includes("Find the parser")
					? fauxAssistantMessage("Found src/parse.ts")
					: fauxAssistantMessage("", { stopReason: "error", errorMessage: "Connection closed" });
			}
			requests.push(text);
			if (requests.length === 1) return delegatePair();
			if (requests.length === 2) {
				release.resolve();
				// Let both faux subagents finish while the main turn is still active.
				await setImmediate();
				return fauxAssistantMessage(fauxToolCall("read", { path: "README.md" }), { stopReason: "toolUse" });
			}
			return fauxAssistantMessage("Done.");
		};
		harness.setResponses([route, route, route, route, route]);

		await harness.session.prompt("Inspect the project");

		expect(requests[2]).toContain("Project overview");
		expect(requests[2]).toContain("Found src/parse.ts");
		expect(requests[2]).toContain("Error: Connection closed");
		expect(harness.faux.state.callCount).toBe(5);
		expect(harness.eventsOfType("agent_settled")).toHaveLength(1);
	});

	it("wakes the idle agent once for simultaneous reports", async () => {
		const harness = await setup();
		const release = Promise.withResolvers<void>();
		const route = async (context: TranscriptContext) => {
			if (!isSubagentRequest(context)) return fauxAssistantMessage("Started.");
			await release.promise;
			return fauxAssistantMessage(
				requestInfo(context).text.includes("Find the parser") ? "parse.ts" : "parse.test.ts",
			);
		};
		let wakeRequest = "";
		harness.setResponses([
			delegatePair(),
			route,
			route,
			route,
			(context) => {
				wakeRequest = requestInfo(context).text;
				return fauxAssistantMessage("Done.");
			},
		]);

		await harness.session.prompt("Locate the files");
		await waitForSettledRuns(harness, 1);
		release.resolve();
		await waitForSettledRuns(harness, 2);

		expect(wakeRequest).toContain("parse.ts");
		expect(wakeRequest).toContain("parse.test.ts");
		expect(harness.faux.state.callCount).toBe(5);
	});

	it("live-steers mid-turn via message_steer for every completed subagent when the active provider supports live steering", async () => {
		const steered: string[] = [];
		const releaseSubagents = Promise.withResolvers<void>();
		const releaseMainTurn2 = Promise.withResolvers<void>();
		const bothSteered = Promise.withResolvers<void>();
		let liveSteerable = false;
		const harness = await setup([
			(pi) => {
				pi.on("message_steer", (event) => {
					if (!liveSteerable) return;
					if (!event.message) return { live: true };
					steered.push(
						typeof event.message.content === "string"
							? event.message.content
							: event.message.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
					);
					if (steered.length === 2) bothSteered.resolve();
					return { live: true };
				});
			},
		]);

		let mainTurns = 0;
		const mainRequests: string[] = [];
		const route = async (context: TranscriptContext) => {
			const { text } = requestInfo(context);
			if (isSubagentRequest(context)) {
				await releaseSubagents.promise;
				return fauxAssistantMessage(text.includes("Find the parser") ? "Found parser.ts" : "Found tests.ts");
			}
			mainTurns++;
			mainRequests.push(text);
			if (mainTurns === 1) return delegatePair();
			if (mainTurns === 2) {
				liveSteerable = true;
				releaseSubagents.resolve();
				await releaseMainTurn2.promise;
				liveSteerable = false;
				return fauxAssistantMessage("Yielded mid-turn.");
			}
			return fauxAssistantMessage("Handled live subagent report.");
		};
		harness.setResponses([route, route, route, route, route, route]);

		const promptPromise = harness.session.prompt("Inspect the project");
		await bothSteered.promise;
		expect(steered).toHaveLength(2);
		expect(steered.join("\n")).toContain("Found parser.ts");
		expect(steered.join("\n")).toContain("Found tests.ts");
		releaseMainTurn2.resolve();
		await promptPromise;

		const finalRequest = mainRequests[mainRequests.length - 1] ?? "";
		expect(finalRequest).toContain("Found parser.ts");
		expect(finalRequest).toContain("Found tests.ts");
	});

	it("always runs in the background and wakes the idle main agent with the report", async () => {
		const harness = await setup();
		const release = Promise.withResolvers<void>();
		const subagentTexts: string[] = [];
		// Main and subagent requests interleave nondeterministically, so every step routes by request.
		const route = (context: TranscriptContext) => {
			const info = requestInfo(context);
			if (isSubagentRequest(context)) {
				subagentTexts.push(info.text);
				return release.promise.then(() => fauxAssistantMessage("Found the parser in src/parse.ts:42."));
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
		await waitForSettledRuns(harness, 1);
		release.resolve();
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

	it("retries and runs tools in one private session with only the shared project instructions", async () => {
		const harness = await setup([
			(pi) => {
				pi.on("before_agent_start", ({ systemPromptOptions }) => {
					systemPromptOptions.customPrompt = "Host-only instructions";
					systemPromptOptions.sections.private = "Host-only section";
					systemPromptOptions.appendSystemPrompt = "Shared addendum";
					systemPromptOptions.contextFiles.push({ path: "AGENTS.md", content: "Shared guidelines" });
				});
			},
		]);
		harness.settingsManager.applyOverrides({ retry: { enabled: true, maxRetries: 1, baseDelayMs: 5 } });
		writeFileSync(join(harness.tempDir, "README.md"), "Private tool output");
		const release = Promise.withResolvers<void>();
		const requests: TranscriptContext[] = [];
		const ids = new Set<string>();
		let notification = "";
		const route: FauxResponseStep = async (context, options) => {
			if (!isSubagentRequest(context)) {
				notification = requestInfo(context).text;
				return fauxAssistantMessage("OK");
			}
			if (options?.sessionId) ids.add(options.sessionId);
			requests.push(context);
			await release.promise;
			if (requests.length === 1)
				return fauxAssistantMessage("", { stopReason: "error", errorMessage: "overloaded_error" });
			if (requests.length === 2)
				return fauxAssistantMessage(fauxToolCall("read", { path: "README.md" }), { stopReason: "toolUse" });
			return fauxAssistantMessage("Reviewed file");
		};
		harness.setResponses([delegate({}), route, route, route, route, route]);
		await harness.session.prompt("Inspect repository");
		release.resolve();
		await waitForSettledRuns(harness, 2);

		expect(ids.size).toBe(1);
		expect(ids.has(harness.session.sessionId)).toBe(false);
		expect(requests).toHaveLength(3);
		const { system, text } = requestInfo(requests[2]);
		expect(system).toContain("Shared addendum");
		expect(system).toContain("Shared guidelines");
		expect(system).not.toContain("Host-only");
		expect(text).toContain("Private tool output");
		expect(notification).not.toContain("Private tool output");
		expect(notification).toContain("Reviewed file");
		expect(notification).toContain("1 tool use");
	});

	it("stops a running child without aborting the main session", async () => {
		const harness = await setup();
		const started = Promise.withResolvers<void>();
		const stopped = Promise.withResolvers<void>();
		let notification = "";
		const route: FauxResponseStep = async (context, options) => {
			if (!isSubagentRequest(context)) {
				notification = requestInfo(context).text;
				return fauxAssistantMessage("OK");
			}
			options?.signal?.addEventListener("abort", () => stopped.resolve(), { once: true });
			started.resolve();
			await stopped.promise;
			return fauxAssistantMessage("", { stopReason: "aborted" });
		};
		harness.setResponses([delegate({}), route, route, route]);
		await harness.session.prompt("Delegate");
		await started.promise;
		await harness.session.prompt("/agents stop agent-1");
		await waitForSettledRuns(harness, 2);

		expect(notification).toContain("[Subagent stopped: agent-1");
		expect(getAssistantTexts(harness).filter(Boolean)).toEqual(["OK", "OK"]);
	});

	it("gives general-purpose all coding tools and does not expose foreground mode", async () => {
		const harness = await setup();
		let agentSchemaProps: string[] = [];
		let subagentTools: string[] = [];
		let notificationText = "";
		const route = (context: TranscriptContext) => {
			const info = requestInfo(context);
			if (isSubagentRequest(context)) {
				subagentTools = info.tools;
				return fauxAssistantMessage("Fixed the typo in README.md line 3.");
			}
			if (info.text.includes("[Subagent completed: agent-1 (general-purpose)]")) {
				notificationText = info.text;
				return fauxAssistantMessage("Done.");
			}
			if (info.text.includes("started in the background")) return fauxAssistantMessage("Started.");
			const agentTool = context.messages
				.filter((message) => message.role === "system")
				.flatMap((message) => message.toolsAdded ?? [])
				.find((tool) => tool.name === "agent");
			const props =
				(agentTool?.parameters as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
			agentSchemaProps = Object.keys(props);
			return fauxAssistantMessage(
				fauxToolCall("agent", {
					description: "Fix the typo",
					prompt: "Fix the typo in README.md.",
				}),
				{ stopReason: "toolUse" },
			);
		};
		harness.setResponses([route, route, route, route]);

		await harness.session.prompt("Fix the README typo");
		await waitForSettledRuns(harness, 2);

		expect(agentSchemaProps).not.toContain("run_in_background");
		expect(getMessageText(getToolResult(harness, "agent"))).toContain("started in the background");
		expect(notificationText).toContain("Fixed the typo in README.md line 3.");
		expect(subagentTools.sort()).toEqual(["bash", "edit", "find", "grep", "ls", "read", "write"]);
	});

	it("gives Explore read-only tools and its own system prompt", async () => {
		const harness = await setup();
		let info: { system: string; tools: string[] } | undefined;
		const route = (context: TranscriptContext) => {
			const req = requestInfo(context);
			if (isSubagentRequest(context)) {
				info = req;
				return fauxAssistantMessage("No test files.");
			}
			if (req.text.includes("[Subagent completed:")) return fauxAssistantMessage("Done.");
			if (req.text.includes("started in the background")) return fauxAssistantMessage("Started.");
			return fauxAssistantMessage(
				fauxToolCall("agent", {
					description: "Survey tests",
					prompt: "List the test files.",
					subagent_type: "Explore",
				}),
				{ stopReason: "toolUse" },
			);
		};
		harness.setResponses([route, route, route, route]);

		await harness.session.prompt("Survey the tests");
		await waitForSettledRuns(harness, 2);

		expect(info?.tools.sort()).toEqual(["bash", "find", "grep", "ls", "read"]);
		expect(info?.system).toContain("read-only search subagent");
		expect(info?.system).not.toContain("agent:");
	});

	it("lets an agent file override a built-in's model and thinking level", async () => {
		const harness = await setup();
		const modelB = harness.getModel("model-b")!;
		writeAgentFile("Explore", `---\nmodel: ${modelB.provider}/${modelB.id}\nthinkingLevel: high\n---\n`);
		const served: Array<{ subagent: boolean; model: string; reasoning: string | undefined }> = [];
		let notificationText = "";
		const route = (
			context: TranscriptContext,
			options: { reasoning?: string } | undefined,
			_state: unknown,
			model: { id: string },
		) => {
			served.push({ subagent: isSubagentRequest(context), model: model.id, reasoning: options?.reasoning });
			const req = requestInfo(context);
			if (isSubagentRequest(context)) {
				// The override keeps the built-in prompt and tools.
				expect(req.system).toContain("read-only search subagent");
				return fauxAssistantMessage("Explored.");
			}
			if (req.text.includes("[Subagent completed:")) {
				notificationText = req.text;
				return fauxAssistantMessage("Done.");
			}
			if (req.text.includes("started in the background")) return fauxAssistantMessage("Started.");
			return delegate({ subagent_type: "Explore" });
		};
		harness.setResponses([route, route, route, route]);

		await harness.session.prompt("Explore it");
		await waitForSettledRuns(harness, 2);

		expect(served.filter((entry) => entry.subagent)).toEqual([
			{ subagent: true, model: "model-b", reasoning: "high" },
		]);
		expect(served.filter((entry) => !entry.subagent).map((entry) => entry.model)).toEqual([
			"model-a",
			"model-a",
			"model-a",
		]);
		expect(notificationText).toContain("Explored.");
	});

	it("adds a custom agent from a file and lists it to the main agent", async () => {
		const harness = await setup();
		writeAgentFile(
			"reviewer",
			"---\ndescription: Reviews diffs for bugs.\ntools: read, grep\n---\nYou review code and report bugs only.\n",
		);
		let mainSystem = "";
		let subagent: { system: string; tools: string[] } | undefined;
		const route = (context: TranscriptContext) => {
			const req = requestInfo(context);
			if (isSubagentRequest(context)) {
				subagent = req;
				return fauxAssistantMessage("No bugs.");
			}
			if (req.text.includes("[Subagent completed:")) return fauxAssistantMessage("Done.");
			if (req.text.includes("started in the background")) return fauxAssistantMessage("Started.");
			mainSystem = req.system;
			return delegate({ subagent_type: "reviewer" });
		};
		harness.setResponses([route, route, route, route]);

		await harness.session.prompt("Review the diff");
		await waitForSettledRuns(harness, 2);

		expect(mainSystem).toContain('"reviewer": Reviews diffs for bugs.');
		expect(subagent?.tools.sort()).toEqual(["grep", "read"]);
		expect(subagent?.system).toContain("You review code and report bugs only.");
		expect(subagent?.system).toContain("the only thing that agent sees");
	});

	it("falls back to the main model with a warning when the configured model is unknown", async () => {
		const harness = await setup();
		writeAgentFile("general-purpose", "---\nmodel: nowhere/missing-model\n---\n");
		let subagentModel = "";
		let notificationText = "";
		const route = (context: TranscriptContext, _options: unknown, _state: unknown, model: { id: string }) => {
			const req = requestInfo(context);
			if (isSubagentRequest(context)) {
				subagentModel = model.id;
				return fauxAssistantMessage("Did it.");
			}
			if (req.text.includes("[Subagent completed:")) {
				notificationText = req.text;
				return fauxAssistantMessage("Done.");
			}
			if (req.text.includes("started in the background")) return fauxAssistantMessage("Started.");
			return delegate({});
		};
		harness.setResponses([route, route, route, route]);

		await harness.session.prompt("Do it");
		await waitForSettledRuns(harness, 2);

		expect(subagentModel).toBe("model-a");
		const text = getMessageText(getToolResult(harness, "agent"));
		expect(text).toContain("Warning: Model 'nowhere/missing-model'");
		expect(text).toContain("was not found");
		expect(notificationText).toContain("Did it.");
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
