import { visibleWidth } from "@earendil-works/pi-tui";
import { beforeAll, describe, expect, it } from "vitest";
import type { AgentSession } from "../src/core/agent-session.ts";
import type { ReadonlyFooterDataProvider } from "../src/core/footer-data-provider.ts";
import { FooterComponent, formatCwdForFooter } from "../src/modes/interactive/components/footer.ts";
import { initTheme } from "../src/modes/interactive/theme/theme.ts";
import { stripAnsi } from "../src/utils/ansi.ts";

type AssistantUsage = {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: { total: number };
};

function createSession(options: {
	sessionName: string;
	modelId?: string;
	provider?: string;
	reasoning?: boolean;
	thinkingLevel?: string;
	usage?: AssistantUsage;
	branchUsage?: AssistantUsage;
	compactionUsage?: AssistantUsage;
	toolUsage?: AssistantUsage;
	usingSubscription?: boolean;
	routedModel?: { model: { id: string }; thinkingLevel?: string };
	contextUsage?: { tokens?: number | null; contextWindow: number; percent: number | null };
}): AgentSession {
	const usage = options.usage;
	const entries: Array<Record<string, unknown>> = [];

	if (usage !== undefined) {
		entries.push({
			type: "message",
			message: {
				role: "assistant",
				usage,
			},
		});
	}

	if (options.branchUsage !== undefined) {
		entries.push({
			type: "branch_summary",
			usage: options.branchUsage,
		});
	}

	if (options.compactionUsage !== undefined) {
		entries.push({
			type: "compaction",
			usage: options.compactionUsage,
		});
	}

	if (options.toolUsage !== undefined) {
		entries.push({
			type: "message",
			message: {
				role: "toolResult",
				usage: options.toolUsage,
			},
		});
	}

	const session = {
		state: {
			model: {
				id: options.modelId ?? "test-model",
				provider: options.provider ?? "test",
				contextWindow: 200_000,
				reasoning: options.reasoning ?? false,
			},
			thinkingLevel: options.thinkingLevel ?? "off",
		},
		sessionManager: {
			getEntries: () => entries,
			getEntryCount: () => entries.length,
			getSessionId: () => "test-session",
			getLeafId: () => null,
			getSessionName: () => options.sessionName,
			isSessionMarked: () => false,
			getCwd: () => "/tmp/project",
		},
		getContextUsage: () => options.contextUsage ?? { contextWindow: 200_000, percent: 12.3 },
		routedModel: options.routedModel,
		modelRuntime: {
			isUsingSubscription: () => options.usingSubscription ?? false,
		},
	};

	return session as unknown as AgentSession;
}

function createFooterData(providerCount: number): ReadonlyFooterDataProvider {
	const provider = {
		getGitBranch: () => "main",
		getExtensionStatuses: () => new Map<string, string>(),
		getAvailableProviderCount: () => providerCount,
		onBranchChange: (callback: () => void) => {
			void callback;
			return () => {};
		},
	};

	return provider;
}

describe("formatCwdForFooter", () => {
	it("does not abbreviate sibling paths that share the home prefix", () => {
		expect(formatCwdForFooter("/home/user2", "/home/user")).toBe("/home/user2");
	});

	it("abbreviates the home directory and descendants", () => {
		expect(formatCwdForFooter("/home/user", "/home/user")).toBe("~");
		expect(formatCwdForFooter("/home/user/project", "/home/user")).toBe("~/project");
	});
});

describe("FooterComponent width handling", () => {
	beforeAll(() => {
		initTheme(undefined, false);
	});

	it("keeps all lines within width for wide session names", () => {
		const width = 93;
		const session = createSession({ sessionName: "한글".repeat(30) });
		const footer = new FooterComponent(session, createFooterData(1));

		const lines = footer.render(width);
		for (const line of lines) {
			expect(visibleWidth(line)).toBeLessThanOrEqual(width);
		}
	});

	it("keeps stats line within width for wide model and provider names", () => {
		const width = 60;
		const session = createSession({
			sessionName: "",
			modelId: "模".repeat(30),
			provider: "공급자",
			reasoning: true,
			thinkingLevel: "high",
			usage: {
				input: 12_345,
				output: 6_789,
				cacheRead: 0,
				cacheWrite: 0,
				cost: { total: 1.234 },
			},
		});
		const footer = new FooterComponent(session, createFooterData(2));

		const lines = footer.render(width);
		for (const line of lines) {
			expect(visibleWidth(line)).toBeLessThanOrEqual(width);
		}
	});

	it("shows the physical model a virtual model routed to", () => {
		const session = createSession({
			sessionName: "",
			modelId: "auto",
			reasoning: true,
			thinkingLevel: "high",
			routedModel: { model: { id: "gpt-5.6-luna" }, thinkingLevel: "medium" },
		});
		const footer = new FooterComponent(session, createFooterData(1));

		const modelLine = stripAnsi(footer.render(120).join(" "));

		expect(modelLine).toContain("auto · high → gpt-5.6-luna · medium");
	});

	it("includes summary and tool result usage in the total cost", () => {
		const session = createSession({
			sessionName: "",
			usage: {
				input: 100,
				output: 10,
				cacheRead: 0,
				cacheWrite: 0,
				cost: { total: 0.5 },
			},
			branchUsage: {
				input: 20,
				output: 5,
				cacheRead: 0,
				cacheWrite: 0,
				cost: { total: 0.25 },
			},
			compactionUsage: {
				input: 5,
				output: 2,
				cacheRead: 0,
				cacheWrite: 0,
				cost: { total: 0.125 },
			},
			toolUsage: {
				input: 15,
				output: 3,
				cacheRead: 0,
				cacheWrite: 0,
				cost: { total: 0.375 },
			},
		});
		const footer = new FooterComponent(session, createFooterData(1));

		const statsLine = stripAnsi(footer.render(120).join(" "));
		expect(statsLine).toContain("$1.250");
	});

	it("updates cached usage totals after an entry is appended", () => {
		const usage = { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0.5 } };
		const session = createSession({ sessionName: "", usage });
		const footer = new FooterComponent(session, createFooterData(1));
		expect(stripAnsi(footer.render(120).join(" "))).toContain("$0.500");

		session.sessionManager.getEntries().push({ type: "message", message: { role: "assistant", usage } } as never);
		expect(stripAnsi(footer.render(120).join(" "))).toContain("$1.000");
	});

	it("shows the latest cache hit rate when cache usage is present", () => {
		const session = createSession({
			sessionName: "",
			usage: {
				input: 100,
				output: 10,
				cacheRead: 50,
				cacheWrite: 50,
				cost: { total: 0.001 },
			},
		});
		const footer = new FooterComponent(session, createFooterData(1));

		const statsLine = stripAnsi(footer.render(120).join(" "));
		expect(statsLine).toContain("25.0%");
		expect(statsLine).toContain("⚡");
	});

	it("marks Kimi Coding costs as subscription estimates", () => {
		const session = createSession({
			sessionName: "",
			provider: "kimi-coding",
			usage: {
				input: 100,
				output: 10,
				cacheRead: 0,
				cacheWrite: 0,
				cost: { total: 1.234 },
			},
		});
		const footer = new FooterComponent(session, createFooterData(1));

		expect(stripAnsi(footer.render(120).join(" "))).toContain("$1.234 (sub)");
	});

	it("marks explicitly identified subscription auth", () => {
		const session = createSession({ sessionName: "", provider: "anthropic", usingSubscription: true });
		const footer = new FooterComponent(session, createFooterData(1));

		expect(stripAnsi(footer.render(120).join(" "))).toContain("$0.000 (sub)");
	});

	it("does not mark generic OAuth sign-in as a subscription", () => {
		const session = createSession({
			sessionName: "",
			provider: "openrouter",
			usage: {
				input: 100,
				output: 10,
				cacheRead: 0,
				cacheWrite: 0,
				cost: { total: 1.234 },
			},
		});
		const footer = new FooterComponent(session, createFooterData(1));
		const stats = stripAnsi(footer.render(120).join(" "));

		expect(stats).toContain("$1.234");
		expect(stats).not.toContain("(sub)");
	});
});

describe("FooterComponent layout", () => {
	beforeAll(() => {
		initTheme(undefined, false);
	});

	const usage = { input: 6_200, output: 86, cacheRead: 0, cacheWrite: 0, cost: { total: 0.001 } };

	it("renders a single line when everything fits", () => {
		const session = createSession({ sessionName: "", usage, reasoning: true, thinkingLevel: "high" });
		const footer = new FooterComponent(session, createFooterData(2));

		const lines = footer.render(120).map(stripAnsi);
		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatch(
			/^\/tmp\/project \(main\) {2}· {2}↑ 6\.2k {2}↓ 86 +test \/ test-model · high {2}· {2}▰▱▱▱▱▱▱▱▱▱ 12\.3% · 200k {2}· {2}\$0\.001$/,
		);
	});

	it("falls back to two lines when the single line does not fit", () => {
		const session = createSession({ sessionName: "", usage, reasoning: true, thinkingLevel: "high" });
		const footer = new FooterComponent(session, createFooterData(2));

		const lines = footer.render(70).map(stripAnsi);
		expect(lines).toHaveLength(2);
		expect(lines[0]).toMatch(/^\/tmp\/project \(main\) +test \/ test-model · high$/);
		expect(lines[1]).toMatch(/^↑ 6\.2k {2}↓ 86 +▰▱▱▱▱▱▱▱▱▱ 12\.3% · 200k {2}· {2}\$0\.001$/);
	});

	it("shows no-auto only when auto compaction is disabled", () => {
		const session = createSession({ sessionName: "", usage });
		const footer = new FooterComponent(session, createFooterData(1));
		expect(stripAnsi(footer.render(120).join(" "))).not.toContain("no-auto");

		footer.setAutoCompactEnabled(false);
		expect(stripAnsi(footer.render(120).join(" "))).toContain("12.3% · 200k · no-auto");
	});

	it("updates context percentage live during generation from reported context and streamed output", () => {
		const session = createSession({
			sessionName: "",
			usage,
			contextUsage: { tokens: 24_600, contextWindow: 200_000, percent: 12.3 },
		});
		const footer = new FooterComponent(session, createFooterData(1));
		expect(stripAnsi(footer.render(120).join(" "))).toContain("12.3% · 200k");

		// Before the provider reports updated context usage, streamed output tokens advance the estimate.
		footer.setLiveOutputTokens(5_400);
		expect(stripAnsi(footer.render(120).join(" "))).toContain("15.0% · 200k");

		// Once the provider reports live context tokens (e.g. ACP usage_update or Anthropic message_start), use it.
		footer.setLiveContextTokens(90_000);
		expect(stripAnsi(footer.render(120).join(" "))).toContain("45.0% · 200k");

		// Clearing live counters at turn end restores persisted session usage.
		footer.setLiveOutputTokens(0);
		footer.setLiveContextTokens(undefined);
		expect(stripAnsi(footer.render(120).join(" "))).toContain("12.3% · 200k");
	});

	it("keeps unknown post-compaction context until live reported context arrives", () => {
		const session = createSession({
			sessionName: "",
			contextUsage: { tokens: null, contextWindow: 200_000, percent: null },
		});
		const footer = new FooterComponent(session, createFooterData(1));
		expect(stripAnsi(footer.render(120).join(" "))).toContain("? · 200k");

		// Output tokens alone cannot resolve unknown post-compaction prompt size.
		footer.setLiveOutputTokens(1_000);
		expect(stripAnsi(footer.render(120).join(" "))).toContain("? · 200k");

		// Reported live context tokens replace '?' immediately mid-turn.
		footer.setLiveContextTokens(50_000);
		expect(stripAnsi(footer.render(120).join(" "))).toContain("25.0% · 200k");
	});
});
