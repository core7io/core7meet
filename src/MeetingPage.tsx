import type { LeaveRoomState } from '@cloudflare/realtimekit'
import { RealtimeKitProvider, useRealtimeKitClient } from '@cloudflare/realtimekit-react'
import {
	createDefaultConfig,
	generateConfig,
	provideRtkDesignSystem,
	RtkMeeting,
} from '@cloudflare/realtimekit-react-ui'
import {
	type ComponentRef,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import { createPortal } from 'react-dom'
import {
	ApiError,
	backgroundSrc,
	DEFAULT_ROOM_SETTINGS,
	getMe,
	getRoom,
	getTeamLink,
	joinMeeting,
	type Me,
	type Meeting,
	type Room,
	type RoomSettings,
	signInAsOwner,
} from './api'
import { applyAccent, brandPalette, useAppConfig } from './brand'
import { CallMessage } from './CallMessage'
import { CopyLinkButton } from './CopyLinkButton'
import { AloneCard } from './call/AloneCard'
import { tabletFriendlyConfig } from './call/config'
import { MutedHint } from './call/MutedHint'
import { consumeRejoinMedia, saveRejoinMedia } from './call/rejoin'
import { callWording, useCallShortcuts } from './call/shortcuts'
import { loadName, saveName } from './displayName'
import { PointCloud } from './PointCloud'
import { preload, presentable, type RoomFile } from './present/files'
import { Presentation } from './present/Presentation'
import { PresentPicker } from './present/PresentPicker'
import {
	changeOf,
	createPresentationView,
	presentationPlugin,
	usePresentation,
} from './present/plugin'
import { RecordButton } from './RecordButton'
import type { Theme } from './theme'
import { findTheme, themeColors } from './themes'
import {
	compactPrimaryButton,
	compactSecondaryButton,
	Notice,
	primaryButton,
	secondaryButton,
} from './ui'

/** The app's own typeface, already loaded; without it the call falls back to the browser's. */
const FONT = '"Geist Variable", ui-sans-serif, system-ui, sans-serif'

/** The meeting screen's colors: the app's own (`src/styles.css`), with the configured brand accent. */
function meetingColors(
	theme: Theme,
	brand: ReturnType<typeof brandPalette>,
): Parameters<typeof provideRtkDesignSystem>[1] {
	return theme === 'light'
		? {
				theme: 'light',
				fontFamily: FONT,
				colors: {
					brand,
					background: {
						1000: '#ffffff',
						900: '#fafafa',
						800: '#f4f4f5',
						700: '#e4e4e7',
						600: '#a1a1aa',
					},
					text: '#09090b',
					'text-on-brand': '#ffffff',
					'video-bg': '#f4f4f5',
				},
			}
		: {
				theme: 'darkest',
				fontFamily: FONT,
				colors: {
					brand,
					background: {
						1000: '#09090b',
						900: '#111113',
						800: '#1a1a1d',
						700: '#27272a',
						600: '#3f3f46',
					},
					text: '#fafafa',
					'text-on-brand': '#ffffff',
					'video-bg': '#1a1a1d',
				},
			}
}

/**
 * How guests' cameras capture, and the owner's on a phone: 480p at 15 fps.
 * RealtimeKit asks for 30 fps whatever the preset says; faces need less, and a
 * phone on a weak link spends what it saves on the shared screen and audio. A
 * phone encoding the host preset's 720p in three copies also runs hot, and its
 * sound breaks up. The owner on a computer keeps the 720p.
 */
const LIGHT_CAMERA = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15 } }

/**
 * The copies of a light camera, labelled for how RealtimeKit asks for them:
 * a large tile asks for "h" and a small one for "q". By default it sends a
 * 480p camera as "f" and "h" (Chrome makes only two copies at 480p), so a
 * small tile's "q" wasn't there and a phone showing a guest in a thumbnail got
 * the full stream. Here "h" is full size and "q" half; a new viewer's first
 * request ("f") falls back to "h".
 */
const LIGHT_CAMERA_COPIES: RTCRtpEncodingParameters[] = [
	{ rid: 'h', scaleResolutionDownBy: 1 },
	{ rid: 'q', scaleResolutionDownBy: 2 },
]

/**
 * Whether this device is a phone. Chromium browsers say so; Safari and
 * Firefox name the device in the user agent. Tablets count as computers.
 */
function onPhone() {
	const { userAgentData } = navigator as { userAgentData?: { mobile?: boolean } }
	return userAgentData?.mobile ?? /iPhone|iPod|Android.*Mobile/.test(navigator.userAgent)
}

/**
 * How screen shares capture. A share is one stream with no smaller copies, so
 * everyone, phones included, receives what the sharer sends: up to 1080p at
 * 15 fps, sharp enough for text. The call's own tab is left out of the picker,
 * so nobody shares the call into itself; Chrome's default has changed before.
 */
const SCREEN_SHARE = {
	selfBrowserSurface: 'exclude' as const,
	width: { max: 1920 },
	height: { max: 1080 },
	frameRate: { ideal: 15, max: 15 },
}

type State =
	| { kind: 'loading' }
	| {
			kind: 'ready'
			me: Me
			details: Meeting
			roomTheme: string | null
			backgroundRev: string | null
			settings: RoomSettings
			files: RoomFile[]
	  }
	| { kind: 'needs-invite' }
	| { kind: 'gone' }
	| { kind: 'failed' }

/**
 * The ways out of a call that end it for this browser. RealtimeKit also
 * reports "disconnected" while it reconnects after a drop, and its own notice
 * covers that; "failed" is when it gives up.
 */
const ENDINGS: Partial<Record<LeaveRoomState, string>> = {
	left: 'You left the call.',
	ended: 'The call has ended.',
	kicked: 'The host removed you from the call.',
	rejected: 'You could not join the call.',
	failed: 'Your connection dropped, so you left the call.',
}

/**
 * A meeting: checks this browser may join, gets a join token from the Worker
 * and hands it to RealtimeKit's meeting screen, which runs the call.
 */
export default function MeetingPage({
	meetingId,
	theme,
	themeButton,
	initial = null,
}: {
	meetingId: string
	theme: Theme
	themeButton: ReactNode
	initial?: { me: Me; room: Room } | null
}) {
	const { brand, features } = useAppConfig()
	const [state, setState] = useState<State>({ kind: 'loading' })
	const [inCall, setInCall] = useState(false)
	const [picking, setPicking] = useState(false)
	const [ending, setEnding] = useState<LeaveRoomState | null>(null)
	// The presentation's view: RealtimeKit places it, React fills it.
	const [presentation] = useState(createPresentationView)
	const roomTheme = state.kind === 'ready' ? state.roomTheme : null
	const backgroundRev = state.kind === 'ready' ? state.backgroundRev : null
	const roomSettings = state.kind === 'ready' ? state.settings : DEFAULT_ROOM_SETTINGS
	const effectiveAccent = roomSettings.accent ?? brand.accent
	const animatedTheme = Boolean(findTheme(roomTheme)?.animated)
	const roomColors = themeColors(roomTheme)
	// RealtimeKit's wording, with the keyboard shortcuts in its tooltips.
	const [wording] = useState(callWording)
	useWakeLock(inCall)

	useEffect(() => {
		if (state.kind === 'ready') document.title = `${state.details.title} · ${brand.name}`
	}, [brand.name, state])

	// A themed room keeps its own colors in either app theme.
	useEffect(() => {
		applyAccent(effectiveAccent)
		const palette = brandPalette(effectiveAccent)
		provideRtkDesignSystem(
			document.body,
			roomColors
				? {
						theme: 'darkest',
						fontFamily: FONT,
						colors: { brand: palette, 'text-on-brand': '#ffffff', ...roomColors },
					}
				: meetingColors(theme, palette),
		)
		return () => applyAccent(brand.accent)
	}, [brand.accent, effectiveAccent, theme, roomColors])
	const [meeting, initMeeting] = useRealtimeKitClient()
	const meetingEl = useRef<ComponentRef<typeof RtkMeeting>>(null)
	useCallShortcuts(meeting, inCall)
	const uiConfig = useMemo(
		() =>
			meeting
				? tabletFriendlyConfig(
						meeting.self.config
							? generateConfig(meeting.self.config, meeting).config
							: createDefaultConfig(),
					)
				: undefined,
		[meeting],
	)
	useEffect(() => {
		const el = meetingEl.current
		if (!el || !uiConfig) return
		let cancelled = false
		// RtkMeeting.connectedCallback() forces loadConfigFromPreset = true and overwrites
		// `config`, so re-apply our tablet-friendly config once mounted / upgraded.
		const apply = () => {
			if (cancelled || !meetingEl.current) return
			meetingEl.current.loadConfigFromPreset = false
			meetingEl.current.applyDesignSystem = false
			meetingEl.current.config = { ...uiConfig }
		}
		const onReady = () => queueMicrotask(apply)
		document.addEventListener('rtkPeerStoreReady', onReady)
		customElements
			.whenDefined('rtk-meeting')
			.then(() =>
				(
					el as ComponentRef<typeof RtkMeeting> & { componentOnReady?: () => Promise<unknown> }
				).componentOnReady?.(),
			)
			.then(apply)
			.catch(() => {})
		return () => {
			cancelled = true
			document.removeEventListener('rtkPeerStoreReady', onReady)
		}
	}, [uiConfig])
	const started = useRef(false)
	const initialRef = useRef(initial)
	const lastMedia = useRef<{ audio: boolean; video: boolean } | null>(null)
	const shared = usePresentation({
		client: meeting,
		meetingId,
		owner: state.kind === 'ready' && state.me.role === 'owner',
		inCall,
	})
	const files = state.kind === 'ready' ? state.files : null
	// Fetch the room's slides and images ahead while in the call.
	useEffect(
		() => (inCall && files ? preload(meetingId, files) : undefined),
		[inCall, files, meetingId],
	)
	// The owner's picker reads the room's files again: one may have been added.
	const refreshFiles = useCallback(
		() =>
			getRoom(meetingId).then(
				({ resources }) => {
					const next = presentable(resources)
					setState((current) => (current.kind === 'ready' ? { ...current, files: next } : current))
					return next
				},
				() => [] as RoomFile[],
			),
		[meetingId],
	)

	useEffect(() => {
		if (!inCall) setPicking(false)
	}, [inCall])

	useEffect(() => {
		// Join once, even when React runs effects twice in development.
		if (started.current) return
		started.current = true
		;(async () => {
			const seeded =
				initialRef.current && initialRef.current.room.meeting.id === meetingId
					? initialRef.current
					: null
			const me = seeded ? seeded.me : await getMe()
			if (!me || (me.role === 'guest' && me.meetingId !== meetingId)) {
				return setState({ kind: 'needs-invite' })
			}
			const [room, authToken] = await Promise.all([
				seeded ? Promise.resolve(seeded.room) : getRoom(meetingId),
				joinMeeting(meetingId, savedName(me)),
			])
			const {
				meeting: details,
				theme: loadedTheme,
				backgroundRev: loadedRev,
				settings: loadedSettings,
				resources,
			} = room
			const roomSettings = loadedSettings ?? DEFAULT_ROOM_SETTINGS
			const files = presentable(resources)
			const lightCamera = me.role === 'guest' || onPhone()
			const rejoined = consumeRejoinMedia(meetingId)
			const client = await initMeeting({
				authToken,
				defaults: {
					audio: rejoined ? rejoined.audio : !roomSettings.muteOnJoin,
					video: rejoined ? rejoined.video : !roomSettings.cameraOffOnJoin,
					mediaConfiguration: {
						...(lightCamera && { video: LIGHT_CAMERA }),
						screenshare: SCREEN_SHARE,
					},
					plugins: [presentationPlugin(presentation.element)],
				},
				...(lightCamera && {
					overrides: { simulcastConfig: { encodings: LIGHT_CAMERA_COPIES } },
				}),
			})
			let joined = false
			const rememberMedia = () => {
				if (!client || !joined) return
				lastMedia.current = {
					audio: client.self.audioEnabled,
					video: client.self.videoEnabled,
				}
			}
			client?.self.on('roomJoined', () => {
				joined = true
				rememberMedia()
				saveName(client.self.name)
				setInCall(true)
			})
			client?.self.on('audioUpdate', rememberMedia)
			client?.self.on('videoUpdate', rememberMedia)
			client?.self.on('roomLeft', ({ state }) => {
				if (!ENDINGS[state]) return
				joined = false
				setInCall(false)
				// The first reason stands: leaving after a failure isn't "you left".
				setEnding((current) => current ?? state)
				// After a failure RealtimeKit needs a fresh start: let go of the
				// camera and microphone until Rejoin.
				if (state === 'failed') client.leave().catch(() => {})
			})
			client?.self.on('screenShareUpdate', ({ screenShareEnabled, screenShareTracks }) => {
				if (screenShareEnabled && screenShareTracks.video) {
					screenShareTracks.video.contentHint = 'detail'
				}
			})
			setState({
				kind: 'ready',
				me,
				details,
				roomTheme: loadedTheme,
				backgroundRev: loadedRev,
				settings: roomSettings,
				files,
			})
		})().catch((error) => {
			setState(
				error instanceof ApiError && error.status === 404 ? { kind: 'gone' } : { kind: 'failed' },
			)
		})
	}, [meetingId, initMeeting, presentation])

	// Release the call and media when navigating back via client history, while
	// ignoring React StrictMode's simulated unmount at the same call URL.
	useEffect(() => {
		if (!meeting) return
		return () => {
			if (!location.pathname.startsWith(`/m/${meetingId}`)) {
				meeting.leave().catch(() => {})
			}
		}
	}, [meeting, meetingId])

	if (state.kind === 'ready' && ending) {
		return (
			<CallMessage themeButton={themeButton}>
				<p className="heading text-xl font-semibold">{ENDINGS[ending]}</p>
				<div className="flex flex-wrap gap-2">
					{ending !== 'kicked' && (
						<button
							type="button"
							onClick={() => {
								if (lastMedia.current) saveRejoinMedia(meetingId, lastMedia.current)
								location.reload()
							}}
							className={primaryButton}
						>
							Rejoin
						</button>
					)}
					<a href={`/${state.details.name}`} className={secondaryButton}>
						Back to the room page
					</a>
				</div>
			</CallMessage>
		)
	}

	if (state.kind === 'ready') {
		const owner = state.me.role === 'owner'
		return (
			// A themed room's bar goes dark with it, whatever the app theme. The
			// visible height, so a phone's address bar can't cover the controls.
			<div className="flex h-dvh flex-col" data-theme={roomColors ? 'dark' : undefined}>
				{/* Guests get the whole screen; the call has its own header. */}
				{owner && (
					<>
						<header
							className="flex flex-nowrap items-center justify-between gap-2 border-b border-line px-2.5 py-1 text-xs text-ink sm:px-3 sm:py-1.5 sm:text-sm"
							style={roomColors ? { background: roomColors.background[1000] } : undefined}
						>
							<div className="flex shrink-0 items-center gap-2.5 whitespace-nowrap sm:gap-3">
								<a
									href="/"
									aria-label="All meetings"
									className="text-muted hover:text-ink hover:underline"
								>
									←<span className="hidden sm:inline"> Meetings</span>
								</a>
								<a
									href={`/${state.details.name}`}
									target="_blank"
									rel="noreferrer"
									title="Open the room page in a new tab"
									className="text-muted hover:text-ink hover:underline"
								>
									Room<span className="hidden sm:inline"> page</span>
								</a>
							</div>
							<div className="flex shrink-0 flex-nowrap items-center gap-1.5 sm:gap-2">
								{inCall && (
									<button
										type="button"
										aria-label={shared.open ? 'Stop presenting' : 'Present'}
										onClick={() => {
											if (shared.open && shared.presentation) {
												shared.change({ ...changeOf(shared.presentation), open: false })
											} else {
												setPicking(true)
											}
										}}
										className={shared.open ? compactPrimaryButton : compactSecondaryButton}
										title="Show the call a PDF, image or video from the room page, drawn on each device"
									>
										{shared.open ? (
											<>
												Stop<span className="hidden sm:inline"> presenting</span>
											</>
										) : (
											'Present'
										)}
									</button>
								)}
								{features.recordings && <RecordButton meetingId={meetingId} />}
								<CopyLinkButton
									ariaLabel="Copy team link"
									label={
										<>
											<span className="sm:hidden">Link</span>
											<span className="hidden sm:inline">Copy team link</span>
										</>
									}
									title="Copy the link guests open this room with. It stays the same until you reset it."
									getLink={() => getTeamLink(meetingId)}
									className={compactSecondaryButton}
								/>
								{/* A themed room keeps its own colors, so the theme switch would do nothing. */}
								{!roomColors && themeButton}
							</div>
						</header>
						{inCall && shared.failed && (
							<p
								role="status"
								className="border-b border-line px-3 py-1 text-center text-xs text-muted"
								style={roomColors ? { background: roomColors.background[1000] } : undefined}
							>
								Couldn’t reach the server. The call still shows what it showed before.
							</p>
						)}
					</>
				)}
				<div
					className={
						roomColors
							? `room-background relative isolate min-h-0 flex-1 bg-board ${animatedTheme ? '' : 'bg-cover bg-center'}`
							: 'relative min-h-0 flex-1'
					}
					style={
						roomColors && !animatedTheme && roomTheme
							? { backgroundImage: `url(${backgroundSrc(meetingId, roomTheme, backgroundRev)})` }
							: undefined
					}
				>
					{animatedTheme && (
						<div className="pointer-events-none absolute inset-0 -z-10">
							<PointCloud variant="constellation" accent={effectiveAccent} paused={inCall} />
						</div>
					)}
					<RealtimeKitProvider value={meeting}>
						<RtkMeeting
							ref={meetingEl}
							meeting={meeting}
							mode="fill"
							showSetupScreen
							applyDesignSystem={false}
							loadConfigFromPreset={false}
							config={uiConfig}
							t={wording}
						/>
					</RealtimeKitProvider>
					<AloneCard
						client={meeting}
						inCall={inCall}
						owner={owner}
						meetingId={meetingId}
						hidden={shared.open}
					/>
					<MutedHint client={meeting} inCall={inCall} />
				</div>
				{owner && inCall && picking && (
					<PresentPicker
						meetingId={meetingId}
						files={state.files}
						activeFileId={shared.open ? (shared.presentation?.file ?? null) : null}
						onRefresh={refreshFiles}
						onPick={(picked) => {
							setPicking(false)
							shared.change(
								{ open: true, file: picked.id, page: 1, playing: false, time: 0 },
								picked,
							)
						}}
						onClose={() => setPicking(false)}
					/>
				)}
				{createPortal(
					<Presentation
						meetingId={meetingId}
						shownFile={shared.file}
						owner={owner}
						open={shared.open}
						shown={shared.presentation}
						offset={shared.offset}
						onChange={shared.change}
						onPickAnother={() => setPicking(true)}
					/>,
					presentation.mount,
				)}
			</div>
		)
	}

	return (
		<CallMessage themeButton={themeButton} loading={state.kind === 'loading'}>
			{state.kind === 'loading' && <p className="text-sm text-muted">Getting the meeting ready…</p>}
			{state.kind === 'needs-invite' && (
				<>
					<Notice>
						To join this meeting, open the team link your host sent you. If it no longer works, ask
						your host for the current one.
					</Notice>
					<button
						type="button"
						onClick={signInAsOwner}
						className="text-sm text-muted underline hover:text-ink"
					>
						Host sign-in
					</button>
				</>
			)}
			{state.kind === 'gone' && <Notice>This meeting has been removed or doesn't exist.</Notice>}
			{state.kind === 'failed' && (
				<>
					<Notice>Could not connect to the meeting.</Notice>
					<button type="button" onClick={() => location.reload()} className={primaryButton}>
						Try again
					</button>
				</>
			)}
		</CallMessage>
	)
}

/** Keeps the screen on while `on`, so a phone doesn't dim or lock mid-call. */
function useWakeLock(on: boolean) {
	useEffect(() => {
		if (!on || !('wakeLock' in navigator)) return
		let lock: WakeLockSentinel | null = null
		let asking = false
		let stopped = false
		// The browser lets the lock go when the page is hidden; take it again on
		// return. One request at a time, so no lock is left unreleased.
		const request = () => {
			if (stopped || asking || document.visibilityState !== 'visible') return
			if (lock && !lock.released) return
			asking = true
			navigator.wakeLock
				.request('screen')
				.then((taken) => {
					lock = taken
					if (stopped) taken.release().catch(() => {})
				})
				.catch(() => {})
				.finally(() => {
					asking = false
				})
		}
		request()
		document.addEventListener('visibilitychange', request)
		return () => {
			stopped = true
			document.removeEventListener('visibilitychange', request)
			lock?.release().catch(() => {})
		}
	}, [on])
}

/** The name this browser last used, or a starting point for it. */
function savedName(me: Me) {
	const saved = loadName()
	if (saved) return saved
	if (me.role === 'owner') {
		const local = me.email.split('@')[0] ?? ''
		return local.charAt(0).toUpperCase() + local.slice(1)
	}
	return ''
}
