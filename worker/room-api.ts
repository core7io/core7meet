import { type Context, Hono } from 'hono'
import { embedUrl } from './embeds'
import {
	BACKGROUND_TYPES,
	deleteBackground,
	deleteFile,
	MAX_BACKGROUND_BYTES,
	MAX_FILE_BYTES,
	serveBackground,
	serveFile,
	storeBackground,
	storeFile,
} from './files'
import {
	type App,
	asString,
	cleanText,
	forbidden,
	isOwnerOf,
	log,
	mayJoin,
	readJson,
	voterId,
} from './http'
import { LIMITS, type PresentationChange, type Refusal, room } from './rooms'
import { CUSTOM_THEME, THEME_BACKGROUNDS } from './themes'

/**
 * A room page's contents: the description, scheduled meetings, availability
 * polls and resources. The owner changes them; everyone in the room sees them
 * and answers polls. GET /api/meetings/:id (worker/index.ts) returns them all.
 */
export const roomApi = new Hono<App>()

const MAX_DESCRIPTION = 20_000

roomApi.put('/meetings/:id/description', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const text = (await readJson(c)).text
	if (typeof text !== 'string' || text.length > MAX_DESCRIPTION) {
		return c.json({ error: 'invalid_description' }, 400)
	}
	await room(c.env, id).setDescription(text.trim())
	log('description_saved')
	return c.body(null, 204)
})

/** Put a meeting on the room's schedule. */
roomApi.post('/meetings/:id/schedule', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const meeting = readMeeting(await readJson(c))
	if (!meeting) return c.json({ error: 'invalid_meeting' }, 400)
	const added = await room(c.env, id).addMeeting(meeting)
	if (typeof added === 'string') return refused(c, added)
	log('meeting_scheduled')
	return c.json({ meeting: added }, 201)
})

/** Change a scheduled meeting's title, time or length. */
roomApi.put('/meetings/:id/schedule/:entry', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const meeting = readMeeting(await readJson(c))
	if (!meeting) return c.json({ error: 'invalid_meeting' }, 400)
	const refusal = await room(c.env, id).updateMeeting(c.req.param('entry'), meeting)
	if (refusal) return refused(c, refusal)
	return c.body(null, 204)
})

roomApi.delete('/meetings/:id/schedule/:entry', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	await room(c.env, id).deleteMeeting(c.req.param('entry'))
	return c.body(null, 204)
})

/** Ask the room a question: usually which of some times suit them. */
roomApi.post('/meetings/:id/polls', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const poll = readPoll(await readJson(c))
	if (!poll) return c.json({ error: 'invalid_poll' }, 400)
	const added = await room(c.env, id).addPoll(poll)
	if (typeof added === 'string') return refused(c, added)
	log('poll_created')
	return c.json(added, 201)
})

/**
 * Change a poll's question, slot length and options. Options sent with their
 * id keep their answers; answers to options left out are dropped.
 */
roomApi.put('/meetings/:id/polls/:poll', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const poll = readPoll(await readJson(c))
	if (!poll) return c.json({ error: 'invalid_poll' }, 400)
	const refusal = await room(c.env, id).updatePoll(c.req.param('poll'), poll)
	if (refusal) return refused(c, refusal)
	log('poll_edited')
	return c.body(null, 204)
})

/** Close a poll to answers, or open it again. */
roomApi.patch('/meetings/:id/polls/:poll', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const closed = (await readJson(c)).closed
	if (typeof closed !== 'boolean') return c.json({ error: 'invalid_poll' }, 400)
	await room(c.env, id).setPollClosed(c.req.param('poll'), closed)
	return c.body(null, 204)
})

roomApi.delete('/meetings/:id/polls/:poll', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	await room(c.env, id).deletePoll(c.req.param('poll'))
	return c.body(null, 204)
})

/** Answer a poll, or change this browser's answer. */
roomApi.put('/meetings/:id/polls/:poll/answer', async (c) => {
	const id = c.req.param('id')
	const viewer = c.get('viewer')
	if (!viewer || !mayJoin(viewer, id)) return forbidden(c)
	const body = await readJson(c)
	const name = cleanText(body.name, 40)
	const choices = body.choices
	if (
		!name ||
		!Array.isArray(choices) ||
		choices.length > LIMITS.options ||
		!choices.every((choice) => typeof choice === 'string')
	) {
		return c.json({ error: 'invalid_answer' }, 400)
	}
	const refusal = await room(c.env, id).answer(c.req.param('poll'), voterId(viewer), name, choices)
	if (refusal) return refused(c, refusal)
	log('poll_answered')
	return c.body(null, 204)
})

/** Add a link, shown on the page when `embed` is set and the site allows it. */
roomApi.post('/meetings/:id/resources', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const body = await readJson(c)
	const url = readUrl(body.url)
	if (!url) return c.json({ error: 'invalid_url' }, 400)
	const title = cleanText(body.title, 100) || new URL(url).hostname
	const resourceId = crypto.randomUUID()
	let refusal: Refusal | null
	if (body.embed === true) {
		const embed = embedUrl(url)
		if (!embed) return c.json({ error: 'not_embeddable' }, 400)
		refusal = await room(c.env, id).addResource({
			id: resourceId,
			kind: 'embed',
			title,
			url,
			embedUrl: embed,
		})
	} else {
		refusal = await room(c.env, id).addResource({ id: resourceId, kind: 'link', title, url })
	}
	if (refusal) return refused(c, refusal)
	log('resource_added', { kind: body.embed === true ? 'embed' : 'link' })
	return c.json({ id: resourceId }, 201)
})

/**
 * Upload a file as the request body, named by `?name=`. It streams to R2; the
 * room lists it once it has landed.
 */
roomApi.post('/meetings/:id/files', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const fileName = cleanText(c.req.query('name'), 120).replace(/[/\\]/g, '_')
	const size = Number(c.req.header('Content-Length'))
	const body = c.req.raw.body
	if (!fileName || !body) return c.json({ error: 'invalid_file' }, 400)
	if (!Number.isSafeInteger(size) || size <= 0) return c.json({ error: 'length_required' }, 411)
	if (size > MAX_FILE_BYTES) return c.json({ error: 'too_large' }, 413)
	const rooms = room(c.env, id)
	if (!(await rooms.hasRoomForResource())) return refused(c, 'full')
	const type = asString(c.req.header('Content-Type')).split(';')[0]?.trim().toLowerCase()
	const file = {
		id: crypto.randomUUID(),
		kind: 'file' as const,
		title: cleanText(c.req.query('title'), 100) || fileName,
		fileName,
		size,
		type: type || 'application/octet-stream',
	}
	try {
		await storeFile(c.env, id, file.id, body, file.type, size)
	} catch (error) {
		await deleteFile(c.env, id, file.id).catch(() => {})
		if (error instanceof TypeError) return c.json({ error: 'invalid_file' }, 400)
		throw error
	}
	const refusal = await rooms.addResource(file)
	if (refusal) {
		await deleteFile(c.env, id, file.id)
		return refused(c, refusal)
	}
	log('file_added', { size })
	return c.json({ id: file.id }, 201)
})

roomApi.get('/meetings/:id/files/:resource', async (c) => {
	const id = c.req.param('id')
	if (!mayJoin(c.get('viewer'), id)) return forbidden(c)
	const resource = await room(c.env, id).resource(c.req.param('resource'))
	const response = resource?.kind === 'file' && (await serveFile(c.env, id, resource, c.req.raw))
	return response || c.json({ error: 'not_found' }, 404)
})

/**
 * Change a resource: a file's title, or a link's title, address and whether
 * it shows on the page.
 */
roomApi.put('/meetings/:id/resources/:resource', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const rooms = room(c.env, id)
	const current = await rooms.resource(c.req.param('resource'))
	if (!current) return c.json({ error: 'not_found' }, 404)
	const body = await readJson(c)
	let refusal: Refusal | null
	if (current.kind === 'file') {
		const title = cleanText(body.title, 100) || current.fileName
		refusal = await rooms.updateResource(current.id, { kind: 'file', title })
	} else {
		const url = readUrl(body.url)
		if (!url) return c.json({ error: 'invalid_url' }, 400)
		const title = cleanText(body.title, 100) || new URL(url).hostname
		if (body.embed === true) {
			const embed = embedUrl(url)
			if (!embed) return c.json({ error: 'not_embeddable' }, 400)
			refusal = await rooms.updateResource(current.id, {
				kind: 'embed',
				title,
				url,
				embedUrl: embed,
			})
		} else {
			refusal = await rooms.updateResource(current.id, { kind: 'link', title, url })
		}
	}
	if (refusal) return refused(c, refusal)
	return c.body(null, 204)
})

/** Move a resource one place up (`by: -1`) or down (`by: 1`) the list. */
roomApi.post('/meetings/:id/resources/:resource/move', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const by = (await readJson(c)).by
	if (by !== -1 && by !== 1) return c.json({ error: 'invalid_move' }, 400)
	const refusal = await room(c.env, id).moveResource(c.req.param('resource'), by)
	if (refusal) return refused(c, refusal)
	return c.body(null, 204)
})

roomApi.delete('/meetings/:id/resources/:resource', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const removed = await room(c.env, id).deleteResource(c.req.param('resource'))
	if (removed?.kind === 'file') await deleteFile(c.env, id, removed.id)
	return c.body(null, 204)
})

/** The room's theme background, for people in the room. */
roomApi.get('/meetings/:id/background', async (c) => {
	const id = c.req.param('id')
	if (!mayJoin(c.get('viewer'), id)) return forbidden(c)
	const rooms = room(c.env, id)
	const theme = await rooms.theme()
	if (theme === CUSTOM_THEME) {
		const meta = await rooms.customBackground()
		const response = meta && (await serveBackground(c.env, id, meta.type, c.req.raw))
		return response || c.json({ error: 'not_found' }, 404)
	}
	const svg = theme && THEME_BACKGROUNDS[theme]
	if (!svg) return c.json({ error: 'not_found' }, 404)
	return c.body(svg, 200, {
		'Content-Type': 'image/svg+xml',
		'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
		// The page asks with ?theme=<id>, so a new theme is a new address.
		'Cache-Control': 'private, max-age=86400',
		'X-Content-Type-Options': 'nosniff',
		Vary: 'Cookie',
	})
})

/** Upload a custom room background (SVG, PNG, JPEG or WebP up to 5 MB) to R2. */
roomApi.put('/meetings/:id/background', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const type = asString(c.req.header('Content-Type')).split(';')[0]?.trim().toLowerCase()
	if (!BACKGROUND_TYPES.has(type)) return c.json({ error: 'invalid_background' }, 400)
	const size = Number(c.req.header('Content-Length'))
	const body = c.req.raw.body
	if (!body) return c.json({ error: 'invalid_background' }, 400)
	if (!Number.isSafeInteger(size) || size <= 0) return c.json({ error: 'length_required' }, 411)
	if (size > MAX_BACKGROUND_BYTES) return c.json({ error: 'too_large' }, 413)
	try {
		await storeBackground(c.env, id, body, type, size)
	} catch (error) {
		await deleteBackground(c.env, id).catch(() => {})
		if (error instanceof TypeError) return c.json({ error: 'invalid_background' }, 400)
		throw error
	}
	const rev = crypto.randomUUID().slice(0, 8)
	if (!(await room(c.env, id).setCustomBackground({ type, rev }))) {
		await deleteBackground(c.env, id).catch(() => {})
		return refused(c, 'not_found')
	}
	log('background_uploaded', { size, type })
	return c.json({ theme: CUSTOM_THEME, rev })
})

/** Remove a room's custom background and return it to plain. */
roomApi.delete('/meetings/:id/background', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	await deleteBackground(c.env, id)
	await room(c.env, id).clearCustomBackground()
	log('background_removed')
	return c.body(null, 204)
})

/**
 * What the owner presents in the call. Everyone in the room reads it, when the
 * call says it changed; only the owner changes it. The call's own shared state
 * can't do this: RealtimeKit lets any participant write it, unattributed.
 * `?call=` is RealtimeKit's id for the run of the meeting the reader is in: a
 * presentation shows only in the call it was made in.
 */
roomApi.get('/meetings/:id/presentation', async (c) => {
	const id = c.req.param('id')
	if (!mayJoin(c.get('viewer'), id)) return forbidden(c)
	const call = readCall(c.req.query('call'))
	if (!call) return c.json({ error: 'invalid_call' }, 400)
	return c.json({ ...(await room(c.env, id).shown(call)), now: Date.now() })
})

roomApi.put('/meetings/:id/presentation', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const body = await readJson(c)
	const change = readPresentation(body)
	const call = readCall(body.call)
	if (!change || !call) return c.json({ error: 'invalid_presentation' }, 400)
	const shown = await room(c.env, id).present(change, call, Date.now())
	if (typeof shown === 'string') return refused(c, shown)
	return c.json({ ...shown, now: Date.now() })
})

/** RealtimeKit's id for a run of a meeting; null if it doesn't look like one. */
function readCall(value: unknown) {
	return typeof value === 'string' && /^[\w-]{1,128}$/.test(value) ? value : null
}

function refused(c: Context<App>, refusal: Refusal) {
	const status = { full: 409, closed: 409, not_found: 404, invalid_choice: 400 } as const
	return c.json({ error: refusal }, status[refusal])
}

/** A presentation change; null if any part is missing or out of range. */
function readPresentation(body: Record<string, unknown>): PresentationChange | null {
	const { open, file, page, playing, time } = body
	if (typeof open !== 'boolean' || typeof playing !== 'boolean') return null
	if (file !== null && (typeof file !== 'string' || !/^[\w-]{1,64}$/.test(file))) return null
	if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > 10_000) return null
	if (typeof time !== 'number' || !Number.isFinite(time) || time < 0 || time > 86_400) return null
	return { open, file, page, playing, time }
}

/** An ISO time, normalized to UTC; null if it isn't one. */
function readTime(value: unknown) {
	if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null
	const time = Date.parse(value)
	return Number.isNaN(time) ? null : new Date(time).toISOString()
}

/** A scheduled meeting's title, start and length; null if any is missing or wrong. */
function readMeeting(body: Record<string, unknown>) {
	const title = cleanText(body.title, 80)
	const start = readTime(body.start)
	const minutes = readMinutes(body.minutes)
	return title && start && minutes ? { title, start, minutes } : null
}

/**
 * A poll's question, slot length and options; null if any is wrong. Options
 * may carry the id of one they replace.
 */
function readPoll(body: Record<string, unknown>) {
	const question = cleanText(body.question, 120)
	const minutes = readMinutes(body.minutes ?? 60)
	const options = Array.isArray(body.options) ? body.options.map(readOption) : []
	if (
		!question ||
		!minutes ||
		options.length === 0 ||
		options.length > LIMITS.options ||
		options.some((option) => option === null)
	) {
		return null
	}
	return { question, minutes, options: options as NonNullable<(typeof options)[number]>[] }
}

/** A length in whole minutes, from 5 minutes to 12 hours; null otherwise. */
function readMinutes(value: unknown) {
	return Number.isInteger(value) && (value as number) >= 5 && (value as number) <= 720
		? (value as number)
		: null
}

/**
 * A poll option: `{start}` for a time slot or `{label}` for text, with the
 * `id` of the option it replaces when editing; null if neither.
 */
function readOption(value: unknown) {
	const option = (value ?? {}) as { id?: unknown; start?: unknown; label?: unknown }
	const id =
		typeof option.id === 'string' && /^[a-z0-9]{1,12}$/.test(option.id) ? { id: option.id } : {}
	const start = readTime(option.start)
	if (start) return { ...id, start }
	const label = cleanText(option.label, 80)
	return label ? { ...id, label } : null
}

/** A web address, http or https only. */
function readUrl(value: unknown) {
	if (typeof value !== 'string' || value.length > 2000) return null
	try {
		const url = new URL(value.trim())
		return ['http:', 'https:'].includes(url.protocol) ? url.toString() : null
	} catch {
		return null
	}
}
