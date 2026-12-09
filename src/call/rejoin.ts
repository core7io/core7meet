/**
 * Remembers the participant's microphone and camera state briefly across a
 * page reload triggered by Rejoin, so a dropped call comes back muted or on
 * camera as they left it rather than resetting to room defaults.
 */

const PREFIX = 'core7meet:rejoin:'
export const REJOIN_TTL_MS = 5 * 60 * 1000

export type RejoinMedia = { audio: boolean; video: boolean }
export type MediaStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function defaultStorage(): MediaStorage | null {
	try {
		return typeof sessionStorage !== 'undefined' ? sessionStorage : null
	} catch {
		return null
	}
}

export function saveRejoinMedia(
	meetingId: string,
	media: RejoinMedia,
	storage: MediaStorage | null = defaultStorage(),
	now = Date.now(),
) {
	if (!storage) return
	try {
		storage.setItem(
			PREFIX + meetingId,
			JSON.stringify({ audio: media.audio, video: media.video, at: now }),
		)
	} catch {
		// Private browsing or full storage simply falls back to room defaults.
	}
}

export function consumeRejoinMedia(
	meetingId: string,
	storage: MediaStorage | null = defaultStorage(),
	now = Date.now(),
): RejoinMedia | null {
	if (!storage) return null
	const key = PREFIX + meetingId
	let raw: string | null
	try {
		raw = storage.getItem(key)
		storage.removeItem(key)
	} catch {
		return null
	}
	if (!raw) return null
	try {
		const parsed = JSON.parse(raw) as Partial<{ audio: unknown; video: unknown; at: unknown }>
		if (
			typeof parsed.audio !== 'boolean' ||
			typeof parsed.video !== 'boolean' ||
			typeof parsed.at !== 'number' ||
			!Number.isFinite(parsed.at) ||
			now - parsed.at > REJOIN_TTL_MS
		) {
			return null
		}
		return { audio: parsed.audio, video: parsed.video }
	} catch {
		return null
	}
}
