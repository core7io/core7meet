import { expect, it } from 'vitest'
import { ROOM_THEMES } from '../src/themes'
import { THEME_BACKGROUNDS } from './themes'

it('has a background for every theme the app offers, and no others', () => {
	expect(Object.keys(THEME_BACKGROUNDS).sort()).toEqual(ROOM_THEMES.map((t) => t.id).sort())
	for (const theme of ROOM_THEMES) expect(theme.card).toBe(`/cards/${theme.id}.png`)
})
