import { describe, expect, it } from 'vitest'
import { nameFromTitle } from './directory'
import { embedUrl } from './embeds'

describe('embeds', () => {
	it.each([
		[
			'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1',
			'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
		],
		['https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'],
		['https://m.youtube.com/shorts/abc_123', 'https://www.youtube-nocookie.com/embed/abc_123'],
		['https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871'],
		['https://vimeo.com/76979871/a1b2c3', 'https://player.vimeo.com/video/76979871?h=a1b2c3'],
		[
			'https://www.loom.com/share/0281766fa2d04bb788eaf19e65135184',
			'https://www.loom.com/embed/0281766fa2d04bb788eaf19e65135184',
		],
		[
			'https://docs.google.com/presentation/d/1AbC-dEf/edit#slide=id.p',
			'https://docs.google.com/presentation/d/1AbC-dEf/preview',
		],
		[
			'https://docs.google.com/document/d/e/2PACX-1v/pub',
			'https://docs.google.com/document/d/e/2PACX-1v/pub?embedded=true',
		],
		[
			'https://docs.google.com/forms/d/e/1FAIpQ/viewform',
			'https://docs.google.com/forms/d/e/1FAIpQ/viewform?embedded=true',
		],
		[
			'https://drive.google.com/file/d/1XyZ/view?usp=sharing',
			'https://drive.google.com/file/d/1XyZ/preview',
		],
	])('shows %s', (link, embed) => {
		expect(embedUrl(link)).toBe(embed)
	})

	it.each([
		'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
		'https://www.youtube.com/watch?v=<script>',
		'https://example.org/video',
		'https://docs.google.com/document/u/0/',
		'https://evil.example/youtube.com/watch?v=x',
		'javascript:alert(1)',
	])('keeps %s as a link', (link) => {
		expect(embedUrl(link)).toBeNull()
	})
})

describe('room names', () => {
	it.each([
		['Product Design Sync', 'product-design-sync'],
		['  Café — Team #7 ', 'cafe-team-7'],
		['!!!', 'room'],
		['API', 'api-room'],
		['A very long room title that goes on and on', 'a-very-long-room-title-that-goes'],
	])('names %s', (title, name) => {
		expect(nameFromTitle(title)).toBe(name)
	})
})
