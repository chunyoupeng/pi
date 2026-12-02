// Finds how to start `pi`: an app started from Finder or the Dock gets a bare PATH, so the user's login shell supplies it.
import { execFile } from "node:child_process";

/** The executable and environment a window's pi process starts with. */
export interface PiCommandLine {
	file: string;
	env: NodeJS.ProcessEnv;
}

const PATH_MARKER = "__PI_DESKTOP_PATH__";
const SHELL_TIMEOUT_MS = 5000;

/**
 * `PI_DESKTOP_COMMAND` names the executable when set (for example a checkout's `pi-test.sh`); otherwise `pi`
 * is looked up on the PATH of an interactive login shell, the PATH a terminal session would have.
 */
export async function resolvePiCommand(): Promise<PiCommandLine> {
	const path = (await loginShellPath()) ?? process.env.PATH ?? "";
	const env: NodeJS.ProcessEnv = { ...process.env, PATH: path };
	// Electron sets these for its own child processes; pi must run as a plain Node program.
	delete env.ELECTRON_RUN_AS_NODE;
	delete env.ELECTRON_NO_ATTACH_CONSOLE;
	return { file: process.env.PI_DESKTOP_COMMAND ?? "pi", env };
}

/** PATH of an interactive login shell; undefined when the shell fails or prints nothing usable. */
function loginShellPath(): Promise<string | undefined> {
	const shell = process.env.SHELL ?? "/bin/zsh";
	// The marker separates PATH from whatever the shell's startup files print.
	const script = `printf '\\n${PATH_MARKER}%s' "$PATH"`;
	return new Promise((resolve) => {
		execFile(shell, ["-ilc", script], { timeout: SHELL_TIMEOUT_MS, encoding: "utf8" }, (error, stdout) => {
			const index = stdout.lastIndexOf(PATH_MARKER);
			if (error || index < 0) {
				resolve(undefined);
				return;
			}
			const path = stdout.slice(index + PATH_MARKER.length).trim();
			resolve(path.length > 0 ? path : undefined);
		});
	});
}
