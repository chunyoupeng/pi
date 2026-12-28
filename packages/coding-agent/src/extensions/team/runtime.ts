import type { ExtensionContext, ToolDefinition } from "../../core/extensions/types.ts";
import type { Settings } from "../../core/settings-manager.ts";
import type { BuildSystemPromptOptions } from "../../core/system-prompt.ts";
import { Team, type TeamHost } from "../../core/team/team.ts";
import { type MemberFactoryOverrides, memberFactory } from "./member.ts";
import { filterReadOnlyTools } from "./model-spec.ts";

interface TeamDelegation {
	tools(owner: string): ToolDefinition[];
	hasPending(): boolean;
	pause(owner: string): void;
	dispose(owner: string): Promise<void>;
}

export interface TeamRuntimeOverrides extends MemberFactoryOverrides {
	readOnly?: boolean;
}

/** Share peer sessions and lifecycle between the foreground board and background Org teams. */
export function createTeamRuntime(
	goal: string,
	ctx: ExtensionContext,
	enabled: string[],
	settings: Settings,
	options: BuildSystemPromptOptions,
	host: Omit<TeamHost, "create" | "deliver" | "pause" | "stop" | "hasPendingWork">,
	delegation?: TeamDelegation,
	overrides?: TeamRuntimeOverrides,
) {
	const effectiveEnabled = overrides?.readOnly ? filterReadOnlyTools(enabled, true) : enabled;
	const create = memberFactory(
		ctx,
		effectiveEnabled,
		settings,
		options,
		(name) => delegation?.tools(name) ?? [],
		overrides,
	);
	const peers = new Map<string, ReturnType<typeof create>>();
	const team = new Team(
		goal,
		{
			...host,
			create(name) {
				peers.set(name, create(name, team));
			},
			deliver(name, message, entry, priority) {
				peers.get(name)?.deliver(message, entry, priority);
			},
			hasPendingWork: () => delegation?.hasPending() ?? false,
			pause(name) {
				peers.get(name)?.pause();
				delegation?.pause(name);
			},
			stop(name) {
				peers.get(name)?.stop();
				peers.delete(name);
				void delegation?.dispose(name);
			},
		},
		settings.team,
	);
	return {
		team,
		peerContext(owner: string) {
			return peers.get(owner)!.toolContext();
		},
		report(owner: string, text: string) {
			peers.get(owner)?.report(text);
		},
	};
}
