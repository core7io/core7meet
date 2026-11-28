import { deletePrefix, serveObject } from './objects'

/**
 * Files the owner adds to a room's resources, and custom room backgrounds, in
 * the FILES bucket under `rooms/<meeting id>/`. The room (`worker/rooms.ts`)
 * keeps each file's name, size and type.
 */

type FilesEnv = Pick<Env, 'FILES'>

/** Uploads stream through the Worker, which accepts up to 100 MB a request. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024
export const MAX_BACKGROUND_BYTES = 5 * 1024 * 1024

export const BACKGROUND_TYPES = new Set(['image/svg+xml', 'image/png', 'image/jpeg', 'image/webp'])

const filesPrefix = (meetingId: string) => `rooms/${meetingId}/`
const backgroundKey = (meetingId: string) => `${filesPrefix(meetingId)}background`

/**
 * Types a browser may show in the page. Anything else downloads, so an
 * uploaded HTML or SVG file never runs as part of this site.
 */
const SHOWN_TYPES = new Set([
	'application/pdf',
	'audio/mp4',
	'audio/mpeg',
	'image/gif',
	'image/jpeg',
	'image/png',
	'image/webp',
	'text/plain',
	'video/mp4',
	'video/webm',
])

export async function storeFile(
	env: FilesEnv,
	meetingId: string,
	id: string,
	body: ReadableStream,
	type: string,
	size: number,
) {
	await env.FILES.put(filesPrefix(meetingId) + id, body.pipeThrough(new FixedLengthStream(size)), {
		httpMetadata: { contentType: type },
	})
}

export function serveFile(
	env: FilesEnv,
	meetingId: string,
	file: { id: string; fileName: string; type: string },
	request: Request,
) {
	const shown = SHOWN_TYPES.has(file.type)
	const ascii = file.fileName.replace(/[^\x20-\x7e]|["\\]/g, '_')
	return serveObject(
		env.FILES,
		filesPrefix(meetingId) + file.id,
		request,
		new Headers({
			'Content-Type': shown ? file.type : 'application/octet-stream',
			'Content-Disposition': `${shown ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
			'X-Content-Type-Options': 'nosniff',
			// A file is never replaced under its id, so a device that has it keeps
			// it a day: rejoining a call doesn't fetch the slides again. Kept per
			// session, so another room's link in the same browser doesn't reuse it.
			'Cache-Control': 'private, max-age=86400',
			Vary: 'Cookie',
		}),
	)
}

export async function deleteFile(env: FilesEnv, meetingId: string, id: string) {
	await env.FILES.delete(filesPrefix(meetingId) + id)
}

export async function storeBackground(
	env: FilesEnv,
	meetingId: string,
	body: ReadableStream,
	type: string,
	size: number,
) {
	await env.FILES.put(backgroundKey(meetingId), body.pipeThrough(new FixedLengthStream(size)), {
		httpMetadata: { contentType: type },
	})
}

export function serveBackground(env: FilesEnv, meetingId: string, type: string, request: Request) {
	return serveObject(
		env.FILES,
		backgroundKey(meetingId),
		request,
		new Headers({
			'Content-Type': type,
			'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
			'X-Content-Type-Options': 'nosniff',
			'Cache-Control': 'private, max-age=86400',
			Vary: 'Cookie',
		}),
	)
}

export async function deleteBackground(env: FilesEnv, meetingId: string) {
	await env.FILES.delete(backgroundKey(meetingId))
}

/** Delete every file and custom background of the room, for when the meeting is removed. */
export const deleteAllFiles = (env: FilesEnv, meetingId: string) =>
	deletePrefix(env.FILES, filesPrefix(meetingId))
