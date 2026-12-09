import { fileSrc, type Resource } from '../api'

export type RoomFile = Extract<Resource, { kind: 'file' }>

/** Extension fallback when a browser leaves `File.type` empty on upload. */
const EXTENSION_MIME: Record<string, string> = {
	pdf: 'application/pdf',
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	mp4: 'video/mp4',
	webm: 'video/webm',
}

function presentableKind(type: string) {
	if (type === 'application/pdf') return 'pdf' as const
	if (/^image\/(png|jpeg|gif|webp)$/.test(type)) return 'image' as const
	if (/^video\/(mp4|webm)$/.test(type)) return 'video' as const
	return null
}

/** How a room file is presented, or null if it can't be. */
export function kindOf(file: RoomFile) {
	return presentableKind(file.type.split(';')[0]?.trim().toLowerCase() ?? '')
}

/**
 * Resolves a presentable MIME type for a chosen file, falling back to its
 * extension when the browser supplies an empty `type`, or `null` if unsupported.
 */
export function presentableType(file: { type: string; name: string }): string | null {
	const mime = file.type.split(';')[0]?.trim().toLowerCase() ?? ''
	if (mime) return presentableKind(mime) ? mime : null
	const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
	return EXTENSION_MIME[ext] ?? null
}

export const presentable = (resources: Resource[]) =>
	resources.filter((r): r is RoomFile => r.kind === 'file' && kindOf(r) !== null)

/**
 * Slides and images fetched for presenting, kept in memory, most recently
 * used last. Older ones are let go past this much, so a long call doesn't fill
 * a phone's memory. The browser also keeps room files a day, so a rejoin
 * doesn't fetch them again.
 */
const KEPT_BYTES = 60 * 1024 * 1024
const kept = new Map<string, { file: RoomFile; blob: Promise<Blob> }>()

export function loadFile(meetingId: string, file: RoomFile) {
	const found = kept.get(file.id)
	if (found) {
		kept.delete(file.id)
		kept.set(file.id, found)
		return found.blob
	}
	const blob = fetch(fileSrc(meetingId, file.id)).then((response) => {
		if (!response.ok) throw new Error(`file ${response.status}`)
		return response.blob()
	})
	blob.catch(() => kept.delete(file.id))
	kept.set(file.id, { file, blob })
	let total = 0
	for (const entry of kept.values()) total += entry.file.size
	for (const [id, entry] of kept) {
		if (total <= KEPT_BYTES || id === file.id) break
		kept.delete(id)
		total -= entry.file.size
	}
	return blob
}

/** At most this much is fetched ahead. */
const PRELOAD_BYTES = 40 * 1024 * 1024
/** How long after joining to start, so the call's own media settles first. */
const PRELOAD_DELAY_MS = 8000

type Connection = { saveData?: boolean; type?: string; effectiveType?: string }

/**
 * Whether this device says it's on a fast Wi-Fi or wired link. Phone browsers
 * that report a link say what kind; desktop Chrome reports speed only, so a
 * device that says it isn't mobile counts. A browser that says nothing
 * (Safari, Firefox) may be a phone on cellular: it fetches only what's shown.
 */
function fastLink() {
	const { connection: link, userAgentData } = navigator as {
		connection?: Connection
		userAgentData?: { mobile?: boolean }
	}
	if (!link || link.saveData || link.effectiveType !== '4g') return false
	if (link.type) return ['wifi', 'ethernet'].includes(link.type)
	return userAgentData?.mobile === false
}

/**
 * Fetch the room's slides and images ahead of time, smallest first and one at
 * a time, so presenting them is instant without crowding the call. Only on a
 * fast link that isn't cellular data: elsewhere each file is fetched when
 * shown, so it doesn't compete with the call's sound. Videos stream when
 * shown. Returns a function that stops it.
 */
export function preload(meetingId: string, files: RoomFile[]) {
	if (!fastLink()) return () => {}
	let stopped = false
	const queue: RoomFile[] = []
	let budget = PRELOAD_BYTES
	for (const file of [...files].sort((a, b) => a.size - b.size)) {
		if (kindOf(file) === 'video' || file.size > budget) continue
		budget -= file.size
		queue.push(file)
	}
	const next = () => {
		const file = queue.shift()
		if (stopped || !file) return
		loadFile(meetingId, file).then(next, next)
	}
	const timer = setTimeout(next, PRELOAD_DELAY_MS)
	return () => {
		stopped = true
		clearTimeout(timer)
	}
}
