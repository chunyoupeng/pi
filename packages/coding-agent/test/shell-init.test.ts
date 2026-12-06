import { execFileSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	attachHostCwdSync,
	generateShellInitScript,
	HOST_CWD_FILE_ENV,
	takeHostCwdFile,
	writeHostCwd,
} from "../src/cli/shell-init.ts";
import type { AgentSessionEvent } from "../src/core/agent-session.ts";

describe("shell-init host cwd sync", () => {
	const tempDirs: string[] = [];

	afterEach(() => {
		while (tempDirs.length > 0) {
			rmSync(tempDirs.pop()!, { recursive: true, force: true });
		}
	});

	it("consumes and removes PI_CWD_FILE from env so child processes do not inherit it", () => {
		const env: NodeJS.ProcessEnv = { [HOST_CWD_FILE_ENV]: "  /tmp/pi-cwd.123  " };
		expect(takeHostCwdFile(env)).toBe("/tmp/pi-cwd.123");
		expect(HOST_CWD_FILE_ENV in env).toBe(false);
		expect(takeHostCwdFile(env)).toBeUndefined();
	});

	it("writes target cwd, clears when returning to baseline, and ignores missing paths", () => {
		const root = mkdtempSync(join(tmpdir(), "pi-shell-init-"));
		tempDirs.push(root);
		const cwdFile = join(root, "cwd.txt");
		const dirA = join(root, "dir-a");
		const dirB = join(root, "dir b");
		mkdirSync(dirA);
		mkdirSync(dirB);

		writeHostCwd(cwdFile, dirA, dirA);
		expect(readFileSync(cwdFile, "utf8")).toBe("");

		writeHostCwd(cwdFile, dirB, dirA);
		expect(readFileSync(cwdFile, "utf8")).toBe(`${dirB}\n`);

		writeHostCwd(cwdFile, dirA, dirA);
		expect(readFileSync(cwdFile, "utf8")).toBe("");

		// Missing parent directory should not throw.
		expect(() => writeHostCwd(join(root, "no-such-dir", "cwd.txt"), dirB, dirA)).not.toThrow();
	});

	it("tracks initial differing cwd and cwd_changed events via attachHostCwdSync", () => {
		const root = mkdtempSync(join(tmpdir(), "pi-shell-sync-"));
		tempDirs.push(root);
		const cwdFile = join(root, "cwd.txt");
		const dirA = join(root, "dir-a");
		const dirB = join(root, "dir-b");
		mkdirSync(dirA);
		mkdirSync(dirB);

		let listener: ((event: AgentSessionEvent) => void) | undefined;
		const session = {
			cwd: dirB,
			subscribe(fn: (event: AgentSessionEvent) => void) {
				listener = fn;
				return () => {
					listener = undefined;
				};
			},
		};

		// Resumed session starting in dirB while host launched in dirA writes dirB immediately.
		const unsub = attachHostCwdSync(session, cwdFile, dirA);
		expect(readFileSync(cwdFile, "utf8")).toBe(`${dirB}\n`);

		// Switching back to dirA clears the file.
		listener?.({ type: "cwd_changed", previousCwd: dirB, cwd: dirA });
		expect(readFileSync(cwdFile, "utf8")).toBe("");

		// Switching to dirB again writes dirB.
		listener?.({ type: "cwd_changed", previousCwd: dirA, cwd: dirB });
		expect(readFileSync(cwdFile, "utf8")).toBe(`${dirB}\n`);

		unsub();
	});

	it("generates fish wrapper script with expected guards", () => {
		const script = generateShellInitScript("fish");
		expect(script).toContain("function pi --wraps pi");
		expect(script).toContain(`${HOST_CWD_FILE_ENV}="$tmp"`);
		expect(script).toContain('builtin cd -- "$cwd"');
	});

	if (process.platform !== "win32") {
		for (const shell of ["zsh", "bash"] as const) {
			it(`executes generated ${shell} wrapper to cd into spaces path, preserve exit code, and clean up temp file`, () => {
				const shellBin = shell === "zsh" ? "/bin/zsh" : "/bin/bash";
				if (!existsSync(shellBin)) return;

				const root = mkdtempSync(join(tmpdir(), `pi-shell-e2e-${shell}-`));
				tempDirs.push(root);
				const binDir = join(root, "bin");
				const startDir = join(root, "start");
				const targetDir = join(root, "target with spaces");
				const tmpArea = join(root, "tmp");
				mkdirSync(binDir);
				mkdirSync(startDir);
				mkdirSync(targetDir);
				mkdirSync(tmpArea);

				// Stub `pi` executable that writes STUB_TARGET_CWD into PI_CWD_FILE and exits with STUB_EXIT_CODE.
				const stubPi = join(binDir, "pi");
				writeFileSync(
					stubPi,
					`#!/bin/sh
if [ -n "$STUB_TARGET_CWD" ] && [ -n "$PI_CWD_FILE" ]; then
  printf '%s\\n' "$STUB_TARGET_CWD" > "$PI_CWD_FILE"
fi
exit "\${STUB_EXIT_CODE:-0}"
`,
					"utf8",
				);
				chmodSync(stubPi, 0o755);

				const wrapper = generateShellInitScript(shell);
				const script = `
set +e
export PATH="${binDir}:$PATH"
export TMPDIR="${tmpArea}"
${wrapper}
cd "${startDir}"
STUB_TARGET_CWD="${targetDir}" STUB_EXIT_CODE=42 pi
rc=$?
printf 'RC=%s\\nPWD=%s\\n' "$rc" "$(pwd -P)"
`;
				const stdout = execFileSync(shellBin, ["-c", script], { encoding: "utf8" });
				expect(stdout).toContain("RC=42\n");
				expect(stdout).toContain(`PWD=${realpathSync(targetDir)}\n`);
				// Verify no leftover temp files remain in tmpArea.
				const leftovers = execFileSync("/bin/ls", ["-A", tmpArea], { encoding: "utf8" }).trim();
				expect(leftovers).toBe("");
			});
		}
	}
});
