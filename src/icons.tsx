import type { ReactNode } from 'react'

/**
 * The app's few icons: 20-unit line drawings that take the text color. They
 * are decoration; the button or text beside each one says what it is.
 */
function Icon({ children, className = 'size-4' }: { children: ReactNode; className?: string }) {
	return (
		<svg
			viewBox="0 0 20 20"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.7}
			strokeLinecap="round"
			strokeLinejoin="round"
			className={className}
			aria-hidden
		>
			{children}
		</svg>
	)
}

type Props = { className?: string }

export const LinkIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M8.5 11.5a3.5 3.5 0 0 0 5 0l2.5-2.5a3.5 3.5 0 0 0-5-5l-1 1" />
		<path d="M11.5 8.5a3.5 3.5 0 0 0-5 0L4 11a3.5 3.5 0 0 0 5 5l1-1" />
	</Icon>
)

export const FileIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M11.5 2.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 17.5h8a1.5 1.5 0 0 0 1.5-1.5V6.5z" />
		<path d="M11.5 2.5v4h4M7.5 10.5h5M7.5 13.5h3" />
	</Icon>
)

export const PlayIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M6.5 4.5v11l9-5.5z" fill="currentColor" stroke="none" />
	</Icon>
)

export const ScreenIcon = (p: Props) => (
	<Icon {...p}>
		<rect x="2.5" y="3.5" width="15" height="10" rx="1.5" />
		<path d="M7 17h6M8.5 8.5v-1l3 1.5-3 1.5z" />
	</Icon>
)

export const CalendarIcon = (p: Props) => (
	<Icon {...p}>
		<rect x="3" y="4" width="14" height="13" rx="1.5" />
		<path d="M3 8h14M7 2.5v3M13 2.5v3" />
	</Icon>
)

export const UpIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M10 15.5v-11M5.5 9 10 4.5 14.5 9" />
	</Icon>
)

export const DownIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M10 4.5v11M5.5 11 10 15.5l4.5-4.5" />
	</Icon>
)

export const EditIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M12.5 4.5l3 3-8.5 8.5H4v-3z" />
	</Icon>
)

export const TrashIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M3.5 5.5h13M8 5.5V4h4v1.5M5.5 5.5l.8 10.6a1.5 1.5 0 0 0 1.5 1.4h4.4a1.5 1.5 0 0 0 1.5-1.4l.8-10.6" />
	</Icon>
)

export const CopyIcon = (p: Props) => (
	<Icon {...p}>
		<rect x="7" y="7" width="10" height="10" rx="1.5" />
		<path d="M13 7V4.5A1.5 1.5 0 0 0 11.5 3h-7A1.5 1.5 0 0 0 3 4.5v7A1.5 1.5 0 0 0 4.5 13H7" />
	</Icon>
)

export const EyeIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M1.5 10S4.5 4.5 10 4.5 18.5 10 18.5 10 15.5 15.5 10 15.5 1.5 10 1.5 10z" />
		<circle cx="10" cy="10" r="2.5" />
	</Icon>
)

export const PlusIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M10 4v12M4 10h12" />
	</Icon>
)

export const BackIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M12.5 4.5 7 10l5.5 5.5" />
	</Icon>
)

export const SlidersIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M3 5h14M3 10h14M3 15h14" />
		<circle cx="7" cy="5" r="1.5" fill="currentColor" />
		<circle cx="13" cy="10" r="1.5" fill="currentColor" />
		<circle cx="8" cy="15" r="1.5" fill="currentColor" />
	</Icon>
)

export const MicOffIcon = (p: Props) => (
	<Icon {...p}>
		<rect x="7.5" y="2.5" width="5" height="9" rx="2.5" />
		<path d="M5 9a5 5 0 0 0 10 0M10 14v3.5M3.5 3.5l13 13" />
	</Icon>
)

export const CloseIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M5 5l10 10M15 5L5 15" />
	</Icon>
)

export const SunIcon = (p: Props) => (
	<Icon {...p}>
		<circle cx="10" cy="10" r="3.2" />
		<path d="M10 2.5v1.6M10 15.9v1.6M2.5 10h1.6M15.9 10h1.6M4.7 4.7l1.1 1.1M14.2 14.2l1.1 1.1M4.7 15.3l1.1-1.1M14.2 5.8l1.1-1.1" />
	</Icon>
)

export const MoonIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M16.5 12.2A6.8 6.8 0 0 1 7.8 3.5a6.8 6.8 0 1 0 8.7 8.7Z" />
	</Icon>
)

export const MonitorIcon = (p: Props) => (
	<Icon {...p}>
		<rect x="2.5" y="3.5" width="15" height="10" rx="1.5" />
		<path d="M7.5 16.5h5M10 13.5v3" />
	</Icon>
)

export const ArrowRightIcon = (p: Props) => (
	<Icon {...p}>
		<path d="M4 10h12M11.5 5.5 16 10l-4.5 4.5" />
	</Icon>
)
