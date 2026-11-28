import { recordingPrefixOf } from './config'
import { deletePrefix, serveObject } from './objects'

/**
 * Meeting recordings in the RECORDINGS bucket. RealtimeKit uploads each one to
 * `recordings/<meeting id>/<file>`; the Worker lists, serves and deletes them.
 */

type RecordingsEnv = Pick<Env, 'RECORDINGS' | 'RECORDING_PREFIX'>

export type RecordingFile = { file: string; size: number; recordedAt: string }

const PREFIX_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/i

/** Where a meeting's recordings land in the bucket. */
export const recordingPrefix = (meetingId: string) => `recordings/${meetingId}/`

/** RealtimeKit names files `<prefix>_<meeting id>_<timestamp>.mp4`. */
export function isRecordingFile(meetingId: string, file: string, prefix = 'meet') {
	if (!PREFIX_PATTERN.test(prefix)) return false
	return new RegExp(`^${prefix}_${meetingId}_\\d+\\.mp4$`).test(file)
}

export async function listRecordings(env: RecordingsEnv, meetingId: string) {
	const prefix = recordingPrefixOf(env)
	const listed = await env.RECORDINGS.list({ prefix: recordingPrefix(meetingId) })
	return listed.objects
		.map((object) => ({
			file: object.key.slice(recordingPrefix(meetingId).length),
			size: object.size,
			recordedAt: object.uploaded.toISOString(),
		}))
		.filter((recording) => isRecordingFile(meetingId, recording.file, prefix))
		.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
}

/** The recording as a playable response, with seeking; null if missing. */
export function serveRecording(
	env: Pick<Env, 'RECORDINGS'>,
	meetingId: string,
	file: string,
	request: Request,
) {
	return serveObject(
		env.RECORDINGS,
		recordingPrefix(meetingId) + file,
		request,
		new Headers({ 'Content-Type': 'video/mp4' }),
	)
}

export async function deleteRecording(
	env: Pick<Env, 'RECORDINGS'>,
	meetingId: string,
	file: string,
) {
	await env.RECORDINGS.delete(recordingPrefix(meetingId) + file)
}

/** Delete every recording of the meeting, for when the meeting is removed. */
export const deleteAllRecordings = (env: Pick<Env, 'RECORDINGS'>, meetingId: string) =>
	deletePrefix(env.RECORDINGS, recordingPrefix(meetingId))
