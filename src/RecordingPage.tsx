import { type ReactNode, useEffect, useRef, useState } from 'react'
import { recordingSrc, redeemRecording } from './api'
import { Logo } from './Logo'
import { Notice } from './ui'

/**
 * Plays a shared recording. A recording link, `/recording#<token>`, keeps its
 * token after `#` so it never reaches a server log; this page sends it to the
 * Worker, which gives this browser a cookie for that one recording, then moves
 * to `/recording/<meeting id>/<file>`. That address holds nothing secret, so a
 * reload plays the recording again through the cookie.
 */
export function RecordingPage({ themeButton }: { themeButton: ReactNode }) {
	const [recording, setRecording] = useState<{ src: string; title: string } | null>(null)
	const [failed, setFailed] = useState(false)
	const started = useRef(false)

	useEffect(() => {
		if (started.current) return
		started.current = true
		const opened = location.pathname.match(/^\/recording\/([0-9a-f-]+)\/([\w.-]+)$/)
		if (opened) {
			const [, meetingId, file] = opened
			const title = (history.state as { title?: string } | null)?.title ?? 'Meeting recording'
			return setRecording({ src: recordingSrc(meetingId ?? '', file ?? ''), title })
		}
		const token = location.hash.slice(1)
		// Drop the token from the address bar and history.
		history.replaceState(null, '', location.pathname)
		redeemRecording(token)
			.then((redeemed) => {
				const page = redeemed.src.replace(/^\/api\/recordings\//, '/recording/')
				history.replaceState({ title: redeemed.title }, '', page)
				setRecording(redeemed)
			})
			.catch(() => setFailed(true))
	}, [])

	return (
		<div className="flex min-h-full flex-col">
			<header className="flex justify-end p-3">{themeButton}</header>
			<main className="mx-auto w-full max-w-4xl flex-1 space-y-6 px-4 pb-12">
				<Logo mode={!failed && !recording ? 'loading' : 'settled'} />
				{failed && (
					<Notice>
						This recording link is invalid or has expired. Ask your host for a new one.
					</Notice>
				)}
				{!failed && !recording && <p className="text-sm text-muted">Loading the recording…</p>}
				{recording && !failed && (
					<>
						<h1 className="text-xl font-semibold">{recording.title}</h1>
						{/* biome-ignore lint/a11y/useMediaCaption: meeting recordings have no captions. */}
						<video
							src={recording.src}
							controls
							playsInline
							// A reload after the link's cookie expired, or a deleted recording.
							onError={() => setFailed(true)}
							className="w-full rounded-lg bg-black"
						/>
					</>
				)}
			</main>
		</div>
	)
}
