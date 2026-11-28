import type { Context } from 'hono'

/** What the Worker's routes share: who is asking, and small request helpers. */

export type Viewer =
	| { role: 'owner'; email: string; epoch: number; via?: 'session' | 'api' }
	| { role: 'guest'; meetingId: string; browser: string; link: string; exp: number }

export type App = { Bindings: Env; Variables: { viewer: Viewer | null } }

export const MEETING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function isOwnerOf(c: Context<App>, meetingId: string) {
	return c.get('viewer')?.role === 'owner' && MEETING_ID.test(meetingId)
}

/** The owner, or a guest of this meeting. */
export function mayJoin(viewer: Viewer | null, meetingId: string) {
	if (!MEETING_ID.test(meetingId)) return false
	return viewer?.role === 'owner' || (viewer?.role === 'guest' && viewer.meetingId === meetingId)
}

/** Who a poll answer belongs to: the owner, or one guest's browser. */
export const voterId = (viewer: Viewer) =>
	viewer.role === 'owner' ? 'owner' : `guest-${viewer.browser}`

export function forbidden(c: Context<App>) {
	return c.json({ error: 'forbidden' }, 403)
}

export async function readJson(c: Context<App>): Promise<Record<string, unknown>> {
	const body = await c.req.json().catch(() => null)
	return body && typeof body === 'object' && !Array.isArray(body) ? body : {}
}

export const asString = (value: unknown) => (typeof value === 'string' ? value : '')

/** Trimmed single-line text up to `max` characters, or ''. */
export function cleanText(value: unknown, max: number) {
	if (typeof value !== 'string') return ''
	return value.replace(/\s+/g, ' ').trim().slice(0, max)
}

export function log(event: string, fields: Record<string, unknown> = {}) {
	console.log(JSON.stringify({ event, ...fields }))
}

/** Options for the Worker's session cookies, which last until `exp` (seconds). */
export function sessionCookie(exp: number) {
	return {
		path: '/',
		httpOnly: true,
		secure: true,
		// Lax, so the owner cookie arrives on the redirect back from Access.
		sameSite: 'Lax',
		expires: new Date(exp * 1000),
	} as const
}
