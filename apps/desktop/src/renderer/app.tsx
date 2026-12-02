// The window layout: full-height multi-project sidebar, sleek topbar, spacious chat, composer, and overlays.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Composer } from "./components/composer.tsx";
import { DialogHost, Toasts } from "./components/dialogs.tsx";
import { Footer, WorkingLine } from "./components/footer.tsx";
import { useStore } from "./components/hooks.ts";
import {
	BarChartIcon,
	CommandIcon,
	DownloadIcon,
	FolderIcon,
	GitBranchIcon,
	MemoryIcon,
	NewChatIcon,
	PaletteIcon,
	SidebarIcon,
	SlidersIcon,
	TreeIcon,
} from "./components/icons.tsx";
import { PanelHost } from "./components/panels.tsx";
import { folderName, Sidebar } from "./components/sidebar.tsx";
import { CustomSurfaceHost, SurfaceSizeReporter, SurfaceSlot } from "./components/surfaces.tsx";
import { TranscriptView } from "./components/transcript-view.tsx";
import { homePath } from "./model/text.ts";

export function App(): ReactNode {
	const store = useStore();
	const status = store.piStatus;
	const sidebarOpen = store.prefs.sidebarOpen;
	return (
		<div className={sidebarOpen ? "app with-sidebar" : "app"}>
			{sidebarOpen ? <Sidebar /> : null}
			<main className="main">
				<Topbar />
				{status?.kind === "exited" ? <ExitedBanner /> : null}
				<TranscriptView />
				<div className="bottom-dock">
					<WorkingLine />
					<Composer />
					<SurfaceSlot kind="footer" />
					<Footer />
				</div>
			</main>
			<SurfaceSizeReporter />
			<PanelHost />
			<CustomSurfaceHost />
			<DialogHost />
			<Toasts />
		</div>
	);
}

function Topbar(): ReactNode {
	const store = useStore();
	const [menuOpen, setMenuOpen] = useState(false);
	const [renaming, setRenaming] = useState(false);
	const [draftName, setDraftName] = useState("");
	const menuRef = useRef<HTMLDivElement>(null);
	const sidebarOpen = store.prefs.sidebarOpen;
	const cwd = store.state?.cwd ?? store.launch?.cwd;
	const sessionTitle = store.state?.sessionName || "New chat";

	useEffect(() => {
		if (!menuOpen) return;
		const onMouseDown = (event: MouseEvent) => {
			if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setMenuOpen(false);
		};
		window.addEventListener("mousedown", onMouseDown);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("mousedown", onMouseDown);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, [menuOpen]);

	const commitRename = () => {
		const trimmed = draftName.trim();
		setRenaming(false);
		if (trimmed && trimmed !== store.state?.sessionName) void store.setSessionName(trimmed);
	};

	return (
		<header className={sidebarOpen ? "topbar" : "topbar sidebar-collapsed"}>
			<div className="topbar-left">
				{!sidebarOpen ? (
					<div className="topbar-nav">
						<button
							type="button"
							className="icon-button"
							title="Show sidebar (⌘B)"
							onClick={() => store.setPref("sidebarOpen", true)}
						>
							<SidebarIcon size={16} />
						</button>
						<button
							type="button"
							className="icon-button"
							title="New chat (⌘N)"
							onClick={() => void store.newSession()}
						>
							<NewChatIcon size={15} />
						</button>
					</div>
				) : null}

				{renaming ? (
					<input
						className="topbar-title-input"
						value={draftName}
						onChange={(event) => setDraftName(event.target.value)}
						onBlur={commitRename}
						onKeyDown={(event) => {
							if (event.key === "Enter") commitRename();
							if (event.key === "Escape") setRenaming(false);
						}}
						// biome-ignore lint/a11y/noAutofocus: inline rename field activated by user click.
						autoFocus
					/>
				) : (
					<button
						type="button"
						className="topbar-title"
						title="Click to rename session"
						onClick={() => {
							setDraftName(store.state?.sessionName ?? "");
							setRenaming(true);
						}}
					>
						{sessionTitle}
					</button>
				)}

				{cwd ? (
					<button
						type="button"
						className="topbar-project-pill"
						title={`${homePath(cwd, store.home)} — click to open another folder`}
						onClick={() => void store.openFolder()}
					>
						<FolderIcon size={12} />
						<span>{folderName(cwd)}</span>
						{store.gitBranch ? (
							<>
								<span className="pill-sep">·</span>
								<GitBranchIcon size={11} />
								<span className="pill-branch">{store.gitBranch}</span>
							</>
						) : null}
					</button>
				) : null}
			</div>

			<div className="topbar-right">
				<button
					type="button"
					className="icon-button"
					title="Session tree (⇧⌘T)"
					onClick={() => void store.openTree()}
				>
					<TreeIcon size={16} />
				</button>

				<div className="popover-anchor" ref={menuRef}>
					<button
						type="button"
						className={menuOpen ? "icon-button active" : "icon-button"}
						title="Display & session options"
						onClick={() => setMenuOpen((open) => !open)}
					>
						<SlidersIcon size={16} />
					</button>
					{menuOpen ? (
						<div className="popover-menu">
							<div className="popover-section-label">Display</div>
							<ToggleRow
								label="Expand tool output"
								shortcut="⌘E"
								checked={store.prefs.toolsExpanded}
								onChange={(checked) => store.setPref("toolsExpanded", checked)}
							/>
							<ToggleRow
								label="Show thinking"
								shortcut="⇧⌘E"
								checked={store.prefs.showThinking}
								onChange={(checked) => store.setPref("showThinking", checked)}
							/>
							<ToggleRow
								label="Fold finished tools"
								checked={store.prefs.collapseFinished}
								onChange={(checked) => store.setPref("collapseFinished", checked)}
							/>
							<div className="popover-divider" />
							<div className="popover-section-label">Workspace</div>
							<button
								type="button"
								className="popover-item"
								onClick={() => {
									setMenuOpen(false);
									void store.openStats();
								}}
							>
								<BarChartIcon size={14} />
								<span>Session stats</span>
							</button>
							<button
								type="button"
								className="popover-item"
								onClick={() => {
									setMenuOpen(false);
									void store.openMemory();
								}}
							>
								<MemoryIcon size={14} />
								<span>Memory</span>
								<span className="shortcut">⇧⌘M</span>
							</button>
							<button
								type="button"
								className="popover-item"
								onClick={() => {
									setMenuOpen(false);
									void store.openThemes();
								}}
							>
								<PaletteIcon size={14} />
								<span>Theme…</span>
							</button>
							<button
								type="button"
								className="popover-item"
								onClick={() => {
									setMenuOpen(false);
									void store.exportHtml();
								}}
							>
								<DownloadIcon size={14} />
								<span>Export as HTML</span>
							</button>
						</div>
					) : null}
				</div>

				<button
					type="button"
					className="icon-button"
					title="Command palette (⌘K)"
					onClick={() => store.openPanel({ kind: "commands" })}
				>
					<CommandIcon size={15} />
				</button>
			</div>
		</header>
	);
}

function ToggleRow({
	label,
	shortcut,
	checked,
	onChange,
}: {
	label: string;
	shortcut?: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
}): ReactNode {
	return (
		<button type="button" className="popover-toggle" onClick={() => onChange(!checked)}>
			<span className="popover-toggle-text">
				<span>{label}</span>
				{shortcut ? <span className="shortcut">{shortcut}</span> : null}
			</span>
			<span className={checked ? "switch on" : "switch"} aria-hidden="true">
				<span className="switch-thumb" />
			</span>
		</button>
	);
}

function ExitedBanner(): ReactNode {
	const store = useStore();
	const status = store.piStatus;
	if (status?.kind !== "exited") return null;
	return (
		<div className="exited-banner">
			<div className="exited-banner-row">
				<span>pi exited ({status.signal ?? `code ${status.code}`}).</span>
				<button
					type="button"
					className="secondary-button"
					onClick={() => void store.api.restart({ cwd: status.cwd, sessionPath: store.state?.sessionFile })}
				>
					Restart
				</button>
			</div>
			{status.stderr.trim() ? <pre className="tool-output error">{status.stderr.trim()}</pre> : null}
		</div>
	);
}
