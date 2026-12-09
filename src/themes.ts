/**
 * Room themes: a background for the room page and meeting screen, and the
 * colors the meeting controls take on top of it. The owner picks one per room
 * (stored by the Worker as the theme id), or uploads a custom background
 * (`custom`); rooms without one get the plain look. To add a built-in theme,
 * add its background to `worker/themes.ts`, render its card with
 * `scripts/render-cards.mjs`, and list it here.
 */

export type RoomSections = {
	description: boolean
	schedule: boolean
	polls: boolean
	resources: boolean
	recordings: boolean
}

export type RoomSettings = {
	subtitle: string | null
	accent: string | null
	sections: RoomSections
	muteOnJoin: boolean
	cameraOffOnJoin: boolean
}

export type RoomSettingsPatch = {
	subtitle?: string | null
	accent?: string | null
	sections?: Partial<RoomSections>
	muteOnJoin?: boolean
	cameraOffOnJoin?: boolean
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
	subtitle: null,
	accent: null,
	sections: {
		description: true,
		schedule: true,
		polls: true,
		resources: true,
		recordings: true,
	},
	muteOnJoin: false,
	cameraOffOnJoin: false,
}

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
	/** Whether the room renders an interactive PointCloud backdrop instead of a static image. */
	animated?: boolean
	/** The meeting controls stay dark over these backgrounds, in either app theme. */
	colors: MeetingColors
}

export const CUSTOM_THEME = 'custom'

/** Graphite, to sit under the monochrome Point Cloud. */
const GRAPHITE: MeetingColors = {
	background: { 1000: '#09090b', 900: '#111113', 800: '#1a1a1d', 700: '#27272a', 600: '#3f3f46' },
	text: '#fafafa',
	'video-bg': '#111113',
}

/** Deep navy, to sit over the Blueprint drafting sky. */
const NAVY: MeetingColors = {
	background: { 1000: '#070d1f', 900: '#0b1530', 800: '#111d3d', 700: '#1a2a52', 600: '#2a3d6b' },
	text: '#e0f2fe',
	'video-bg': '#0b1530',
}

/** Alpine slate, to match topographic contours. */
const SLATE: MeetingColors = {
	background: { 1000: '#060c14', 900: '#0b1726', 800: '#122236', 700: '#1c324a', 600: '#2e4a66' },
	text: '#e2e8f0',
	'video-bg': '#0b1726',
}

/** Nocturnal teal, to sit softly under aurora ribbons. */
const DEEP_TEAL: MeetingColors = {
	background: { 1000: '#040a14', 900: '#061321', 800: '#0a2233', 700: '#123347', 600: '#1f4d66' },
	text: '#ccfbf1',
	'video-bg': '#061321',
}

/** Warm espresso charcoal for the studio lighting backdrop. */
const CHARCOAL: MeetingColors = {
	background: { 1000: '#0c0907', 900: '#17110d', 800: '#241a14', 700: '#35261d', 600: '#513a2c' },
	text: '#fef3c7',
	'video-bg': '#17110d',
}

export const ROOM_THEMES: RoomTheme[] = [
	{
		id: 'constellation',
		label: 'Point Cloud',
		card: '/cards/constellation.png',
		animated: true,
		colors: GRAPHITE,
	},
	{ id: 'blueprint', label: 'Blueprint', card: '/cards/blueprint.png', colors: NAVY },
	{ id: 'topography', label: 'Topography', card: '/cards/topography.png', colors: SLATE },
	{ id: 'aurora', label: 'Aurora', card: '/cards/aurora.png', colors: DEEP_TEAL },
	{ id: 'studio', label: 'Warm Studio', card: '/cards/studio.png', colors: CHARCOAL },
]

export type AccentSwatch = { id: string; label: string; color: string }

export const ROOM_ACCENT_SWATCHES: AccentSwatch[] = [
	{ id: 'cobalt', label: 'Cobalt', color: '#3b82f6' },
	{ id: 'emerald', label: 'Emerald', color: '#10b981' },
	{ id: 'amber', label: 'Amber', color: '#f59e0b' },
	{ id: 'coral', label: 'Coral', color: '#f43f5e' },
	{ id: 'violet', label: 'Violet', color: '#8b5cf6' },
	{ id: 'cyan', label: 'Cyan', color: '#06b6d4' },
]

export type RoomPreset = {
	id: string
	label: string
	summary: string
	settings: {
		sections: RoomSections
		muteOnJoin: boolean
		cameraOffOnJoin: boolean
	}
}

export const ROOM_PRESETS: RoomPreset[] = [
	{
		id: 'team',
		label: 'Team room',
		summary: 'Agenda, schedule, polls, files, and recordings.',
		settings: {
			sections: {
				description: true,
				schedule: true,
				polls: true,
				resources: true,
				recordings: true,
			},
			muteOnJoin: false,
			cameraOffOnJoin: false,
		},
	},
	{
		id: 'client',
		label: 'Client call',
		summary: 'Agenda, shared resources, and recordings.',
		settings: {
			sections: {
				description: true,
				schedule: false,
				polls: false,
				resources: true,
				recordings: true,
			},
			muteOnJoin: false,
			cameraOffOnJoin: false,
		},
	},
	{
		id: 'workshop',
		label: 'Workshop',
		summary: 'Agenda, schedule, resources, recordings, and join muted.',
		settings: {
			sections: {
				description: true,
				schedule: true,
				polls: false,
				resources: true,
				recordings: true,
			},
			muteOnJoin: true,
			cameraOffOnJoin: false,
		},
	},
	{
		id: 'quick',
		label: 'Quick call',
		summary: 'Focused join screen without extra room sections.',
		settings: {
			sections: {
				description: false,
				schedule: false,
				polls: false,
				resources: false,
				recordings: false,
			},
			muteOnJoin: false,
			cameraOffOnJoin: false,
		},
	},
]

export function findTheme(id: string | null | undefined) {
	return ROOM_THEMES.find((theme) => theme.id === id) ?? null
}

/** RealtimeKit colors for a room theme (built-in or uploaded custom background). */
export function themeColors(id: string | null | undefined): MeetingColors | null {
	return findTheme(id)?.colors ?? (id === CUSTOM_THEME ? GRAPHITE : null)
}

/** Preset id matching `settings`'s sections and call join defaults, or null if customized. */
export function matchingPresetId(
	settings: Pick<RoomSettings, 'sections' | 'muteOnJoin' | 'cameraOffOnJoin'>,
): string | null {
	const match = ROOM_PRESETS.find(
		(preset) =>
			preset.settings.muteOnJoin === settings.muteOnJoin &&
			preset.settings.cameraOffOnJoin === settings.cameraOffOnJoin &&
			preset.settings.sections.description === settings.sections.description &&
			preset.settings.sections.schedule === settings.sections.schedule &&
			preset.settings.sections.polls === settings.sections.polls &&
			preset.settings.sections.resources === settings.sections.resources &&
			preset.settings.sections.recordings === settings.sections.recordings,
	)
	return match?.id ?? null
}
