import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { getMe } from './api'
import { parentLabel, useAppConfig } from './brand'
import { ArrowRightIcon } from './icons'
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
		title: 'Team links, no accounts',
		body: 'Each room has one standing link. Its secret stays after the #, out of server logs and link previews.',
	},
	{
		title: 'Sharp slide presenting',
		body: 'PDFs, images and video render on every screen in the call, not as a blurry screen share.',
	},
	{
		title: 'Shaped to each room',
		body: 'Themes, accent, join defaults and sections per room: agenda, schedule, polls, files and recordings.',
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
					className="absolute inset-0 bg-[radial-gradient(ellipse_70%_70%_at_22%_48%,var(--paper)_0%,color-mix(in_srgb,var(--paper)_55%,transparent)_45%,transparent_78%)]"
				/>
				<div
					aria-hidden="true"
					className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-paper to-transparent"
				/>
			</div>

			<header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-5 text-sm sm:px-6">
				<div className="flex min-w-0 items-center gap-3">
					<Logo mode="assemble" />
					{brand.parentUrl && parent && (
						<a href={brand.parentUrl} className={`${quietButton} max-sm:hidden`}>
							← {parent}
						</a>
					)}
				</div>
				<nav className="flex items-center gap-1">
					{isDefaultBrand && (
						<a
							href="https://github.com/core7io/core7meet"
							className={`${quietButton} max-sm:hidden`}
						>
							GitHub
						</a>
					)}
					<a href={signedIn ? '/' : '/owner'} className={`${quietButton} whitespace-nowrap`}>
						{signedIn ? 'Your meetings' : 'Host sign-in'}
					</a>
					{themeButton}
				</nav>
			</header>

			<main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-12 px-4 py-8 sm:px-6 sm:py-10">
				<section className="max-w-2xl">
					<p className="inline-flex items-center gap-2.5 rounded-full border border-line bg-panel/70 py-1 pr-3 pl-2.5 text-xs text-muted shadow-xs backdrop-blur-md">
						<span
							className="live-dot size-1.5 rounded-full bg-current text-brand-500"
							aria-hidden="true"
						/>
						{isDefaultBrand ? (
							<>
								<span className="font-brand font-semibold tracking-[0.16em] text-ink uppercase">
									Own your core
								</span>
								<span className="h-3 w-px bg-line" aria-hidden="true" />
								<span>Open source on Cloudflare</span>
							</>
						) : (
							<span>Private video rooms</span>
						)}
					</p>

					<h1 className="display mt-6 text-balance text-[2.75rem] leading-[1.02] font-semibold sm:text-[4.25rem]">
						{isDefaultBrand ? (
							<>
								Video rooms
								<br />
								<span className="text-muted">your team owns.</span>
							</>
						) : (
							'Simple video rooms, ready from one link.'
						)}
					</h1>

					<p className="mt-5 max-w-xl text-base leading-relaxed text-muted sm:text-lg">
						Persistent spaces for small groups, with an agenda, schedule, polls, files, recordings
						and synced slides. Guests join from a link, no account needed.
					</p>

					<form
						onSubmit={openRoomTarget}
						className="mt-8 max-w-xl rounded-2xl border border-line bg-panel/75 p-2 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_12px_32px_-12px_rgb(0_0_0/0.18)] backdrop-blur-xl transition-shadow has-[input:focus-visible]:border-brand-500 has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-brand-500/20"
					>
						<label htmlFor="room-target" className="sr-only">
							Team link or room name
						</label>
						<div className="flex flex-col gap-2 sm:flex-row">
							<input
								id="room-target"
								value={target}
								onChange={(event) => {
									setTarget(event.target.value)
									if (error) setError(null)
								}}
								placeholder="Paste a team link or room name"
								autoComplete="off"
								spellCheck={false}
								className="min-w-0 flex-1 rounded-xl bg-transparent px-3.5 py-2.5 text-[15px] placeholder:text-muted/80 focus:outline-none"
							/>
							<button type="submit" className={`${primaryButton} rounded-xl px-5 py-2.5`}>
								Open room
								<ArrowRightIcon />
							</button>
						</div>
						{error && (
							<p className="px-3.5 pt-1 pb-1.5 text-xs text-red-600 dark:text-red-400">{error}</p>
						)}
					</form>
					<p className="mt-3 flex max-w-xl flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted">
						<span>Guests need only the team link.</span>
						<a
							href={signedIn ? '/' : '/owner'}
							className="font-medium text-ink underline-offset-4 hover:underline"
						>
							{signedIn ? 'Manage your rooms →' : 'Host a room →'}
						</a>
					</p>
				</section>

				<section
					aria-label="Highlights"
					className="grid overflow-hidden rounded-2xl border border-line bg-panel/60 backdrop-blur-xl sm:grid-cols-3"
				>
					{CAPABILITIES.map((item, n) => (
						<div
							key={item.title}
							className="border-line p-5 not-first:border-t sm:not-first:border-t-0 sm:not-first:border-l"
						>
							<p className="font-brand text-xs text-muted tabular-nums">0{n + 1}</p>
							<h2 className="heading mt-2.5 text-[15px] font-semibold text-ink">{item.title}</h2>
							<p className="mt-1.5 text-sm leading-relaxed text-muted">{item.body}</p>
						</div>
					))}
				</section>
			</main>

			<footer className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 px-4 pt-2 pb-6 text-xs text-muted sm:px-6">
				{isDefaultBrand && !brand.parentUrl ? (
					<>
						<span>
							Built by{' '}
							<a href="https://idea7.cc" className="text-ink hover:underline">
								Idea7
							</a>{' '}
							for{' '}
							<a href="https://core7.io" className="text-ink hover:underline">
								core7.io
							</a>
							<span className="font-brand"> · Own your core.</span>
						</span>
						<a href="https://github.com/core7io/core7meet" className="hover:text-ink">
							Apache-2.0 · Source on GitHub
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
