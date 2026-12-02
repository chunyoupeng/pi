// Renderer entry: creates the window's store over `window.pi` and mounts the app.
import { createRoot } from "react-dom/client";
import type { DesktopApi } from "../shared/ipc.ts";
import { App } from "./app.tsx";
import { StoreContext } from "./components/hooks.ts";
import { AppStore } from "./model/app-store.ts";
import { applyTheme } from "./model/theme.ts";

declare global {
	interface Window {
		pi: DesktopApi;
	}
}

// The stylesheet's own colors for the window's appearance until pi reports its theme.
applyTheme(undefined);
const store = new AppStore(window.pi);

createRoot(document.getElementById("root")!).render(
	<StoreContext.Provider value={store}>
		<App />
	</StoreContext.Provider>,
);
