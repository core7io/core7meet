import type RealtimeKitClient from '@cloudflare/realtimekit'
import { useEffect, useState } from 'react'
import { MicOffIcon } from '../icons'
import { focus } from '../ui'
import { HINT_MS, loudness, mutedTalkListener, SAMPLE_MS } from './talk'

/**
 * "You're muted": shown for a few seconds when someone talks with their
 * microphone off, with a button to turn it on.
 */
export function MutedHint({
	client,
	inCall,
}: {
	client: RealtimeKitClient | undefined
	inCall: boolean
}) {
	const shown = useMutedTalk(client, inCall)
	return (
		<div
			role="status"
			className="pointer-events-none absolute inset-x-0 bottom-24 z-20 flex justify-center px-4"
		>
			{shown && client && (
				<div className="call-hint pointer-events-auto flex items-center gap-3 rounded-full border border-line bg-panel/95 py-1.5 pr-1.5 pl-4 text-sm text-ink shadow-lg backdrop-blur">
					<MicOffIcon className="size-4 text-muted" />
					<span>You’re muted</span>
					<button
						type="button"
						onClick={() => client.self.enableAudio().catch(() => {})}
						className={`rounded-full bg-ink px-3 py-1 font-medium text-paper transition-colors hover:bg-ink/85 ${focus}`}
					>
						Unmute
					</button>
				</div>
			)}
		</div>
	)
}

/**
 * Whether to show the hint now. RealtimeKit mutes by silencing the
 * microphone's track, not closing it, so this listens to a copy of it, on this
 * device only: nothing is sent or kept. A call joined muted opens no
 * microphone until it's first turned on, so there's no hint until then.
 */
function useMutedTalk(client: RealtimeKitClient | undefined, inCall: boolean) {
	const [muted, setMuted] = useState(false)
	const [shown, setShown] = useState(false)

	useEffect(() => {
		if (!client || !inCall) return
		const update = () => setMuted(!client.self.audioEnabled)
		update()
		client.self.on('audioUpdate', update)
		return () => {
			client.self.off('audioUpdate', update)
		}
	}, [client, inCall])

	useEffect(() => {
		if (!client || !inCall || !muted) return
		const heard = mutedTalkListener()
		let context: AudioContext | undefined
		let analyser: AnalyserNode | undefined
		let samples = new Float32Array(0)
		let source: MediaStreamTrack | undefined
		let copy: MediaStreamTrack | undefined
		let input: MediaStreamAudioSourceNode | undefined

		// Follow the microphone RealtimeKit holds, which changes with the device.
		const follow = () => {
			const track = client.self.rawAudioTrack
			if (track === source) return
			input?.disconnect()
			copy?.stop()
			source = track
			input = copy = undefined
			if (track?.readyState !== 'live') return
			copy = track.clone()
			copy.enabled = true
			if (!context) {
				context = new AudioContext()
				resume()
			}
			if (!analyser) {
				analyser = context.createAnalyser()
				samples = new Float32Array(analyser.fftSize)
			}
			input = context.createMediaStreamSource(new MediaStream([copy]))
			input.connect(analyser)
		}
		const sample = () => {
			follow()
			if (!input || !analyser || context?.state !== 'running') return
			analyser.getFloatTimeDomainData(samples)
			if (heard(loudness(samples), Date.now())) setShown(true)
		}
		// A browser may hold audio back until the page is used; the next tap or key starts it.
		const resume = () => {
			context?.resume().catch(() => {})
		}
		document.addEventListener('pointerdown', resume)
		document.addEventListener('keydown', resume)
		const timer = setInterval(sample, SAMPLE_MS)
		return () => {
			clearInterval(timer)
			document.removeEventListener('pointerdown', resume)
			document.removeEventListener('keydown', resume)
			input?.disconnect()
			copy?.stop()
			context?.close().catch(() => {})
			setShown(false)
		}
	}, [client, inCall, muted])

	useEffect(() => {
		if (!shown) return
		const timer = setTimeout(() => setShown(false), HINT_MS)
		return () => clearTimeout(timer)
	}, [shown])

	return shown
}
