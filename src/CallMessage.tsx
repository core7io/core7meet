import type { ReactNode } from 'react'
import { Logo } from './Logo'

/** What the meeting page shows outside a call: while it loads, if it can't join, after leaving. */
export function CallMessage({
	themeButton,
	children,
}: {
	themeButton: ReactNode
	children: ReactNode
}) {
	return (
		<div className="flex min-h-full flex-col">
			<header className="flex justify-end p-3">{themeButton}</header>
			<main className="mx-auto w-full max-w-md flex-1 space-y-6 px-4 pt-8" aria-live="polite">
				<Logo />
				{children}
			</main>
		</div>
	)
}
