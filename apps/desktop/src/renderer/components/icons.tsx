// Minimal linear SVG icons shared across the desktop chrome, composer, and cards.
import type { ReactNode } from "react";

interface IconProps {
	size?: number;
	className?: string;
}

function Svg({ size = 16, className, children }: IconProps & { children: ReactNode }): ReactNode {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.75"
			strokeLinecap="round"
			strokeLinejoin="round"
			className={className}
			aria-hidden="true"
		>
			{children}
		</svg>
	);
}

/** Refined pi monogram mark for the welcome screen and brand accents. */
export function PiMark({ size = 28, className }: IconProps): ReactNode {
	return (
		<svg width={size} height={size} viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
			<path
				d="M6.5 11.2C8.2 9.4 10.6 8.8 14.2 8.8H25.5"
				stroke="currentColor"
				strokeWidth="2.5"
				strokeLinecap="round"
			/>
			<path d="M12.6 9.2L10.8 23.2" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
			<path
				d="M20.4 9.2V19.6C20.4 22.1 21.6 23.2 23.4 23.2C24.4 23.2 25.1 22.9 25.7 22.3"
				stroke="currentColor"
				strokeWidth="2.5"
				strokeLinecap="round"
			/>
		</svg>
	);
}

export function SidebarIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<rect x="3" y="4" width="18" height="16" rx="3" />
			<line x1="9" y1="4" x2="9" y2="20" />
		</Svg>
	);
}

export function NewChatIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<path d="M12 20h9" />
			<path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
		</Svg>
	);
}

export function PlusIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<line x1="12" y1="5" x2="12" y2="19" />
			<line x1="5" y1="12" x2="19" y2="12" />
		</Svg>
	);
}

export function FolderIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<path d="M3 7a2 2 0 0 1 2-2h4.2a2 2 0 0 1 1.4.6L12 7h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
		</Svg>
	);
}

export function GitBranchIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<line x1="6" y1="3" x2="6" y2="15" />
			<circle cx="18" cy="6" r="3" />
			<circle cx="6" cy="18" r="3" />
			<path d="M18 9a9 9 0 0 1-9 9" />
		</Svg>
	);
}

export function SearchIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<circle cx="11" cy="11" r="7" />
			<line x1="20" y1="20" x2="16.65" y2="16.65" />
		</Svg>
	);
}

export function CloseIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<line x1="18" y1="6" x2="6" y2="18" />
			<line x1="6" y1="6" x2="18" y2="18" />
		</Svg>
	);
}

export function SlidersIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<line x1="4" y1="6" x2="20" y2="6" />
			<line x1="4" y1="12" x2="20" y2="12" />
			<line x1="4" y1="18" x2="20" y2="18" />
			<circle cx="9" cy="6" r="2" fill="var(--bg)" />
			<circle cx="15" cy="12" r="2" fill="var(--bg)" />
			<circle cx="10" cy="18" r="2" fill="var(--bg)" />
		</Svg>
	);
}

export function BrainIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z" />
			<path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z" />
			<path d="M12 5v13" />
		</Svg>
	);
}

export function CommandIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3Z" />
		</Svg>
	);
}

export function PaletteIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<circle cx="12" cy="12" r="9" />
			<path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" stroke="none" />
		</Svg>
	);
}

export function MemoryIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<path d="M12 3L3 8l9 5 9-5-9-5Z" />
			<path d="M3 13l9 5 9-5" />
			<path d="M3 18l9 5 9-5" />
		</Svg>
	);
}

export function TreeIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<circle cx="6" cy="6" r="2.5" />
			<circle cx="18" cy="6" r="2.5" />
			<circle cx="12" cy="18" r="2.5" />
			<path d="M6 8.5v2a3.5 3.5 0 0 0 3.5 3.5H12" />
			<path d="M18 8.5v2a3.5 3.5 0 0 1-3.5 3.5H12v1.5" />
		</Svg>
	);
}

export function PaperclipIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
		</Svg>
	);
}

export function ArrowUpIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<line x1="12" y1="19" x2="12" y2="5" />
			<polyline points="5 12 12 5 19 12" />
		</Svg>
	);
}

export function ArrowDownIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<line x1="12" y1="5" x2="12" y2="19" />
			<polyline points="19 12 12 19 5 12" />
		</Svg>
	);
}

export function StopIcon(props: IconProps): ReactNode {
	return (
		<svg
			width={props.size ?? 14}
			height={props.size ?? 14}
			viewBox="0 0 24 24"
			className={props.className}
			aria-hidden="true"
		>
			<rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />
		</svg>
	);
}

export function ChevronDownIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<polyline points="6 9 12 15 18 9" />
		</Svg>
	);
}

export function ChevronRightIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<polyline points="9 18 15 12 9 6" />
		</Svg>
	);
}

export function CheckIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<polyline points="20 6 9 17 4 12" />
		</Svg>
	);
}

export function TerminalIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<polyline points="4 17 10 11 4 5" />
			<line x1="12" y1="19" x2="20" y2="19" />
		</Svg>
	);
}

export function ClockIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<circle cx="12" cy="12" r="9" />
			<polyline points="12 7 12 12 15.5 14" />
		</Svg>
	);
}

export function BarChartIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<line x1="18" y1="20" x2="18" y2="10" />
			<line x1="12" y1="20" x2="12" y2="4" />
			<line x1="6" y1="20" x2="6" y2="14" />
		</Svg>
	);
}

export function DownloadIcon(props: IconProps): ReactNode {
	return (
		<Svg {...props}>
			<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
			<polyline points="7 10 12 15 17 10" />
			<line x1="12" y1="15" x2="12" y2="3" />
		</Svg>
	);
}
