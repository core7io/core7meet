import { useAppConfig } from './brand'

export type LogoMode = 'settled' | 'assemble' | 'loading'

const VAULT_SEGMENTS = [
	['core7-s1', '54.69,21.31 41.78,8.40 39.21,14.60 50.31,25.69'],
	['core7-s2', '41.78,8.40 22.22,8.40 24.79,14.60 39.21,14.60'],
	['core7-s3', '22.22,8.40 8.40,22.22 14.60,24.79 24.79,14.60'],
	['core7-s4', '8.40,22.22 8.40,41.78 14.60,39.21 14.60,24.79'],
	['core7-s5', '8.40,41.78 22.22,55.60 24.79,49.40 14.60,39.21'],
	['core7-s6', '22.22,55.60 41.78,55.60 39.21,49.40 24.79,49.40'],
	['core7-s7', '41.78,55.60 54.69,42.69 50.31,38.31 39.21,49.40'],
] as const

/**
 * The Core7 mark: seven of an octagon's eight walls around a round core in the
 * accent. It can assemble from its walls once, or pulse them while loading.
 */
export function Core7Mark({
	mode = 'settled',
	className = 'size-9 shrink-0',
}: {
	mode?: LogoMode
	className?: string
}) {
	return (
		<svg
			viewBox="0 0 64 64"
			fill="none"
			aria-hidden="true"
			data-mode={mode}
			className={`core7-mark ${className}`}
		>
			<g className="core7-segs" fill="currentColor">
				{VAULT_SEGMENTS.map(([segClass, points]) => (
					<polygon key={segClass} className={`core7-seg ${segClass}`} points={points} />
				))}
			</g>
			<polyline
				className="core7-unified"
				points="52.5,40.5 40.5,52.5 23.5,52.5 11.5,40.5 11.5,23.5 23.5,11.5 40.5,11.5 52.5,23.5"
				stroke="currentColor"
				strokeWidth="6.3"
				strokeLinejoin="miter"
				strokeMiterlimit="4"
				strokeLinecap="butt"
			/>
			<circle className="core7-core" cx="32" cy="32" r="8.5" fill="var(--brand-500)" />
		</svg>
	)
}

export function Logo({ mode = 'settled' }: { mode?: LogoMode }) {
	const { brand } = useAppConfig()
	return (
		<div className="flex items-center gap-3">
			{brand.logo ? (
				<>
					<img src={brand.logo} alt="" width={40} height={40} className="size-10 rounded-lg" />
					<span className="heading text-2xl font-semibold">{brand.name}</span>
				</>
			) : brand.name === 'Core7 Meet' ? (
				<>
					<Core7Mark mode={mode} className="size-8 shrink-0 text-ink" />
					<span className="sr-only">Core7 Meet</span>
					<span
						aria-hidden="true"
						className="font-brand inline-flex items-baseline gap-1.5 text-[1.45rem] leading-none"
					>
						<span className="font-semibold text-ink">core7</span>
						<span className="font-normal text-muted">meet</span>
					</span>
				</>
			) : (
				<>
					<span
						aria-hidden="true"
						className="grid size-10 shrink-0 place-content-center rounded-lg bg-brand-500 text-white"
					>
						<svg viewBox="0 0 24 24" className="size-5 fill-current" aria-hidden="true">
							<path d="M4 7a3 3 0 0 1 3-3h7a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7Zm14.5 2.4 3.5-2.1v9.4l-3.5-2.1V9.4Z" />
						</svg>
					</span>
					<span className="heading text-2xl font-semibold">{brand.name}</span>
				</>
			)}
		</div>
	)
}
