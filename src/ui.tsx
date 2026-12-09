import type { ReactNode } from 'react'

/** A short message in a muted box. */
export function Notice({ children }: { children: ReactNode }) {
	return <p className="rounded-lg bg-sunken p-3 text-sm text-ink">{children}</p>
}

/** A titled part of a page, with the owner's controls beside the title. */
export function Section({
	title,
	actions,
	children,
}: {
	title: string
	actions?: ReactNode
	children: ReactNode
}) {
	return (
		<section className="space-y-4">
			<div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-1">
				<h2 className="heading text-lg font-semibold">{title}</h2>
				{actions}
			</div>
			{children}
		</section>
	)
}

/** Classes for a keyboard focus ring, for controls built from scratch. */
export const focus =
	'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500'

/** Classes for a low-emphasis text button. */
export const quietButton = `inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-muted transition-colors hover:bg-sunken hover:text-ink disabled:opacity-50 ${focus}`

const primaryBase = `inline-flex items-center justify-center gap-2 rounded-lg bg-ink font-medium text-paper shadow-sm transition-colors hover:bg-ink/85 disabled:opacity-60 ${focus}`

/** Classes for the one main action: ink on paper, like the Core7 mark. */
export const primaryButton = `${primaryBase} px-4 py-2`

const secondaryBase = `inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-panel font-medium shadow-xs transition-colors hover:bg-sunken disabled:opacity-50 ${focus}`

/** Classes for a bordered secondary button. */
export const secondaryButton = `${secondaryBase} px-3 py-1.5`

/** Compact toolbar variants for narrow headers (single row on phones, regular padding from `sm`). */
export const compactPrimaryButton = `${primaryBase} shrink-0 whitespace-nowrap px-2.5 py-1 sm:px-3 sm:py-1.5`
export const compactSecondaryButton = `${secondaryBase} shrink-0 whitespace-nowrap px-2.5 py-1 sm:px-3 sm:py-1.5`

/** Classes for a square button holding only an icon; give it an aria-label. */
export const iconButton = `grid size-8 shrink-0 place-content-center rounded-md text-muted transition-colors hover:bg-sunken hover:text-ink disabled:pointer-events-none disabled:opacity-30 ${focus}`

/** Classes for a text input or select. */
export const field = `rounded-lg border border-line bg-panel px-3 py-1.5 text-ink shadow-xs placeholder:text-muted/70 focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-500/20`

/** Classes for a raised panel: forms and polls. */
export const card = 'rounded-xl border border-line bg-panel p-4 shadow-xs sm:p-5'
