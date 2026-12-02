// Stored sessions of this folder or of every folder, newest first; a click opens one.
import { type ReactNode, useState } from "react";
import { homePath } from "../model/text.ts";
import { useStore } from "./hooks.ts";

export function Sidebar(): ReactNode {
	const store = useStore();
	const [filter, setFilter] = useState("");
	const query = filter.trim().toLowerCase();
	const sessions = store.sessions.filter(
		(session) =>
			!query ||
			(session.name ?? "").toLowerCase().includes(query) ||
			session.firstMessage.toLowerCase().includes(query) ||
			session.cwd.toLowerCase().includes(query),
	);
	return (
		<aside className="sidebar">
			<div className="sidebar-actions">
				<button type="button" className="primary-button" onClick={() => void store.newSession()}>
					New session
				</button>
				<button
					type="button"
					className="secondary-button"
					onClick={() => void store.openFolder()}
					title="Open folder (⌘O)"
				>
					Open folder…
				</button>
			</div>
			<div className="segmented">
				<button
					type="button"
					className={store.prefs.sessionScope === "cwd" ? "active" : undefined}
					onClick={() => store.setPref("sessionScope", "cwd")}
				>
					This folder
				</button>
				<button
					type="button"
					className={store.prefs.sessionScope === "all" ? "active" : undefined}
					onClick={() => store.setPref("sessionScope", "all")}
				>
					All
				</button>
			</div>
			<input
				className="sidebar-filter"
				placeholder="Filter sessions"
				value={filter}
				onChange={(event) => setFilter(event.target.value)}
			/>
			<div className="session-list">
				{sessions.map((session) => (
					<button
						type="button"
						key={session.path}
						className={session.path === store.state?.sessionFile ? "session current" : "session"}
						onClick={() => void store.openSession(session)}
						title={session.path}
					>
						<span className="session-title">{session.name ?? (session.firstMessage || "(empty session)")}</span>
						<span className="session-meta">
							{store.prefs.sessionScope === "all" ? `${homePath(session.cwd, store.home)} · ` : ""}
							{relativeTime(session.modified)} · {session.messageCount} msgs
						</span>
					</button>
				))}
				{sessions.length === 0 ? <div className="dim session-empty">No sessions</div> : null}
			</div>
		</aside>
	);
}

function relativeTime(iso: string): string {
	const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
	if (seconds < 60) return "just now";
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
	if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
	if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)}d ago`;
	return new Date(iso).toLocaleDateString();
}
