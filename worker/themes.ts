import aurora from './themes/aurora.svg?raw'
import blueprint from './themes/blueprint.svg?raw'
import constellation from './themes/constellation.svg?raw'
import studio from './themes/studio.svg?raw'
import topography from './themes/topography.svg?raw'

/**
 * Built-in room theme backgrounds. They are served only to people in the room
 * rather than as public assets. A theme's public link-preview card is
 * `public/cards/<id>.png` (`scripts/render-cards.mjs`). `src/themes.ts` lists
 * the same built-in ids with their labels and colors.
 */
export const THEME_BACKGROUNDS: Record<string, string> = {
	constellation,
	blueprint,
	topography,
	aurora,
	studio,
}

/** Theme id used when an owner uploads a custom background image/SVG to R2. */
export const CUSTOM_THEME = 'custom'

export const isBuiltinThemeId = (id: unknown): id is string =>
	typeof id === 'string' && Object.hasOwn(THEME_BACKGROUNDS, id)
