// The scrolling chat: memoized items, Claude-style welcome empty state, and a scroll-to-bottom button.
import { memo, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { homePath } from "../model/text.ts";
import type { TranscriptItem } from "../model/transcript.ts";
import { AcpToolView } from "./acp-tool.tsx";
import { ActivityGroupView } from "./activity-group.tsx";
import { CodemodeGroupView } from "./codemode-group.tsx";
import { effectiveExpanded, toggledExpansion, useStore, useStoreRef } from "./hooks.ts";
import { ArrowDownIcon, CommandIcon, FolderIcon, GitBranchIcon, MemoryIcon, PiMark } from "./icons.tsx";
import {
	AssistantSegmentView,
	BashView,
	CustomMessageView,
	compactionTitle,
	NoticeView,
	SummaryView,
	UserMessageView,
} from "./messages.tsx";
import { folderName } from "./sidebar.tsx";
import { SurfaceSlot } from "./surfaces.tsx";
import type { PathContext } from "./tool-block.tsx";
import { ToolView } from "./tool-views.tsx";

/** Distance from the bottom within which new output keeps the view scrolled down. */
const FOLLOW_THRESHOLD_PX = 80;

export function TranscriptView(): ReactNode {
	const store = useStore();
	const scroller = useRef<HTMLDivElement>(null);
	const following = useRef(true);
	const [showJump, setShowJump] = useState(false);
	const paths: PathContext = { cwd: store.state?.cwd ?? store.launch?.cwd ?? "/", home: store.home };
	const { items } = store.transcript;

	useLayoutEffect(() => {
		const element = scroller.current;
		if (element && following.current) element.scrollTop = element.scrollHeight;
	});

	const scrollToBottom = () => {
		const element = scroller.current;
		if (!element) return;
		following.current = true;
		setShowJump(false);
		element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
	};

	const empty = items.length === 0 && store.piStatus?.kind === "running";

	return (
		<div className="transcript-shell">
			<div
				className={empty ? "transcript is-empty" : "transcript"}
				ref={scroller}
				onScroll={(event) => {
					const element = event.currentTarget;
					const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_THRESHOLD_PX;
					following.current = nearBottom;
					const shouldShow = !nearBottom && element.scrollHeight > element.clientHeight + 120;
					setShowJump((prev) => (prev === shouldShow ? prev : shouldShow));
				}}
			>
				<div className="transcript-inner">
					<SurfaceSlot kind="header" />
					{empty ? <EmptyState /> : null}
					{items.map((item) => (
						<ItemView
							key={item.key}
							item={item}
							rev={item.rev}
							globalExpanded={store.prefs.toolsExpanded}
							showThinking={store.prefs.showThinking}
							hiddenThinkingLabel={store.hiddenThinkingLabel}
							cwd={paths.cwd}
							home={paths.home}
						/>
					))}
				</div>
			</div>
			{showJump ? (
				<button type="button" className="scroll-bottom-btn" onClick={scrollToBottom} title="Scroll to latest">
					<ArrowDownIcon size={15} />
				</button>
			) : null}
		</div>
	);
}

function EmptyState(): ReactNode {
	const store = useStore();
	const cwd = store.state?.cwd ?? store.launch?.cwd;
	const greeting = timeGreeting();
	return (
		<div className="empty-state">
			<div className="empty-emblem">
				<PiMark size={30} />
			</div>
			<h1 className="empty-greeting">{greeting}</h1>
			{cwd ? (
				<button
					type="button"
					className="empty-workspace-pill"
					onClick={() => void store.openFolder()}
					title={homePath(cwd, store.home)}
				>
					<FolderIcon size={13} />
					<span>{folderName(cwd)}</span>
					<span className="pill-path">{homePath(cwd, store.home)}</span>
					{store.gitBranch ? (
						<span className="pill-branch-tag">
							<GitBranchIcon size={11} />
							{store.gitBranch}
						</span>
					) : null}
				</button>
			) : null}
			<div className="empty-shortcuts">
				<button type="button" className="empty-chip" onClick={() => void store.openFolder()}>
					<FolderIcon size={14} />
					<span>Switch folder</span>
				</button>
				<button type="button" className="empty-chip" onClick={() => void store.openMemory()}>
					<MemoryIcon size={14} />
					<span>Memory</span>
				</button>
				<button type="button" className="empty-chip" onClick={() => store.openPanel({ kind: "commands" })}>
					<CommandIcon size={14} />
					<span>Commands</span>
				</button>
			</div>
		</div>
	);
}

function timeGreeting(): string {
	const hour = new Date().getHours();
	if (hour < 5) return "Working late?";
	if (hour < 12) return "Good morning";
	if (hour < 18) return "Good afternoon";
	return "Good evening";
}

interface ItemViewProps {
	item: TranscriptItem;
	/** The item's revision; a changed revision re-renders the memoized view. */
	rev: number;
	globalExpanded: boolean;
	showThinking: boolean;
	hiddenThinkingLabel: string | undefined;
	cwd: string;
	home: string | undefined;
}

const ItemView = memo(function ItemView({
	item,
	globalExpanded,
	showThinking,
	hiddenThinkingLabel,
	cwd,
	home,
}: ItemViewProps): ReactNode {
	const store = useStoreRef();
	const paths: PathContext = { cwd, home };
	const toggle = (target: { clicked?: ReturnType<typeof toggledExpansion> }) => () => {
		target.clicked = toggledExpansion(target.clicked, globalExpanded);
		store.transcript.touch(item);
	};
	switch (item.type) {
		case "user":
			return <UserMessageView content={item.message.content} />;
		case "assistant":
			return (
				<AssistantSegmentView item={item} showThinking={showThinking} hiddenThinkingLabel={hiddenThinkingLabel} />
			);
		case "tool":
			return (
				<ToolView
					run={item.run}
					expanded={effectiveExpanded(item.clicked, globalExpanded)}
					previewCollapsed={item.previewCollapsed}
					paths={paths}
					onToggle={toggle(item)}
				/>
			);
		case "codemode":
			return (
				<CodemodeGroupView
					item={item}
					expanded={effectiveExpanded(item.clicked, globalExpanded)}
					onToggle={toggle(item)}
				/>
			);
		case "activity":
			return (
				<ActivityGroupView
					group={item.group}
					expanded={effectiveExpanded(item.group.clicked, globalExpanded)}
					paths={paths}
					onToggle={toggle(item.group)}
				/>
			);
		case "acp-tool":
			return (
				<AcpToolView
					row={item.row}
					expanded={effectiveExpanded(item.clicked, globalExpanded)}
					paths={paths}
					onToggle={toggle(item)}
				/>
			);
		case "custom":
			return <CustomMessageView message={item.message} expanded={globalExpanded} />;
		case "bash":
			return <BashView bash={item.bash} expanded={globalExpanded} />;
		case "compaction":
			return (
				<SummaryView title={compactionTitle(item.tokensBefore)} summary={item.summary} expanded={globalExpanded} />
			);
		case "branch-summary":
			return <SummaryView title="Branch summary" summary={item.summary} expanded={globalExpanded} />;
		case "notice":
			return <NoticeView level={item.level} text={item.text} />;
	}
});
