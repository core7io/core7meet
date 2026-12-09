import { describe, expect, it } from 'vitest'
import { consumeRejoinMedia, type MediaStorage, REJOIN_TTL_MS, saveRejoinMedia } from './rejoin'

function memoryStorage(): MediaStorage {
	const map = new Map<string, string>()
	return {
		getItem: (key) => map.get(key) ?? null,
		setItem: (key, value) => {
			map.set(key, value)
		},
		removeItem: (key) => {
			map.delete(key)
		},
	}
}

describe('rejoin media state', () => {
	it('saves and consumes mic/camera state once per meeting', () => {
		const storage = memoryStorage()
		saveRejoinMedia('m-1', { audio: false, video: true }, storage, 1000)

		expect(consumeRejoinMedia('m-2', storage, 1500)).toBeNull()
		expect(consumeRejoinMedia('m-1', storage, 1500)).toEqual({ audio: false, video: true })
		expect(consumeRejoinMedia('m-1', storage, 1600)).toBeNull()
	})

	it('drops expired entries past the TTL', () => {
		const storage = memoryStorage()
		saveRejoinMedia('m-1', { audio: true, video: false }, storage, 1000)
		expect(consumeRejoinMedia('m-1', storage, 1000 + REJOIN_TTL_MS + 1)).toBeNull()
	})

	it('handles corrupt JSON and failing storage safely', () => {
		const storage = memoryStorage()
		storage.setItem('core7meet:rejoin:m-1', '{not-json')
		expect(consumeRejoinMedia('m-1', storage, 1000)).toBeNull()
		expect(storage.getItem('core7meet:rejoin:m-1')).toBeNull()

		const broken: MediaStorage = {
			getItem: () => {
				throw new Error('blocked')
			},
			setItem: () => {
				throw new Error('blocked')
			},
			removeItem: () => {
				throw new Error('blocked')
			},
		}
		expect(() => saveRejoinMedia('m-1', { audio: true, video: true }, broken)).not.toThrow()
		expect(consumeRejoinMedia('m-1', broken)).toBeNull()
	})
})
