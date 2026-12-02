// React bindings for the window's store, and the clock that drives blinking and rolling rows.
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { AppStore } from "../model/app-store.ts";
import type { ClickExpansion } from "../model/transcript.ts";

export const StoreContext = createContext<AppStore | undefined>(undefined);

/** The window's store; the calling component re-renders on every store change. */
export function useStore(): AppStore {
	const store = useContext(StoreContext)!;
	useSyncExternalStore(
		(listener) => store.subscribe(listener),
		() => store.version,
	);
	return store;
}

/** The window's store without subscribing to its changes, for components that re-render through their props. */
export function useStoreRef(): AppStore {
	return useContext(StoreContext)!;
}

/** The current time, refreshed every `intervalMs` while `active`. */
export function useNow(active: boolean, intervalMs = 250): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!active) return;
		const timer = setInterval(() => setNow(Date.now()), intervalMs);
		return () => clearInterval(timer);
	}, [active, intervalMs]);
	return active ? now : Date.now();
}

/** Expanded state for one render: a click on the row wins until the global toggle changes. */
export function effectiveExpanded(clicked: ClickExpansion | undefined, globalExpanded: boolean): boolean {
	return clicked && clicked.global === globalExpanded ? clicked.expanded : globalExpanded;
}

/** A click toggles a row against the global state it was clicked under. */
export function toggledExpansion(clicked: ClickExpansion | undefined, globalExpanded: boolean): ClickExpansion {
	return { expanded: !effectiveExpanded(clicked, globalExpanded), global: globalExpanded };
}

/** Running rows blink: on for one interval, off for the next, like interactive mode's bullet. */
export function blinkOn(now: number): boolean {
	return Math.floor(now / 500) % 2 === 0;
}
