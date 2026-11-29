// Subagent definitions: the built-ins, overridden or extended by agent files, and each one's model.
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import { isValidThinkingLevel } from "../../cli/args.ts";
import { CONFIG_DIR_NAME, getAgentDir } from "../../config.ts";
import type { ModelRegistry } from "../../core/model-registry.ts";
import { resolveModelReference } from "../../core/model-resolver.ts";
import { allToolNames, type ToolName } from "../../core/tools/index.ts";
import { parseFrontmatter } from "../../utils/frontmatter.ts";

export interface SubagentDefinition {
	name: string;
	/** Shown to the main agent so it can pick a type. */
	description: string;
	tools: readonly ToolName[];
	/** Role instructions added to the subagent's system prompt. */
	prompt: string;
	/** `provider/id`, optionally with a `:<thinking>` suffix. Unset: the main session's model. */
	model?: string;
	/** Unset: the thinking level of the model reference, else the main session's. */
	thinkingLevel?: ThinkingLevel;
	/** Where the definition came from: "built-in", or the agent file that defined or last overrode it. */
	source: string;
}

/** The loaded definitions by name, and the agent files that could not be used. */
export interface SubagentCatalog {
	definitions: ReadonlyMap<string, SubagentDefinition>;
	problems: readonly string[];
}

export const DEFAULT_SUBAGENT = "general-purpose";

const REPORT_RULE =
	"Your final message is returned to the agent that delegated this task as your report, and it is the only thing that agent sees. It has not seen the files you read or the commands you ran, so make the report self-contained: state findings and results with exact file paths (and line numbers where useful). Do not ask questions back; finish the task with what you have.";

const GENERAL_PURPOSE_TOOLS: readonly ToolName[] = ["read", "bash", "edit", "write", "grep", "find", "ls"];

const BUILTIN_SUBAGENTS: readonly SubagentDefinition[] = [
	{
		name: DEFAULT_SUBAGENT,
		description:
			"Researching complex questions, searching for code, and executing multi-step tasks, including edits. Has all coding tools.",
		tools: GENERAL_PURPOSE_TOOLS,
		prompt: [
			"You are a subagent: another agent delegated a task to you. Complete it fully and autonomously; do not stop at a plan or hand work back that you can finish.",
			"Verify changes you make with the relevant checks before reporting.",
		].join("\n\n"),
		source: "built-in",
	},
	{
		name: "Explore",
		description:
			"Read-only fan-out search: sweeping many files, directories, or naming conventions when only the conclusion is needed, not the file dumps. Specify breadth in the prompt (quick, medium, very thorough).",
		tools: ["read", "bash", "grep", "find", "ls"],
		prompt: [
			"You are a read-only search subagent. Locate the code, files, and facts that answer the task.",
			"Never modify files. Use bash only for read-only commands (git log/show/diff, rg, ls, cat). Read excerpts around matches rather than whole large files.",
			"Match the breadth the task asks for: quick means a few targeted lookups; very thorough means checking multiple locations and naming conventions.",
		].join("\n\n"),
		source: "built-in",
	},
];

/** The subagent role prompt including the rule every subagent follows about its report. */
export function getSubagentPrompt(definition: SubagentDefinition): string {
	return `${definition.prompt}\n\n${REPORT_RULE}`;
}

/**
 * Load the built-ins, then user agent files (`~/.pi/agent/agents/*.md`), then project agent files
 * (`<cwd>/.pi/agents/*.md`, only for a trusted project). A file named like an existing agent
 * overrides the fields it sets; any other file adds an agent and must set `description`.
 * `disabled: true` removes the agent of that name, built-in or not.
 */
export function loadSubagentCatalog(cwd: string, projectTrusted: boolean): SubagentCatalog {
	const definitions = new Map(BUILTIN_SUBAGENTS.map((definition) => [definition.name, definition]));
	const problems: string[] = [];
	const dirs = [join(getAgentDir(), "agents")];
	if (projectTrusted) dirs.push(join(cwd, CONFIG_DIR_NAME, "agents"));
	for (const dir of dirs) {
		for (const file of listAgentFiles(dir)) {
			const result = parseAgentFile(file, definitions);
			switch (result.kind) {
				case "ok":
					definitions.set(result.definition.name, result.definition);
					break;
				case "disabled":
					definitions.delete(result.name);
					break;
				case "invalid":
					problems.push(`${file}: ${result.problem}`);
					break;
			}
		}
	}
	return { definitions, problems };
}

function listAgentFiles(dir: string): string[] {
	try {
		return readdirSync(dir, { withFileTypes: true })
			.filter((entry) => entry.name.endsWith(".md") && (entry.isFile() || entry.isSymbolicLink()))
			.map((entry) => join(dir, entry.name))
			.sort();
	} catch {
		// A missing agents directory is the common case.
		return [];
	}
}

/** Raw frontmatter of an agent file; values are `unknown` because files are user input. */
type AgentFrontmatter = {
	name?: unknown;
	description?: unknown;
	tools?: unknown;
	model?: unknown;
	thinkingLevel?: unknown;
	disabled?: unknown;
};

type ParsedAgentFile =
	| { kind: "ok"; definition: SubagentDefinition }
	| { kind: "disabled"; name: string }
	| { kind: "invalid"; problem: string };

function parseAgentFile(file: string, existing: ReadonlyMap<string, SubagentDefinition>): ParsedAgentFile {
	let parsed: { frontmatter: AgentFrontmatter; body: string };
	try {
		parsed = parseFrontmatter<AgentFrontmatter>(readFileSync(file, "utf-8"));
	} catch (err) {
		return { kind: "invalid", problem: err instanceof Error ? err.message : String(err) };
	}
	const { frontmatter, body } = parsed;

	const name = frontmatter.name ?? basename(file, ".md");
	if (typeof name !== "string" || !name.trim()) return { kind: "invalid", problem: "`name` must be a string" };
	if (frontmatter.disabled === true) return { kind: "disabled", name: name.trim() };
	const description = stringField(frontmatter.description);
	const model = stringField(frontmatter.model);
	const thinking = stringField(frontmatter.thinkingLevel);
	if (description === null || model === null || thinking === null) {
		return { kind: "invalid", problem: "`description`, `model` and `thinkingLevel` must be strings" };
	}
	if (thinking !== undefined && !isValidThinkingLevel(thinking)) {
		return { kind: "invalid", problem: `unknown thinking level '${thinking}'` };
	}
	const tools = frontmatter.tools === undefined ? undefined : parseToolList(frontmatter.tools);
	if (typeof tools === "string") return { kind: "invalid", problem: tools };

	const base = existing.get(name.trim());
	if (!base && !description) return { kind: "invalid", problem: "a new agent needs a `description`" };
	return {
		kind: "ok",
		definition: {
			name: name.trim(),
			description: description ?? base?.description ?? "",
			tools: tools ?? base?.tools ?? GENERAL_PURPOSE_TOOLS,
			prompt: body || base?.prompt || "",
			model: model ?? base?.model,
			thinkingLevel: thinking ?? base?.thinkingLevel,
			source: file,
		},
	};
}

/** A string frontmatter value, undefined when absent, null when it has another type. */
function stringField(value: unknown): string | undefined | null {
	if (value === undefined) return undefined;
	return typeof value === "string" ? value : null;
}

function isToolName(name: string): name is ToolName {
	return (allToolNames as ReadonlySet<string>).has(name);
}

/** Tool names from `tools: read, bash` or `tools: [read, bash]`, or a problem description. */
function parseToolList(value: unknown): ToolName[] | string {
	const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : undefined;
	if (!raw) return "`tools` must be a list or a comma-separated string";
	const tools: ToolName[] = [];
	for (const item of raw) {
		const name = typeof item === "string" ? item.trim() : "";
		if (!isToolName(name)) return `unknown tool '${String(item)}' (available: ${[...allToolNames].join(", ")})`;
		tools.push(name);
	}
	return tools;
}

/** The model a run uses, with a warning when the configured one cannot be used. */
export interface SubagentModelChoice {
	model: Model<Api>;
	thinkingLevel: ThinkingLevel;
	warning?: string;
}

/** Resolve a definition's `model` and `thinkingLevel`, falling back to the main session's model. */
export function resolveSubagentModel(
	definition: SubagentDefinition,
	mainModel: Model<Api>,
	mainThinking: ThinkingLevel,
	modelRegistry: ModelRegistry,
): SubagentModelChoice {
	if (!definition.model) return { model: mainModel, thinkingLevel: definition.thinkingLevel ?? mainThinking };

	const usableProviders = new Set(modelRegistry.getAvailable().map((model) => model.provider));
	const result = resolveModelReference(
		{ text: definition.model, thinkingSuffix: "strict", fuzzy: false },
		modelRegistry.getAll(),
		(provider) => usableProviders.has(provider),
	);
	const fallback = (reason: string): SubagentModelChoice => ({
		model: mainModel,
		thinkingLevel: definition.thinkingLevel ?? mainThinking,
		warning: `Model '${definition.model}' from ${definition.source} ${reason}; used ${mainModel.provider}/${mainModel.id} instead.`,
	});
	if (result.status === "not-found") return fallback("was not found");
	if (result.status === "ambiguous") return fallback("matches several models; use provider/id");
	if (!modelRegistry.hasConfiguredAuth(result.model)) return fallback("has no configured credentials");
	return {
		model: result.model,
		thinkingLevel: definition.thinkingLevel ?? result.thinkingLevel ?? mainThinking,
	};
}

/** Plain-text list of subagent types, their model, where each came from, and unusable agent files. */
export function formatCatalog(catalog: SubagentCatalog): string {
	const lines = ["Subagent types:"];
	for (const definition of catalog.definitions.values()) {
		const model = definition.model ?? "main model";
		const thinking = definition.thinkingLevel ? `, thinking ${definition.thinkingLevel}` : "";
		lines.push(`- ${definition.name} (${model}${thinking}; ${definition.source})`);
	}
	if (catalog.problems.length > 0) lines.push("", "Agent files not loaded:", ...catalog.problems.map((p) => `- ${p}`));
	return lines.join("\n");
}
