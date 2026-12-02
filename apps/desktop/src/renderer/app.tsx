// The window layout: sessions sidebar, chat, working line, composer and footer, with panels, dialogs and toasts.
import type { ReactNode } from "react";
import { Composer } from "./components/composer.tsx";
import { DialogHost, Toasts } from "./components/dialogs.tsx";
import { Footer, WorkingLine } from "./components/footer.tsx";
import { useStore } from "./components/hooks.ts";
import { PanelHost } from "./components/panels.tsx";
import { Sidebar } from "./components/sidebar.tsx";
import { CustomSurfaceHost, SurfaceSizeReporter, SurfaceSlot } from "./components/surfaces.tsx";
import { TranscriptView } from "./components/transcript-view.tsx";

export function App(): ReactNode {
	const store = useStore();
	const status = store.piStatus;
	return (
		<div className={store.prefs.sidebarOpen ? "app with-sidebar" : "app"}>
			<div className="titlebar">
				<button
					type="button"
					className="icon-button"
					title="Toggle sidebar (⌘B)"
					onClick={() => store.setPref("sidebarOpen", !store.prefs.sidebarOpen)}
				>
					☰
				</button>
				<span className="titlebar-title">{store.state?.sessionName ?? "pi"}</span>
				<span className="titlebar-actions">
					<label className="checkbox" title="Expand tool output (⌘E)">
						<input
							type="checkbox"
							checked={store.prefs.toolsExpanded}
							onChange={(event) => store.setPref("toolsExpanded", event.target.checked)}
						/>
						expand tools
					</label>
					<label className="checkbox" title="Show thinking (⇧⌘E)">
						<input
							type="checkbox"
							checked={store.prefs.showThinking}
							onChange={(event) => store.setPref("showThinking", event.target.checked)}
						/>
						thinking
					</label>
					<label className="checkbox" title="Fold finished tool output at the end of each run">
						<input
							type="checkbox"
							checked={store.prefs.collapseFinished}
							onChange={(event) => store.setPref("collapseFinished", event.target.checked)}
						/>
						fold finished
					</label>
					<button
						type="button"
						className="icon-button"
						title="Memory (⇧⌘M)"
						onClick={() => void store.openMemory()}
					>
						◈
					</button>
					<button type="button" className="icon-button" title="Theme" onClick={() => void store.openThemes()}>
						◐
					</button>
					<button
						type="button"
						className="icon-button"
						title="Commands (⌘K)"
						onClick={() => store.openPanel({ kind: "commands" })}
					>
						⌘
					</button>
				</span>
			</div>
			{store.prefs.sidebarOpen ? <Sidebar /> : null}
			<main className="main">
				{status?.kind === "exited" ? <ExitedBanner /> : null}
				<TranscriptView />
				<WorkingLine />
				<Composer />
				<SurfaceSlot kind="footer" />
				<Footer />
			</main>
			<SurfaceSizeReporter />
			<PanelHost />
			<CustomSurfaceHost />
			<DialogHost />
			<Toasts />
		</div>
	);
}

function ExitedBanner(): ReactNode {
	const store = useStore();
	const status = store.piStatus;
	if (status?.kind !== "exited") return null;
	return (
		<div className="exited-banner">
			<div>
				pi exited ({status.signal ?? `code ${status.code}`}).{" "}
				<button
					type="button"
					className="link-button"
					onClick={() => void store.api.restart({ cwd: status.cwd, sessionPath: store.state?.sessionFile })}
				>
					Restart
				</button>
			</div>
			{status.stderr.trim() ? <pre className="tool-output error">{status.stderr.trim()}</pre> : null}
		</div>
	);
}
