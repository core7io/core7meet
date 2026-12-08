/**
 * Notices someone talking while their microphone is off, from its loudness
 * sampled every `SAMPLE_MS`. It counts as talk when at least `SPOKEN` of the
 * last `RECENT` samples are as loud as quiet speech, so a cough, a click or a
 * door doesn't, and after saying so it keeps quiet for a while.
 */

export const SAMPLE_MS = 100
/** The last two seconds. */
const RECENT = 20
const SPOKEN = 8
/** Quiet speech near a microphone, as the root mean square of samples from -1 to 1: about -30 dBFS. */
const SPEECH = 0.03
/** How long the hint stays up. */
export const HINT_MS = 6000
/** How long after the hint goes before it may come back. */
const QUIET_MS = 30_000

/** A listener fed one loudness at a time; it answers true when the hint should show. */
export function mutedTalkListener() {
	const recent: boolean[] = []
	let quietUntil = 0
	return (level: number, now: number) => {
		recent.push(level >= SPEECH)
		if (recent.length > RECENT) recent.shift()
		if (now < quietUntil || recent.filter(Boolean).length < SPOKEN) return false
		recent.length = 0
		quietUntil = now + HINT_MS + QUIET_MS
		return true
	}
}

/** The loudness of a block of samples: their root mean square. */
export function loudness(samples: Float32Array) {
	let sum = 0
	for (const sample of samples) sum += sample * sample
	return samples.length ? Math.sqrt(sum / samples.length) : 0
}
