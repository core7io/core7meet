import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react'
import type { Me, Room } from './api'
import { useAppConfig } from './brand'
import { CallMessage } from './CallMessage'
import { HandoffPage } from './HandoffPage'
import { HomePage } from './HomePage'
import { LandingPage } from './LandingPage'
import { loadMeetingPage } from './loadMeetingPage'
import { RecordingPage } from './RecordingPage'
import { RoomPage } from './RoomPage'
import { SignInPage } from './SignInPage'
import { type Theme, ThemeButton, useTheme } from './theme'
import { primaryButton } from './ui'

// RealtimeKit is most of the app's code; only the meeting page loads it. On a
// weak connection the download can fail, so say so rather than show nothing.
const MeetingPage = lazy(() => loadMeetingPage().catch(() => ({ default: MeetingLoadFailed })))

function MeetingLoadFailed({
	themeButton,
}: {
	meetingId: string
	theme: Theme
	themeButton: ReactNode
	initial?: { me: Me; room: Room } | null
}) {
	return (
		<CallMessage themeButton={themeButton}>
			<p className="text-sm text-muted">Could not load the call. Check your connection.</p>
			<button type="button" onClick={() => location.reload()} className={primaryButton}>
				Try again
			</button>
		</CallMessage>
	)
}

/**
 * The owner's home at `/` and sign-in at `/owner`, a room's page at `/<room name>` (what team links
 * open), its call at `/m/<meeting id>`, and the page that plays recordings
 * (`/recording`).
 */
export function App() {
	const { brand } = useAppConfig()
	const { choice, choose, theme } = useTheme()
	const [path, setPath] = useState(() => location.pathname)
	const [handoff, setHandoff] = useState<{ me: Me; room: Room } | null>(null)
	const meetingId = path.match(/^\/m\/([^/]+)\/?$/)?.[1]
	const themeButton = <ThemeButton choice={choice} onChoose={choose} />

	useEffect(() => {
		const onPopState = () => {
			setPath(location.pathname)
			setHandoff(null)
		}
		window.addEventListener('popstate', onPopState)
		return () => window.removeEventListener('popstate', onPopState)
	}, [])

	function enterCall(me: Me, room: Room) {
		const next = `/m/${room.meeting.id}`
		setHandoff({ me, room })
		history.pushState(null, '', next)
		setPath(next)
		window.scrollTo(0, 0)
	}

	if (meetingId) {
		return (
			<Suspense
				fallback={
					<CallMessage themeButton={themeButton} loading>
						<p className="text-sm text-muted">Getting the meeting ready…</p>
					</CallMessage>
				}
			>
				<MeetingPage
					key={meetingId}
					meetingId={meetingId}
					theme={theme}
					themeButton={themeButton}
					initial={handoff?.room.meeting.id === meetingId ? handoff : null}
				/>
			</Suspense>
		)
	}
	if (path === '/') return <HomePage themeButton={themeButton} />
	if (path === '/welcome') return <LandingPage themeButton={themeButton} />
	if (path === '/owner') return <SignInPage themeButton={themeButton} />
	if (path === '/owner/handoff') return <HandoffPage themeButton={themeButton} />
	if (path === '/recording' || path.startsWith('/recording/')) {
		return <RecordingPage themeButton={themeButton} />
	}
	const roomName = path.match(/^\/([a-z0-9-]{1,32})\/?$/)?.[1]
	if (roomName) {
		return <RoomPage name={roomName} themeButton={themeButton} onJoinCall={enterCall} />
	}
	return (
		<main className="grid h-full place-content-center gap-2 p-4 text-center">
			<p>There's nothing here.</p>
			<a className="underline" href="/">
				Go to {brand.name}
			</a>
		</main>
	)
}
