import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { getMe } from './api'
import { parentLabel, useAppConfig } from './brand'
import { Logo } from './Logo'
import { PointCloud } from './PointCloud'
import { primaryButton, quietButton } from './ui'

const SLUG = /^[a-z0-9-]{1,32}$/

/**
 * Parse a pasted team link (`https://host/room#code`), `/room#code`, or room slug.
 * Returns a safe same-origin destination path or an inline error note.
 */
function parseRoomTarget(
	raw: string,
	origin: string,
	host: string,
): { href: string } | { error: string } {
	const value = raw.trim()
	if (!value) return { error: 'Paste a team link or enter a room name.' }

	let pathAndHash = value
	if (/^https?:\/\//i.test(value)) {
		try {
			const url = new URL(value)
			if (url.origin !== origin) {
				return { error: `That link belongs to ${url.host}, not ${host}.` }
			}
			pathAndHash = `${url.pathname}${url.hash}`
		} catch {
			return { error: 'Enter a valid room link or name.' }
		}
	}

	const [rawPath, ...rest] = pathAndHash.split('#')
	const hash = rest.join('#')
	const slug = (rawPath ?? '').replace(/^\/+|\/+$/g, '').toLowerCase()
	if (!SLUG.test(slug) || slug === 'owner' || slug === 'recording' || slug === 'welcome') {
		return { error: 'Enter a room name (letters, numbers, hyphens) or paste a full team link.' }
	}
	return { href: `/${slug}${hash ? `#${hash}` : ''}` }
}

const CAPABILITIES = [
	{
		title: 'Zero-account team links',
		body: 'Each room has one standing link with its secret after #, so invites stay out of server logs and link previews.',
	},
	{
		title: 'Razor-sharp slide presenting',
		body: 'Present PDFs, images, or video rendered locally on every participant’s screen instead of blurry screen shares.',
	},
	{
		title: 'Customized per room',
		body: 'Tailor visual themes, accent colors, join defaults, agendas, schedules, polls, resources, and recordings per room.',
	},
]

/**
 * Public landing experience at `/` (signed out) and `/welcome`:
 * interactive 3D point-cloud canvas behind an editorial hero and quick room opener.
 */
export function LandingPage({
	themeButton,
	signedIn: initialSignedIn,
}: {
	themeButton: ReactNode
	signedIn?: boolean
}) {
	const { brand } = useAppConfig()
	const parent = parentLabel(brand)
	const isDefaultBrand = brand.name === 'Core7 Meet'
	const [signedIn, setSignedIn] = useState(Boolean(initialSignedIn))
	const [target, setTarget] = useState('')
	const [error, setError] = useState<string | null>(null)

	useEffect(() => {
		document.title = brand.name
		if (initialSignedIn !== undefined) return
		getMe()
			.then((me) => {
				if (me?.role === 'owner') setSignedIn(true)
			})
			.catch(() => {})
	}, [brand.name, initialSignedIn])

	function openRoomTarget(event: FormEvent) {
		event.preventDefault()
		const parsed = parseRoomTarget(target, location.origin, location.host)
		if ('error' in parsed) {
			setError(parsed.error)
			return
		}
		setError(null)
		location.assign(parsed.href)
	}

	return (
		<div className="relative isolate flex min-h-dvh flex-col overflow-hidden">
			<div className="pointer-events-none absolute inset-0 -z-10">
				<PointCloud variant="hero" />
				<div
					aria-hidden="true"
					className="absolute inset-0 bg-[radial-gradient(ellipse_75%_65%_at_30%_45%,var(--paper)_0%,transparent_72%)] opacity-80"
				/>
			</div>

			<header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-4 text-sm sm:px-6">
				<div className="flex min-w-0 items-center gap-3">
					<Logo mode="assemble" />
					{brand.parentUrl && parent && (
						<a href={brand.parentUrl} className={`${quietButton} hidden sm:inline-flex`}>
							← {parent}
						</a>
					)}
				</div>
				<div className="flex items-center gap-1.5">
					<a
						href={signedIn ? '/' : '/owner'}
						className={`${quietButton} font-medium whitespace-nowrap`}
					>
						{signedIn ? 'Your meetings' : 'Host sign-in'}
					</a>
					{themeButton}
				</div>
			</header>

			<main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-12 px-4 py-8 sm:px-6 sm:py-12">
				<section className="max-w-2xl space-y-6">
					<div className="inline-flex items-center gap-2 rounded-full border border-line bg-panel/80 px-3 py-1 text-xs font-medium text-muted backdrop-blur-md">
						<span className="live-dot size-2 rounded-full bg-signal" aria-hidden="true" />
						<span>
							{isDefaultBrand ? 'Own your core · Open-source on Cloudflare' : 'Private video rooms'}
						</span>
					</div>

					<h1 className="widest text-balance text-4xl leading-[1.02] font-extrabold tracking-tight sm:text-6xl">
						{isDefaultBrand
							? 'Video rooms your team owns.'
							: 'Simple video rooms, ready from one link.'}
					</h1>

					<p className="max-w-xl text-base leading-relaxed text-muted sm:text-lg">
						Persistent spaces for small groups — with an agenda, schedule, polls, files, recordings,
						and synced slide presenting, without guest accounts.
					</p>

					<form
						onSubmit={openRoomTarget}
						className="rounded-2xl border border-line bg-panel/80 p-3 shadow-lg backdrop-blur-md sm:p-4"
					>
						<label htmlFor="room-target" className="sr-only">
							Team link or room name
						</label>
						<div className="flex flex-col gap-2.5 sm:flex-row">
							<input
								id="room-target"
								value={target}
								onChange={(event) => {
									setTarget(event.target.value)
									if (error) setError(null)
								}}
								placeholder="Paste a team link or room name (e.g. weekly-sync)"
								autoComplete="off"
								spellCheck={false}
								className="min-w-0 flex-1 rounded-lg border border-line bg-paper/70 px-3.5 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25"
							/>
							<button type="submit" className={`${primaryButton} whitespace-nowrap px-5 py-2.5`}>
								Open room
							</button>
						</div>
						{error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
						<div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
							<span>No account needed for guests with a team link.</span>
							<a href={signedIn ? '/' : '/owner'} className="font-medium text-ink underline">
								{signedIn ? 'Manage your rooms →' : 'Sign in as host →'}
							</a>
						</div>
					</form>
				</section>

				<section aria-label="Highlights" className="grid gap-4 sm:grid-cols-3">
					{CAPABILITIES.map((item) => (
						<div
							key={item.title}
							className="rounded-xl border border-line/90 bg-panel/70 p-4 shadow-sm backdrop-blur-md"
						>
							<h2 className="wide text-sm font-bold tracking-tight text-ink">{item.title}</h2>
							<p className="mt-1.5 text-sm leading-relaxed text-muted">{item.body}</p>
						</div>
					))}
				</section>
			</main>

			<footer className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 px-4 pb-6 text-xs text-muted sm:px-6">
				{isDefaultBrand && !brand.parentUrl ? (
					<>
						<span>
							Own your core · Built by{' '}
							<a href="https://idea7.cc" className="underline hover:text-ink">
								Idea7
							</a>{' '}
							for{' '}
							<a href="https://core7.io" className="underline hover:text-ink">
								core7.io
							</a>
						</span>
						<a href="https://github.com/core7io/core7meet" className="underline hover:text-ink">
							Apache-2.0 Open Source · GitHub
						</a>
					</>
				) : (
					brand.parentUrl &&
					parent && (
						<a href={brand.parentUrl} className="underline hover:text-ink">
							← Back to {parent}
						</a>
					)
				)}
			</footer>
		</div>
	)
}
