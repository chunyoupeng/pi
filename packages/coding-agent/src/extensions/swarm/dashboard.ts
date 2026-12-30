import { serveDashboard } from "../../core/dashboard-server.ts";
import type { SwarmManager } from "./manager.ts";
import { swarmPage } from "./page.ts";
import {
	COORDINATOR_NAME,
	type SwarmBoardPost,
	type SwarmMemberSnapshot,
	type SwarmSnapshot,
	type SwarmTranscriptItem,
	USER_AUTHOR,
} from "./types.ts";

export const SWARM_WEB_MESSAGE_LIMIT = 16_000;
const POST_PAGE_SIZE = 200;
const LIVE_CARD_TRANSCRIPT_LIMIT = 8;
const INSPECT_TRANSCRIPT_LIMIT = 80;

export type SwarmWebMemberSnapshot = Omit<SwarmMemberSnapshot, "sessionFile"> & {
	recentTranscript: SwarmTranscriptItem[];
};

export interface SwarmWebSnapshot extends Omit<SwarmSnapshot, "members"> {
	members: SwarmWebMemberSnapshot[];
}

export interface SwarmWebInspectedWorker {
	name: string;
	transcript: SwarmTranscriptItem[];
}

export interface SwarmWebState {
	swarm: SwarmWebSnapshot | null;
	latest: number;
	posts: SwarmBoardPost[];
	inspected: SwarmWebInspectedWorker | null;
}

export interface ServeSwarmOptions {
	manager: SwarmManager;
	killWorker?: (name: string, force: boolean) => Promise<void>;
}

/** Serve a live local web dashboard for a Swarm over an unguessable loopback URL. */
export async function serveSwarm(options: ServeSwarmOptions) {
	const { manager } = options;

	function latestSeq(): number {
		const posts = manager.getPosts();
		return posts.length > 0 ? posts[posts.length - 1]!.seq : 0;
	}

	function buildState(after: number, params: URLSearchParams): SwarmWebState {
		const snap = manager.getSnapshot();
		if (!snap) {
			return { swarm: null, latest: 0, posts: [], inspected: null };
		}

		const allPosts = manager.getPosts();
		const latest = allPosts.length > 0 ? allPosts[allPosts.length - 1]!.seq : 0;
		const posts = allPosts.filter((post) => post.seq > after).slice(0, POST_PAGE_SIZE);

		const members: SwarmWebMemberSnapshot[] = snap.members.map((member) => {
			const { sessionFile: _sessionFile, ...publicMember } = member;
			const recentTranscript =
				member.role === "worker"
					? [...manager.getLiveWorkerTranscript(member.name, LIVE_CARD_TRANSCRIPT_LIMIT)]
					: [];
			return { ...publicMember, recentTranscript };
		});

		let inspected: SwarmWebInspectedWorker | null = null;
		const inspectTarget = params.get("inspect")?.trim().replace(/^@/, "");
		if (inspectTarget) {
			const targetMember = snap.members.find((m) => m.name === inspectTarget && m.role === "worker");
			if (targetMember) {
				inspected = {
					name: targetMember.name,
					transcript: [...manager.getWorkerTranscript(targetMember.name, INSPECT_TRANSCRIPT_LIMIT)],
				};
			}
		}

		return {
			swarm: { ...snap, members },
			latest,
			posts,
			inspected,
		};
	}

	const server = await serveDashboard({
		page: swarmPage(SWARM_WEB_MESSAGE_LIMIT),
		snapshot: buildState,
		latest: latestSeq,
		actions: {
			message(data) {
				if (!manager.hasSwarm()) return 409;
				if (!("text" in data) || typeof data.text !== "string") return 400;
				const trimmed = data.text.trim();
				if (!trimmed || trimmed.length > SWARM_WEB_MESSAGE_LIMIT) return 400;
				const steer = "steer" in data && data.steer === true;
				manager.postMessage(USER_AUTHOR, trimmed, { steer });
				return 204;
			},
			stop(data) {
				if (!manager.hasSwarm()) return 409;
				if ("name" in data && data.name !== undefined) {
					if (typeof data.name !== "string" || !data.name.trim()) return 400;
					return manager.stopWorker(data.name) ? 204 : 409;
				}
				manager.stopAllWorkers();
				return 204;
			},
			async kill(data) {
				if (!manager.hasSwarm() || !options.killWorker) return 409;
				if (!("name" in data) || typeof data.name !== "string") return 400;
				const name = data.name.trim().replace(/^@/, "");
				if (!name || name === COORDINATOR_NAME) return 400;
				const force = "force" in data && data.force === true;
				try {
					await options.killWorker(name, force);
					return 204;
				} catch (err) {
					return {
						status: 409,
						body: { error: err instanceof Error ? err.message : String(err) },
					};
				}
			},
		},
	});

	const unsubscribe = manager.subscribe(() => {
		server.notify();
	});

	return {
		url: server.url,
		notify: server.notify,
		close() {
			unsubscribe();
			server.close();
		},
	};
}
