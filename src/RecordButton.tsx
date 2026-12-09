import { useCallback, useEffect, useState } from 'react'
import { getRecordingStatus, startRecording, stopRecording } from './api'
import { compactSecondaryButton, focus } from './ui'

/**
 * Starts and stops recording the meeting. Everyone in the call sees
 * RealtimeKit's recording indicator while it runs; the file appears on the
 * room page a minute or two after it stops. When it can't tell whether a
 * recording is running, it says so instead of offering to start another.
 */
export function RecordButton({ meetingId }: { meetingId: string }) {
	const [state, setState] = useState<
		'unknown' | 'disabled' | 'unavailable' | 'off' | 'on' | 'busy' | 'failed'
	>('unknown')

	const check = useCallback(() => {
		setState('unknown')
		getRecordingStatus(meetingId)
			.then(({ recording, enabled }) => setState(!enabled ? 'disabled' : recording ? 'on' : 'off'))
			.catch(() => setState('unavailable'))
	}, [meetingId])

	useEffect(check, [check])

	async function toggle() {
		const wasOn = state === 'on'
		if (
			!wasOn &&
			!confirm(
				'Start recording? Everyone in the call will see that it’s recording.\n\nThe recording shows cameras and screen shares, not files you present. To record slides, share your screen instead.',
			)
		)
			return
		setState('busy')
		try {
			await (wasOn ? stopRecording(meetingId) : startRecording(meetingId))
			setState(wasOn ? 'off' : 'on')
		} catch {
			setState('failed')
			// Don't guess what happened: ask again.
			setTimeout(check, 3000)
		}
	}

	if (state === 'unknown' || state === 'disabled') return null
	if (state === 'unavailable') {
		return (
			<button
				type="button"
				onClick={check}
				className={compactSecondaryButton}
				title="Could not tell whether it's recording"
			>
				Recording unknown · Retry
			</button>
		)
	}
	return (
		<button
			type="button"
			onClick={toggle}
			disabled={state === 'busy' || state === 'failed'}
			aria-label={state === 'on' ? 'Stop recording' : undefined}
			className={
				state === 'on'
					? `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-700 sm:px-3 sm:py-1.5 focus-visible:outline-red-600 ${focus}`
					: compactSecondaryButton
			}
		>
			{state === 'on' ? (
				<>
					● Stop<span className="hidden sm:inline"> recording</span>
				</>
			) : state === 'busy' ? (
				'Working…'
			) : state === 'failed' ? (
				'Recording failed'
			) : (
				'Record'
			)}
		</button>
	)
}
