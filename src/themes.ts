/**
 * Room themes: a background for the room page and meeting screen, and the
 * colors the meeting controls take on top of it. The owner picks one per room
 * (stored by the Worker as the theme id), or uploads a custom background
 * (`custom`); rooms without one get the plain look. To add a built-in theme,
 * add its background to `worker/themes.ts`, render its card with
 * `scripts/render-cards.mjs`, and list it here.
 */

export type MeetingColors = {
	background: Record<1000 | 900 | 800 | 700 | 600, string>
	text: string
	'video-bg': string
}

export type RoomTheme = {
	id: string
	label: string
	/** The background card for link previews and choosing a theme. */
	card: string
	/** The meeting controls stay dark over these backgrounds, in either app theme. */
	colors: MeetingColors
}

export const CUSTOM_THEME = 'custom'

/** Deep navy, to sit over room backgrounds. */
const NAVY: MeetingColors = {
	background: { 1000: '#070d1f', 900: '#0b1530', 800: '#111d3d', 700: '#1a2a52', 600: '#2a3d6b' },
	text: '#e0f2fe',
	'video-bg': '#0b1530',
}

export const ROOM_THEMES: RoomTheme[] = [
	{ id: 'blueprint', label: 'Blueprint', card: '/cards/blueprint.png', colors: NAVY },
]

export function findTheme(id: string | null | undefined) {
	return ROOM_THEMES.find((theme) => theme.id === id) ?? null
}

/** RealtimeKit colors for a room theme (built-in or uploaded custom background). */
export function themeColors(id: string | null | undefined): MeetingColors | null {
	return findTheme(id)?.colors ?? (id === CUSTOM_THEME ? NAVY : null)
}
