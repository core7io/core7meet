import type RealtimeKitClient from '@cloudflare/realtimekit'
import type { ClientPluginConfig } from '@cloudflare/realtimekit'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
	getPresentation,
	type Presentation,
	type PresentationAnswer,
	type PresentationChange,
	setPresentation,
} from '../api'
import type { RoomFile } from './files'

/** The plugin's id, and the type of the call message that says the presentation changed. */
const PRESENT_ID = 'core7-present'

const ICON = `data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#0a7cfe" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="1"/><path d="M12 16v4M8 20h8"/></svg>',
)}`

/**
 * The presentation as a RealtimeKit plugin: its view is `element`, which the
 * app renders into, and RealtimeKit lays it out where a screen share goes.
 * Nobody opens or closes it through RealtimeKit, which lets any participant do
 * so; each device opens it when the Worker says the owner is presenting.
 */
export function presentationPlugin(element: HTMLElement): ClientPluginConfig {
	return {
		id: PRESENT_ID,
		name: 'Presentation',
		icon: ICON,
		permissions: { canActivate: false, canDeactivate: false },
		component: element,
	}
}

/**
 * The presentation's view: an element for RealtimeKit to place, and inside its
 * own shadow root, where React renders. RealtimeKit places it within its own
 * shadow DOM, which the page's stylesheet doesn't reach, so the view takes a
 * copy of the app's styles; its own root keeps them out of RealtimeKit's
 * components. The fonts and color tokens come from the page.
 */
export function createPresentationView() {
	const element = document.createElement('div')
	element.style.cssText = 'display:block;width:100%;height:100%'
	const root = element.attachShadow({ mode: 'open' })
	const styles = new CSSStyleSheet()
	const rules: string[] = []
	for (const sheet of Array.from(document.styleSheets)) {
		try {
			for (const rule of Array.from(sheet.cssRules)) rules.push(rule.cssText)
		} catch {
			// Another origin's stylesheet: not the app's.
		}
	}
	styles.replaceSync(rules.join('\n'))
	root.adoptedStyleSheets = [styles]
	const mount = document.createElement('div')
	mount.style.cssText = 'width:100%;height:100%'
	root.append(mount)
	return { element, mount }
}

/** The fields of a presentation the owner sets. */
export const changeOf = ({
	open,
	file,
	page,
	playing,
	time,
}: Presentation): PresentationChange => ({
	open,
	file,
	page,
	playing,
	time,
})

/** Spacing between the owner's changes: RealtimeKit allows five call messages a second. */
const MIN_GAP_MS = 250
/** How often each device reads the presentation anyway, should a "changed" message be lost. */
const REREAD_MS = 20_000

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/**
 * Tell the call the presentation changed, trying again at 1, 3 and 7 s if the
 * call is reconnecting, while `live` says this device is still in it.
 */
async function announce(client: RealtimeKitClient, version: number, live: () => boolean) {
	for (const delay of [0, 1000, 2000, 4000]) {
		await wait(delay)
		if (!live()) return
		try {
			await client.participants.broadcastMessage(PRESENT_ID, { version })
			return
		} catch {
			// Try again; the regular read covers it if all fail.
		}
	}
}

/**
 * The call's presentation, as the Worker has it for this run of the meeting
 * (RealtimeKit's session), with the room file it names. Each device reads it
 * on joining and rejoining, on returning to the tab, and whenever the call
 * says it changed; a message anyone could send only prompts a read. The
 * owner's changes show at once and go to the Worker one at a time, latest
 * first; `failed` says the last one didn't reach it. `offset` is the Worker's
 * clock minus this device's, for placing a video.
 */
export function usePresentation({
	client,
	meetingId,
	owner,
	inCall,
}: {
	client: RealtimeKitClient | undefined
	meetingId: string
	owner: boolean
	inCall: boolean
}) {
	const [state, setState] = useState<{
		presentation: Presentation
		file: RoomFile | null
		offset: number
	} | null>(null)
	const [failed, setFailed] = useState(false)
	const newest = useRef(0)
	const queued = useRef<{ change: PresentationChange; call: string } | null>(null)
	const sending = useRef(false)
	const live = useRef(false)
	useEffect(() => {
		live.current = inCall
		return () => {
			live.current = false
		}
	}, [inCall])

	const accept = useCallback((answer: PresentationAnswer) => {
		const { presentation, file, now } = answer
		if (!isPresentation(presentation) || !Number.isFinite(now)) return
		if (presentation.version < newest.current) return
		newest.current = presentation.version
		setState({ presentation, file: isFile(file) ? file : null, offset: now - Date.now() })
	}, [])

	// RealtimeKit learns the session's id as it joins; until then there's
	// nothing to read.
	const callId = useCallback(() => client?.meta.sessionId || null, [client])

	// While the owner's changes are on their way, what the Worker has is older
	// than what the owner sees: keep the owner's until the last is answered.
	const refresh = useCallback(() => {
		const call = callId()
		if (!call) return
		// An answer about a call this device has since left is dropped.
		getPresentation(meetingId, call).then(
			(answer) => sending.current || (callId() === call && accept(answer)),
			() => {},
		)
	}, [meetingId, accept, callId])

	// Read now and then too, in case a "changed" message never came.
	useEffect(() => {
		if (!inCall) return
		refresh()
		const timer = setInterval(refresh, REREAD_MS)
		return () => clearInterval(timer)
	}, [inCall, refresh])

	useEffect(() => {
		if (!client) return
		const onMessage = ({ type }: { type: string }) => type === PRESENT_ID && refresh()
		const onVisible = () => document.visibilityState === 'visible' && refresh()
		client.participants.on('broadcastedMessage', onMessage)
		client.self.on('roomJoined', refresh)
		document.addEventListener('visibilitychange', onVisible)
		return () => {
			client.participants.off('broadcastedMessage', onMessage)
			client.self.off('roomJoined', refresh)
			document.removeEventListener('visibilitychange', onVisible)
		}
	}, [client, refresh])

	// `file` is the room file the change shows, which the owner has at hand.
	const change = useCallback(
		(next: PresentationChange, file: RoomFile | null = null) => {
			const call = callId()
			if (!owner || !call) return
			setState((current) => {
				const offset = current?.offset ?? 0
				const at = Date.now() + offset
				const kept = current?.file?.id === next.file ? current.file : null
				const shows = next.file === null ? null : (file ?? kept)
				return { presentation: { ...next, at, version: newest.current }, file: shows, offset }
			})
			queued.current = { change: next, call }
			if (sending.current) return
			sending.current = true
			;(async () => {
				let lastFailed = false
				let dropped = false
				while (queued.current) {
					const { change: sent, call } = queued.current
					queued.current = null
					// A change made in a call this device has since left goes nowhere.
					if (callId() !== call) {
						dropped = true
						continue
					}
					try {
						const answer = await setPresentation(meetingId, call, sent)
						newest.current = Math.max(newest.current, answer.presentation.version)
						lastFailed = false
						if (!queued.current && callId() === call) accept(answer)
						if (client) announce(client, answer.presentation.version, () => live.current)
					} catch {
						// A newer change still goes; if this was the last, show the Worker's.
						lastFailed = true
					}
					await wait(MIN_GAP_MS)
				}
				sending.current = false
				setFailed(lastFailed)
				// A change didn't land: show what the Worker has.
				if (lastFailed || dropped) refresh()
			})()
		},
		[owner, meetingId, accept, refresh, client, callId],
	)

	// Open the panel on this device exactly when the presentation is open.
	// RealtimeKit closes plugins when it reconnects, and lets anyone in the
	// call open or close one for everyone; either way, put it back.
	const plugin = useMemo(
		() => client?.plugins.all.toArray().find((p) => p.id.endsWith(`:${PRESENT_ID}`)) ?? null,
		[client],
	)
	const open = inCall && (state?.presentation.open ?? false)
	useEffect(() => {
		if (!plugin) return
		const apply = () => {
			if (open && !plugin.active) plugin.activateForSelf()
			else if (!open && plugin.active) plugin.deactivateForSelf()
		}
		apply()
		const onState = () => setTimeout(apply, 0)
		plugin.on('stateUpdate', onState)
		return () => {
			plugin.off('stateUpdate', onState)
		}
	}, [plugin, open])

	return {
		presentation: state?.presentation ?? null,
		file: state?.file ?? null,
		offset: state?.offset ?? 0,
		open,
		change,
		failed,
	}
}

/** Whether the Worker's answer names a room file in the shape it promises. */
function isFile(value: unknown): value is RoomFile {
	if (!value || typeof value !== 'object') return false
	const f = value as Record<string, unknown>
	return (
		f.kind === 'file' &&
		typeof f.id === 'string' &&
		typeof f.title === 'string' &&
		typeof f.type === 'string' &&
		typeof f.size === 'number'
	)
}

/** Whether the Worker's answer has the shape it promises; anything else is ignored. */
function isPresentation(value: unknown): value is Presentation {
	if (!value || typeof value !== 'object') return false
	const p = value as Record<string, unknown>
	const number = (n: unknown) => typeof n === 'number' && Number.isFinite(n)
	return (
		typeof p.open === 'boolean' &&
		typeof p.playing === 'boolean' &&
		(p.file === null || typeof p.file === 'string') &&
		Number.isInteger(p.page) &&
		(p.page as number) >= 1 &&
		number(p.time) &&
		number(p.at) &&
		Number.isInteger(p.version)
	)
}
