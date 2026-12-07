import { type ReactNode, useEffect, useRef, useState } from 'react'
import { redeemHandoff, safeReturnPath } from './api'
import { useAppConfig } from './brand'
import { Logo } from './Logo'
import { Notice } from './ui'

/**
 * Redeems a single-use Ed25519 handoff token carried in `/owner/handoff#<token>`
 * and sends the owner to the same-site `return` path.
 */
export function HandoffPage({ themeButton }: { themeButton: ReactNode }) {
	const { brand } = useAppConfig()
	const [failed, setFailed] = useState(false)
	const started = useRef(false)
	const back = safeReturnPath()

	useEffect(() => {
		document.title = `Signing in · ${brand.name}`
	}, [brand.name])

	useEffect(() => {
		if (started.current) return
		started.current = true
		const token = location.hash.slice(1)
		history.replaceState(null, '', location.pathname + location.search)
		if (!token) {
			setFailed(true)
			return
		}
		redeemHandoff(token)
			.then(() => location.replace(back))
			.catch(() => setFailed(true))
	}, [back])

	return (
		<div className="flex min-h-full flex-col">
			<header className="flex justify-end p-3">{themeButton}</header>
			<main className="mx-auto w-full max-w-sm flex-1 space-y-6 px-4 pt-8">
				<Logo mode={!failed ? 'loading' : 'settled'} />
				{failed ? (
					<>
						<Notice>This sign-in link is invalid or has expired.</Notice>
						<a
							href={`/owner?return=${encodeURIComponent(new URL(back).pathname + new URL(back).search)}`}
							className="block text-sm text-muted underline hover:text-ink"
						>
							Sign in another way
						</a>
					</>
				) : (
					<p className="text-sm text-muted">Signing you in…</p>
				)}
			</main>
		</div>
	)
}
