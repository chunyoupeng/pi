import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { ModelRegistry } from "../../core/model-registry.ts";

export const DEFAULT_ORG_PEER_MODEL = "openai/gpt-6.3-astra";
export const DEFAULT_SWARM_WORKER_MODEL = "antigravity-acp/gemini-helium";

export const TEAM_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh"] as const;
export type TeamThinkingLevel = (typeof TEAM_THINKING_LEVELS)[number];

export const READ_ONLY_CODING_TOOLS = ["read", "grep", "find", "ls"] as const;
const READ_ONLY_CODING_TOOL_SET = new Set<string>(READ_ONLY_CODING_TOOLS);
const TEAM_READ_ONLY_TOOL_SET = new Set<string>([...READ_ONLY_CODING_TOOLS, "team", "swarm", "board"]);

export const TRUNCATION_NOTICE = "\n…[已截断，完整内容请查看板或落盘文件]";

const ALL_THINKING_LEVELS = new Set<ThinkingLevel>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

export function filterReadOnlyTools(enabled: readonly string[], keepTeamTools = false): string[] {
	const allowed = keepTeamTools ? TEAM_READ_ONLY_TOOL_SET : READ_ONLY_CODING_TOOL_SET;
	return enabled.filter((tool) => allowed.has(tool));
}

export function truncateWithNotice(text: string, limit: number): string {
	if (text.length <= limit) return text;
	if (limit <= TRUNCATION_NOTICE.length) return TRUNCATION_NOTICE.slice(0, limit);
	let keep = limit - TRUNCATION_NOTICE.length;
	if (keep > 0) {
		const lastCode = text.charCodeAt(keep - 1);
		if (lastCode >= 0xd800 && lastCode <= 0xdbff) keep--;
	}
	return `${text.slice(0, keep)}${TRUNCATION_NOTICE}`;
}

export function findModelBySpec(
	spec: string,
	modelRegistry: ModelRegistry,
	options?: { requireAvailable?: boolean },
): Model<Api> | undefined {
	const requireAvailable = options?.requireAvailable ?? false;
	const slash = spec.indexOf("/");
	if (slash !== -1) {
		const exact = modelRegistry.find(spec.slice(0, slash), spec.slice(slash + 1));
		if (exact && (!requireAvailable || modelRegistry.hasConfiguredAuth(exact))) return exact;
	}
	const lower = spec.toLowerCase();
	const candidates = requireAvailable
		? modelRegistry.getAvailable()
		: [...modelRegistry.getAvailable(), ...modelRegistry.getAll()];
	return (
		candidates.find((m) => m.id.toLowerCase() === lower || `${m.provider}/${m.id}`.toLowerCase() === lower) ??
		candidates.find((m) => m.name.toLowerCase() === lower)
	);
}

export interface ParsedModelSpec {
	model?: Model<Api>;
	thinkingLevel?: ThinkingLevel;
}

export function parseModelSpec(
	raw: string,
	modelRegistry: ModelRegistry,
	options?: { requireAvailable?: boolean },
): ParsedModelSpec {
	const trimmed = raw.trim();
	if (!trimmed) return {};
	const direct = findModelBySpec(trimmed, modelRegistry, options);
	if (direct) return { model: direct };
	const colon = trimmed.lastIndexOf(":");
	if (colon > 0) {
		const suffix = trimmed
			.slice(colon + 1)
			.trim()
			.toLowerCase() as ThinkingLevel;
		if (ALL_THINKING_LEVELS.has(suffix)) {
			const base = trimmed.slice(0, colon).trim();
			const baseModel = base ? findModelBySpec(base, modelRegistry, options) : undefined;
			return { model: baseModel, thinkingLevel: suffix };
		}
	}
	return {};
}

export function assertValidModelSpec(
	raw: string,
	modelRegistry: ModelRegistry,
	label = "model",
): { model: Model<Api>; thinkingLevel?: ThinkingLevel } {
	const trimmed = raw.trim();
	if (!trimmed) throw new Error(`Invalid ${label}: model specification must not be empty.`);
	const parsed = parseModelSpec(trimmed, modelRegistry);
	if (!parsed.model) {
		throw new Error(`Unknown ${label} "${raw}": model not found in model registry.`);
	}
	return { model: parsed.model, thinkingLevel: parsed.thinkingLevel };
}

export interface ResolvedPeerModel {
	model: Model<Api>;
	thinkingLevel: ThinkingLevel;
}

export interface ResolveModelPoolOptions {
	specs?: readonly string[];
	/** Throw if any spec fails to resolve in modelRegistry (used for explicit runtime tool params). */
	strict?: boolean;
	/** When true, fallbackThinking overrides :thinkingLevel suffixes embedded in lower-layer specs. */
	overrideSpecThinking?: boolean;
	modelRegistry: ModelRegistry;
	fallbackModel: Model<Api>;
	fallbackThinking: ThinkingLevel;
}

export function resolveModelPool(options: ResolveModelPoolOptions): ResolvedPeerModel[] {
	const {
		specs,
		strict = false,
		overrideSpecThinking = false,
		modelRegistry,
		fallbackModel,
		fallbackThinking,
	} = options;
	if (!specs?.length) return [{ model: fallbackModel, thinkingLevel: fallbackThinking }];
	const pool: ResolvedPeerModel[] = [];
	let fallbackSuffixThinking: ThinkingLevel | undefined;
	for (const raw of specs) {
		const trimmed = raw.trim();
		if (!trimmed) {
			if (strict) throw new Error("Invalid model: model specification must not be empty.");
			continue;
		}
		if (strict) {
			const { model, thinkingLevel } = assertValidModelSpec(trimmed, modelRegistry);
			pool.push({
				model,
				thinkingLevel: overrideSpecThinking ? fallbackThinking : (thinkingLevel ?? fallbackThinking),
			});
			continue;
		}
		const parsed = parseModelSpec(trimmed, modelRegistry, { requireAvailable: true });
		if (parsed.model) {
			pool.push({
				model: parsed.model,
				thinkingLevel: overrideSpecThinking ? fallbackThinking : (parsed.thinkingLevel ?? fallbackThinking),
			});
		} else if (!overrideSpecThinking && parsed.thinkingLevel && fallbackSuffixThinking === undefined) {
			fallbackSuffixThinking = parsed.thinkingLevel;
		}
	}
	if (pool.length) return pool;
	return [{ model: fallbackModel, thinkingLevel: fallbackSuffixThinking ?? fallbackThinking }];
}
