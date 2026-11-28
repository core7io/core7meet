import { DurableObject } from 'cloudflare:workers'

/**
 * Room names: the short name in each room's link, `/<name>`.
 * One Durable Object holds them all, so a name belongs to one room at a time
 * and renaming is a single change. Rooms get a name from their title when they
 * are first listed or linked; the owner can change it.
 */

type DirectoryEnv = Pick<Env, 'ROOM_DIRECTORY'>

/** Lowercase letters, digits and inner hyphens, up to 32 characters. */
export const ROOM_NAME = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/

/** First path segments the app uses itself. */
const RESERVED = new Set(['api', 'assets', 'cards', 'm', 'owner', 'recording', 'themes'])

export function isRoomName(name: string) {
	return ROOM_NAME.test(name) && !RESERVED.has(name)
}

/** A name suggested by a title: "Product Design Sync" → "product-design-sync". */
export function nameFromTitle(title: string) {
	const name = title
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.slice(0, 32)
		.replace(/^-+|-+$/g, '')
	if (!name) return 'room'
	return isRoomName(name) ? name : `${name.slice(0, 27)}-room`
}

export class RoomDirectory extends DurableObject<Env> {
	private sql = this.ctx.storage.sql

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env)
		this.sql.exec(`CREATE TABLE IF NOT EXISTS names (
			name TEXT PRIMARY KEY, meeting_id TEXT NOT NULL UNIQUE)`)
	}

	async meetingFor(name: string): Promise<string | null> {
		return (
			this.sql
				.exec<{ meeting_id: string }>('SELECT meeting_id FROM names WHERE name = ?', name)
				.toArray()[0]?.meeting_id ?? null
		)
	}

	async nameFor(meetingId: string): Promise<string | null> {
		return (
			this.sql
				.exec<{ name: string }>('SELECT name FROM names WHERE meeting_id = ?', meetingId)
				.toArray()[0]?.name ?? null
		)
	}

	/** The names these rooms have; rooms without one are left out. */
	async namesOf(meetingIds: string[]): Promise<Record<string, string>> {
		const names: Record<string, string> = {}
		for (const id of meetingIds) {
			const name = await this.nameFor(id)
			if (name) names[id] = name
		}
		return names
	}

	/** Each room's name, naming any that have none from their titles. */
	async ensureNames(rooms: { id: string; title: string }[]): Promise<Record<string, string>> {
		const names: Record<string, string> = {}
		for (const { id, title } of rooms) {
			names[id] = (await this.nameFor(id)) ?? this.claimFree(id, nameFromTitle(title))
		}
		return names
	}

	/** Give the room this name; false if another room has it. */
	async rename(meetingId: string, name: string): Promise<boolean> {
		const holder = await this.meetingFor(name)
		if (holder && holder !== meetingId) return false
		this.ctx.storage.transactionSync(() => {
			this.sql.exec('DELETE FROM names WHERE meeting_id = ?', meetingId)
			this.sql.exec('INSERT INTO names (name, meeting_id) VALUES (?, ?)', name, meetingId)
		})
		return true
	}

	/** Free the room's name, for when the room is deleted for good. */
	async release(meetingId: string): Promise<void> {
		this.sql.exec('DELETE FROM names WHERE meeting_id = ?', meetingId)
	}

	/** `base`, or `base-2`, `base-3`… whichever is free first. */
	private claimFree(meetingId: string, base: string) {
		for (let n = 1; ; n++) {
			const suffix = n === 1 ? '' : `-${n}`
			const name = base.slice(0, 32 - suffix.length).replace(/-+$/, '') + suffix
			if (this.sql.exec('SELECT 1 FROM names WHERE name = ?', name).toArray().length) continue
			this.sql.exec('INSERT INTO names (name, meeting_id) VALUES (?, ?)', name, meetingId)
			return name
		}
	}
}

export const directory = (env: DirectoryEnv) => env.ROOM_DIRECTORY.getByName('rooms')
