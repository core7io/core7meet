import type { Context } from 'hono'
import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { verifyAccessAssertion } from './access'
import {
	hasAccess,
	hasApiToken,
	hasBootstrap,
	hasHandoff,
	hasRecordings,
	isReady,
	ownerEmails,
	presetsOf,
	publicConfig,
	readinessIssues,
	recordingPrefixOf,
	sameSecret,
} from './config'
import { directory, isRoomName } from './directory'
import {
	type App,
	asString,
	cleanText,
	forbidden,
	isOwnerOf,
	log,
	MEETING_ID,
	mayJoin,
	readJson,
	sessionCookie,
	type Viewer,
	voterId,
} from './http'
import { ownerAccount } from './owner'
import { ownerApi, readOwner, startOwnerSession } from './owner-api'
import { appPage, roomPage, webManifest } from './preview'
import {
	activeRecording,
	addParticipant,
	createMeeting,
	deleteParticipant,
	getMeeting,
	hasUnfinishedRecordings,
	listArchivedMeetings,
	listMeetings,
	type Meeting,
	RealtimeKitError,
	removeGuests,
	renameMeeting,
	startRecording,
	stopRecording,
} from './realtimekit'
import {
	deleteRecording,
	isRecordingFile,
	listRecordings,
	recordingPrefix,
	serveRecording,
} from './recordings'
import { roomApi } from './room-api'
import { KEEP_ARCHIVED_MS, parseRoomSettingsPatch, room, type TeamLink } from './rooms'
import { CUSTOM_THEME, isBuiltinThemeId } from './themes'
import { readToken, secretGeneration, signToken } from './tokens'

/**
 * The one path Cloudflare Access protects; it signs the owner in with an
 * emailed code, the way in before a password is set up or when it is lost.
 */
export const OWNER_LOGIN_PATH = '/owner/login'
/**
 * Recording links carry their token after `#`, which browsers never send to a
 * server, so tokens stay out of request logs and traces. The page at this path
 * posts the token to the API. Team links do the same with their code:
 * `/<room name>#<code>`.
 */
export const RECORDING_PATH = '/recording#'
/** How long a recording link lasts. */
export const RECORDING_LINK_TTL_SECONDS = 30 * 24 * 60 * 60
/** The longest a single join token is good for. */
const JOIN_TTL_SECONDS = 12 * 60 * 60

const GUEST_COOKIE = '__guest'
const RECORDING_COOKIE = '__recording'

export const app = new Hono<App>()

app.get('/api/health', (c) => {
	const missing = readinessIssues(c.env)
	if (missing.length > 0) return c.json({ status: 'unconfigured', missing }, 503)
	return c.json({
		status: 'ok',
		version: '0.2.0',
		features: {
			access: hasAccess(c.env),
			recordings: hasRecordings(c.env),
			bootstrap: hasBootstrap(c.env),
			apiToken: hasApiToken(c.env),
			handoff: hasHandoff(c.env),
		},
	})
})

// Fail closed until the deployment is configured.
app.use('*', async (c, next) => {
	if (!isReady(c.env)) return c.text('Service unavailable', 503)
	await next()
})

/** Sign the owner in from Cloudflare Access, then return to where they were. */
app.get(OWNER_LOGIN_PATH, async (c) => {
	if (!hasAccess(c.env)) return c.text('Not found', 404)
	const session = await verifyAccessAssertion(c.req.header('Cf-Access-Jwt-Assertion'), c.env)
	if (!session) return c.text('Forbidden', 403)
	const epoch = await ownerAccount(c.env, session.email).emailSignIn(session.iat)
	// Issued before the owner last signed out everywhere: end this browser's
	// Access session, so the next sign-in sends a fresh code.
	if (epoch === null) return c.redirect('/cdn-cgi/access/logout', 302)
	await startOwnerSession(c, session.email, epoch, session.exp)
	log('owner_signed_in', { method: 'email' })
	return c.redirect(sameSiteTarget(c.req.query('return'), c.req.url), 302)
})

const api = new Hono<App>()

api.use('*', async (c, next) => {
	const auth = c.req.header('Authorization')
	if (auth && /^bearer(?:\s|$)/i.test(auth.trim())) {
		const token = auth.trim().slice(6).trim()
		const primaryOwner = ownerEmails(c.env)[0]
		if (
			!token ||
			!hasApiToken(c.env) ||
			!primaryOwner ||
			!sameSecret(token, c.env.API_TOKEN as string)
		) {
			return c.json({ error: 'unauthorized' }, 401)
		}
		c.set('viewer', { role: 'owner', email: primaryOwner, epoch: 0, via: 'api' })
		await next()
		return
	}
	// Cookies are SameSite=Lax; also refuse cross-site writes outright.
	const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)
	const origin = c.req.header('Origin')
	if (unsafe && origin !== new URL(c.req.url).origin) {
		return c.json({ error: 'forbidden' }, 403)
	}
	c.set('viewer', await readViewer(c))
	await next()
})

/**
 * Open a room by its name. With the team link's code, this browser gets a
 * guest session for that room while the link lasts; without one, it needs a
 * session already. Answers the room's meeting id.
 */
api.post('/rooms/:name/open', async (c) => {
	const name = c.req.param('name')
	const meetingId = isRoomName(name) ? await directory(c.env).meetingFor(name) : null
	if (!meetingId) return c.json({ error: 'not_found' }, 404)
	const code = asString((await readJson(c)).code)
	if (code) {
		const link = await room(c.env, meetingId).currentLink(await generation(c.env))
		if (!link || !sameSecret(code, link.code)) return c.json({ error: 'invalid_link' }, 403)
		// Keep this browser's id, so a guest who opens the link again is still the
		// same participant to the app.
		const previous = await readGuest(c)
		const guest = {
			meetingId,
			browser: previous?.browser ?? crypto.randomUUID(),
			link: link.code,
			exp: link.exp,
		}
		setCookie(
			c,
			GUEST_COOKIE,
			await signToken('guest', guest, c.env.SESSION_SECRET),
			sessionCookie(guest.exp),
		)
		log('team_link_opened')
		return c.json({ meetingId })
	}
	if (!mayJoin(c.get('viewer'), meetingId)) return forbidden(c)
	return c.json({ meetingId })
})

api.get('/config', (c) => c.json(publicConfig(c.env)))

/** Export all rooms' metadata, schedules, polls, resources, and recording manifests. */
api.get('/export', async (c) => {
	if (c.get('viewer')?.role !== 'owner') return forbidden(c)
	const [active, archived] = await Promise.all([listMeetings(c.env), listArchivedMeetings(c.env)])
	const activeNamed = await withNames(c.env, active)
	const archivedNames = await directory(c.env).namesOf(archived.map((m) => m.id))
	const entries = [
		...activeNamed.map((meeting) => ({ meeting, archived: false })),
		...archived
			.filter((m) => Boolean(archivedNames[m.id]))
			.map((m) => ({
				meeting: { ...m, name: archivedNames[m.id] as string },
				archived: true,
			})),
	]
	const rooms = await Promise.all(
		entries.map(async ({ meeting, archived: isArchived }) => {
			const roomsDo = room(c.env, meeting.id)
			const [contents, shared, recordings] = await Promise.all([
				roomsDo.contents(''),
				roomsDo.sharedRecordings(),
				listRecordings(c.env, meeting.id),
			])
			return {
				...meeting,
				archived: isArchived,
				theme: contents.theme,
				hasCustomBackground: contents.hasCustomBackground,
				settings: contents.settings,
				description: contents.description,
				meetings: contents.meetings,
				polls: contents.polls.map(({ answers, ...poll }) => ({
					...poll,
					answers: answers.map(({ name, choices }) => ({ name, choices })),
				})),
				resources: contents.resources,
				recordings: recordings.map((rec) => ({
					...rec,
					shared: shared.includes(rec.file),
				})),
			}
		}),
	)
	return c.json({
		schemaVersion: 1,
		exportedAt: new Date().toISOString(),
		rooms,
	})
})

api.get('/me', async (c) => {
	const viewer = c.get('viewer')
	if (!viewer) return c.json({ error: 'signed_out' }, 401)
	if (viewer.role === 'owner') return c.json({ role: 'owner', email: viewer.email })
	const name = await directory(c.env).nameFor(viewer.meetingId)
	return c.json({ role: 'guest', meetingId: viewer.meetingId, name })
})

api.get('/meetings', async (c) => {
	if (c.get('viewer')?.role !== 'owner') return forbidden(c)
	return c.json({ meetings: await withNames(c.env, await listMeetings(c.env)) })
})

/** Archived meetings the owner can still restore, and when each will be deleted. */
api.get('/meetings/archived', async (c) => {
	if (c.get('viewer')?.role !== 'owner') return forbidden(c)
	const meetings = await listArchivedMeetings(c.env)
	// Rooms deleted for good have given up their names.
	const names = await directory(c.env).namesOf(meetings.map((meeting) => meeting.id))
	const archived = []
	for (const meeting of meetings) {
		const name = names[meeting.id]
		if (!name) continue
		const state = await room(c.env, meeting.id).archiveState()
		// Archived ones; ones being deleted; ones whose archive or restore stopped partway; and ones
		// RealtimeKit archived without their room knowing, which have no
		// deletion date. Restoring settles all of them.
		if (!state || state.state === 'archived' || state.state === 'purging' || state.stuck) {
			// One being deleted is due now; "Delete now" tries it again.
			const deleteAt =
				state?.state === 'archived'
					? state.archivedAt + KEEP_ARCHIVED_MS
					: state?.state === 'purging'
						? Date.now()
						: null
			archived.push({
				...meeting,
				name,
				deleteAt: deleteAt === null ? null : new Date(deleteAt).toISOString(),
			})
		}
	}
	return c.json({ meetings: archived })
})

api.post('/meetings', async (c) => {
	if (c.get('viewer')?.role !== 'owner') return forbidden(c)
	const body = await readJson(c)
	const title = cleanText(body.title, 80) || 'Meeting'
	const theme = body.theme
	if ('theme' in body && theme !== null && !isBuiltinThemeId(theme)) {
		return c.json({ error: 'invalid_theme' }, 400)
	}
	const initialSettings = 'settings' in body ? parseRoomSettingsPatch(body.settings) : null
	if ('settings' in body && !initialSettings) {
		return c.json({ error: 'invalid_settings' }, 400)
	}
	const [meeting] = await withNames(c.env, [await createMeeting(c.env, title)])
	if (meeting) {
		const roomsDo = room(c.env, meeting.id)
		if ('theme' in body) await roomsDo.setTheme(theme as string | null)
		if (initialSettings) await roomsDo.setSettings(initialSettings)
	}
	log('meeting_created')
	return c.json({ meeting }, 201)
})

api.get('/meetings/:id', async (c) => {
	const id = c.req.param('id')
	if (!mayJoin(c.get('viewer'), id)) return forbidden(c)
	const meeting = await getMeeting(c.env, id)
	if (!meeting) return c.json({ error: 'not_found' }, 404)
	const viewer = c.get('viewer') as Viewer
	const [named] = await withNames(c.env, [meeting])
	const rooms = room(c.env, id)
	const link = named && (await rooms.currentLink(await generation(c.env)))
	return c.json({
		meeting: named,
		// Everyone here has the link already; calendar files carry it so they
		// open the room on any device.
		link: named && link ? teamLinkUrl(c, named.name, link.code) : null,
		...(await rooms.contents(voterId(viewer))),
	})
})

/**
 * Change the room's title, its name (which changes its link), or its theme
 * (null for the plain look).
 */
api.patch('/meetings/:id', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	if (!(await getMeeting(c.env, id))) return c.json({ error: 'not_found' }, 404)
	const body = await readJson(c)
	const roomsDo = room(c.env, id)
	// Check everything before changing anything, so a refused request changes nothing.
	const theme = body.theme
	const validTheme =
		theme === null ||
		isBuiltinThemeId(theme) ||
		(theme === CUSTOM_THEME && Boolean(await roomsDo.customBackground()))
	if ('theme' in body && !validTheme) {
		return c.json({ error: 'invalid_theme' }, 400)
	}
	const nextSettings =
		'settings' in body ? parseRoomSettingsPatch(body.settings, await roomsDo.settings()) : null
	if ('settings' in body && !nextSettings) {
		return c.json({ error: 'invalid_settings' }, 400)
	}
	const title = cleanText(body.title, 80)
	if ('title' in body && !title) return c.json({ error: 'invalid_title' }, 400)
	const name = asString(body.name)
	if ('name' in body && !isRoomName(name)) return c.json({ error: 'invalid_name' }, 400)
	const names = directory(c.env)
	const holder = 'name' in body ? await names.meetingFor(name) : null
	if (holder && holder !== id) return c.json({ error: 'name_taken' }, 409)
	// Rename first: if RealtimeKit refuses, nothing else changes either.
	if ('title' in body) await renameMeeting(c.env, id, title)
	if ('name' in body && !(await names.rename(id, name))) {
		return c.json({ error: 'name_taken' }, 409)
	}
	if ('theme' in body) await roomsDo.setTheme(theme as string | null)
	if (nextSettings) await roomsDo.setSettings(nextSettings)
	log('room_updated')
	return c.body(null, 204)
})

/**
 * Archive the meeting: its team link stops working, its guests are removed
 * from RealtimeKit, and it leaves the list. The owner can restore it for
 * KEEP_ARCHIVED_MS; then its room, files and recordings are deleted for good.
 * The room (worker/rooms.ts) runs each of these changes, one at a time.
 */
api.delete('/meetings/:id', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	// A recording still saving would land after its meeting is gone, out of reach.
	if (hasRecordings(c.env) && (await hasUnfinishedRecordings(c.env, id)))
		return c.json({ error: 'recording_unfinished' }, 409)
	const result = await room(c.env, id).archive(id)
	if (typeof result === 'string') return lifecycleRefused(c, result)
	log('meeting_archived')
	return c.json({ deleteAt: new Date(result.deleteAt).toISOString() })
})

/** Bring an archived meeting back, with its room and link as they were. */
api.post('/meetings/:id/restore', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const refusal = await room(c.env, id).restore()
	if (refusal) return lifecycleRefused(c, refusal)
	log('meeting_restored')
	return c.body(null, 204)
})

/** Delete an archived meeting's room, files and recordings now, rather than later. */
api.delete('/meetings/:id/archived', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const refusal = await room(c.env, id).purge()
	if (refusal) return lifecycleRefused(c, refusal)
	log('meeting_deleted')
	return c.body(null, 204)
})

function lifecycleRefused(c: Context<App>, refusal: 'busy' | 'not_found' | 'unavailable') {
	if (refusal === 'busy') return c.json({ error: 'busy' }, 409)
	if (refusal === 'not_found') return c.json({ error: 'not_found' }, 404)
	return c.json({ error: 'meeting_service_unavailable' }, 502)
}

/** A token for this browser to join the meeting with. */
api.post('/meetings/:id/join', async (c) => {
	const id = c.req.param('id')
	const viewer = c.get('viewer')
	if (!viewer || !mayJoin(viewer, id)) return forbidden(c)
	// RealtimeKit adds participants to archived meetings too; refuse them here.
	if (!(await getMeeting(c.env, id))) return c.json({ error: 'not_found' }, 404)
	const name =
		cleanText((await readJson(c)).name, 40) || (viewer.role === 'owner' ? 'Host' : 'Guest')
	const joinEnds = Date.now() + JOIN_TTL_SECONDS * 1000
	const presets = presetsOf(c.env)
	const participant = await addParticipant(c.env, id, {
		name,
		preset: viewer.role === 'owner' ? presets.host : presets.guest,
		participantId: viewer.role === 'owner' ? 'owner' : `guest-${viewer.browser}`,
		expiresAt: new Date(viewer.role === 'owner' ? joinEnds : Math.min(joinEnds, viewer.exp * 1000)),
	})
	// A reset may have landed while RealtimeKit added them; its sweep could
	// have missed this participant, so check again and back out.
	if (viewer.role === 'guest') {
		const link = await room(c.env, id).currentLink(await generation(c.env))
		if (link?.code !== viewer.link) {
			await deleteParticipant(c.env, id, participant.id)
			return forbidden(c)
		}
	}
	log('participant_added', { role: viewer.role })
	return c.json({ authToken: participant.token })
})

/** The meeting's team link, starting one if it has none. */
api.post('/meetings/:id/link', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	return c.json(
		await teamLinkResponse(c, id, await room(c.env, id).ensureLink(await generation(c.env))),
	)
})

/**
 * Start a new team link. The old one stops working at once, and everyone who
 * joined with it is removed from RealtimeKit, which ends their call too.
 */
api.post('/meetings/:id/link/reset', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	const link = await room(c.env, id).replaceLink(await generation(c.env))
	await removeGuests(c.env, id)
	log('team_link_reset')
	return c.json(await teamLinkResponse(c, id, link))
})

/** Whether the meeting is being recorded. */
api.get('/meetings/:id/recording', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	if (!hasRecordings(c.env)) return c.json({ recording: null, enabled: false })
	return c.json({ recording: await activeRecording(c.env, id), enabled: true })
})

api.post('/meetings/:id/recording', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	if (!hasRecordings(c.env)) return c.json({ error: 'recordings_not_configured' }, 503)
	if (!(await getMeeting(c.env, id))) return c.json({ error: 'not_found' }, 404)
	const recording = await startRecording(c.env, id)
	log('recording_started')
	return c.json({ recording }, 201)
})

api.delete('/meetings/:id/recording', async (c) => {
	const id = c.req.param('id')
	if (!isOwnerOf(c, id)) return forbidden(c)
	if (!hasRecordings(c.env)) return c.json({ error: 'recordings_not_configured' }, 503)
	const recording = await activeRecording(c.env, id)
	if (recording) await stopRecording(c.env, recording.id)
	log('recording_stopped')
	return c.body(null, 204)
})

/**
 * The meeting's recordings, newest first. The owner sees them all, with
 * whether each is shown to the team; guests see only those that are.
 */
api.get('/meetings/:id/recordings', async (c) => {
	const id = c.req.param('id')
	const viewer = c.get('viewer')
	if (!mayJoin(viewer, id)) return forbidden(c)
	const [recordings, shared] = await Promise.all([
		listRecordings(c.env, id),
		room(c.env, id).sharedRecordings(),
	])
	const withShared = recordings.map((recording) => ({
		...recording,
		shared: shared.includes(recording.file),
	}))
	return c.json({
		recordings:
			viewer?.role === 'owner' ? withShared : withShared.filter((recording) => recording.shared),
	})
})

/** Show a recording to everyone in the room, or stop showing it. */
api.patch('/recordings/:meetingId/:file', async (c) => {
	const { meetingId, file } = c.req.param()
	if (!isOwnerOf(c, meetingId) || !isRecordingFile(meetingId, file, recordingPrefixOf(c.env)))
		return forbidden(c)
	const shared = (await readJson(c)).shared
	if (typeof shared !== 'boolean') return c.json({ error: 'invalid_recording' }, 400)
	if (!(await c.env.RECORDINGS.head(recordingPrefix(meetingId) + file))) {
		return c.json({ error: 'not_found' }, 404)
	}
	await room(c.env, meetingId).shareRecording(file, shared)
	log('recording_shared', { shared })
	return c.body(null, 204)
})

/** Open a recording link: a cookie that lets this browser play that one recording. */
api.post('/recordings/redeem', async (c) => {
	const token = asString((await readJson(c)).token)
	const shared = await readToken('recording', token, c.env.SESSION_SECRET)
	const meetingId = asString(shared?.meetingId)
	const file = asString(shared?.file)
	if (!MEETING_ID.test(meetingId) || !isRecordingFile(meetingId, file, recordingPrefixOf(c.env))) {
		return c.json({ error: 'invalid_link' }, 403)
	}
	const src = recordingSrc(meetingId, file)
	setCookie(c, RECORDING_COOKIE, token, {
		...sessionCookie(shared?.exp as number),
		// Only that recording's requests carry it.
		path: src,
	})
	const meeting = await getMeeting(c.env, meetingId)
	return c.json({ src, title: meeting?.title ?? 'Meeting recording' })
})

api.get('/recordings/:meetingId/:file', async (c) => {
	const { meetingId, file } = c.req.param()
	if (!(await mayWatch(c, meetingId, file))) return forbidden(c)
	const response = await serveRecording(c.env, meetingId, file, c.req.raw)
	return response ?? c.json({ error: 'not_found' }, 404)
})

/** A link to one recording, good for RECORDING_LINK_TTL_SECONDS. */
api.post('/recordings/:meetingId/:file/link', async (c) => {
	const { meetingId, file } = c.req.param()
	if (!isOwnerOf(c, meetingId) || !isRecordingFile(meetingId, file, recordingPrefixOf(c.env)))
		return forbidden(c)
	const exp = Math.floor(Date.now() / 1000) + RECORDING_LINK_TTL_SECONDS
	const token = await signToken('recording', { meetingId, file, exp }, c.env.SESSION_SECRET)
	return c.json({
		url: new URL(RECORDING_PATH + token, c.req.url).toString(),
		expiresAt: new Date(exp * 1000).toISOString(),
	})
})

api.delete('/recordings/:meetingId/:file', async (c) => {
	const { meetingId, file } = c.req.param()
	if (!isOwnerOf(c, meetingId) || !isRecordingFile(meetingId, file, recordingPrefixOf(c.env)))
		return forbidden(c)
	await deleteRecording(c.env, meetingId, file)
	await room(c.env, meetingId).shareRecording(file, false)
	log('recording_deleted')
	return c.body(null, 204)
})

api.route('/', roomApi)
api.route('/', ownerApi)

api.all('*', (c) => c.json({ error: 'not_found' }, 404))

api.onError((error, c) => {
	if (error instanceof RealtimeKitError) {
		log('realtimekit_error', { status: error.status, message: error.message })
		return c.json({ error: 'meeting_service_unavailable' }, 502)
	}
	throw error
})

app.route('/api', api)

app.get('/site.webmanifest', (c) => webManifest(c.env))

/**
 * The app's built files. Their names carry a hash of their contents, so
 * browsers may keep them for good. A name that isn't here (a page from another
 * deploy asking for a file this one lacks) gets a 404 nobody keeps, not the
 * app's HTML, which the single-page fallback would otherwise serve under a
 * script's name.
 */
app.get('/assets/*', async (c) => {
	const response = await c.env.ASSETS.fetch(c.req.raw)
	const html = response.headers.get('Content-Type')?.startsWith('text/html')
	if (response.status === 404 || (response.ok && html)) {
		return c.text('Not found', 404, { 'Cache-Control': 'no-store' })
	}
	const kept = new Response(response.body, response)
	kept.headers.set('Cache-Control', 'public, max-age=31536000, immutable')
	return kept
})

/** A room's link: the app, with the room's title and card for link previews. */
app.get('/:name', async (c, next) => {
	const name = c.req.param('name')
	const meetingId = isRoomName(name) ? await directory(c.env).meetingFor(name) : null
	const meeting = meetingId && (await getMeeting(c.env, meetingId).catch(() => null))
	if (!meetingId || !meeting) return next()
	return roomPage(c.env, c.req.raw, {
		title: meeting.title,
		theme: await room(c.env, meetingId).theme(),
	})
})

// Everything else is the app's own files, or the app for its other pages.
app.notFound(async (c) => {
	const response = await c.env.ASSETS.fetch(c.req.raw)
	if (response.headers.get('Content-Type')?.startsWith('text/html')) {
		return appPage(c.env, response, c.req.url)
	}
	return response
})

export { RoomDirectory } from './directory'
export { OwnerAccount } from './owner'
export { MeetingRoom } from './rooms'

export default app satisfies ExportedHandler<Env>

/**
 * The owner, a guest of the room when the owner shows the recording to the
 * team, or a browser holding a link to this recording.
 */
async function mayWatch(c: Context<App>, meetingId: string, file: string) {
	if (!MEETING_ID.test(meetingId) || !isRecordingFile(meetingId, file, recordingPrefixOf(c.env)))
		return false
	const viewer = c.get('viewer')
	if (viewer?.role === 'owner') return true
	if (mayJoin(viewer, meetingId)) {
		const shared = await room(c.env, meetingId).sharedRecordings()
		if (shared.includes(file)) return true
	}
	const shared = await readToken('recording', getCookie(c, RECORDING_COOKIE), c.env.SESSION_SECRET)
	return shared?.meetingId === meetingId && shared?.file === file
}

const recordingSrc = (meetingId: string, file: string) => `/api/recordings/${meetingId}/${file}`

/** The room's team link, `/<name>#<code>`. */
async function teamLinkResponse(c: Context<App>, meetingId: string, link: TeamLink) {
	const meeting = await getMeeting(c.env, meetingId)
	const name = meeting
		? (await withNames(c.env, [meeting]))[0]?.name
		: await directory(c.env).nameFor(meetingId)
	return {
		url: teamLinkUrl(c, name ?? '', link.code),
		expiresAt: new Date(link.exp * 1000).toISOString(),
	}
}

const teamLinkUrl = (c: Context<App>, name: string, code: string) =>
	new URL(`/${name}#${code}`, c.req.url).toString()

/** The current SESSION_SECRET's generation, which valid team links carry. */
const generation = (env: Env) => secretGeneration(env.SESSION_SECRET)

/** The meetings with their rooms' names, naming any that have none. */
async function withNames(env: Env, meetings: Meeting[]) {
	const names = await directory(env).ensureNames(meetings.map(({ id, title }) => ({ id, title })))
	return meetings.map((meeting) => ({ ...meeting, name: names[meeting.id] as string }))
}

async function readViewer(c: Context<App>): Promise<Viewer | null> {
	const owner = await readOwner(c)
	if (owner) return owner
	const guest = await readGuest(c)
	// A guest session lasts only as long as the team link it came from.
	if (!guest) return null
	const link = await room(c.env, guest.meetingId).currentLink(await generation(c.env))
	return link?.code === guest.link ? guest : null
}

async function readGuest(c: Context<App>): Promise<Extract<Viewer, { role: 'guest' }> | null> {
	const guest = await readToken('guest', getCookie(c, GUEST_COOKIE), c.env.SESSION_SECRET)
	if (
		typeof guest?.meetingId !== 'string' ||
		!MEETING_ID.test(guest.meetingId) ||
		typeof guest.browser !== 'string' ||
		typeof guest.link !== 'string'
	) {
		return null
	}
	return {
		role: 'guest',
		meetingId: guest.meetingId,
		browser: guest.browser,
		link: guest.link,
		exp: guest.exp as number,
	}
}

/** A path on this site to return to, never another origin. */
export function sameSiteTarget(target: string | undefined, requestUrl: string) {
	const origin = new URL(requestUrl).origin
	if (!target?.startsWith('/')) return '/'
	try {
		const resolved = new URL(target, origin)
		// Absolute, so a normalized path like `//host` cannot leave the site.
		return resolved.origin === origin ? resolved.href : '/'
	} catch {
		return '/'
	}
}
