// Skill labels for terminal and desktop tool summaries, including replayed calls.

/** A skill's entry point, not the reference files or scripts alongside it. */
export function skillReadName(path: unknown, cwd = ""): string | undefined {
	if (typeof path !== "string" || !path.endsWith(".md")) return undefined;
	const normalized = path.replaceAll("\\", "/");
	if (normalized === "SKILL.md" || normalized === "./SKILL.md") {
		return cwd.split(/[/\\]/u).at(-1) || "SKILL.md";
	}
	const directory = /(?:^|\/)([^/]+)\/SKILL\.md$/u.exec(normalized);
	if (directory) return directory[1];
	return /(?:^|\/)(?:\.pi(?:\/agent)?|\.agents)\/skills\/([^/]+)\.md$/u.exec(normalized)?.[1];
}

/** Codemode stores a JSON preview, which may have been cut off mid-argument. */
export function nestedSkillReadName(call: { name: string; args: string }): string | undefined {
	if (call.name !== "read" || !call.args.includes(".md")) return undefined;
	try {
		const args: unknown = JSON.parse(call.args);
		if (!args || typeof args !== "object") return undefined;
		const read = args as { file_path?: unknown; path?: unknown };
		return skillReadName(read.file_path ?? read.path);
	} catch {
		return undefined;
	}
}
