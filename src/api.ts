/** Calls to this app's Worker API (worker/index.ts). */

export type Me =
	| { role: 'owner'; email: string }
	| { role: 'guest'; meetingId: string; name: string | null }
/** A meeting room; `name` is the short name in its link, `/<name>`. */
export type Meeting = { id: string; title: string; createdAt: string; name: string }

export type ScheduledMeeting = { id: string; title: string; start: string; minutes: number }
/** A time slot (`start`) or a short text answer (`label`). */
export type PollOption = { id: string; start?: string; label?: string }
export type Poll = {
	id: string
	question: string
	minutes: number
	options: PollOption[]
	closed: boolean
	createdAt: string
	answers: { name: string; choices: string[]; mine: boolean }[]
}
export type Resource =
	| { id: string; kind: 'link'; title: string; url: string }
	| { id: string; kind: 'embed'; title: string; url: string; embedUrl: string }
	| { id: string; kind: 'file'; title: string; fileName: string; size: number; type: string }

import {
	DEFAULT_ROOM_SETTINGS,
	type RoomSections,
	type RoomSettings,
	type RoomSettingsPatch,
} from './themes'

export { DEFAULT_ROOM_SETTINGS, type RoomSections, type RoomSettings, type RoomSettingsPatch }

/** Everything a room page shows. */
export type Room = {
	meeting: Meeting
	/** The room's current team link, or null before the owner first copies it. */
	link: string | null
	theme: string | null
	hasCustomBackground: boolean
	backgroundRev: string | null
	settings: RoomSettings
	description: string
	meetings: ScheduledMeeting[]
	polls: Poll[]
	resources: Resource[]
}

export class ApiError extends Error {
	constructor(
		readonly status: number,
		/** The Worker's error code, such as `name_taken`, when it gave one. */
		readonly code?: string,
	) {
		super(`Request failed (${status})`)
	}
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
	return handle<T>(
		await fetch(`/api${path}`, {
			method,
			headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
	)
}

async function handle<T>(response: Response): Promise<T> {
	if (!response.ok) {
		const error = await response.json().catch(() => null)
		throw new ApiError(response.status, error?.error)
	}
	return response.status === 204 ? (undefined as T) : response.json()
}

/** Who this browser is, or null when it has neither an owner nor a guest session. */
export async function getMe(): Promise<Me | null> {
	try {
		return await request<Me>('GET', '/me')
	} catch (error) {
		if (error instanceof ApiError && error.status === 401) return null
		throw error
	}
}

export const listMeetings = () =>
	request<{ meetings: Meeting[] }>('GET', '/meetings').then((r) => r.meetings)

export const createMeeting = (
	title: string,
	init?: { theme?: string | null; settings?: RoomSettingsPatch },
) => request<{ meeting: Meeting }>('POST', '/meetings', { title, ...init }).then((r) => r.meeting)

/** The meeting's room and everything on its page. */
export const getRoom = (id: string) => request<Room>('GET', `/meetings/${id}`)

/** Open a room by name: with its team link's code, or with a session this browser has. */
export const openRoom = (name: string, code?: string) =>
	request<{ meetingId: string }>('POST', `/rooms/${name}/open`, { code }).then((r) => r.meetingId)

/** Change the room's title, link name, theme, or per-room customization settings. */
export const updateRoom = (
	id: string,
	changes: { title?: string; name?: string; theme?: string | null; settings?: RoomSettingsPatch },
) => request<void>('PATCH', `/meetings/${id}`, changes)

/** The room's theme background, which only people in the room can load. */
export const backgroundSrc = (id: string, theme: string, rev?: string | null) =>
	`/api/meetings/${id}/background?theme=${encodeURIComponent(theme)}${rev ? `&v=${encodeURIComponent(rev)}` : ''}`

export const uploadBackground = async (id: string, file: File) =>
	handle<{ theme: string; rev: string }>(
		await fetch(`/api/meetings/${id}/background`, {
			method: 'PUT',
			headers: { 'Content-Type': file.type || 'application/octet-stream' },
			body: file,
		}),
	)

export const removeBackground = (id: string) =>
	request<void>('DELETE', `/meetings/${id}/background`)

export const saveDescription = (id: string, text: string) =>
	request<void>('PUT', `/meetings/${id}/description`, { text })

export const scheduleMeeting = (id: string, meeting: Omit<ScheduledMeeting, 'id'>) =>
	request<unknown>('POST', `/meetings/${id}/schedule`, meeting)

export const updateScheduledMeeting = (
	id: string,
	entry: string,
	meeting: Omit<ScheduledMeeting, 'id'>,
) => request<void>('PUT', `/meetings/${id}/schedule/${entry}`, meeting)

export const unscheduleMeeting = (id: string, entry: string) =>
	request<void>('DELETE', `/meetings/${id}/schedule/${entry}`)

export const createPoll = (
	id: string,
	poll: { question: string; minutes: number; options: Omit<PollOption, 'id'>[] },
) => request<unknown>('POST', `/meetings/${id}/polls`, poll)

/** Change a poll; options sent with their `id` keep their answers. */
export const updatePoll = (
	id: string,
	poll: string,
	changes: {
		question: string
		minutes: number
		options: (Omit<PollOption, 'id'> & { id?: string })[]
	},
) => request<void>('PUT', `/meetings/${id}/polls/${poll}`, changes)

export const setPollClosed = (id: string, poll: string, closed: boolean) =>
	request<void>('PATCH', `/meetings/${id}/polls/${poll}`, { closed })

export const deletePoll = (id: string, poll: string) =>
	request<void>('DELETE', `/meetings/${id}/polls/${poll}`)

export const answerPoll = (id: string, poll: string, name: string, choices: string[]) =>
	request<void>('PUT', `/meetings/${id}/polls/${poll}/answer`, { name, choices })

/** Add a link; `embed` shows it on the page, for the sites that allow it. */
export const addLink = (id: string, link: { title: string; url: string; embed: boolean }) =>
	request<unknown>('POST', `/meetings/${id}/resources`, link)

export const uploadFile = async (id: string, file: File, title: string, contentType?: string) =>
	handle<{ id: string }>(
		await fetch(
			`/api/meetings/${id}/files?name=${encodeURIComponent(file.name)}&title=${encodeURIComponent(title)}`,
			{
				method: 'POST',
				headers: { 'Content-Type': contentType || file.type || 'application/octet-stream' },
				body: file,
			},
		),
	)

/** Change a resource: a file's title, or a link's title, address and `embed`. */
export const updateResource = (
	id: string,
	resource: string,
	changes: { title: string; url?: string; embed?: boolean },
) => request<void>('PUT', `/meetings/${id}/resources/${resource}`, changes)

/** Move a resource one place up (-1) or down (1). */
export const moveResource = (id: string, resource: string, by: -1 | 1) =>
	request<void>('POST', `/meetings/${id}/resources/${resource}/move`, { by })

export const fileSrc = (id: string, resource: string) => `/api/meetings/${id}/files/${resource}`

/** What the owner presents in a call: see src/present/ and worker/rooms.ts. */
export type PresentationChange = {
	open: boolean
	file: string | null
	page: number
	playing: boolean
	/** The video's position, in seconds, at `at`. */
	time: number
}
/** As the Worker keeps it: numbered, and stamped `at` by the Worker's clock. */
export type Presentation = PresentationChange & { at: number; version: number }
/**
 * The presentation, the room file it names (null if none, or deleted), and
 * the Worker's clock when it answered.
 */
export type PresentationAnswer = {
	presentation: Presentation
	file: Extract<Resource, { kind: 'file' }> | null
	now: number
}

/** What call `call` (RealtimeKit's session id) is shown; each call starts with nothing. */
export const getPresentation = (id: string, call: string) =>
	request<PresentationAnswer>(
		'GET',
		`/meetings/${id}/presentation?call=${encodeURIComponent(call)}`,
	)
export const setPresentation = (id: string, call: string, change: PresentationChange) =>
	request<PresentationAnswer>('PUT', `/meetings/${id}/presentation`, { ...change, call })

export const removeResource = (id: string, resource: string) =>
	request<void>('DELETE', `/meetings/${id}/resources/${resource}`)

/** Archive the meeting; it can be restored until `deleteAt`. */
export const archiveMeeting = (id: string) =>
	request<{ deleteAt: string }>('DELETE', `/meetings/${id}`)

export const listArchivedMeetings = () =>
	request<{ meetings: ArchivedMeeting[] }>('GET', '/meetings/archived').then((r) => r.meetings)

export const restoreMeeting = (id: string) => request<void>('POST', `/meetings/${id}/restore`)

/** Delete an archived meeting's room, files and recordings now. */
export const deleteArchivedMeeting = (id: string) =>
	request<void>('DELETE', `/meetings/${id}/archived`)

export const joinMeeting = (id: string, name: string) =>
	request<{ authToken: string }>('POST', `/meetings/${id}/join`, { name }).then((r) => r.authToken)

export type SharedLink = { url: string; expiresAt: string }
/** `shared`: the owner shows it to everyone in the room. */
export type Recording = { file: string; size: number; recordedAt: string; shared: boolean }
/**
 * An archived meeting, which the owner can restore until `deleteAt`; null
 * when it isn't due for deletion (its archive stopped partway).
 */
export type ArchivedMeeting = Meeting & { deleteAt: string | null }

/** The meeting's standing team link, started on first use. */
export const getTeamLink = (id: string) => request<SharedLink>('POST', `/meetings/${id}/link`)

/** Replace the team link; the old one stops working. */
export const resetTeamLink = (id: string) =>
	request<SharedLink>('POST', `/meetings/${id}/link/reset`)

export const getRecordingStatus = (id: string) =>
	request<{ recording: { id: string } | null; enabled: boolean }>(
		'GET',
		`/meetings/${id}/recording`,
	)

export const startRecording = (id: string) => request<unknown>('POST', `/meetings/${id}/recording`)

export const stopRecording = (id: string) => request<void>('DELETE', `/meetings/${id}/recording`)

export const listRecordings = (id: string) =>
	request<{ recordings: Recording[] }>('GET', `/meetings/${id}/recordings`).then(
		(r) => r.recordings,
	)

/** Show a recording to everyone in the room, or stop. */
export const shareRecording = (meetingId: string, file: string, shared: boolean) =>
	request<void>('PATCH', `/recordings/${meetingId}/${file}`, { shared })

/** Where the owner, the room when it's shared, or a browser holding its link plays a recording. */
export const recordingSrc = (meetingId: string, file: string) =>
	`/api/recordings/${meetingId}/${file}`

export const getRecordingLink = (meetingId: string, file: string) =>
	request<SharedLink>('POST', `/recordings/${meetingId}/${file}/link`)

export const deleteRecording = (meetingId: string, file: string) =>
	request<void>('DELETE', `/recordings/${meetingId}/${file}`)

/** Open a recording link: lets this browser play that recording. */
export const redeemRecording = (token: string) =>
	request<{ src: string; title: string }>('POST', '/recordings/redeem', { token })

/** Send the owner to sign in, then back here. */
export function signInAsOwner() {
	const back = location.pathname + location.search
	location.assign(`/owner?return=${encodeURIComponent(back)}`)
}

/** Where Cloudflare Access emails the owner a code, then returns them to `back`. */
export const emailSignInHref = (back: string) => `/owner/login?return=${encodeURIComponent(back)}`

export type SignInOptions = {
	passwordSignIn: boolean
	emailSignIn: boolean
	bootstrap: boolean
}

/** Which owner sign-in options are currently available. */
export const getSignInOptions = () => request<SignInOptions>('GET', '/owner/sign-in')

/** First-run owner sign-in with OWNER_BOOTSTRAP_SECRET. */
export const bootstrapOwner = (body: { email: string; secret: string }) =>
	request<void>('POST', '/owner/bootstrap', body)

/** Redeem a single-use Ed25519 handoff token for an owner session cookie. */
export const redeemHandoff = (token: string) => request<void>('POST', '/owner/handoff', { token })

/** Safe same-origin `return` path from the query string, defaulting to `/`. */
export function safeReturnPath() {
	const back = new URLSearchParams(location.search).get('return') ?? '/'
	try {
		const target = new URL(back, location.origin)
		if (back.startsWith('/') && target.origin === location.origin) {
			return target.href
		}
	} catch {}
	return '/'
}

/**
 * Sign in with the owner's password. A browser that hasn't signed in this way
 * before also needs an authenticator code: without one, this fails with
 * `code_required`.
 */
export const signInWithPassword = (body: { email: string; password: string; code?: string }) =>
	request<void>('POST', '/owner/sign-in', body)

/** A new authenticator secret, to add to a password manager before saving it. */
export const newAuthenticator = () =>
	request<{ secret: string; uri: string }>('POST', '/owner/authenticator')

/** Set the password and authenticator; signs out every other browser. */
export const setCredentials = (body: { password: string; secret: string; code: string }) =>
	request<void>('PUT', '/owner/credentials', body)

/** Sign this browser out, or every browser and session. */
export const signOut = (everywhere = false) =>
	request<void>('POST', '/owner/sign-out', { everywhere })
