import { describe, expect, it } from 'vitest'
import { kindOf, presentableType, type RoomFile } from './files'

const fileOf = (type: string): RoomFile => ({
	id: 'f1',
	kind: 'file',
	title: 'Doc',
	fileName: 'doc',
	size: 100,
	type,
})

describe('presentable file types', () => {
	it('accepts supported PDF, image, and video MIME types (with optional parameters)', () => {
		expect(presentableType({ type: 'application/pdf', name: 'slides.pdf' })).toBe('application/pdf')
		expect(presentableType({ type: 'image/png', name: 'shot.png' })).toBe('image/png')
		expect(presentableType({ type: 'VIDEO/WEBM; codecs=vp9', name: 'clip.webm' })).toBe(
			'video/webm',
		)
		expect(kindOf(fileOf('image/webp'))).toBe('image')
		expect(kindOf(fileOf('video/mp4'))).toBe('video')
	})

	it('falls back to file extensions when the browser omits MIME type', () => {
		expect(presentableType({ type: '', name: 'deck.PDF' })).toBe('application/pdf')
		expect(presentableType({ type: '', name: 'photo.jpg' })).toBe('image/jpeg')
		expect(presentableType({ type: '', name: 'clip.mp4' })).toBe('video/mp4')
		expect(presentableType({ type: '', name: 'notes.txt' })).toBeNull()
	})

	it('rejects unsupported explicit MIME types even if the extension looks valid', () => {
		expect(presentableType({ type: 'image/svg+xml', name: 'fake.png' })).toBeNull()
		expect(presentableType({ type: 'text/html', name: 'evil.pdf' })).toBeNull()
		expect(kindOf(fileOf('text/plain'))).toBeNull()
	})
})
