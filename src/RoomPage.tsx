import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import {
	ApiError,
	DEFAULT_ROOM_SETTINGS,
	getMe,
	getRoom,
	type Me,
	openRoom,
	type Room,
	signInAsOwner,
	signOut,
} from './api'
import { applyAccent, parentLabel, useAppConfig } from './brand'
import { BackIcon, CloseIcon, EyeIcon, SlidersIcon } from './icons'
import { Logo } from './Logo'
import { loadMeetingPage } from './loadMeetingPage'
import { RoomSettings } from './RoomSettings'
import { Board } from './room/Board'
import { Description } from './room/Description'
import { Polls } from './room/Polls'
import { Recordings } from './room/Recordings'
import { Resources } from './room/Resources'
import { Schedule } from './room/Schedule'
import { Notice, primaryButton, quietButton } from './ui'

type State =
	| { kind: 'loading' }
	| { kind: 'ready'; me: Me; room: Room }
	| { kind: 'needs-link'; hadCode: boolean }
	| { kind: 'gone' }
	| { kind: 'failed' }

/**
 * A room's page at `/<name>`: what the team link opens. It shows the next
 * meeting and a way into the call, the room's description, polls, schedule,
 * resources and the recordings the owner shares. The owner edits them here,
 * and can preview the page as guests see it.
 *
 * The link's code rides after `#`, so it never reaches a server log; this page
 * sends it to the Worker for a guest session, then drops it from the address.
 */
export function RoomPage({
	name,
	themeButton,
	onJoinCall,
}: {
	name: string
	themeButton: ReactNode
	onJoinCall?: (me: Me, room: Room) => void
}) {
	const { brand, features } = useAppConfig()
	const parent = parentLabel(brand)
	const [state, setState] = useState<State>({ kind: 'loading' })
	const [asGuest, setAsGuest] = useState(false)
	const [settingsOpen, setSettingsOpen] = useState(false)
	const started = useRef(false)
	const meetingId = state.kind === 'ready' ? state.room.meeting.id : null
	const roomAccent = state.kind === 'ready' ? state.room.settings?.accent : null

	const reload = useCallback(async () => {
		if (!meetingId) return
		const room = await getRoom(meetingId)
		if (location.pathname !== `/${room.meeting.name}`) {
			history.replaceState(null, '', `/${room.meeting.name}`)
		}
		setState((current) => (current.kind === 'ready' ? { ...current, room } : current))
	}, [meetingId])

	useEffect(() => {
		if (started.current) return
		started.current = true
		const code = location.hash.slice(1)
		if (code) history.replaceState(null, '', location.pathname)
		;(async () => {
			const id = await openRoom(name, code || undefined)
			const [me, room] = await Promise.all([getMe(), getRoom(id)])
			if (!me) return setState({ kind: 'needs-link', hadCode: Boolean(code) })
			setState({ kind: 'ready', me, room })
		})().catch((error) => {
			if (error instanceof ApiError && error.status === 404) return setState({ kind: 'gone' })
			if (error instanceof ApiError && error.status === 403) {
				return setState({ kind: 'needs-link', hadCode: Boolean(code) })
			}
			setState({ kind: 'failed' })
		})
	}, [name])

	// Catch up on answers and changes when someone comes back to the page.
	useEffect(() => {
		const refresh = () => document.visibilityState === 'visible' && reload().catch(() => {})
		document.addEventListener('visibilitychange', refresh)
		return () => document.removeEventListener('visibilitychange', refresh)
	}, [reload])

	// Fetch the call's code while the page is read, so Join call starts at
	// once. Browsers keep it, so this costs a device one download, not one a visit.
	const canJoin = state.kind === 'ready'
	useEffect(() => {
		if (!canJoin || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) {
			return
		}
		const timer = setTimeout(() => loadMeetingPage().catch(() => {}), 1500)
		return () => clearTimeout(timer)
	}, [canJoin])

	useEffect(() => {
		if (state.kind === 'ready') document.title = `${state.room.meeting.title} · ${brand.name}`
	}, [brand.name, state])

	useEffect(() => {
		if (state.kind !== 'ready') return
		applyAccent(roomAccent ?? brand.accent)
		return () => applyAccent(brand.accent)
	}, [brand.accent, roomAccent, state.kind])

	useEffect(() => {
		if (!settingsOpen) return
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') setSettingsOpen(false)
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [settingsOpen])

	if (state.kind !== 'ready') {
		return (
			<div className="flex min-h-full flex-col">
				<header className="flex items-center justify-between gap-2 p-3 text-sm">
					{brand.parentUrl && parent ? (
						<a href={brand.parentUrl} className={`${quietButton} whitespace-nowrap`}>
							← {parent}
						</a>
					) : (
						<span />
					)}
					{themeButton}
				</header>
				<main className="mx-auto w-full max-w-md flex-1 space-y-6 px-4 pt-8">
					<Logo mode={state.kind === 'loading' ? 'loading' : 'settled'} />
					{state.kind === 'loading' && <p className="text-sm text-muted">Opening the room…</p>}
					{state.kind === 'needs-link' && (
						<>
							<Notice>
								{state.hadCode
									? 'This link has been reset or has expired. Ask your host for the current team link.'
									: 'To open this room, use the team link your host sent you.'}
							</Notice>
							<button
								type="button"
								onClick={signInAsOwner}
								className="text-sm text-muted underline"
							>
								Host sign-in
							</button>
						</>
					)}
					{state.kind === 'gone' && <Notice>There's no room here.</Notice>}
					{state.kind === 'failed' && (
						<>
							<Notice>Could not open the room.</Notice>
							<button type="button" onClick={() => location.reload()} className={primaryButton}>
								Try again
							</button>
						</>
					)}
				</main>
			</div>
		)
	}

	const { me, room } = state
	const settings = room.settings ?? DEFAULT_ROOM_SETTINGS
	const host = me.role === 'owner'
	const owner = host && !asGuest
	const changed = () => reload().catch(() => alert('Could not refresh the room. Reload the page.'))

	const hasLeftColumn =
		settings.sections.description ||
		settings.sections.polls ||
		settings.sections.resources ||
		settings.sections.recordings
	const hasSchedule = settings.sections.schedule

	async function leave() {
		await signOut().catch(() => {})
		location.assign('/owner')
	}

	return (
		<div className="flex min-h-full flex-col">
			<header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-4 py-3 text-sm sm:px-6">
				{host ? (
					<a href="/" className={`${quietButton} whitespace-nowrap`}>
						<BackIcon />
						<span>
							<span className="hidden sm:inline">All </span>meetings
						</span>
					</a>
				) : brand.parentUrl && parent ? (
					<a href={brand.parentUrl} className={`${quietButton} whitespace-nowrap`}>
						<BackIcon />
						<span>{parent}</span>
					</a>
				) : (
					<span />
				)}
				<div className="flex items-center gap-1">
					{owner && (
						<button
							type="button"
							onClick={() => setSettingsOpen(true)}
							className={`${quietButton} whitespace-nowrap`}
						>
							<SlidersIcon />
							<span>Settings</span>
						</button>
					)}
					{host && !asGuest && (
						<button
							type="button"
							onClick={() => setAsGuest(true)}
							className={`${quietButton} whitespace-nowrap`}
						>
							<EyeIcon />
							<span>
								Preview<span className="hidden sm:inline"> as guest</span>
							</span>
						</button>
					)}
					{host && (
						<button type="button" onClick={leave} className={`${quietButton} whitespace-nowrap`}>
							Sign out
						</button>
					)}
					{themeButton}
				</div>
			</header>

			{asGuest && (
				<div className="mx-auto mb-3 flex w-full max-w-6xl px-4 sm:px-6">
					<p className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-signal/60 bg-signal/15 px-4 py-2 text-sm">
						<span>This is the page as your team sees it. Nothing here can be changed.</span>
						<button
							type="button"
							onClick={() => setAsGuest(false)}
							className="font-semibold underline underline-offset-2"
						>
							Back to editing
						</button>
					</p>
				</div>
			)}

			<main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-16 sm:px-6">
				<Board
					room={room}
					owner={owner}
					onJoinCall={onJoinCall ? () => onJoinCall(me, room) : undefined}
				/>
				{(hasLeftColumn || hasSchedule) && (
					<div
						className={
							hasLeftColumn && hasSchedule
								? 'mt-10 grid gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,1fr)_22rem]'
								: 'mx-auto mt-10 max-w-4xl space-y-12'
						}
					>
						{hasLeftColumn && (
							<div className="min-w-0 space-y-12">
								{settings.sections.description && (
									<Description room={room} owner={owner} onChanged={changed} />
								)}
								{settings.sections.polls && (
									<Polls room={room} owner={owner} preview={host && asGuest} onChanged={changed} />
								)}
								{settings.sections.resources && (
									<Resources room={room} owner={owner} onChanged={changed} />
								)}
								{settings.sections.recordings && (
									<Recordings
										meetingId={room.meeting.id}
										owner={owner}
										recordingsEnabled={features.recordings}
									/>
								)}
							</div>
						)}
						{hasSchedule && (
							<aside className="min-w-0 lg:sticky lg:top-6 lg:self-start">
								<Schedule room={room} owner={owner} onChanged={changed} />
							</aside>
						)}
					</div>
				)}
			</main>

			{owner && settingsOpen && (
				<div className="fixed inset-0 z-50 flex justify-end">
					<button
						type="button"
						aria-label="Close settings"
						onClick={() => setSettingsOpen(false)}
						className="fixed inset-0 bg-black/45 backdrop-blur-xs"
					/>
					<aside
						role="dialog"
						aria-modal="true"
						aria-label="Room settings"
						className="relative z-10 flex h-full w-full max-w-lg flex-col border-l border-line bg-paper shadow-2xl"
					>
						<header className="flex items-center justify-between gap-2 border-b border-line px-5 py-4">
							<div>
								<h2 className="heading text-base font-semibold">Room settings</h2>
								<p className="text-xs text-muted">{room.meeting.title}</p>
							</div>
							<button
								type="button"
								aria-label="Close room settings"
								onClick={() => setSettingsOpen(false)}
								className={quietButton}
							>
								<CloseIcon />
							</button>
						</header>
						<div className="flex-1 overflow-y-auto p-5">
							<RoomSettings
								meeting={room.meeting}
								initialRoom={room}
								onChanged={changed}
								onArchived={() => location.assign('/')}
							/>
						</div>
					</aside>
				</div>
			)}

			<footer className="flex flex-col items-center gap-2 pb-8">
				<div className="opacity-60">
					<Logo />
				</div>
				{/* The host may have opened the team link first; this gets them back to their meetings. */}
				{!host && (
					<button
						type="button"
						onClick={signInAsOwner}
						className="text-xs text-muted underline hover:text-ink"
					>
						Host sign-in
					</button>
				)}
			</footer>
		</div>
	)
}
