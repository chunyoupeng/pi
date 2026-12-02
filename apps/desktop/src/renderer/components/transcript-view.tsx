// The scrolling chat: one memoized view per transcript item, following new output while scrolled to the bottom.
import { memo, type ReactNode, useLayoutEffect, useRef } from "react";
import type { TranscriptItem } from "../model/transcript.ts";
import { AcpToolView } from "./acp-tool.tsx";
import { ActivityGroupView } from "./activity-group.tsx";
import { CodemodeGroupView } from "./codemode-group.tsx";
import { effectiveExpanded, toggledExpansion, useStore, useStoreRef } from "./hooks.ts";
import {
	AssistantSegmentView,
	BashView,
	CustomMessageView,
	compactionTitle,
	NoticeView,
	SummaryView,
	UserMessageView,
} from "./messages.tsx";
import { SurfaceSlot } from "./surfaces.tsx";
import type { PathContext } from "./tool-block.tsx";
import { ToolView } from "./tool-views.tsx";

/** Distance from the bottom within which new output keeps the view scrolled down. */
const FOLLOW_THRESHOLD_PX = 80;

export function TranscriptView(): ReactNode {
	const store = useStore();
	const scroller = useRef<HTMLDivElement>(null);
	const following = useRef(true);
	const paths: PathContext = { cwd: store.state?.cwd ?? store.launch?.cwd ?? "/", home: store.home };
	const { items } = store.transcript;

	useLayoutEffect(() => {
		const element = scroller.current;
		if (element && following.current) element.scrollTop = element.scrollHeight;
	});

	return (
		<div
			className="transcript"
			ref={scroller}
			onScroll={(event) => {
				const element = event.currentTarget;
				following.current = element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_THRESHOLD_PX;
			}}
		>
			<div className="transcript-inner">
				<SurfaceSlot kind="header" />
				{items.length === 0 && store.piStatus?.kind === "running" ? <EmptyState /> : null}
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
	);
}

function EmptyState(): ReactNode {
	const store = useStoreRef();
	return (
		<div className="empty-state">
			<div className="empty-logo">π</div>
			<div className="muted">{store.state?.cwd}</div>
			<div className="dim">Type a message, / for commands, ! to run a shell command.</div>
		</div>
	);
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
