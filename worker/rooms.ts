import { DurableObject } from 'cloudflare:workers'
import { directory } from './directory'
import { deleteAllFiles } from './files'
import { archiveMeeting, meetingStatus, removeGuests, restoreMeeting } from './realtimekit'
import { deleteAllRecordings } from './recordings'

/**
 * Everything a meeting room holds besides the call, in a SQLite-backed Durable
 * Object per meeting, so a change takes effect at once for every request:
 *
 * - The standing team link's code. The owner sends the link once; it works
 *   until it expires or the owner resets it. Guest sessions name the code they
 *   came with.
 * - The theme: which background the room shows.
 * - The description, in Markdown: the agenda or topic.
 * - Scheduled meetings, availability polls and their answers, and resources:
 *   links, embeds and files (whose bytes live in R2, worker/files.ts), in the
 *   order the owner puts them.
 * - Which recordings the owner shows to the team.
 * - Whether the room is archived. An archived room's link stops working, and
 *   30 days later an alarm deletes it for good, with its files and recordings,
 *   unless the owner restores it first.
 *
 * Callers check who may do what and validate input; this object keeps the
 * limits on how much a room holds.
 */

type RoomsEnv = Pick<Env, 'MEETING_ROOMS'>

/** How long a team link lasts before the owner needs a new one. */
export const LINK_TTL_SECONDS = 180 * 24 * 60 * 60
/** How long an archived room can be restored before it is deleted for good. */
export const KEEP_ARCHIVED_MS = 30 * 24 * 60 * 60 * 1000
/** How soon a deletion that failed partway is tried again. */
const RETRY_MS = 5 * 60 * 1000
/** How old an unfinished archive or restore must be before another may settle it. */
const STALE_MS = 2 * 60 * 1000

/**
 * A room on its way out or back; a room in use has none. `since` is when this
 * state began; `archivedAt` when the owner removed the meeting.
 */
type Lifecycle = {
	state: 'archiving' | 'archived' | 'restoring' | 'purging'
	since: number
	archivedAt: number
}

/** An archive or restore that has run so long it must have stopped partway. */
const isStuck = (lifecycle: Lifecycle, now: number) =>
	(lifecycle.state === 'archiving' || lifecycle.state === 'restoring') &&
	now - lifecycle.since > STALE_MS

/** `generation` is the SESSION_SECRET it was made under (`secretGeneration`). */
export type TeamLink = { code: string; exp: number; generation: string }

export type ScheduledMeeting = { id: string; title: string; start: string; minutes: number }

/** A poll option: a time slot (`start`) or a short text answer (`label`). */
export type PollOption = { id: string; start?: string; label?: string }
export type Poll = {
	id: string
	question: string
	/** How long each time slot runs. */
	minutes: number
	options: PollOption[]
	closed: boolean
	createdAt: string
	/** Everyone's answers; `mine` marks the viewer's own. */
	answers: { name: string; choices: string[]; mine: boolean }[]
}

export type Resource =
	| { id: string; kind: 'link'; title: string; url: string }
	| { id: string; kind: 'embed'; title: string; url: string; embedUrl: string }
	| { id: string; kind: 'file'; title: string; fileName: string; size: number; type: string }

export type CustomBackground = { type: string; rev: string }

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

const SECTION_KEYS = ['description', 'schedule', 'polls', 'resources', 'recordings'] as const
const SETTINGS_KEYS = new Set(['subtitle', 'accent', 'sections', 'muteOnJoin', 'cameraOffOnJoin'])
const HEX_COLOR = /^#?[0-9a-f]{6}$/i

/**
 * Validate and merge a partial `RoomSettings` update over `base`.
 * Returns `null` if any supplied field has an invalid type or value.
 */
export function parseRoomSettingsPatch(
	input: unknown,
	base: RoomSettings = DEFAULT_ROOM_SETTINGS,
): RoomSettings | null {
	if (!input || typeof input !== 'object' || Array.isArray(input)) return null
	const obj = input as Record<string, unknown>
	for (const key of Object.keys(obj)) {
		if (!SETTINGS_KEYS.has(key)) return null
	}

	let subtitle = base.subtitle
	if ('subtitle' in obj) {
		if (obj.subtitle === null) {
			subtitle = null
		} else if (typeof obj.subtitle === 'string') {
			const clean = obj.subtitle.replace(/\s+/g, ' ').trim().slice(0, 120)
			subtitle = clean || null
		} else {
			return null
		}
	}

	let accent = base.accent
	if ('accent' in obj) {
		if (obj.accent === null) {
			accent = null
		} else if (typeof obj.accent === 'string') {
			const trimmed = obj.accent.trim()
			if (!trimmed) {
				accent = null
			} else if (HEX_COLOR.test(trimmed)) {
				accent = `#${trimmed.replace(/^#/, '').toLowerCase()}`
			} else {
				return null
			}
		} else {
			return null
		}
	}

	const sections: RoomSections = { ...base.sections }
	if ('sections' in obj) {
		if (!obj.sections || typeof obj.sections !== 'object' || Array.isArray(obj.sections)) {
			return null
		}
		const patch = obj.sections as Record<string, unknown>
		for (const [key, value] of Object.entries(patch)) {
			if (!SECTION_KEYS.includes(key as keyof RoomSections) || typeof value !== 'boolean') {
				return null
			}
			sections[key as keyof RoomSections] = value
		}
	}

	let muteOnJoin = base.muteOnJoin
	if ('muteOnJoin' in obj) {
		if (typeof obj.muteOnJoin !== 'boolean') return null
		muteOnJoin = obj.muteOnJoin
	}

	let cameraOffOnJoin = base.cameraOffOnJoin
	if ('cameraOffOnJoin' in obj) {
		if (typeof obj.cameraOffOnJoin !== 'boolean') return null
		cameraOffOnJoin = obj.cameraOffOnJoin
	}

	return { subtitle, accent, sections, muteOnJoin, cameraOffOnJoin }
}

export type RoomContents = {
	theme: string | null
	hasCustomBackground: boolean
	backgroundRev: string | null
	settings: RoomSettings
	description: string
	meetings: ScheduledMeeting[]
	polls: Poll[]
	resources: Resource[]
}

/** What the owner presents in a call (src/present/): a room file, its page, and a video's state. */
export type PresentationChange = {
	open: boolean
	file: string | null
	page: number
	playing: boolean
	/** The video's position, in seconds, at `at`. */
	time: number
}

/** A presentation as stored: each change numbered, and stamped with this server's clock. */
export type Presentation = PresentationChange & { at: number; version: number }

/** What a device in a call is shown: the presentation and the room file it names, if any. */
export type Shown = { presentation: Presentation; file: RoomFile | null }

type RoomFile = Extract<Resource, { kind: 'file' }>

const NOT_PRESENTING: Presentation = {
	open: false,
	file: null,
	page: 1,
	playing: false,
	time: 0,
	at: 0,
	version: 0,
}

export const LIMITS = { meetings: 200, polls: 20, options: 20, answers: 60, resources: 60 }

/** Why a change was refused. */
export type Refusal = 'full' | 'not_found' | 'closed' | 'invalid_choice'

type ResourceRow = {
	id: string
	kind: string
	title: string
	url: string | null
	embed_url: string | null
	file_name: string | null
	size: number | null
	type: string | null
}

export class MeetingRoom extends DurableObject<Env> {
	private sql = this.ctx.storage.sql

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env)
		this.createTables()
	}

	private createTables() {
		this.sql.exec(`CREATE TABLE IF NOT EXISTS meetings (
			id TEXT PRIMARY KEY, title TEXT NOT NULL, start TEXT NOT NULL, minutes INTEGER NOT NULL)`)
		this.sql.exec(`CREATE TABLE IF NOT EXISTS polls (
			id TEXT PRIMARY KEY, question TEXT NOT NULL, minutes INTEGER NOT NULL,
			options TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`)
		this.sql.exec(`CREATE TABLE IF NOT EXISTS answers (
			poll_id TEXT NOT NULL, voter TEXT NOT NULL, name TEXT NOT NULL, choices TEXT NOT NULL,
			PRIMARY KEY (poll_id, voter))`)
		this.sql.exec(`CREATE TABLE IF NOT EXISTS resources (
			id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, url TEXT, embed_url TEXT,
			file_name TEXT, size INTEGER, type TEXT, added_at TEXT NOT NULL,
			position INTEGER NOT NULL DEFAULT 0)`)
		// Rooms from before resources could be reordered: keep the order they were added in.
		const columns = this.sql.exec<{ name: string }>('PRAGMA table_info(resources)').toArray()
		if (!columns.some((column) => column.name === 'position')) {
			this.sql.exec('ALTER TABLE resources ADD COLUMN position INTEGER NOT NULL DEFAULT 0')
			this.sql.exec('UPDATE resources SET position = rowid')
		}
		this.sql.exec('CREATE TABLE IF NOT EXISTS shared_recordings (file TEXT PRIMARY KEY)')
	}

	// The team link

	/**
	 * The current link, if it is unexpired and made under this secret
	 * generation, and the room isn't archived; else null.
	 */
	async currentLink(generation: string): Promise<TeamLink | null> {
		const stored = await this.ctx.storage.get<TeamLink | Lifecycle>(['link', 'lifecycle'])
		const link = stored.get('link') as TeamLink | undefined
		if (stored.has('lifecycle')) return null
		return link && link.exp * 1000 > Date.now() && link.generation === generation ? link : null
	}

	/** The current link, starting a new one if there is none. */
	async ensureLink(generation: string): Promise<TeamLink> {
		return (await this.currentLink(generation)) ?? (await this.replaceLink(generation))
	}

	/** Start a new link; the old one stops working. */
	async replaceLink(generation: string): Promise<TeamLink> {
		const link = {
			code: newCode(),
			exp: Math.floor(Date.now() / 1000) + LINK_TTL_SECONDS,
			generation,
		}
		await this.ctx.storage.put('link', link)
		return link
	}

	// Settings

	/** The room's theme id, or null for the plain look. */
	async theme(): Promise<string | null> {
		return (await this.ctx.storage.get<string>('theme')) ?? null
	}

	async setTheme(theme: string | null): Promise<void> {
		if (theme) await this.ctx.storage.put('theme', theme)
		else await this.ctx.storage.delete('theme')
	}

	async customBackground(): Promise<CustomBackground | null> {
		return (await this.ctx.storage.get<CustomBackground>('customBackground')) ?? null
	}

	async setCustomBackground(meta: CustomBackground): Promise<boolean> {
		if (await this.removed()) return false
		await this.ctx.storage.put({ customBackground: meta, theme: 'custom' })
		return true
	}

	async clearCustomBackground(): Promise<void> {
		await this.ctx.storage.delete('customBackground')
		if ((await this.theme()) === 'custom') await this.ctx.storage.delete('theme')
	}

	async settings(): Promise<RoomSettings> {
		const stored = await this.ctx.storage.get<Partial<RoomSettings>>('settings')
		return {
			subtitle: stored?.subtitle ?? DEFAULT_ROOM_SETTINGS.subtitle,
			accent: stored?.accent ?? DEFAULT_ROOM_SETTINGS.accent,
			sections: { ...DEFAULT_ROOM_SETTINGS.sections, ...stored?.sections },
			muteOnJoin: stored?.muteOnJoin ?? DEFAULT_ROOM_SETTINGS.muteOnJoin,
			cameraOffOnJoin: stored?.cameraOffOnJoin ?? DEFAULT_ROOM_SETTINGS.cameraOffOnJoin,
		}
	}

	async setSettings(settings: RoomSettings): Promise<void> {
		await this.ctx.storage.put('settings', settings)
	}

	async setDescription(text: string): Promise<void> {
		if (text) await this.ctx.storage.put('description', text)
		else await this.ctx.storage.delete('description')
	}

	// Presenting

	/**
	 * What a device in call `call` (RealtimeKit's id for one run of the
	 * meeting) is shown. A presentation belongs to the call it was made in, so
	 * each new call starts with nothing shown; its version carries on, so
	 * clients still drop answers that arrive late.
	 */
	async shown(call: string): Promise<Shown> {
		const stored = await this.ctx.storage.get<Presentation & { call: string }>('presentation')
		if (!stored) return { presentation: NOT_PRESENTING, file: null }
		const { call: madeIn, ...presentation } = stored
		if (madeIn !== call) {
			return {
				presentation: { ...NOT_PRESENTING, at: stored.at, version: stored.version },
				file: null,
			}
		}
		const file = presentation.file ? await this.resource(presentation.file) : null
		return { presentation, file: file?.kind === 'file' ? file : null }
	}

	/**
	 * Change what call `call` is shown. The file must be one of the room's,
	 * unless the change closes the presentation: closing works even if the
	 * file was just deleted. Each change gets the next version, so clients can
	 * drop answers that arrive late, and the time it was made, which places a
	 * playing video.
	 */
	async present(change: PresentationChange, call: string, now: number): Promise<Shown | Refusal> {
		const found = change.file ? await this.resource(change.file) : null
		const file = found?.kind === 'file' ? found : null
		if (change.file && !file && change.open) return 'not_found'
		const last = await this.ctx.storage.get<Presentation>('presentation')
		const presentation = {
			...change,
			file: file?.id ?? null,
			at: now,
			version: (last?.version ?? 0) + 1,
		}
		await this.ctx.storage.put('presentation', { ...presentation, call })
		return { presentation, file }
	}

	/** Everything the room page shows, as `voter` sees it. */
	async contents(voter: string): Promise<RoomContents> {
		const [theme, bg, settings] = await Promise.all([
			this.theme(),
			this.customBackground(),
			this.settings(),
		])
		return {
			theme,
			hasCustomBackground: bg !== null,
			backgroundRev: bg?.rev ?? null,
			settings,
			description: (await this.ctx.storage.get<string>('description')) ?? '',
			meetings: this.sql
				.exec<ScheduledMeeting>('SELECT id, title, start, minutes FROM meetings ORDER BY start')
				.toArray(),
			polls: this.polls(voter),
			resources: this.sql
				.exec<ResourceRow>('SELECT * FROM resources ORDER BY position, added_at, id')
				.toArray()
				.map(toResource),
		}
	}

	// Archiving

	/*
	 * Archiving, restoring and deleting each claim the room's lifecycle in
	 * storage before they touch anything, so they don't overlap: one that finds
	 * another under way answers 'busy'. Each writes its result only while its
	 * claim still stands. RealtimeKit's status of the meeting is the truth: a
	 * change that stopped partway (older than STALE_MS), and one that failed, is
	 * settled by asking RealtimeKit, and nothing is deleted while RealtimeKit
	 * has the meeting in use.
	 */

	/**
	 * Archive the room and its meeting: the link stops at once, guests are
	 * removed, and the meeting leaves the list. Once RealtimeKit has archived
	 * it, an alarm is set to delete it KEEP_ARCHIVED_MS later.
	 */
	async archive(
		meetingId: string,
		now = Date.now(),
	): Promise<{ deleteAt: number } | 'busy' | 'unavailable'> {
		await this.ctx.storage.put('meetingId', meetingId)
		const current = await this.lifecycle()
		if (current?.state === 'archived') return { deleteAt: current.archivedAt + KEEP_ARCHIVED_MS }
		if (current) {
			const settled = await this.takeOver(current, now)
			if (settled !== 'active') return settled === 'archived' ? this.deleteAt() : settled
		}
		const claim: Lifecycle = { state: 'archiving', since: now, archivedAt: now }
		await this.ctx.storage.put('lifecycle', claim)
		try {
			await removeGuests(this.env, meetingId)
			await archiveMeeting(this.env, meetingId)
		} catch (error) {
			console.error(error)
			// The archive may or may not have taken: go by what RealtimeKit says.
			return (await this.settle(claim)) === 'archived' ? this.deleteAt() : 'unavailable'
		}
		if (!(await this.holds(claim))) return 'busy'
		await this.markArchived(claim.archivedAt)
		return { deleteAt: claim.archivedAt + KEEP_ARCHIVED_MS }
	}

	/**
	 * Bring an archived room and its meeting back, link and all. A room whose
	 * meeting RealtimeKit archived without the room knowing (an archive that
	 * landed after a restore) comes back too.
	 */
	async restore(now = Date.now()): Promise<null | 'busy' | 'not_found' | 'unavailable'> {
		const meetingId = await this.ctx.storage.get<string>('meetingId')
		if (!meetingId || (await this.removed())) return 'not_found'
		let current = await this.lifecycle()
		if (current?.state === 'purging') return 'not_found'
		if (current && current.state !== 'archived') {
			const settled = await this.takeOver(current, now)
			if (settled === 'active') return null
			if (settled !== 'archived') return settled
			current = await this.lifecycle()
		}
		if (!current) {
			const status = await meetingStatus(this.env, meetingId).catch(() => null)
			if (status === null) return 'unavailable'
			if (status === 'ACTIVE') return 'not_found'
		}
		const claim: Lifecycle = {
			state: 'restoring',
			since: now,
			archivedAt: current?.archivedAt ?? now,
		}
		await this.ctx.storage.put('lifecycle', claim)
		try {
			await restoreMeeting(this.env, meetingId)
		} catch (error) {
			console.error(error)
			return (await this.settle(claim)) === 'active' ? null : 'unavailable'
		}
		if (!(await this.holds(claim))) return 'busy'
		await this.markActive()
		return null
	}

	/**
	 * Delete an archived room for good, with its name, files and recordings.
	 * It is marked as being deleted before anything goes, so a restore can't
	 * start partway, and a deletion that fails partway can run again. A room
	 * whose meeting RealtimeKit has in use is kept, and counts as in use again.
	 */
	async purge(now = Date.now()): Promise<null | 'busy' | 'not_found'> {
		const current = await this.lifecycle()
		const meetingId = await this.ctx.storage.get<string>('meetingId')
		if (!current || !meetingId) return 'not_found'
		if (current.state !== 'archived' && current.state !== 'purging') return 'busy'
		const claim: Lifecycle = { state: 'purging', since: now, archivedAt: current.archivedAt }
		await this.ctx.storage.put('lifecycle', claim)
		// A failure from here leaves the claim; the alarm tries again shortly, and
		// the owner can too.
		await this.ctx.storage.setAlarm(now + RETRY_MS)
		if ((await meetingStatus(this.env, meetingId)) === 'ACTIVE') {
			if (await this.holds(claim)) await this.markActive()
			return 'not_found'
		}
		await deleteAllFiles(this.env, meetingId)
		await deleteAllRecordings(this.env, meetingId)
		await directory(this.env).release(meetingId)
		await this.clear()
		return null
	}

	/**
	 * Where the room is in being archived, restored or deleted, and when it
	 * was archived; null for a room in use. `stuck` marks a change that
	 * stopped partway, which archiving or restoring again settles.
	 */
	async archiveState(
		now = Date.now(),
	): Promise<{ state: Lifecycle['state']; archivedAt: number; stuck: boolean } | null> {
		const current = await this.lifecycle()
		return (
			current && {
				state: current.state,
				archivedAt: current.archivedAt,
				stuck: isStuck(current, now),
			}
		)
	}

	/**
	 * Delete the room when its time is up. A change under way is looked at
	 * again later, and one that stopped is settled.
	 */
	override async alarm(): Promise<void> {
		const current = await this.lifecycle()
		if (current?.state === 'archived' || current?.state === 'purging') {
			await this.purge()
			return
		}
		if (current && (await this.takeOver(current, Date.now())) !== 'busy') return
		if (await this.lifecycle()) await this.ctx.storage.setAlarm(Date.now() + 60 * 60 * 1000)
	}

	private async lifecycle() {
		return (await this.ctx.storage.get<Lifecycle>('lifecycle')) ?? null
	}

	/** Whether `claim` is still the room's lifecycle. */
	private async holds(claim: Lifecycle) {
		const current = await this.lifecycle()
		return current?.state === claim.state && current.since === claim.since
	}

	/**
	 * Settle an archive or restore that stopped partway: claim it afresh, so
	 * the run that stopped can't write its result, then go by RealtimeKit.
	 * 'busy' while it may still be running, or while a delete runs.
	 */
	private async takeOver(current: Lifecycle, now: number) {
		if (!isStuck(current, now)) return 'busy' as const
		const claim: Lifecycle = { ...current, since: now }
		await this.ctx.storage.put('lifecycle', claim)
		return (await this.settle(claim)) ?? ('unavailable' as const)
	}

	/**
	 * Set the room's lifecycle from RealtimeKit's status of its meeting, while
	 * `claim` stands: archived (and due for deletion) or in use. Null, leaving
	 * the claim to settle later, when RealtimeKit can't say or the claim has
	 * been taken over.
	 */
	private async settle(claim: Lifecycle): Promise<'active' | 'archived' | null> {
		const meetingId = await this.ctx.storage.get<string>('meetingId')
		if (!meetingId) return null
		const status = await meetingStatus(this.env, meetingId).catch(() => null)
		if (status === null || !(await this.holds(claim))) return null
		if (status === 'ACTIVE') {
			await this.markActive()
			return 'active'
		}
		await this.markArchived(claim.archivedAt)
		return 'archived'
	}

	private async markArchived(archivedAt: number) {
		const lifecycle: Lifecycle = { state: 'archived', since: Date.now(), archivedAt }
		await this.ctx.storage.put('lifecycle', lifecycle)
		await this.ctx.storage.setAlarm(archivedAt + KEEP_ARCHIVED_MS)
	}

	private async markActive() {
		await this.ctx.storage.deleteAlarm()
		await this.ctx.storage.delete('lifecycle')
	}

	private async deleteAt() {
		const current = await this.lifecycle()
		return current ? { deleteAt: current.archivedAt + KEEP_ARCHIVED_MS } : ('unavailable' as const)
	}

	// The schedule

	async addMeeting(meeting: Omit<ScheduledMeeting, 'id'>): Promise<ScheduledMeeting | Refusal> {
		if (await this.removed()) return 'not_found'
		if (this.count('meetings') >= LIMITS.meetings) return 'full'
		const id = crypto.randomUUID()
		this.sql.exec(
			'INSERT INTO meetings (id, title, start, minutes) VALUES (?, ?, ?, ?)',
			id,
			meeting.title,
			meeting.start,
			meeting.minutes,
		)
		return { id, ...meeting }
	}

	async updateMeeting(id: string, meeting: Omit<ScheduledMeeting, 'id'>): Promise<null | Refusal> {
		const changed = this.sql.exec(
			'UPDATE meetings SET title = ?, start = ?, minutes = ? WHERE id = ?',
			meeting.title,
			meeting.start,
			meeting.minutes,
			id,
		).rowsWritten
		return changed ? null : 'not_found'
	}

	async deleteMeeting(id: string): Promise<void> {
		this.sql.exec('DELETE FROM meetings WHERE id = ?', id)
	}

	// Polls

	async addPoll(poll: {
		question: string
		minutes: number
		options: Omit<PollOption, 'id'>[]
	}): Promise<{ id: string } | Refusal> {
		if (await this.removed()) return 'not_found'
		if (this.count('polls') >= LIMITS.polls) return 'full'
		const id = crypto.randomUUID()
		// Ids are this room's to give, whatever the caller sent.
		const options = poll.options.map(({ start, label }, n) => ({ id: String(n + 1), start, label }))
		this.sql.exec(
			'INSERT INTO polls (id, question, minutes, options, created_at) VALUES (?, ?, ?, ?, ?)',
			id,
			poll.question,
			poll.minutes,
			JSON.stringify(options),
			new Date().toISOString(),
		)
		return { id }
	}

	/**
	 * Change a poll's question, slot length and options. Options keep their id
	 * and answers; new ones (without an id) get one; answers drop the options
	 * that are gone.
	 */
	async updatePoll(
		id: string,
		poll: {
			question: string
			minutes: number
			options: (Omit<PollOption, 'id'> & { id?: string })[]
		},
	): Promise<null | Refusal> {
		const row = this.sql
			.exec<{ options: string }>('SELECT options FROM polls WHERE id = ?', id)
			.toArray()[0]
		if (!row) return 'not_found'
		const existing = new Set((JSON.parse(row.options) as PollOption[]).map((option) => option.id))
		const sent = poll.options.flatMap((option) => (option.id === undefined ? [] : [option.id]))
		if (sent.some((optionId) => !existing.has(optionId)) || new Set(sent).size !== sent.length) {
			return 'invalid_choice'
		}
		// New options get ids never used in this poll, so an answer to a removed
		// option can't land on a new one.
		const options: PollOption[] = poll.options.map(({ id: optionId, ...option }) => ({
			id: optionId ?? crypto.randomUUID().slice(0, 8),
			...option,
		}))
		const kept = new Set(options.map((option) => option.id))
		const answers = this.sql
			.exec<{ voter: string; choices: string }>(
				'SELECT voter, choices FROM answers WHERE poll_id = ?',
				id,
			)
			.toArray()
		this.ctx.storage.transactionSync(() => {
			this.sql.exec(
				'UPDATE polls SET question = ?, minutes = ?, options = ? WHERE id = ?',
				poll.question,
				poll.minutes,
				JSON.stringify(options),
				id,
			)
			for (const answer of answers) {
				const choices = (JSON.parse(answer.choices) as string[]).filter((c) => kept.has(c))
				this.sql.exec(
					'UPDATE answers SET choices = ? WHERE poll_id = ? AND voter = ?',
					JSON.stringify(choices),
					id,
					answer.voter,
				)
			}
		})
		return null
	}

	async setPollClosed(id: string, closed: boolean): Promise<void> {
		this.sql.exec('UPDATE polls SET closed = ? WHERE id = ?', closed ? 1 : 0, id)
	}

	async deletePoll(id: string): Promise<void> {
		this.ctx.storage.transactionSync(() => {
			this.sql.exec('DELETE FROM answers WHERE poll_id = ?', id)
			this.sql.exec('DELETE FROM polls WHERE id = ?', id)
		})
	}

	/** Save `voter`'s answer to an open poll, replacing any earlier one. */
	async answer(
		pollId: string,
		voter: string,
		name: string,
		choices: string[],
	): Promise<null | Refusal> {
		const poll = this.sql
			.exec<{ options: string; closed: number }>(
				'SELECT options, closed FROM polls WHERE id = ?',
				pollId,
			)
			.toArray()[0]
		if (!poll) return 'not_found'
		if (poll.closed) return 'closed'
		const ids = new Set((JSON.parse(poll.options) as PollOption[]).map((option) => option.id))
		if (!choices.every((choice) => ids.has(choice))) return 'invalid_choice'
		const answered = this.sql
			.exec('SELECT 1 FROM answers WHERE poll_id = ? AND voter = ?', pollId, voter)
			.toArray().length
		const count = this.sql
			.exec<{ n: number }>('SELECT COUNT(*) AS n FROM answers WHERE poll_id = ?', pollId)
			.one().n
		if (!answered && count >= LIMITS.answers) return 'full'
		this.sql.exec(
			`INSERT INTO answers (poll_id, voter, name, choices) VALUES (?, ?, ?, ?)
			 ON CONFLICT (poll_id, voter) DO UPDATE SET name = excluded.name, choices = excluded.choices`,
			pollId,
			voter,
			name,
			JSON.stringify([...new Set(choices)]),
		)
		return null
	}

	// Resources

	/** Room for one more resource. */
	async hasRoomForResource(): Promise<boolean> {
		return this.count('resources') < LIMITS.resources
	}

	async addResource(resource: Resource): Promise<null | Refusal> {
		if (await this.removed()) return 'not_found'
		if (this.count('resources') >= LIMITS.resources) return 'full'
		const r = resource
		this.sql.exec(
			`INSERT INTO resources (id, kind, title, url, embed_url, file_name, size, type, added_at, position)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM resources))`,
			r.id,
			r.kind,
			r.title,
			r.kind === 'file' ? null : r.url,
			r.kind === 'embed' ? r.embedUrl : null,
			r.kind === 'file' ? r.fileName : null,
			r.kind === 'file' ? r.size : null,
			r.kind === 'file' ? r.type : null,
			new Date().toISOString(),
		)
		return null
	}

	async resource(id: string): Promise<Resource | null> {
		const row = this.sql.exec<ResourceRow>('SELECT * FROM resources WHERE id = ?', id).toArray()[0]
		return row ? toResource(row) : null
	}

	/**
	 * Change a resource's title, or a link's address and whether it shows on
	 * the page. A file stays a file, and a link can't become one.
	 */
	async updateResource(
		id: string,
		change:
			| { kind: 'file'; title: string }
			| { kind: 'link'; title: string; url: string }
			| { kind: 'embed'; title: string; url: string; embedUrl: string },
	): Promise<null | Refusal> {
		const current = await this.resource(id)
		if (!current || (current.kind === 'file') !== (change.kind === 'file')) return 'not_found'
		if (change.kind === 'file') {
			this.sql.exec('UPDATE resources SET title = ? WHERE id = ?', change.title, id)
		} else {
			this.sql.exec(
				'UPDATE resources SET kind = ?, title = ?, url = ?, embed_url = ? WHERE id = ?',
				change.kind,
				change.title,
				change.url,
				change.kind === 'embed' ? change.embedUrl : null,
				id,
			)
		}
		return null
	}

	/** Move a resource one place earlier (-1) or later (1) in the list. */
	async moveResource(id: string, by: -1 | 1): Promise<null | Refusal> {
		const ids = this.sql
			.exec<{ id: string }>('SELECT id FROM resources ORDER BY position, added_at, id')
			.toArray()
			.map((row) => row.id)
		const from = ids.indexOf(id)
		if (from === -1) return 'not_found'
		const to = Math.min(ids.length - 1, Math.max(0, from + by))
		ids.splice(to, 0, ...ids.splice(from, 1))
		this.ctx.storage.transactionSync(() => {
			ids.forEach((resourceId, n) => {
				this.sql.exec('UPDATE resources SET position = ? WHERE id = ?', n + 1, resourceId)
			})
		})
		return null
	}

	// Recordings the team can watch

	async sharedRecordings(): Promise<string[]> {
		return this.sql
			.exec<{ file: string }>('SELECT file FROM shared_recordings')
			.toArray()
			.map((row) => row.file)
	}

	async shareRecording(file: string, shared: boolean): Promise<void> {
		if (shared) this.sql.exec('INSERT OR IGNORE INTO shared_recordings (file) VALUES (?)', file)
		else this.sql.exec('DELETE FROM shared_recordings WHERE file = ?', file)
	}

	/** Remove the resource; returns it, so its file can be deleted too. */
	async deleteResource(id: string): Promise<Resource | null> {
		const resource = await this.resource(id)
		this.sql.exec('DELETE FROM resources WHERE id = ?', id)
		// A presentation showing it goes back to choosing.
		const shown = await this.ctx.storage.get<Presentation & { call: string }>('presentation')
		if (shown?.file === id) {
			await this.ctx.storage.put('presentation', {
				...shown,
				file: null,
				page: 1,
				playing: false,
				time: 0,
				at: Date.now(),
				version: shown.version + 1,
			})
		}
		return resource
	}

	/**
	 * Forget everything, for when the meeting is removed: its link stops
	 * working, and anything added late (an upload still landing) is refused.
	 */
	async clear(): Promise<void> {
		await this.ctx.storage.deleteAlarm()
		await this.ctx.storage.deleteAll()
		this.createTables()
		await this.ctx.storage.put('removed', true)
	}

	private async removed() {
		return (await this.ctx.storage.get<boolean>('removed')) === true
	}

	private polls(voter: string): Poll[] {
		const answers = this.sql
			.exec<{ poll_id: string; voter: string; name: string; choices: string }>(
				'SELECT poll_id, voter, name, choices FROM answers ORDER BY rowid',
			)
			.toArray()
		return this.sql
			.exec<{
				id: string
				question: string
				minutes: number
				options: string
				closed: number
				created_at: string
			}>('SELECT * FROM polls ORDER BY created_at DESC')
			.toArray()
			.map((poll) => ({
				id: poll.id,
				question: poll.question,
				minutes: poll.minutes,
				options: JSON.parse(poll.options),
				closed: poll.closed === 1,
				createdAt: poll.created_at,
				answers: answers
					.filter((answer) => answer.poll_id === poll.id)
					.map((answer) => ({
						name: answer.name,
						choices: JSON.parse(answer.choices),
						mine: answer.voter === voter,
					})),
			}))
	}

	private count(table: 'meetings' | 'polls' | 'resources') {
		return this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n
	}
}

function toResource(row: ResourceRow): Resource {
	if (row.kind === 'file') {
		return {
			id: row.id,
			kind: 'file',
			title: row.title,
			fileName: row.file_name ?? 'file',
			size: row.size ?? 0,
			type: row.type ?? 'application/octet-stream',
		}
	}
	if (row.kind === 'embed') {
		return {
			id: row.id,
			kind: 'embed',
			title: row.title,
			url: row.url ?? '',
			embedUrl: row.embed_url ?? '',
		}
	}
	return { id: row.id, kind: 'link', title: row.title, url: row.url ?? '' }
}

/** Letters and digits that can't be misread for one another. */
const CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'
/** 10 characters from 31: about 50 bits, far beyond guessing. */
const CODE_LENGTH = 10

function newCode() {
	const code: string[] = []
	while (code.length < CODE_LENGTH) {
		for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
			// Skip the bytes that would favour the first letters.
			if (byte < 248 && code.length < CODE_LENGTH) code.push(CODE_ALPHABET[byte % 31] as string)
		}
	}
	return code.join('')
}

/** The room's Durable Object, to call its methods. */
export const room = (env: RoomsEnv, meetingId: string) => env.MEETING_ROOMS.getByName(meetingId)
