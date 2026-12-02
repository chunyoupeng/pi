import type { Component } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { RpcSurfaces } from "../src/modes/rpc/rpc-surfaces.ts";
import type { RpcExtensionUIRequest } from "../src/modes/rpc/rpc-types.ts";

type SurfaceRequest = Extract<RpcExtensionUIRequest, { method: "surface" }>;

/** A component that shows the keys it received, one per line, and the width it rendered at. */
class KeyLog implements Component {
	readonly keys: string[] = [];
	disposed = false;

	render(width: number): string[] {
		return [`width ${width}`, ...this.keys];
	}

	handleInput(data: string): void {
		this.keys.push(JSON.stringify(data));
	}

	invalidate(): void {}

	dispose(): void {
		this.disposed = true;
	}
}

function collect(): { surfaces: RpcSurfaces; frames: SurfaceRequest[] } {
	const frames: SurfaceRequest[] = [];
	const surfaces = new RpcSurfaces((request) => {
		if (request.method === "surface") frames.push(request);
	});
	return { surfaces, frames };
}

describe("RpcSurfaces", () => {
	it("defers keyed surfaces until the client reports its size, then renders at that width", async () => {
		const { surfaces, frames } = collect();
		surfaces.show("footer", undefined, undefined, () => new KeyLog());
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(surfaces.enabled).toBe(false);
		expect(frames).toHaveLength(0);

		surfaces.resize(64, 20);

		await vi.waitFor(() => expect(frames.at(-1)?.lines).toEqual(["width 64"]));
		expect(frames.at(-1)).toMatchObject({ kind: "footer" });
	});

	it("routes key input to a custom surface and closes it", async () => {
		const { surfaces, frames } = collect();
		surfaces.resize(80, 24);
		const component = new KeyLog();
		const surface = surfaces.openCustom();
		surface.mount(component);
		const id = await vi.waitFor(() => {
			const frame = frames.find((candidate) => candidate.kind === "custom");
			expect(frame).toBeDefined();
			return frame!.id;
		});

		surfaces.input(id, "\x1b[A");
		await vi.waitFor(() => expect(frames.at(-1)?.lines).toEqual(["width 80", JSON.stringify("\x1b[A")]));

		surface.close();
		expect(frames.at(-1)).toMatchObject({ id, lines: undefined });
		expect(component.disposed).toBe(true);
	});

	it("replaces a widget with the same key and drops a deferred one that was removed", async () => {
		const { surfaces, frames } = collect();
		surfaces.show("widget", "gone", "belowEditor", () => new KeyLog());
		surfaces.closeKeyed("widget", "gone");
		surfaces.resize(40, 10);
		const first = new KeyLog();
		surfaces.show("widget", "status", "aboveEditor", () => first);
		surfaces.show("widget", "status", "aboveEditor", () => new KeyLog());

		await vi.waitFor(() => expect(frames.filter((frame) => frame.lines !== undefined).length).toBeGreaterThan(0));
		expect(first.disposed).toBe(true);
		expect(frames.some((frame) => frame.key === "gone")).toBe(false);
	});
});
