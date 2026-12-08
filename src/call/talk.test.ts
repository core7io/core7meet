import { describe, expect, it } from 'vitest'
import { HINT_MS, loudness, mutedTalkListener, SAMPLE_MS } from './talk'

const TALK = 0.1
const QUIET = 0.002

/** Feeds levels one sample apart from `start`; returns the sample numbers that raised the hint. */
function feed(listener: ReturnType<typeof mutedTalkListener>, levels: number[], start = 0) {
	return levels.flatMap((level, i) => (listener(level, start + i * SAMPLE_MS) ? [i] : []))
}

describe('mutedTalkListener', () => {
	it('stays quiet for silence and short sounds', () => {
		const listener = mutedTalkListener()
		const cough = [TALK, TALK, TALK]
		const levels = [...Array(30).fill(QUIET), ...cough, ...Array(20).fill(QUIET), ...cough]
		expect(feed(listener, levels)).toEqual([])
	})

	it('speaks up once someone keeps talking', () => {
		expect(feed(mutedTalkListener(), [QUIET, QUIET, ...Array(12).fill(TALK)])).toEqual([9])
	})

	it('counts talk with pauses between words', () => {
		const words = Array.from({ length: 20 }, (_, i) => (i % 2 ? QUIET : TALK))
		expect(feed(mutedTalkListener(), words)).toEqual([14])
	})

	it('keeps quiet while the hint shows and for a while after', () => {
		// A minute of talking while muted: a hint at once, the next after 36 seconds.
		const minute = Array(600).fill(TALK)
		expect(feed(mutedTalkListener(), minute)).toEqual([7, 7 + (HINT_MS + 30_000) / SAMPLE_MS])
	})
})

describe('loudness', () => {
	it('is the root mean square of the samples', () => {
		expect(loudness(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5)
		expect(loudness(new Float32Array(0))).toBe(0)
	})
})
