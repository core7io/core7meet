import { hasRecordings, recordingPrefixOf, recordingsBucket } from './config'
import { recordingPrefix } from './recordings'

/**
 * The RealtimeKit REST calls the app makes. RealtimeKit owns meetings and
 * participants; this Worker keeps no meeting state of its own.
 * https://developers.cloudflare.com/api/resources/realtime_kit/
 */

type RealtimeKitEnv = Pick<
	Env,
	'CLOUDFLARE_ACCOUNT_ID' | 'REALTIMEKIT_APP_ID' | 'REALTIMEKIT_API_TOKEN'
>
type RecordingEnv = RealtimeKitEnv &
	Pick<Env, 'R2_ACCESS_KEY_ID' | 'R2_SECRET_ACCESS_KEY' | 'RECORDING_PREFIX' | 'RECORDINGS_BUCKET'>

export type Meeting = { id: string; title: string; createdAt: string }

export class RealtimeKitError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message)
	}
}

async function call<T>(
	env: RealtimeKitEnv,
	method: string,
	path: string,
	body?: unknown,
): Promise<T> {
	if (!env.CLOUDFLARE_ACCOUNT_ID || !env.REALTIMEKIT_APP_ID) {
		throw new RealtimeKitError(503, 'RealtimeKit is not configured')
	}
	const response = await fetch(
		`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/realtime/kit/${env.REALTIMEKIT_APP_ID}${path}`,
		{
			method,
			headers: {
				Authorization: `Bearer ${env.REALTIMEKIT_API_TOKEN}`,
				'Content-Type': 'application/json',
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		},
	)
	const result = (await response.json().catch(() => null)) as {
		success?: boolean
		data?: T
	} | null
	if (!response.ok || !result?.success || result.data === undefined) {
		throw new RealtimeKitError(
			response.status,
			`RealtimeKit ${method} ${path.split('/')[1]} failed (${response.status})`,
		)
	}
	return result.data
}

type MeetingRecord = { id: string; title?: string; created_at: string; status?: string }

function toMeeting(record: MeetingRecord): Meeting {
	return {
		id: record.id,
		title: record.title || 'Untitled meeting',
		createdAt: record.created_at,
	}
}

export async function createMeeting(env: RealtimeKitEnv, title: string) {
	return toMeeting(await call<MeetingRecord>(env, 'POST', '/meetings', { title }))
}

export async function listMeetings(env: RealtimeKitEnv) {
	const records = await call<MeetingRecord[]>(env, 'GET', '/meetings?status=ACTIVE&per_page=100')
	return records.map(toMeeting)
}

/** The meeting, or null when it doesn't exist or has been archived. */
export async function getMeeting(env: RealtimeKitEnv, id: string) {
	const record = await orNull(call<MeetingRecord>(env, 'GET', `/meetings/${id}`))
	return record?.status === 'ACTIVE' ? toMeeting(record) : null
}

/** The call's result, or null when RealtimeKit says there is no such thing. */
async function orNull<T>(result: Promise<T>): Promise<T | null> {
	try {
		return await result
	} catch (error) {
		if (error instanceof RealtimeKitError && (error.status === 404 || error.status === 400))
			return null
		throw error
	}
}

/** Archive a meeting so it leaves the owner's list and nobody can join it. */
export async function archiveMeeting(env: RealtimeKitEnv, id: string) {
	await call(env, 'PATCH', `/meetings/${id}`, { status: 'INACTIVE' })
}

/** Whether RealtimeKit has the meeting in use; a meeting it doesn't know counts as archived. */
export async function meetingStatus(env: RealtimeKitEnv, id: string) {
	const record = await orNull(call<MeetingRecord>(env, 'GET', `/meetings/${id}`))
	return record?.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE'
}

/** Bring an archived meeting back. */
export async function restoreMeeting(env: RealtimeKitEnv, id: string) {
	await call(env, 'PATCH', `/meetings/${id}`, { status: 'ACTIVE' })
}

/**
 * Archived meetings, including ones whose rooms are long deleted; the rooms
 * (worker/rooms.ts) know which can still be restored.
 */
export async function listArchivedMeetings(env: RealtimeKitEnv) {
	const records = await call<MeetingRecord[]>(env, 'GET', '/meetings?status=INACTIVE&per_page=100')
	return records.map(toMeeting)
}

/** Rename the meeting; RealtimeKit shows the title in the call and its setup screen. */
export async function renameMeeting(env: RealtimeKitEnv, id: string, title: string) {
	await call(env, 'PATCH', `/meetings/${id}`, { title })
}

/** Add a participant: their id, and the token their browser joins with. */
export async function addParticipant(
	env: RealtimeKitEnv,
	meetingId: string,
	participant: {
		name: string
		preset: string
		/** A stable id from this app, never personal data. */
		participantId: string
		expiresAt: Date
	},
) {
	return call<{ id: string; token: string }>(env, 'POST', `/meetings/${meetingId}/participants`, {
		name: participant.name,
		preset_name: participant.preset,
		custom_participant_id: participant.participantId,
		token: { expires_on: participant.expiresAt.toISOString() },
	})
}

/**
 * Delete a participant. Their tokens stop working and they are removed from
 * the call if they are in it.
 */
export async function deleteParticipant(env: RealtimeKitEnv, meetingId: string, id: string) {
	await orNull(call(env, 'DELETE', `/meetings/${meetingId}/participants/${id}`))
}

/**
 * Delete every guest participant of the meeting, which also ends their access.
 * Deletions elsewhere (a join backing itself out) shift later pages while a
 * pass reads them, so passes repeat until one finds no guests.
 */
export async function removeGuests(env: RealtimeKitEnv, meetingId: string) {
	for (let pass = 0; pass < 5; pass++) {
		const guests = await listGuests(env, meetingId)
		if (guests.length === 0) return
		await Promise.all(guests.map((id) => deleteParticipant(env, meetingId, id)))
	}
	throw new RealtimeKitError(500, 'RealtimeKit guests remained after five removal passes')
}

async function listGuests(env: RealtimeKitEnv, meetingId: string) {
	const perPage = 100
	const guests: string[] = []
	for (let page = 1; ; page++) {
		const participants = await call<{ id: string; custom_participant_id?: string }[]>(
			env,
			'GET',
			`/meetings/${meetingId}/participants?page_no=${page}&per_page=${perPage}`,
		)
		for (const participant of participants) {
			if (participant.custom_participant_id?.startsWith('guest-')) guests.push(participant.id)
		}
		if (participants.length < perPage) return guests
	}
}

export type Recording = { id: string; status: string }

/**
 * Start recording the meeting into the RECORDINGS bucket, at 1080p so shared
 * screens stay readable. RealtimeKit's own bucket keeps files only 7 days, so
 * it is turned off.
 */
export async function startRecording(env: RecordingEnv, meetingId: string): Promise<Recording> {
	if (!hasRecordings(env)) {
		throw new RealtimeKitError(503, 'Recordings are not configured')
	}
	const recording = await call<Recording>(env, 'POST', '/recordings', {
		meeting_id: meetingId,
		max_seconds: 3 * 60 * 60,
		file_name_prefix: recordingPrefixOf(env),
		video_config: { codec: 'H264', width: 1920, height: 1080 },
		realtimekit_bucket_config: { enabled: false },
		storage_config: {
			type: 'cloudflare',
			account_id: env.CLOUDFLARE_ACCOUNT_ID,
			bucket: recordingsBucket(env),
			path: recordingPrefix(meetingId).slice(0, -1),
			access_key: env.R2_ACCESS_KEY_ID,
			secret: env.R2_SECRET_ACCESS_KEY,
		},
	})
	return { id: recording.id, status: recording.status }
}

/** The meeting's recording in progress, or null. */
export async function activeRecording(
	env: RealtimeKitEnv,
	meetingId: string,
): Promise<Recording | null> {
	const recording = await orNull(
		call<Recording>(env, 'GET', `/recordings/active-recording/${meetingId}`),
	)
	return recording && { id: recording.id, status: recording.status }
}

export async function stopRecording(env: RealtimeKitEnv, recordingId: string) {
	await call(env, 'PUT', `/recordings/${recordingId}`, { action: 'stop' })
}

/**
 * Whether any of the meeting's recordings is still running or uploading; its
 * file will land in the bucket later.
 */
export async function hasUnfinishedRecordings(env: RealtimeKitEnv, meetingId: string) {
	const recordings = await call<Recording[]>(
		env,
		'GET',
		`/recordings?meeting_id=${meetingId}&per_page=100&sort_by=invokedTime&sort_order=DESC`,
	)
	return recordings.some((recording) => !['UPLOADED', 'ERRORED'].includes(recording.status))
}
