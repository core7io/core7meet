import type RealtimeKitClient from '@cloudflare/realtimekit'
import { useLanguage as rtkLanguage } from '@cloudflare/realtimekit-react-ui'
import { useEffect } from 'react'

/**
 * Keyboard shortcuts for the microphone (D) and camera (E), the keys Google
 * Meet uses: with ⌘ on Apple keyboards and Ctrl elsewhere.
 */

const apple = () => /Mac|iPhone|iPad/.test(navigator.userAgent)

const keys = (letter: string) => (apple() ? `⌘${letter}` : `Ctrl+${letter}`)

/** RealtimeKit's wording, with the shortcuts in the microphone and camera buttons' tooltips. */
export function callWording() {
	return rtkLanguage({
		disable_mic: `Disable Mic (${keys('D')})`,
		enable_mic: `Enable Mic (${keys('D')})`,
		disable_video: `Disable Video (${keys('E')})`,
		enable_video: `Enable Video (${keys('E')})`,
	})
}

/** Turns the microphone and camera on and off from the keyboard while in the call. */
export function useCallShortcuts(client: RealtimeKitClient | undefined, inCall: boolean) {
	useEffect(() => {
		if (!client || !inCall) return
		const mac = apple()
		const onKey = (event: KeyboardEvent) => {
			const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
			if (!modifier || event.altKey || event.shiftKey || typing(event)) return
			const letter = event.key.toLowerCase()
			if (letter !== 'd' && letter !== 'e') return
			// The browser's own use of these keys (a bookmark, the address bar) gives way.
			event.preventDefault()
			if (event.repeat) return
			const { self } = client
			const change =
				letter === 'd'
					? self.audioEnabled
						? self.disableAudio()
						: self.enableAudio()
					: self.videoEnabled
						? self.disableVideo()
						: self.enableVideo()
			// RealtimeKit's buttons show when a device can't start.
			change.catch(() => {})
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [client, inCall])
}

/** Whether a key press is typing in a field, on the page or inside the call's own components. */
function typing(event: KeyboardEvent) {
	const target = event.composedPath()[0]
	return (
		target instanceof HTMLElement &&
		(target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
	)
}
