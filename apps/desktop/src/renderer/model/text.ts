// Plain-text helpers shared by the transcript model and the views: cleaning, paths, durations, counts.

const ANSI_PATTERN = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b[\]_P^][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/gu;

/** Text without terminal escape sequences or control characters other than newline and tab. */
export function cleanText(value: string): string {
	return value.replace(ANSI_PATTERN, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, "");
}

/** `path` as `~/…` when inside `home`, else unchanged. */
export function homePath(path: string, home: string | undefined): string {
	return home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path;
}

/** `path` relative to `cwd` when inside it, `~/…` when inside `home`, else unchanged. */
export function displayPath(path: string, cwd: string, home: string | undefined): string {
	if (!path.startsWith("/")) return path;
	const base = cwd.endsWith("/") ? cwd : `${cwd}/`;
	if (path === cwd) return ".";
	if (path.startsWith(base)) return path.slice(base.length);
	return homePath(path, home);
}

/** `1.2s`, `3m 4s`, `1h 2m 3s`. */
export function formatDuration(ms: number): string {
	const seconds = Math.max(0, ms) / 1000;
	if (seconds < 60) return `${seconds.toFixed(1)}s`;
	const total = Math.floor(seconds);
	const minutes = Math.floor(total / 60);
	if (minutes < 60) return `${minutes}m ${total % 60}s`;
	return `${Math.floor(minutes / 60)}h ${minutes % 60}m ${total % 60}s`;
}

/** `12`, `3.4k`, `1.2M` tokens. */
export function formatTokens(count: number): string {
	if (count < 1000) return String(count);
	if (count < 1_000_000) return `${(count / 1000).toFixed(count < 10_000 ? 1 : 0)}k`;
	return `${(count / 1_000_000).toFixed(1)}M`;
}

/** `1 line`, `2 lines`. */
export function plural(count: number, one: string, many: string): string {
	return `${count} ${count === 1 ? one : many}`;
}

/** Added and removed line counts of display diff lines. */
export function diffCounts(lines: readonly string[]): { added: number; removed: number } {
	let added = 0;
	let removed = 0;
	for (const line of lines) {
		if (line.startsWith("+")) added++;
		else if (line.startsWith("-")) removed++;
	}
	return { added, removed };
}

/** `Added 3 lines, removed 1 line`, as pi's edit result reads. */
export function diffSummary(lines: readonly string[]): string {
	const { added, removed } = diffCounts(lines);
	const parts: string[] = [];
	if (added > 0) parts.push(`Added ${plural(added, "line", "lines")}`);
	if (removed > 0) parts.push(`${parts.length > 0 ? "removed" : "Removed"} ${plural(removed, "line", "lines")}`);
	return parts.length > 0 ? parts.join(", ") : "No changes";
}
