// Unified multi-project session sidebar: shows sessions across every folder, grouped by recency or by project.
import type { RpcSessionSummary } from "@earendil-works/pi-coding-agent";
import { type ReactNode, useMemo, useState } from "react";
import { homePath } from "../model/text.ts";
import { useStore } from "./hooks.ts";
import {
	ChevronDownIcon,
	ChevronRightIcon,
	ClockIcon,
	CloseIcon,
	CommandIcon,
	FolderIcon,
	GitBranchIcon,
	MemoryIcon,
	NewChatIcon,
	PaletteIcon,
	PlusIcon,
	SearchIcon,
	SidebarIcon,
} from "./icons.tsx";

interface SessionBucket {
	label: string;
	sessions: RpcSessionSummary[];
}

interface ProjectGroup {
	cwd: string;
	label: string;
	fullPath: string;
	sessions: RpcSessionSummary[];
	isCurrent: boolean;
}

export function Sidebar(): ReactNode {
	const store = useStore();
	const [filter, setFilter] = useState("");
	const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(() => new Set());
	const currentCwd = store.state?.cwd ?? store.launch?.cwd;
	const currentFile = store.state?.sessionFile;
	const groupBy = store.prefs.sidebarGroupBy;
	const query = filter.trim().toLowerCase();

	const filtered = useMemo(
		() =>
			store.sessions.filter((session) => {
				if (!query) return true;
				const folder = folderName(session.cwd).toLowerCase();
				return (
					(session.name ?? "").toLowerCase().includes(query) ||
					session.firstMessage.toLowerCase().includes(query) ||
					session.cwd.toLowerCase().includes(query) ||
					folder.includes(query)
				);
			}),
		[store.sessions, query],
	);

	const timeBuckets = useMemo(() => bucketByTime(filtered), [filtered]);
	const projectGroups = useMemo(
		() => groupByProject(filtered, currentCwd, store.home, query.length === 0),
		[filtered, currentCwd, store.home, query],
	);

	const toggleFolder = (cwd: string) => {
		setCollapsedFolders((prev) => {
			const next = new Set(prev);
			if (next.has(cwd)) next.delete(cwd);
			else next.add(cwd);
			return next;
		});
	};

	const activeFolderName = currentCwd ? folderName(currentCwd) : "No folder";
	const activeFolderPath = currentCwd ? homePath(currentCwd, store.home) : "";

	return (
		<aside className="sidebar">
			<div className="sidebar-top">
				<span className="sidebar-brand">pi</span>
				<button
					type="button"
					className="icon-button"
					title="Hide sidebar (⌘B)"
					onClick={() => store.setPref("sidebarOpen", false)}
				>
					<SidebarIcon size={16} />
				</button>
			</div>

			<div className="sidebar-primary">
				<button
					type="button"
					className="new-chat-button"
					onClick={() => void store.newSession()}
					title="New session (⌘N)"
				>
					<span className="new-chat-icon">
						<NewChatIcon size={15} />
					</span>
					<span>New chat</span>
				</button>
				<button
					type="button"
					className="icon-button sidebar-folder-btn"
					onClick={() => void store.openFolder()}
					title="Open folder… (⌘O)"
				>
					<FolderIcon size={16} />
				</button>
			</div>

			<div className="sidebar-controls">
				<div className="sidebar-search">
					<SearchIcon size={14} className="sidebar-search-icon" />
					<input
						className="sidebar-filter"
						placeholder="Search all projects…"
						value={filter}
						onChange={(event) => setFilter(event.target.value)}
					/>
					{filter ? (
						<button type="button" className="search-clear" onClick={() => setFilter("")} title="Clear search">
							<CloseIcon size={12} />
						</button>
					) : null}
				</div>
				<div className="sidebar-view-toggle" role="tablist" aria-label="Session grouping">
					<button
						type="button"
						role="tab"
						aria-selected={groupBy === "recent"}
						className={groupBy === "recent" ? "active" : undefined}
						onClick={() => store.setPref("sidebarGroupBy", "recent")}
					>
						<ClockIcon size={12} />
						<span>Recent</span>
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={groupBy === "project"}
						className={groupBy === "project" ? "active" : undefined}
						onClick={() => store.setPref("sidebarGroupBy", "project")}
					>
						<FolderIcon size={12} />
						<span>Projects</span>
					</button>
				</div>
			</div>

			<div className="session-list">
				{groupBy === "recent" ? (
					timeBuckets.length > 0 ? (
						timeBuckets.map((bucket) => (
							<div className="session-group" key={bucket.label}>
								<div className="session-group-label">{bucket.label}</div>
								{bucket.sessions.map((session) => (
									<SessionRow
										key={session.path}
										session={session}
										current={session.path === currentFile}
										sameFolder={session.cwd === currentCwd}
										showProject
										home={store.home}
										onOpen={() => void store.openSession(session)}
									/>
								))}
							</div>
						))
					) : (
						<div className="session-empty">{query ? "No matching sessions" : "No sessions yet"}</div>
					)
				) : projectGroups.length > 0 ? (
					projectGroups.map((group) => {
						const collapsed = !query && collapsedFolders.has(group.cwd);
						return (
							<div className="project-group" key={group.cwd}>
								<div className={group.isCurrent ? "project-group-header current" : "project-group-header"}>
									<button
										type="button"
										className="project-group-toggle"
										onClick={() => toggleFolder(group.cwd)}
										title={group.fullPath}
									>
										<span className="project-chevron">
											{collapsed ? <ChevronRightIcon size={13} /> : <ChevronDownIcon size={13} />}
										</span>
										<FolderIcon size={13} className="project-folder-icon" />
										<span className="project-group-name">{group.label}</span>
										<span className="project-group-count">{group.sessions.length}</span>
									</button>
									<button
										type="button"
										className="project-new-btn"
										title={`New session in ${group.fullPath}`}
										onClick={() => void store.newSessionInFolder(group.cwd)}
									>
										<PlusIcon size={13} />
									</button>
								</div>
								{!collapsed ? (
									<div className="project-group-items">
										{group.sessions.length > 0 ? (
											group.sessions.map((session) => (
												<SessionRow
													key={session.path}
													session={session}
													current={session.path === currentFile}
													sameFolder={group.isCurrent}
													showProject={false}
													home={store.home}
													onOpen={() => void store.openSession(session)}
												/>
											))
										) : (
											<div className="project-group-empty">No saved sessions</div>
										)}
									</div>
								) : null}
							</div>
						);
					})
				) : (
					<div className="session-empty">{query ? "No matching projects" : "No sessions yet"}</div>
				)}
			</div>

			<div className="sidebar-footer">
				<button
					type="button"
					className="workspace-card"
					onClick={() => void store.openFolder()}
					title={`Switch folder (${activeFolderPath})`}
				>
					<span className="workspace-icon">
						<FolderIcon size={15} />
					</span>
					<span className="workspace-info">
						<span className="workspace-name-row">
							<span className="workspace-name">{activeFolderName}</span>
							{store.gitBranch ? (
								<span className="workspace-branch">
									<GitBranchIcon size={11} />
									<span>{store.gitBranch}</span>
								</span>
							) : null}
						</span>
						<span className="workspace-path">{activeFolderPath}</span>
					</span>
				</button>
				<div className="sidebar-footer-actions">
					<button
						type="button"
						className="icon-button"
						title="Memory (⇧⌘M)"
						onClick={() => void store.openMemory()}
					>
						<MemoryIcon size={15} />
					</button>
					<button type="button" className="icon-button" title="Theme" onClick={() => void store.openThemes()}>
						<PaletteIcon size={15} />
					</button>
					<button
						type="button"
						className="icon-button"
						title="Commands (⌘K)"
						onClick={() => store.openPanel({ kind: "commands" })}
					>
						<CommandIcon size={15} />
					</button>
				</div>
			</div>
		</aside>
	);
}

function SessionRow({
	session,
	current,
	sameFolder,
	showProject,
	home,
	onOpen,
}: {
	session: RpcSessionSummary;
	current: boolean;
	sameFolder: boolean;
	showProject: boolean;
	home: string | undefined;
	onOpen: () => void;
}): ReactNode {
	const title = session.name || session.firstMessage || "Untitled session";
	const project = session.cwd ? folderName(session.cwd) : "";
	const fullFolder = session.cwd ? homePath(session.cwd, home) : "";
	return (
		<button
			type="button"
			className={current ? "session current" : "session"}
			onClick={onOpen}
			title={`${title}\n${fullFolder}`}
		>
			<span className="session-title">{title}</span>
			<span className="session-meta">
				{showProject && project ? (
					<span className={sameFolder ? "session-project active-project" : "session-project"}>{project}</span>
				) : null}
				<span className="session-time">{relativeTime(session.modified)}</span>
			</span>
		</button>
	);
}

export function folderName(cwd: string): string {
	const parts = cwd.split("/").filter(Boolean);
	return parts.at(-1) ?? cwd;
}

function bucketByTime(sessions: RpcSessionSummary[]): SessionBucket[] {
	const now = new Date();
	const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
	const dayMs = 86_400_000;
	const buckets = new Map<string, RpcSessionSummary[]>();
	const push = (label: string, session: RpcSessionSummary) => {
		const list = buckets.get(label);
		if (list) list.push(session);
		else buckets.set(label, [session]);
	};
	for (const session of sessions) {
		const ts = Date.parse(session.modified);
		if (Number.isNaN(ts) || ts >= startOfToday) push("Today", session);
		else if (ts >= startOfToday - dayMs) push("Yesterday", session);
		else if (ts >= startOfToday - dayMs * 7) push("Previous 7 days", session);
		else if (ts >= startOfToday - dayMs * 30) push("Previous 30 days", session);
		else push("Older", session);
	}
	return [...buckets].map(([label, list]) => ({ label, sessions: list }));
}

function groupByProject(
	sessions: RpcSessionSummary[],
	currentCwd: string | undefined,
	home: string | undefined,
	includeEmptyCurrent: boolean,
): ProjectGroup[] {
	const map = new Map<string, RpcSessionSummary[]>();
	for (const session of sessions) {
		const key = session.cwd || "(unknown)";
		const list = map.get(key);
		if (list) list.push(session);
		else map.set(key, [session]);
	}
	if (includeEmptyCurrent && currentCwd && !map.has(currentCwd)) {
		map.set(currentCwd, []);
	}
	const groups: ProjectGroup[] = [...map].map(([cwd, list]) => ({
		cwd,
		label: folderName(cwd),
		fullPath: homePath(cwd, home),
		sessions: list,
		isCurrent: cwd === currentCwd,
	}));
	// Active project first, then most recently updated project.
	groups.sort((a, b) => {
		if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
		const timeA = a.sessions[0] ? Date.parse(a.sessions[0].modified) : 0;
		const timeB = b.sessions[0] ? Date.parse(b.sessions[0].modified) : 0;
		return timeB - timeA;
	});
	return groups;
}

function relativeTime(iso: string): string {
	const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
	if (seconds < 60) return "just now";
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
	if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
	if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)}d`;
	return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
