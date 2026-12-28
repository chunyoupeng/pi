import type { InlineExtension } from "../core/extensions/types.ts";
import autoSessionNameExtension from "./auto-session-name/index.ts";
import bgTaskExtension from "./bg-task/index.ts";
import btwExtension from "./btw/index.ts";
import codemodeExtension from "./codemode/index.ts";
import goalExtension from "./goal/index.ts";
import llamaExtension from "./llama/index.ts";
import mcpExtension from "./mcp/index.ts";
import memoryExtension from "./memory/index.ts";
import orgExtension from "./org/index.ts";
import subagentExtension from "./subagent/index.ts";
import swarmExtension from "./swarm/index.ts";
import teamExtension from "./team/index.ts";
import toolSearchExtension from "./tool-search/index.ts";
import workspaceExtension from "./workspace/index.ts";

export const builtInExtensions: InlineExtension[] = [
	{ name: "auto-session-name", factory: autoSessionNameExtension, builtin: true },
	{ name: "btw", factory: btwExtension, builtin: true },
	{ name: "goal", factory: goalExtension, builtin: true },
	{ name: "memory", factory: memoryExtension, replaceable: true, builtin: true },
	{ name: "bg-task", factory: bgTaskExtension, replaceable: true, builtin: true },
	{ name: "subagent", factory: subagentExtension, replaceable: true, builtin: true },
	{ name: "swarm", factory: swarmExtension, replaceable: true, builtin: true },
	{ name: "team", factory: teamExtension, replaceable: true, builtin: true },
	{ name: "org", factory: orgExtension, replaceable: true, builtin: true },
	{ name: "workspace", factory: workspaceExtension, replaceable: true, builtin: true },
	{ name: "llama.cpp", factory: llamaExtension, builtin: true },
	{ name: "codemode", factory: codemodeExtension, replaceable: true, builtin: true },
	{ name: "tool-search", factory: toolSearchExtension, replaceable: true, builtin: true },
	{ name: "mcp", factory: mcpExtension, replaceable: true, builtin: true },
];
