/**
 * Host shell working-directory integration.
 *
 * A child process cannot change its parent shell's cwd directly. Instead, a shell wrapper created by
 * `pi shell-init <shell>` allocates a temp file and passes its path in `PI_CWD_FILE`. pi consumes
 * and deletes `PI_CWD_FILE` from its own environment at startup (so child shells, subagents, and
 * extensions never inherit it), writes the active session cwd whenever it changes, and the wrapper
 * runs `builtin cd` after pi exits.
 */

import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { APP_NAME } from "../config.ts";
import type { AgentSessionEvent } from "../core/agent-session.ts";
import { pathsEqual } from "../utils/paths.ts";

/** Environment variable through which the host shell wrapper hands pi a temp file for cwd sync. */
export const HOST_CWD_FILE_ENV = "PI_CWD_FILE";

export type SupportedShell = "zsh" | "bash" | "fish";

const SUPPORTED_SHELLS: readonly SupportedShell[] = ["zsh", "bash", "fish"];

function isSupportedShell(value: string): value is SupportedShell {
	return SUPPORTED_SHELLS.includes(value as SupportedShell);
}

/**
 * Read and remove `PI_CWD_FILE` from `env` so child processes spawned by pi never inherit it.
 */
export function takeHostCwdFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
	const raw = env[HOST_CWD_FILE_ENV]?.trim();
	delete env[HOST_CWD_FILE_ENV];
	return raw || undefined;
}

/**
 * Write the active session cwd to the host shell's sync file.
 * Clears the file when the session is back in `baselineCwd` so the host shell stays untouched.
 */
export function writeHostCwd(cwdFile: string, cwd: string, baselineCwd?: string): void {
	const content = baselineCwd && pathsEqual(cwd, baselineCwd) ? "" : `${cwd}\n`;
	try {
		writeFileSync(cwdFile, content, "utf8");
	} catch {
		// Ignore missing/unwritable temp files so host sync never breaks workspace switching.
	}
}

/**
 * Sync a session's current and future working directory changes to the host shell's cwd file.
 */
export function attachHostCwdSync(
	session: { cwd: string; subscribe(listener: (event: AgentSessionEvent) => void): () => void },
	cwdFile: string,
	baselineCwd: string,
): () => void {
	writeHostCwd(cwdFile, session.cwd, baselineCwd);
	return session.subscribe((event) => {
		if (event.type === "cwd_changed") {
			writeHostCwd(cwdFile, event.cwd, baselineCwd);
		}
	});
}

/**
 * Generate a shell wrapper function that syncs the host shell's cwd with pi on exit.
 */
export function generateShellInitScript(shell: SupportedShell, appName = APP_NAME): string {
	switch (shell) {
		case "zsh":
			return `# Sync host shell working directory when ${appName} switches workspaces (/cd, switch_workspace, bash cd).
${appName}() {
  local tmp cwd exit_code
  tmp="$(mktemp "\${TMPDIR:-/tmp}/${appName}-cwd.XXXXXX")" || return $?
  {
    ${HOST_CWD_FILE_ENV}="$tmp" command ${appName} "$@"
    exit_code=$?
    if [[ -s "$tmp" ]]; then
      cwd="$(<"$tmp")"
      if [[ -n "$cwd" && "$cwd" != "$PWD" && -d "$cwd" ]]; then
        builtin cd -- "$cwd" || true
      fi
    fi
  } always {
    rm -f -- "$tmp"
  }
  return $exit_code
}
`;
		case "bash":
			return `# Sync host shell working directory when ${appName} switches workspaces (/cd, switch_workspace, bash cd).
${appName}() {
  local tmp cwd exit_code
  tmp="$(mktemp "\${TMPDIR:-/tmp}/${appName}-cwd.XXXXXX")" || return $?
  ${HOST_CWD_FILE_ENV}="$tmp" command ${appName} "$@"
  exit_code=$?
  if [[ -s "$tmp" ]]; then
    cwd="$(<"$tmp")"
    if [[ -n "$cwd" && "$cwd" != "$PWD" && -d "$cwd" ]]; then
      builtin cd -- "$cwd" || true
    fi
  fi
  rm -f -- "$tmp"
  return $exit_code
}
`;
		case "fish":
			return `# Sync host shell working directory when ${appName} switches workspaces (/cd, switch_workspace, bash cd).
function ${appName} --wraps ${appName}
  set -l tmp (mktemp (test -n "$TMPDIR"; and echo "$TMPDIR"; or echo /tmp)/${appName}-cwd.XXXXXX); or return $status
  env ${HOST_CWD_FILE_ENV}="$tmp" command ${appName} $argv
  set -l exit_code $status
  if test -s "$tmp"
    set -l cwd (string collect < "$tmp")
    if test -n "$cwd" -a "$cwd" != "$PWD" -a -d "$cwd"
      builtin cd -- "$cwd"; or true
    end
  end
  rm -f -- "$tmp"
  return $exit_code
end
`;
	}
}

function printShellInitHelp(): void {
	console.log(`Usage:
  ${APP_NAME} shell-init [zsh|bash|fish]

Prints a shell wrapper function so the host shell follows ${APP_NAME}'s working directory
changes (/cd, switch_workspace, bash cd) when ${APP_NAME} exits.

Setup examples:
  # zsh (~/.zshrc)
  eval "$(${APP_NAME} shell-init zsh)"

  # bash (~/.bashrc)
  eval "$(${APP_NAME} shell-init bash)"

  # fish (~/.config/fish/config.fish)
  ${APP_NAME} shell-init fish | source

  # Faster shell startup (cache generated script instead of running ${APP_NAME} on each shell open):
  ${APP_NAME} shell-init zsh > ~/.pi/agent/shell-init.zsh && echo 'source ~/.pi/agent/shell-init.zsh' >> ~/.zshrc`);
}

/**
 * Handle `pi shell-init [zsh|bash|fish]`. Returns true when handled.
 */
export function handleShellInitCommand(args: string[], env: NodeJS.ProcessEnv = process.env): boolean {
	if (args[0] !== "shell-init") {
		return false;
	}

	const rest = args.slice(1);
	if (rest.includes("--help") || rest.includes("-h")) {
		printShellInitHelp();
		return true;
	}

	if (rest.length > 1) {
		console.error(`Error: Too many arguments for shell-init. Expected: ${APP_NAME} shell-init [zsh|bash|fish]`);
		process.exitCode = 1;
		return true;
	}

	const requested = rest[0] ?? basename(env.SHELL ?? "");
	if (!isSupportedShell(requested)) {
		const detail = rest[0] ? `Unsupported shell "${rest[0]}"` : "Could not detect shell from $SHELL";
		console.error(`Error: ${detail}. Supported shells: ${SUPPORTED_SHELLS.join(", ")}`);
		process.exitCode = 1;
		return true;
	}

	process.stdout.write(generateShellInitScript(requested));
	return true;
}
