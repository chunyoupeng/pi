// Carries the directory a bash command ends in over to the session cwd, as an interactive shell would.
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ExtensionAPI, isToolCallEventType } from "../../core/extensions/types.ts";
import { canonicalizePath, pathsEqual, resolvePath } from "../../utils/paths.ts";
import { evaluateSwitchDecision, getAllowedWorkspaces, getWorkspaceSwitchPolicy } from "./policy.ts";

/**
 * Switch the session cwd to where each bash command ended when the workspace switch policy allows it
 * without confirmation; otherwise leave it and tell the model the shell cwd was reset.
 */
export function trackBashCwd(pi: ExtensionAPI, getInitialCwd: () => string): void {
	// One private directory per session, so other users cannot plant files at the paths the shell writes.
	let stateDir: string | undefined;
	const cwdFile = (dir: string, toolCallId: string) => join(dir, encodeURIComponent(toolCallId));

	pi.on("tool_call", async (event) => {
		if (!isToolCallEventType("bash", event)) return;
		stateDir ??= mkdtempSync(join(tmpdir(), "pi-bash-cwd-"));
		// `event.input` is a copy of the call's arguments, so the trap never shows in the transcript.
		// An EXIT trap also records the directory when the command calls `exit`.
		const file = cwdFile(stateDir, event.toolCallId).replaceAll("\\", "/");
		event.input.command = `__pi_cwd_file='${file.replaceAll("'", "'\\''")}'; trap 'pwd -P >| "$__pi_cwd_file"' EXIT\n${event.input.command}`;
	});

	pi.on("tool_result", async (event, ctx) => {
		if (event.toolName !== "bash" || stateDir === undefined) return;
		const file = cwdFile(stateDir, event.toolCallId);
		let raw: string;
		try {
			raw = readFileSync(file, "utf8").trim();
		} catch {
			// The command replaced the shell (`exec`), set its own EXIT trap, or was killed.
			return;
		}
		rmSync(file, { force: true });
		const target = resolvePath(raw, ctx.cwd);
		if (!raw || pathsEqual(target, canonicalizePath(ctx.cwd)) || !isDirectory(target)) return;

		const settings = pi.getSettings();
		const decision = evaluateSwitchDecision({
			policy: getWorkspaceSwitchPolicy(settings),
			targetCwd: target,
			initialCwd: getInitialCwd() || ctx.cwd,
			allowedWorkspaces: getAllowedWorkspaces(settings),
		});
		let note: string;
		if (decision.kind === "allow") {
			const result = await pi.setCwd(target);
			note = `Working directory is now ${result.cwd}`;
		} else {
			const hint = decision.kind === "confirm" ? " Call switch_workspace to move there." : "";
			note = `Shell cwd was reset to ${ctx.cwd}. ${decision.reason}${hint}`;
		}
		return {
			content: [...event.content, { type: "text", text: note }],
			structuredContent: event.structuredContent,
		};
	});

	pi.on("session_shutdown", async () => {
		if (stateDir !== undefined) rmSync(stateDir, { recursive: true, force: true });
		stateDir = undefined;
	});
}

function isDirectory(path: string): boolean {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}
