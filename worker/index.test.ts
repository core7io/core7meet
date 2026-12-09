import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { directory } from './directory'
import { HANDOFF_TYPE, signHandoffToken } from './handoff'
import { app, sameSiteTarget } from './index'
import { ownerAccount } from './owner'
import { DEFAULT_ROOM_SETTINGS, type MeetingRoom, room } from './rooms'

type MeetingRoomInstance = MeetingRoom

import { secretGeneration, signToken } from './tokens'
import { totpCode } from './totp'

const ORIGIN = 'https://meet.example.test'
const MEETING = '11111111-2222-4333-8444-555555555555'
const OTHER_MEETING = '99999999-2222-4333-8444-555555555555'
const ARCHIVED_MEETING = '00000000-2222-4333-8444-555555555555'

let privateKey: CryptoKey
let jwks: { keys: unknown[] }

beforeAll(async () => {
	const pair = await generateKeyPair('RS256')
	privateKey = pair.privateKey
	jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'test', alg: 'RS256' }] }
})

type Call = { method: string; url: string; body: Record<string, unknown> | null }
type Participant = { id: string; custom_participant_id: string }

/**
 * Fake Cloudflare's APIs: Access's signing keys and RealtimeKit, which keeps
 * the participants it is given and each meeting's status. `onAdd` runs while a
 * participant is added, and `onListPage` before each page of participants is
 * listed. With `refuseStatus`, changing a meeting's status fails.
 */
function fakeCloudflare({
	onAdd,
	onListPage,
	recordingStatus = 'UPLOADED',
	refuseStatus = false,
	onStatus,
}: {
	onAdd?: () => unknown
	onListPage?: (page: number) => unknown
	recordingStatus?: string
	refuseStatus?: boolean
	/** Runs after a meeting's status changes, before RealtimeKit answers. */
	onStatus?: (status: string) => unknown
} = {}) {
	const calls: Call[] = []
	const participants: Participant[] = []
	const statuses = new Map<string, string>([[ARCHIVED_MEETING, 'INACTIVE']])
	const record = (id: string) => ({
		id,
		title: 'Design Sync',
		created_at: '2026-11-05T00:00:00Z',
		status: statuses.get(id) ?? 'ACTIVE',
	})
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const request = new Request(input, init)
		const url = new URL(request.url)
		if (url.pathname === '/cdn-cgi/access/certs') return Response.json(jwks)
		const body = request.body ? await request.json<Record<string, unknown>>() : null
		calls.push({ method: request.method, url: request.url, body })
		if (request.method === 'GET' && /\/meetings\/[0-9a-f-]+$/.test(url.pathname)) {
			return Response.json({ success: true, data: record(String(url.pathname.split('/').at(-1))) })
		}
		if (request.method === 'PATCH' && /\/meetings\/[0-9a-f-]+$/.test(url.pathname)) {
			const id = String(url.pathname.split('/').at(-1))
			if (typeof body?.status === 'string') {
				if (refuseStatus) return Response.json({ success: false }, { status: 500 })
				statuses.set(id, body.status)
				await onStatus?.(body.status)
			}
			return Response.json({ success: true, data: { id } })
		}
		if (url.pathname.endsWith('/recordings') && request.method === 'POST') {
			return Response.json({ success: true, data: { id: 'rec-1', status: 'INVOKED' } })
		}
		if (url.pathname.endsWith('/recordings') && request.method === 'GET') {
			return Response.json({ success: true, data: [{ id: 'rec-0', status: recordingStatus }] })
		}
		if (url.pathname.includes('/recordings/active-recording/')) {
			return Response.json({ success: true, data: { id: 'rec-1', status: 'RECORDING' } })
		}
		if (url.pathname.endsWith('/recordings/rec-1') && request.method === 'PUT') {
			return Response.json({ success: true, data: { id: 'rec-1', status: 'UPLOADING' } })
		}
		if (url.pathname.endsWith('/participants') && request.method === 'POST') {
			await onAdd?.()
			const participant = {
				id: `p-${participants.length + 1}`,
				custom_participant_id: String(body?.custom_participant_id),
			}
			participants.push(participant)
			return Response.json({ success: true, data: { ...participant, token: 'rtk-join-token' } })
		}
		if (url.pathname.endsWith('/participants') && request.method === 'GET') {
			const perPage = Number(url.searchParams.get('per_page') ?? 100)
			const page = Number(url.searchParams.get('page_no') ?? 1)
			await onListPage?.(page)
			return Response.json({
				success: true,
				data: participants.slice((page - 1) * perPage, page * perPage),
			})
		}
		if (url.pathname.includes('/participants/') && request.method === 'DELETE') {
			const id = url.pathname.split('/').at(-1)
			participants.splice(
				participants.findIndex((p) => p.id === id),
				1,
			)
			return Response.json({ success: true, data: {} })
		}
		if (url.pathname.endsWith('/meetings') && url.searchParams.get('status') === 'INACTIVE') {
			const archived = [...statuses].filter(([, status]) => status === 'INACTIVE')
			return Response.json({ success: true, data: archived.map(([id]) => record(id)) })
		}
		if (url.pathname.endsWith('/meetings') && request.method === 'GET') {
			return Response.json({
				success: true,
				data: [{ id: MEETING, title: 'Design Sync', created_at: '2026-11-05T00:00:00Z' }],
			})
		}
		if (url.pathname.endsWith('/meetings')) {
			return Response.json({
				success: true,
				data: { id: MEETING, title: body?.title, created_at: '2026-11-05T00:00:00Z' },
			})
		}
		return Response.json({ success: false }, { status: 404 })
	})
	return Object.assign(calls, { participants, statuses })
}

afterEach(() => vi.restoreAllMocks())

/** The participants added to RealtimeKit, in order. */
const added = (calls: Call[]) =>
	calls.filter((call) => call.method === 'POST' && call.url.endsWith('/participants'))

function send(path: string, init: RequestInit & { cookie?: string; env?: Env } = {}) {
	const headers = new Headers(init.headers)
	if (init.cookie) headers.set('Cookie', init.cookie)
	if (init.method && init.method !== 'GET') headers.set('Origin', ORIGIN)
	return app.request(`${ORIGIN}${path}`, { ...init, headers }, init.env ?? env)
}

function cookieFrom(response: Response) {
	return response.headers.get('Set-Cookie')?.split(';')[0] ?? ''
}

async function accessAssertion(claims: Record<string, unknown> = {}) {
	return new SignJWT({ type: 'app', email: env.OWNER_EMAIL, ...claims })
		.setProtectedHeader({ alg: 'RS256', kid: 'test' })
		.setIssuer(`https://${env.ACCESS_TEAM_DOMAIN}`)
		.setAudience(env.ACCESS_AUD as string)
		.setSubject('owner')
		.setIssuedAt(typeof claims.iat === 'number' ? claims.iat : undefined)
		.setExpirationTime('1h')
		.sign(privateKey)
}

async function ownerCookie() {
	fakeCloudflare()
	const response = await send('/owner/login', {
		headers: { 'Cf-Access-Jwt-Assertion': await accessAssertion() },
	})
	return cookieFrom(response)
}

/** The current secret's generation, which team links carry. */
const gen = () => secretGeneration(env.SESSION_SECRET)

/** The room's name, which its team link starts with. */
async function roomName(meetingId = MEETING) {
	const names = await directory(env).ensureNames([{ id: meetingId, title: 'Design Sync' }])
	return names[meetingId] as string
}

/** The code in the meeting's current team link. */
async function teamLinkCode(meetingId = MEETING) {
	return (await room(env, meetingId).ensureLink(await gen())).code
}

function openRoom(code: string | undefined, cookie?: string, meetingId = MEETING) {
	return roomName(meetingId).then((name) =>
		send(`/api/rooms/${name}/open`, { method: 'POST', cookie, body: JSON.stringify({ code }) }),
	)
}

async function guestCookie(meetingId = MEETING, previous?: string) {
	const response = await openRoom(await teamLinkCode(meetingId), previous, meetingId)
	return { response, cookie: cookieFrom(response) }
}

describe('owner sign-in', () => {
	it('signs the owner in from a valid Access assertion and returns them', async () => {
		fakeCloudflare()
		const response = await send(`/owner/login?return=${encodeURIComponent('/m/abc?x=1')}`, {
			headers: { 'Cf-Access-Jwt-Assertion': await accessAssertion() },
		})
		expect(response.status).toBe(302)
		expect(response.headers.get('Location')).toBe(`${ORIGIN}/m/abc?x=1`)
		const me = await send('/api/me', { cookie: cookieFrom(response) })
		expect(await me.json()).toEqual({ role: 'owner', email: env.OWNER_EMAIL })
	})

	it.each([
		['someone else', { email: 'someone@example.test' }],
		['a non-app token', { type: 'org' }],
	])('refuses %s', async (_, claims) => {
		fakeCloudflare()
		const response = await send('/owner/login', {
			headers: { 'Cf-Access-Jwt-Assertion': await accessAssertion(claims) },
		})
		expect(response.status).toBe(403)
	})

	it('refuses a request without an assertion', async () => {
		expect((await send('/owner/login')).status).toBe(403)
	})

	it.each([
		'//evil.example',
		'/\\evil.example',
		'/\t/evil.example',
		'/.//evil.example',
		'https://evil.example',
	])('never returns to another site (%s)', (target) => {
		expect(new URL(sameSiteTarget(target, `${ORIGIN}/owner/login`), ORIGIN).origin).toBe(ORIGIN)
	})
})

describe('team links', () => {
	it('gives a guest session for one meeting', async () => {
		const { response, cookie } = await guestCookie()
		expect(await response.json()).toEqual({ meetingId: MEETING })
		const me = await send('/api/me', { cookie })
		expect(await me.json()).toEqual({ role: 'guest', meetingId: MEETING, name: 'design-sync' })
	})

	it('refuses a wrong or expired code, and an unknown room', async () => {
		const code = await teamLinkCode()
		// Codes never contain 0, so this always differs from the real one.
		expect((await openRoom(`${code.slice(0, -1)}0`)).status).toBe(403)
		expect((await openRoom(`${code}x`)).status).toBe(403)
		await runInDurableObject(room(env, MEETING), async (_, state) => {
			await state.storage.put('link', {
				code,
				exp: Math.floor(Date.now() / 1000) - 1,
				generation: await gen(),
			})
		})
		expect((await openRoom(code)).status).toBe(403)
		const unknown = await send('/api/rooms/nobody/open', {
			method: 'POST',
			body: JSON.stringify({ code }),
		})
		expect(unknown.status).toBe(404)
	})

	it('opens without a code only for browsers already in the room', async () => {
		const owner = await ownerCookie()
		expect(await (await openRoom(undefined, owner)).json()).toEqual({ meetingId: MEETING })
		const guest = (await guestCookie()).cookie
		expect((await openRoom(undefined, guest)).status).toBe(200)
		const otherGuest = (await guestCookie(OTHER_MEETING)).cookie
		expect((await openRoom(undefined, otherGuest)).status).toBe(403)
		expect((await openRoom(undefined)).status).toBe(403)
	})

	it('does not take a guest cookie for a code', async () => {
		const link = await room(env, MEETING).ensureLink(await gen())
		const exp = Math.floor(Date.now() / 1000) + 60
		const guest = await signToken(
			'guest',
			{ meetingId: MEETING, browser: 'b', link: link.code, exp },
			env.SESSION_SECRET,
		)
		expect((await openRoom(guest)).status).toBe(403)
		expect((await send('/api/me', { cookie: `__guest=${link.code}` })).status).toBe(401)
	})

	it('refuses a link opened from another site', async () => {
		const code = await teamLinkCode()
		const response = await app.request(
			`${ORIGIN}/api/rooms/${await roomName()}/open`,
			{
				method: 'POST',
				headers: { Origin: 'https://evil.example' },
				body: JSON.stringify({ code }),
			},
			env,
		)
		expect(response.status).toBe(403)
		expect(response.headers.get('Set-Cookie')).toBeNull()
	})

	it('retires every link when SESSION_SECRET is rotated', async () => {
		const code = await teamLinkCode()
		const rotated = { ...env, SESSION_SECRET: 'a-new-session-secret-with-32-characters-or-more' }
		const response = await app.request(
			`${ORIGIN}/api/rooms/${await roomName()}/open`,
			{ method: 'POST', headers: { Origin: ORIGIN }, body: JSON.stringify({ code }) },
			rotated,
		)
		expect(response.status).toBe(403)
	})

	it('keeps the same participant id when the guest opens a link again', async () => {
		const calls = fakeCloudflare()
		const first = await guestCookie()
		const second = await guestCookie(MEETING, first.cookie)
		for (const cookie of [first.cookie, second.cookie]) {
			await send(`/api/meetings/${MEETING}/join`, {
				method: 'POST',
				cookie,
				body: JSON.stringify({ name: 'Sam' }),
			})
		}
		const ids = added(calls).map((call) => call.body?.custom_participant_id)
		expect(ids[0]).toMatch(/^guest-/)
		expect(ids[1]).toBe(ids[0])
	})

	it('gives the same link each time until it is reset', async () => {
		const cookie = await ownerCookie()
		const link = async () => {
			const response = await send(`/api/meetings/${MEETING}/link`, { method: 'POST', cookie })
			return response.json<{ url: string; expiresAt: string }>()
		}
		const first = await link()
		// The code rides after `#`, so it never reaches a request log.
		expect(first.url).toMatch(new RegExp(`^${ORIGIN}/design-sync#[a-z0-9]{10}$`))
		expect(Date.parse(first.expiresAt)).toBeGreaterThan(Date.now() + 150 * 24 * 3600 * 1000)
		expect((await link()).url).toBe(first.url)
	})

	it('shuts out the old link and everyone who joined with it when reset', async () => {
		const cookie = await ownerCookie()
		const rtk = fakeCloudflare()
		const oldCode = await teamLinkCode()
		const guest = cookieFrom(await openRoom(oldCode))
		await send(`/api/meetings/${MEETING}/join`, { method: 'POST', cookie: guest, body: '{}' })
		await send(`/api/meetings/${MEETING}/join`, { method: 'POST', cookie, body: '{}' })
		expect(rtk.participants).toHaveLength(2)

		const reset = await send(`/api/meetings/${MEETING}/link/reset`, { method: 'POST', cookie })
		const { url } = await reset.json<{ url: string }>()
		// Their RealtimeKit participant is gone, which ends their call and tokens.
		expect(rtk.participants.map((p) => p.custom_participant_id)).toEqual(['owner'])
		expect((await send('/api/me', { cookie: guest })).status).toBe(401)
		expect((await openRoom(oldCode)).status).toBe(403)
		expect((await openRoom(url.split('#')[1])).status).toBe(200)
	})

	it('backs out a join that a reset overtook', async () => {
		const owner = await ownerCookie()
		const guest = (await guestCookie()).cookie
		const rtk = fakeCloudflare({
			// The owner resets while RealtimeKit is adding the guest.
			onAdd: () => send(`/api/meetings/${MEETING}/link/reset`, { method: 'POST', cookie: owner }),
		})
		const join = await send(`/api/meetings/${MEETING}/join`, {
			method: 'POST',
			cookie: guest,
			body: '{}',
		})
		expect(join.status).toBe(403)
		expect(rtk.participants).toHaveLength(0)
	})

	it('removes every guest even when the list shifts during a reset', async () => {
		const cookie = await ownerCookie()
		const rtk = fakeCloudflare({
			// Between the first and second pages, a guest on page 1 leaves (a join
			// backing itself out), shifting everyone after it back one place.
			onListPage: (page) => {
				if (page === 2 && rtk.participants[0]?.id === 'g-0') rtk.participants.shift()
			},
		})
		for (let n = 0; n < 150; n++) {
			rtk.participants.push({ id: `g-${n}`, custom_participant_id: `guest-${n}` })
		}
		const reset = await send(`/api/meetings/${MEETING}/link/reset`, { method: 'POST', cookie })
		expect(reset.status).toBe(200)
		expect(rtk.participants).toHaveLength(0)
	})

	it('returns a working new link from a reset, not the one it replaced', async () => {
		const cookie = await ownerCookie()
		fakeCloudflare()
		const before = await room(env, MEETING).ensureLink(await gen())
		const reset = await send(`/api/meetings/${MEETING}/link/reset`, { method: 'POST', cookie })
		const { url } = await reset.json<{ url: string }>()
		expect((await room(env, MEETING).currentLink(await gen()))?.code).not.toBe(before.code)
		expect((await openRoom(url.split('#')[1])).status).toBe(200)
	})

	it('stops working when the meeting is archived', async () => {
		// A room of its own: archived rooms stay archived for the tests after.
		const id = crypto.randomUUID()
		const cookie = await ownerCookie()
		const guest = (await guestCookie(id)).cookie
		fakeCloudflare()
		await send(`/api/meetings/${id}`, { method: 'DELETE', cookie })
		expect((await send('/api/me', { cookie: guest })).status).toBe(401)
	})
})

describe('room settings', () => {
	it('lets the owner rename the room and pick its theme, which guests then get', async () => {
		const owner = await ownerCookie()
		const calls = fakeCloudflare()
		const update = (body: unknown) =>
			send(`/api/meetings/${MEETING}`, {
				method: 'PATCH',
				cookie: owner,
				body: JSON.stringify(body),
			})
		expect((await update({ title: '  Product Design   Sync ', theme: 'blueprint' })).status).toBe(
			204,
		)
		expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
			title: 'Product Design Sync',
		})

		const guest = (await guestCookie()).cookie
		const room = await send(`/api/meetings/${MEETING}`, { cookie: guest })
		expect(await room.json()).toMatchObject({ theme: 'blueprint' })

		expect((await update({ theme: null })).status).toBe(204)
		const plain = await send(`/api/meetings/${MEETING}`, { cookie: guest })
		expect(await plain.json()).toMatchObject({ theme: null })
	})

	it('refuses a bad theme or an empty title', async () => {
		const owner = await ownerCookie()
		fakeCloudflare()
		for (const body of [{ theme: '../x' }, { theme: 7 }, { theme: 'custom' }, { title: '   ' }]) {
			const response = await send(`/api/meetings/${MEETING}`, {
				method: 'PATCH',
				cookie: owner,
				body: JSON.stringify(body),
			})
			expect(response.status).toBe(400)
		}
	})

	it('changes nothing when part of a change is refused', async () => {
		const owner = await ownerCookie()
		const calls = fakeCloudflare()
		const response = await send(`/api/meetings/${MEETING}`, {
			method: 'PATCH',
			cookie: owner,
			body: JSON.stringify({ theme: 'blueprint', title: '   ' }),
		})
		expect(response.status).toBe(400)
		expect(await room(env, MEETING).theme()).toBeNull()
		expect(calls.some((call) => call.method === 'PATCH')).toBe(false)
	})

	it('keeps room settings from guests', async () => {
		fakeCloudflare()
		const guest = (await guestCookie()).cookie
		const response = await send(`/api/meetings/${MEETING}`, {
			method: 'PATCH',
			cookie: guest,
			body: JSON.stringify({ theme: 'blueprint' }),
		})
		expect(response.status).toBe(403)
	})
})

describe('meeting API', () => {
	it('lets a guest join only their own meeting, as a guest', async () => {
		const calls = fakeCloudflare()
		const { cookie } = await guestCookie()
		const join = (id: string) =>
			send(`/api/meetings/${id}/join`, {
				method: 'POST',
				cookie,
				body: JSON.stringify({ name: '  Sam \n Lee  ' }),
			})
		const response = await join(MEETING)
		expect(await response.json()).toEqual({ authToken: 'rtk-join-token' })
		expect(added(calls)[0]?.body).toMatchObject({ name: 'Sam Lee', preset_name: 'meet_guest' })
		const token = added(calls)[0]?.body?.token as { expires_on: string } | undefined
		const expires = Date.parse(String(token?.expires_on))
		// A join token lasts at most 12 hours, however long the team link lasts.
		expect(expires).toBeLessThanOrEqual(Date.now() + 12 * 3600 * 1000)
		expect((await join(OTHER_MEETING)).status).toBe(403)
	})

	it('keeps owner actions from guests', async () => {
		fakeCloudflare()
		const { cookie } = await guestCookie()
		const post = { method: 'POST', cookie, body: '{}' }
		expect((await send('/api/meetings', { cookie })).status).toBe(403)
		expect((await send('/api/meetings', post)).status).toBe(403)
		for (const path of ['/link', '/link/reset', '/recording']) {
			expect((await send(`/api/meetings/${MEETING}${path}`, post)).status).toBe(403)
		}
		expect((await send(`/api/meetings/${MEETING}`, { method: 'DELETE', cookie })).status).toBe(403)
	})

	it('lets the owner create, list and join meetings as host', async () => {
		const cookie = await ownerCookie()
		const calls = fakeCloudflare()
		const created = await send('/api/meetings', {
			method: 'POST',
			cookie,
			body: JSON.stringify({ title: 'Design Sync' }),
		})
		expect(created.status).toBe(201)
		const list = await send('/api/meetings', { cookie })
		expect((await list.json<{ meetings: unknown[] }>()).meetings).toHaveLength(1)
		await send(`/api/meetings/${MEETING}/join`, { method: 'POST', cookie, body: '{}' })
		expect(added(calls).at(-1)?.body).toMatchObject({
			preset_name: 'meet_host',
			custom_participant_id: 'owner',
		})
	})

	it('refuses to join an archived meeting, even with a valid invite', async () => {
		const calls = fakeCloudflare()
		const { cookie } = await guestCookie(ARCHIVED_MEETING)
		const response = await send(`/api/meetings/${ARCHIVED_MEETING}/join`, {
			method: 'POST',
			cookie,
			body: '{}',
		})
		expect(response.status).toBe(404)
		expect(added(calls)).toHaveLength(0)
		expect((await send(`/api/meetings/${ARCHIVED_MEETING}`, { cookie })).status).toBe(404)
	})

	it('refuses everyone else', async () => {
		expect((await send('/api/me')).status).toBe(401)
		const join = await send(`/api/meetings/${MEETING}/join`, { method: 'POST', body: '{}' })
		expect(join.status).toBe(403)
	})

	it('refuses writes from another site', async () => {
		const cookie = await ownerCookie()
		const response = await app.request(
			`${ORIGIN}/api/meetings`,
			{ method: 'POST', headers: { Cookie: cookie, Origin: 'https://evil.example' } },
			env,
		)
		expect(response.status).toBe(403)
	})

	it('reports a RealtimeKit failure without its details', async () => {
		const cookie = await ownerCookie()
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('boom', { status: 500 }))
		const response = await send('/api/meetings', { cookie })
		expect(response.status).toBe(502)
		expect(await response.json()).toEqual({ error: 'meeting_service_unavailable' })
	})
})

describe('recordings', () => {
	const FILE = `meet_${MEETING}_1793987986746.mp4`
	const OTHER_FILE = `meet_${MEETING}_1793987999999.mp4`
	const media = (file = FILE) => `/api/recordings/${MEETING}/${file}`

	async function stored(file = FILE) {
		await env.RECORDINGS.put(`recordings/${MEETING}/${file}`, new Uint8Array(1000).fill(7))
	}

	it('records into the recordings bucket, and stops', async () => {
		const cookie = await ownerCookie()
		const calls = fakeCloudflare()
		const started = await send(`/api/meetings/${MEETING}/recording`, { method: 'POST', cookie })
		expect(started.status).toBe(201)
		const start = calls.find((call) => call.url.endsWith('/recordings'))
		expect(start?.body).toMatchObject({
			meeting_id: MEETING,
			realtimekit_bucket_config: { enabled: false },
			video_config: { width: 1920, height: 1080 },
			storage_config: {
				type: 'cloudflare',
				bucket: 'meet-recordings',
				path: `recordings/${MEETING}`,
				access_key: 'test-r2-key',
			},
		})
		await send(`/api/meetings/${MEETING}/recording`, { method: 'DELETE', cookie })
		expect(calls.at(-1)).toMatchObject({ method: 'PUT', body: { action: 'stop' } })
	})

	it('lists and plays recordings for the owner, with seeking', async () => {
		await stored()
		const cookie = await ownerCookie()
		const list = await send(`/api/meetings/${MEETING}/recordings`, { cookie })
		expect((await list.json<{ recordings: { file: string }[] }>()).recordings).toMatchObject([
			{ file: FILE, size: 1000 },
		])
		const whole = await send(media(), { cookie })
		expect(whole.status).toBe(200)
		expect((await whole.arrayBuffer()).byteLength).toBe(1000)
		const part = await send(media(), { cookie, headers: { Range: 'bytes=100-199' } })
		expect(part.status).toBe(206)
		expect(part.headers.get('Content-Range')).toBe('bytes 100-199/1000')
		expect((await part.arrayBuffer()).byteLength).toBe(100)
	})

	it.each([
		['bytes=900-', 206, 'bytes 900-999/1000', 100],
		['bytes=-100', 206, 'bytes 900-999/1000', 100],
		['bytes=-5000', 206, 'bytes 0-999/1000', 1000],
		['bytes=1000-', 416, 'bytes */1000', 0],
		['bytes=500-100', 200, null, 1000],
		['bytes=0-1,5-6', 200, null, 1000],
		['items=0-1', 200, null, 1000],
	])('answers Range %s with %i', async (range, status, contentRange, bytes) => {
		await stored()
		const cookie = await ownerCookie()
		const response = await send(media(), { cookie, headers: { Range: range } })
		expect(response.status).toBe(status)
		expect(response.headers.get('Content-Range')).toBe(contentRange)
		expect((await response.arrayBuffer()).byteLength).toBe(bytes)
	})

	it('lets a recording link play that one recording, and nothing else', async () => {
		await stored()
		await stored(OTHER_FILE)
		const owner = await ownerCookie()
		const shared = await send(`${media()}/link`, { method: 'POST', cookie: owner })
		const { url } = await shared.json<{ url: string }>()
		expect(url).toMatch(new RegExp(`^${ORIGIN}/recording#`))

		const opened = await send('/api/recordings/redeem', {
			method: 'POST',
			body: JSON.stringify({ token: url.split('#')[1] }),
		})
		expect(opened.status).toBe(200)
		expect(opened.headers.get('Set-Cookie')).toContain(`Path=${media()}`)
		const viewer = cookieFrom(opened)
		expect((await send(media(), { cookie: viewer })).status).toBe(200)
		expect((await send(media(OTHER_FILE), { cookie: viewer })).status).toBe(403)
		expect((await send(media())).status).toBe(403)
		const guest = (await guestCookie()).cookie
		expect((await send(media(), { cookie: guest })).status).toBe(403)
	})

	it('refuses a link to a file outside the meeting', async () => {
		const exp = Math.floor(Date.now() / 1000) + 60
		const token = await signToken(
			'recording',
			{ meetingId: MEETING, file: '../other/secret.mp4', exp },
			env.SESSION_SECRET,
		)
		const opened = await send('/api/recordings/redeem', {
			method: 'POST',
			body: JSON.stringify({ token }),
		})
		expect(opened.status).toBe(403)
	})

	it('keeps a meeting whose recording is still saving', async () => {
		await stored()
		const owner = await ownerCookie()
		fakeCloudflare({ recordingStatus: 'UPLOADING' })
		const removed = await send(`/api/meetings/${MEETING}`, { method: 'DELETE', cookie: owner })
		expect(removed.status).toBe(409)
		expect(await env.RECORDINGS.head(`recordings/${MEETING}/${FILE}`)).not.toBeNull()
	})

	it('deletes a recording for the owner only', async () => {
		await stored()
		const guest = (await guestCookie()).cookie
		expect((await send(media(), { method: 'DELETE', cookie: guest })).status).toBe(403)
		const owner = await ownerCookie()
		expect((await send(media(), { method: 'DELETE', cookie: owner })).status).toBe(204)
		expect(await env.RECORDINGS.head(`recordings/${MEETING}/${FILE}`)).toBeNull()
	})
})

describe('room names', () => {
	const rename = (cookie: string, body: unknown, meetingId = MEETING) =>
		send(`/api/meetings/${meetingId}`, { method: 'PATCH', cookie, body: JSON.stringify(body) })

	it('names rooms from their titles, and lets the owner rename them, which moves the link', async () => {
		const owner = await ownerCookie()
		fakeCloudflare()
		const list = await send('/api/meetings', { cookie: owner })
		expect((await list.json<{ meetings: { name: string }[] }>()).meetings[0]?.name).toBe(
			'design-sync',
		)
		expect((await rename(owner, { name: 'design' })).status).toBe(204)
		const link = await send(`/api/meetings/${MEETING}/link`, { method: 'POST', cookie: owner })
		expect((await link.json<{ url: string }>()).url).toMatch(new RegExp(`^${ORIGIN}/design#`))
		const code = await teamLinkCode()
		const old = await send('/api/rooms/design-sync/open', {
			method: 'POST',
			body: JSON.stringify({ code }),
		})
		expect(old.status).toBe(404)
	})

	it('refuses a name that is taken, reserved or malformed, changing nothing', async () => {
		const owner = await ownerCookie()
		const calls = fakeCloudflare()
		await roomName(OTHER_MEETING)
		await directory(env).rename(OTHER_MEETING, 'taken')
		const taken = await rename(owner, { name: 'taken', title: 'New title' })
		expect(taken.status).toBe(409)
		expect(calls.some((call) => call.method === 'PATCH')).toBe(false)
		for (const name of ['api', 'm', 'Design', '-design', 'a b', 'x'.repeat(33)]) {
			expect((await rename(owner, { name })).status).toBe(400)
		}
	})
})

describe('room page', () => {
	// Storage outlives each test, so each one gets a room of its own.
	let MEETING: string
	beforeEach(() => {
		MEETING = crypto.randomUUID()
	})
	const answerPath = (poll: string) => `/api/meetings/${MEETING}/polls/${poll}/answer`
	type Room = {
		description: string
		meetings: { id: string; title: string; start: string; minutes: number }[]
		polls: {
			id: string
			closed: boolean
			options: { id: string; start?: string; label?: string }[]
			answers: { name: string; choices: string[]; mine: boolean }[]
		}[]
		resources: { id: string; kind: string; title: string; embedUrl?: string }[]
	}
	const write = (method: string, path: string, cookie: string, body: unknown) =>
		send(`/api/meetings/${MEETING}${path}`, { method, cookie, body: JSON.stringify(body) })
	const read = async (cookie: string) =>
		(await send(`/api/meetings/${MEETING}`, { cookie })).json<Room>()

	it('shows guests what the owner adds: description, schedule, polls and links', async () => {
		const owner = await ownerCookie()
		const guest = (await guestCookie(MEETING)).cookie
		fakeCloudflare()
		const description = '## Agenda\n\n- Drive train\n- Code review'
		expect((await write('PUT', '/description', owner, { text: description })).status).toBe(204)
		const scheduled = await write('POST', '/schedule', owner, {
			title: 'Build night',
			start: '2026-11-18T17:00:00-05:00',
			minutes: 90,
		})
		expect(scheduled.status).toBe(201)
		expect(
			(
				await write('POST', '/polls', owner, {
					question: 'When can you meet?',
					minutes: 60,
					options: [{ start: '2026-11-20T22:00:00Z' }, { label: 'Not this week' }],
				})
			).status,
		).toBe(201)
		await write('POST', '/resources', owner, {
			title: 'Rules',
			url: 'https://example.org/rules.pdf',
		})
		const video = await write('POST', '/resources', owner, {
			url: 'https://youtu.be/dQw4w9WgXcQ',
			embed: true,
		})
		expect(video.status).toBe(201)

		const seen = await read(guest)
		expect(seen.description).toBe(description)
		expect(seen.meetings).toMatchObject([
			{ title: 'Build night', start: '2026-11-18T22:00:00.000Z', minutes: 90 },
		])
		expect(seen.polls[0]?.options).toEqual([
			{ id: '1', start: '2026-11-20T22:00:00.000Z' },
			{ id: '2', label: 'Not this week' },
		])
		expect(seen.resources).toMatchObject([
			{ kind: 'link', title: 'Rules' },
			{ kind: 'embed', embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' },
		])
	})

	it('keeps the room contents from changes by guests, and from strangers', async () => {
		fakeCloudflare()
		const guest = (await guestCookie(MEETING)).cookie
		expect((await write('PUT', '/description', guest, { text: 'x' })).status).toBe(403)
		const meeting = { title: 'x', start: '2026-11-18T22:00:00Z', minutes: 60 }
		expect((await write('POST', '/schedule', guest, meeting)).status).toBe(403)
		expect((await write('POST', '/polls', guest, { question: 'x', options: [] })).status).toBe(403)
		expect((await write('POST', '/resources', guest, { url: 'https://x.test' })).status).toBe(403)
		expect((await send(`/api/meetings/${MEETING}`)).status).toBe(403)
	})

	it('refuses bad input', async () => {
		const owner = await ownerCookie()
		fakeCloudflare()
		for (const meeting of [
			{ title: '', start: '2026-11-18T22:00:00Z', minutes: 60 },
			{ title: 'x', start: 'tomorrow', minutes: 60 },
			{ title: 'x', start: '2026-11-18T22:00:00Z', minutes: 1 },
		]) {
			expect((await write('POST', '/schedule', owner, meeting)).status).toBe(400)
		}
		for (const poll of [
			{ question: 'x', options: [] },
			{ question: '', options: [{ label: 'a' }] },
			{ question: 'x', options: [{}] },
		]) {
			expect((await write('POST', '/polls', owner, poll)).status).toBe(400)
		}
		for (const resource of [
			{ url: 'javascript:alert(1)' },
			{ url: 'not a url' },
			{ url: 'https://example.org/page', embed: true },
		]) {
			expect((await write('POST', '/resources', owner, resource)).status).toBe(400)
		}
	})

	it('keeps one answer per browser, which it can change until the poll closes', async () => {
		const owner = await ownerCookie()
		const sam = (await guestCookie(MEETING)).cookie
		const lee = (await guestCookie(MEETING)).cookie
		fakeCloudflare()
		const created = await write('POST', '/polls', owner, {
			question: 'When?',
			options: [{ label: 'Mon' }, { label: 'Tue' }],
		})
		const { id } = await created.json<{ id: string }>()
		const answer = (cookie: string, body: unknown) =>
			send(answerPath(id), { method: 'PUT', cookie, body: JSON.stringify(body) })
		expect((await answer(sam, { name: 'Sam', choices: ['1'] })).status).toBe(204)
		expect((await answer(sam, { name: 'Sam', choices: ['1', '2'] })).status).toBe(204)
		expect((await answer(lee, { name: 'Lee', choices: [] })).status).toBe(204)
		expect((await answer(lee, { name: 'Lee', choices: ['9'] })).status).toBe(400)
		expect((await answer(lee, { name: '', choices: [] })).status).toBe(400)

		const seen = await read(sam)
		expect(seen.polls[0]?.answers).toEqual([
			{ name: 'Sam', choices: ['1', '2'], mine: true },
			{ name: 'Lee', choices: [], mine: false },
		])
		expect((await write('PATCH', `/polls/${id}`, owner, { closed: true })).status).toBe(204)
		expect((await answer(sam, { name: 'Sam', choices: [] })).status).toBe(409)
		expect((await write('DELETE', `/polls/${id}`, owner, {})).status).toBe(204)
		expect((await read(sam)).polls).toEqual([])
	})

	it('stores files, serves them to the room, and deletes them', async () => {
		const owner = await ownerCookie()
		const guest = (await guestCookie(MEETING)).cookie
		fakeCloudflare()
		const upload = (name: string, type: string, body: Uint8Array | string) =>
			send(`/api/meetings/${MEETING}/files?name=${encodeURIComponent(name)}`, {
				method: 'POST',
				cookie: owner,
				headers: { 'Content-Type': type, 'Content-Length': String(new Blob([body]).size) },
				body,
			})
		const pdf = await upload('Rules 2026.pdf', 'application/pdf', new Uint8Array(500).fill(1))
		expect(pdf.status).toBe(201)
		const page = await upload('page.html', 'text/html', '<script>alert(1)</script>')
		const { id: pdfId } = await pdf.json<{ id: string }>()
		const { id: pageId } = await page.json<{ id: string }>()
		expect((await read(guest)).resources).toMatchObject([
			{ kind: 'file', title: 'Rules 2026.pdf', size: 500, type: 'application/pdf' },
			{ kind: 'file', title: 'page.html' },
		])

		const file = (id: string, cookie?: string, headers?: HeadersInit) =>
			send(`/api/meetings/${MEETING}/files/${id}`, { cookie, headers })
		const shown = await file(pdfId, guest)
		expect(shown.headers.get('Content-Type')).toBe('application/pdf')
		expect(shown.headers.get('Content-Disposition')).toMatch(/^inline;/)
		expect((await shown.arrayBuffer()).byteLength).toBe(500)
		// HTML would run as this site, so it only downloads.
		const downloaded = await file(pageId, guest)
		expect(downloaded.headers.get('Content-Type')).toBe('application/octet-stream')
		expect(downloaded.headers.get('Content-Disposition')).toMatch(/^attachment;/)
		const part = await file(pdfId, guest, { Range: 'bytes=0-9' })
		expect(part.status).toBe(206)
		// A file never changes under its id, so a device keeps it, and can check its copy.
		expect(shown.headers.get('Cache-Control')).toBe('private, max-age=86400')
		expect(shown.headers.get('Vary')).toBe('Cookie')
		const etag = shown.headers.get('ETag') ?? ''
		expect(etag).not.toBe('')
		const unchanged = await file(pdfId, guest, { 'If-None-Match': etag })
		expect(unchanged.status).toBe(304)
		expect(await unchanged.text()).toBe('')
		expect((await file(pdfId)).status).toBe(403)
		const other = (await guestCookie(OTHER_MEETING)).cookie
		expect((await file(pdfId, other)).status).toBe(403)

		expect((await write('DELETE', `/resources/${pdfId}`, owner, {})).status).toBe(204)
		expect(await env.FILES.head(`rooms/${MEETING}/${pdfId}`)).toBeNull()
		expect((await file(pdfId, guest)).status).toBe(404)
	})

	it('refuses a file over the limit before storing it', async () => {
		const owner = await ownerCookie()
		const response = await send(`/api/meetings/${MEETING}/files?name=big.bin`, {
			method: 'POST',
			cookie: owner,
			headers: { 'Content-Length': String(51 * 1024 * 1024) },
			body: 'x',
		})
		expect(response.status).toBe(413)
		expect((await env.FILES.list({ prefix: `rooms/${MEETING}/` })).objects).toHaveLength(0)
	})

	it('shows the theme background to the room only', async () => {
		const owner = await ownerCookie()
		const guest = (await guestCookie(MEETING)).cookie
		fakeCloudflare()
		const background = (cookie?: string) => send(`/api/meetings/${MEETING}/background`, { cookie })
		expect((await background(guest)).status).toBe(404)
		await send(`/api/meetings/${MEETING}`, {
			method: 'PATCH',
			cookie: owner,
			body: JSON.stringify({ theme: 'blueprint' }),
		})
		const shown = await background(guest)
		expect(shown.headers.get('Content-Type')).toBe('image/svg+xml')
		expect(shown.headers.get('Content-Security-Policy')).toContain('sandbox')
		expect(shown.headers.get('Vary')).toBe('Cookie')
		expect(await shown.text()).toContain('<svg')
		expect((await background()).status).toBe(403)
	})

	it('gives people in the room its full team link, for calendar files', async () => {
		fakeCloudflare()
		const guest = (await guestCookie(MEETING)).cookie
		const { link } = await (await send(`/api/meetings/${MEETING}`, { cookie: guest })).json<{
			link: string
		}>()
		expect(link).toBe(`${ORIGIN}/${await roomName(MEETING)}#${await teamLinkCode(MEETING)}`)
	})

	it('refuses additions that land after the meeting is removed', async () => {
		const owner = await ownerCookie()
		fakeCloudflare()
		await room(env, MEETING).clear()
		const late = await room(env, MEETING).addResource({
			id: 'f',
			kind: 'link',
			title: 'x',
			url: 'https://x.test',
		})
		expect(late).toBe('not_found')
		const upload = await send(`/api/meetings/${MEETING}/files?name=late.pdf`, {
			method: 'POST',
			cookie: owner,
			headers: { 'Content-Type': 'application/pdf', 'Content-Length': '1' },
			body: 'x',
		})
		expect(upload.status).toBe(404)
		expect((await env.FILES.list({ prefix: `rooms/${MEETING}/` })).objects).toHaveLength(0)
	})
})

describe('room link previews', () => {
	const app_html =
		'<!doctype html><html><head><title>Core7 Meet</title><meta name="application-name" content="Core7 Meet"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="icon" href="/favicon-32x32.png"></head><body><div id="root"></div></body></html>'
	const assets = {
		fetch: async (request: Request) => {
			if (new URL(request.url).pathname === '/robots.txt') {
				return new Response('User-agent: *\n', {
					headers: { 'Content-Type': 'text/plain' },
				})
			}
			return new Response(app_html, { headers: { 'Content-Type': 'text/html' } })
		},
	}
	const page = (path: string, customEnv = env) =>
		app.request(`${ORIGIN}${path}`, {}, { ...customEnv, ASSETS: assets as unknown as Fetcher })

	it('gives a room link its title and card, and nothing more', async () => {
		fakeCloudflare()
		const id = crypto.randomUUID()
		await room(env, id).setTheme('blueprint')
		const html = await (await page(`/${await roomName(id)}`)).text()
		expect(html).toContain('<title>Design Sync</title>')
		expect(html).toContain('<meta property="og:title" content="Design Sync">')
		expect(html).toContain(`<meta property="og:image" content="${ORIGIN}/cards/blueprint.png">`)
		expect(html).toContain('window.__MEET_CONFIG__=')
		expect(html).not.toContain('<svg')
	})

	it('uses the default card for custom room backgrounds so custom art stays private', async () => {
		fakeCloudflare()
		const id = crypto.randomUUID()
		await room(env, id).setCustomBackground({ type: 'image/png', rev: 'abc12345' })
		const html = await (await page(`/${await roomName(id)}`)).text()
		expect(html).toContain(`<meta property="og:image" content="${ORIGIN}/cards/default.png">`)
	})

	it('injects runtime brand config and default Open Graph tags into app pages, leaving non-HTML assets untouched', async () => {
		fakeCloudflare()
		const brandedEnv = {
			...env,
			BRAND_NAME: 'Studio Meet',
			BRAND_LOGO_URL: 'https://cdn.example.test/logo.png',
			BRAND_ACCENT: '#ff5500',
		} as unknown as Env
		for (const path of ['/', '/nobody', `/m/${MEETING}`]) {
			const html = await (await page(path, brandedEnv)).text()
			expect(html).toContain('<title>Studio Meet</title>')
			expect(html).toContain('<meta name="application-name" content="Studio Meet">')
			expect(html).toContain('href="https://cdn.example.test/logo.png"')
			expect(html).not.toContain('type="image/svg+xml"')
			expect(html).toContain('window.__MEET_CONFIG__=')
			expect(html).toContain(`<meta property="og:image" content="${ORIGIN}/cards/default.png">`)
			expect(html).toContain('<meta property="og:title" content="Studio Meet">')
		}
		const robots = await page('/robots.txt', brandedEnv)
		expect(await robots.text()).toBe('User-agent: *\n')
		expect((await page('/api/nothing')).status).toBe(404)
	})

	it('serves a web app manifest reflecting the default or configured brand', async () => {
		const defaults = await page('/site.webmanifest')
		expect(defaults.status).toBe(200)
		expect(defaults.headers.get('Content-Type')).toContain('application/manifest+json')
		expect(defaults.headers.get('Cache-Control')).toBe('no-cache')
		expect(await defaults.json()).toEqual({
			name: 'Core7 Meet',
			short_name: 'Core7 Meet',
			icons: [
				{ src: '/android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
				{ src: '/android-chrome-512x512.png', sizes: '512x512', type: 'image/png' },
			],
			theme_color: '#09090b',
			background_color: '#09090b',
			display: 'standalone',
		})

		const brandedEnv = {
			...env,
			BRAND_NAME: 'Studio Meet',
			BRAND_LOGO_URL: 'https://cdn.example.test/logo.png',
		} as unknown as Env
		const branded = await page('/site.webmanifest', brandedEnv)
		expect(branded.status).toBe(200)
		expect(branded.headers.get('Content-Type')).toContain('application/manifest+json')
		expect(branded.headers.get('Cache-Control')).toBe('no-cache')
		expect(await branded.json()).toEqual({
			name: 'Studio Meet',
			short_name: 'Studio Meet',
			icons: [{ src: 'https://cdn.example.test/logo.png', sizes: 'any' }],
			theme_color: '#09090b',
			background_color: '#09090b',
			display: 'standalone',
		})
	})
})

describe('built files', () => {
	// The asset store, as Static Assets answers: the file, a 304 for a copy the
	// browser has, or the app's HTML (the single-page fallback) for anything else.
	const assets = {
		fetch: async (request: Request) => {
			const path = new URL(request.url).pathname
			if (path !== '/assets/index-abc123.js') {
				return new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } })
			}
			if (request.headers.get('If-None-Match')) return new Response(null, { status: 304 })
			return new Response('console.log(1)', { headers: { 'Content-Type': 'text/javascript' } })
		},
	}
	const get = (path: string, headers?: HeadersInit) =>
		app.request(`${ORIGIN}${path}`, { headers }, { ...env, ASSETS: assets as unknown as Fetcher })

	it('lets browsers keep a built file for good', async () => {
		for (const response of [
			await get('/assets/index-abc123.js'),
			await get('/assets/index-abc123.js', { 'If-None-Match': '"x"' }),
		]) {
			expect(response.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable')
		}
		expect(await (await get('/assets/index-abc123.js')).text()).toBe('console.log(1)')
	})

	it('answers a missing one with a 404 nobody keeps, not the app', async () => {
		const response = await get('/assets/index-gone99.js')
		expect(response.status).toBe(404)
		expect(response.headers.get('Cache-Control')).toBe('no-store')
	})
})

describe('owner password sign-in', () => {
	// A fresh owner email for each test, so each gets its own account.
	function owner() {
		const email = `${crypto.randomUUID()}@example.test`
		const ownerEnv = { ...env, OWNER_EMAIL: email } as unknown as Env
		const call = (path: string, init: RequestInit & { cookie?: string } = {}) =>
			send(path, { ...init, env: ownerEnv })
		const post = (path: string, body: unknown, cookie?: string, method = 'POST') =>
			call(path, { method, cookie, body: JSON.stringify(body) })
		const signIn = (password: string, code?: string, cookie?: string) =>
			post('/api/owner/sign-in', { email, password, code }, cookie)
		const isOwner = async (cookie: string) => (await call('/api/me', { cookie })).status === 200

		async function emailSignIn(claims: Record<string, unknown> = {}) {
			fakeCloudflare()
			const response = await call('/owner/login', {
				headers: { 'Cf-Access-Jwt-Assertion': await accessAssertion({ email, ...claims }) },
			})
			return cookieFrom(response)
		}

		/** Set the password and authenticator up; answers the secret and this browser's cookies. */
		async function setUp(password = 'correct horse battery') {
			const session = await emailSignIn()
			const { secret } = await (await post('/api/owner/authenticator', {}, session)).json<{
				secret: string
			}>()
			const code = await totpCode(secret, step())
			const response = await post(
				'/api/owner/credentials',
				{ password, secret, code },
				session,
				'PUT',
			)
			expect(response.status).toBe(204)
			return { secret, session, cookies: cookiesFrom(response) }
		}

		return { email, ownerEnv, call, post, signIn, isOwner, emailSignIn, setUp }
	}

	const step = () => Math.floor(Date.now() / 30000)

	function cookiesFrom(response: Response) {
		return response.headers
			.getSetCookie()
			.map((cookie) => cookie.split(';')[0])
			.join('; ')
	}

	it('sends the owner to the emailed code until a password is set up', async () => {
		const { call, signIn } = owner()
		expect(await (await call('/api/owner/sign-in')).json()).toEqual({
			passwordSignIn: false,
			emailSignIn: true,
			bootstrap: false,
		})
		const response = await signIn('anything at all')
		expect(response.status).toBe(400)
		expect(await response.json()).toEqual({ error: 'not_set_up' })
	})

	it('lets only the owner set it up, and only with a code from the new secret', async () => {
		const { post, emailSignIn } = owner()
		const secret = 'A'.repeat(32)
		const body = { password: 'correct horse battery', secret, code: await totpCode(secret, step()) }
		expect((await post('/api/owner/authenticator', {})).status).toBe(403)
		expect((await post('/api/owner/credentials', body, undefined, 'PUT')).status).toBe(403)

		const session = await emailSignIn()
		const wrong = { ...body, code: await totpCode('B'.repeat(32), step()) }
		expect((await post('/api/owner/credentials', wrong, session, 'PUT')).status).toBe(400)
		const short = { ...body, password: 'too short' }
		expect((await post('/api/owner/credentials', short, session, 'PUT')).status).toBe(400)
	})

	it('signs out every other session when the password is set', async () => {
		const { call, isOwner, emailSignIn, setUp } = owner()
		const other = await emailSignIn()
		const { session, cookies } = await setUp()
		expect(await isOwner(other)).toBe(false)
		expect(await isOwner(session)).toBe(false)
		expect(await isOwner(cookies)).toBe(true)
		expect(await (await call('/api/owner/sign-in')).json()).toEqual({
			passwordSignIn: true,
			emailSignIn: true,
			bootstrap: false,
		})
	})

	it('asks a new browser for a code, which works once, then trusts it', async () => {
		const { signIn, isOwner, setUp } = owner()
		const { secret } = await setUp()
		// Setting up used this step's code; the next step's is accepted too.
		const code = await totpCode(secret, step() + 1)

		const asked = await signIn('correct horse battery')
		expect(asked.status).toBe(401)
		expect(await asked.json()).toEqual({ error: 'code_required' })
		expect((await (await signIn('correct horse battery', '000000')).json()) as object).toEqual({
			error: 'wrong_code',
		})

		const signedIn = await signIn('correct horse battery', code)
		expect(signedIn.status).toBe(204)
		const browser = cookiesFrom(signedIn)
		expect(await isOwner(browser)).toBe(true)

		// The same code can't sign in another browser.
		expect(await (await signIn('correct horse battery', code)).json()).toEqual({
			error: 'wrong_code',
		})
		// The trusted browser needs only the password, and still the right one.
		expect((await signIn('correct horse battery', undefined, browser)).status).toBe(204)
		expect(await (await signIn('wrong horse battery', undefined, browser)).json()).toEqual({
			error: 'wrong',
		})
	})

	it('refuses another email, even with the right password', async () => {
		const { post, setUp } = owner()
		const { cookies } = await setUp()
		const response = await post(
			'/api/owner/sign-in',
			{ email: 'someone@example.test', password: 'correct horse battery' },
			cookies,
		)
		expect(response.status).toBe(401)
	})

	it('pauses after repeated failures', async () => {
		const { signIn, setUp } = owner()
		const { cookies } = await setUp()
		for (let n = 0; n < 10; n++) {
			expect((await signIn('wrong horse battery', undefined, cookies)).status).toBe(401)
		}
		const response = await signIn('correct horse battery', undefined, cookies)
		expect(response.status).toBe(429)
		expect(await response.json()).toEqual({ error: 'locked' })
	})

	it('signs out everywhere: sessions end and browsers need a code again', async () => {
		const { post, signIn, isOwner, emailSignIn, setUp } = owner()
		const { cookies } = await setUp()
		const email = await emailSignIn()
		expect((await post('/api/owner/sign-out', { everywhere: true }, cookies)).status).toBe(204)
		expect(await isOwner(cookies)).toBe(false)
		expect(await isOwner(email)).toBe(false)
		expect(await (await signIn('correct horse battery', undefined, cookies)).json()).toEqual({
			error: 'code_required',
		})
	})

	it('refuses Access sign-ins issued before signing out everywhere', async () => {
		const { email, call, post, isOwner, emailSignIn, setUp } = owner()
		const { cookies } = await setUp()
		expect((await post('/api/owner/sign-out', { everywhere: true }, cookies)).status).toBe(204)

		fakeCloudflare()
		const earlier = { email, iat: Math.floor(Date.now() / 1000) - 60 }
		const replayed = await call('/owner/login', {
			headers: { 'Cf-Access-Jwt-Assertion': await accessAssertion(earlier) },
		})
		expect(replayed.status).toBe(302)
		expect(replayed.headers.get('Location')).toBe('/cdn-cgi/access/logout')
		expect(await isOwner(cookieFrom(replayed))).toBe(false)
		// A freshly emailed code still gets in, for when the password is lost.
		expect(await isOwner(await emailSignIn())).toBe(true)
	})

	it('lets no session signed out meanwhile replace the password', async () => {
		const { email, ownerEnv, setUp } = owner()
		const { secret } = await setUp()
		const account = ownerAccount(ownerEnv, email)
		const before = await account.epoch()
		await account.signOutEverywhere()
		const code = await totpCode(secret, step() + 1)
		expect(await account.setCredentials(before, 'thief horse battery', secret, code)).toEqual({
			refused: 'signed_out',
		})
	})

	it('asks for a code when the browser was trusted before signing out everywhere', async () => {
		const { email, ownerEnv, setUp } = owner()
		await setUp()
		const account = ownerAccount(ownerEnv, email)
		const before = await account.epoch()
		await account.signOutEverywhere()
		expect(await account.signIn('correct horse battery', '', before)).toEqual({
			refused: 'code_required',
		})
	})

	it('signs one browser out, which stays trusted', async () => {
		const { post, signIn, setUp } = owner()
		const { cookies } = await setUp()
		const out = await post('/api/owner/sign-out', {}, cookies)
		expect(out.status).toBe(204)
		expect(out.headers.getSetCookie().join()).toMatch(/__owner=;/)
		const trusted = cookies.split('; ').find((cookie) => cookie.startsWith('__trusted='))
		expect((await signIn('correct horse battery', undefined, trusted)).status).toBe(204)
	})
})

it('fails closed without its configuration', async () => {
	const response = await app.request(`${ORIGIN}/api/me`, {}, { ...env, SESSION_SECRET: 'short' })
	expect(response.status).toBe(503)
})

describe('archiving rooms', () => {
	// Storage outlives each test, so each one gets a room of its own.
	let MEETING: string
	beforeEach(() => {
		MEETING = crypto.randomUUID()
	})
	const recording = () => `meet_${MEETING}_1793987986746.mp4`
	const archive = (cookie: string) => send(`/api/meetings/${MEETING}`, { method: 'DELETE', cookie })
	/** This test's room among the archived ones; other tests' rooms share the storage. */
	const archived = async (cookie: string) => {
		const { meetings } = await (await send('/api/meetings/archived', { cookie })).json<{
			meetings: { id: string; name: string; deleteAt: string | null }[]
		}>()
		return { meetings: meetings.filter((meeting) => meeting.id === MEETING) }
	}

	async function fill(owner: string) {
		await send(`/api/meetings/${MEETING}/description`, {
			method: 'PUT',
			cookie: owner,
			body: JSON.stringify({ text: 'Agenda' }),
		})
		await env.FILES.put(`rooms/${MEETING}/f`, 'x')
		await env.RECORDINGS.put(`recordings/${MEETING}/${recording()}`, 'video')
	}

	it('keeps an archived room for 30 days, with its link stopped, until it is restored', async () => {
		const owner = await ownerCookie()
		const code = await teamLinkCode(MEETING)
		const guest = (await guestCookie(MEETING)).cookie
		fakeCloudflare()
		await fill(owner)
		const name = await directory(env).nameFor(MEETING)

		const response = await archive(owner)
		expect(response.status).toBe(200)
		const { deleteAt } = await response.json<{ deleteAt: string }>()
		const days = (Date.parse(deleteAt) - Date.now()) / 86_400_000
		expect(days).toBeGreaterThan(29.9)
		expect(days).toBeLessThanOrEqual(30)
		await runInDurableObject(room(env, MEETING), async (_, state) => {
			expect(await state.storage.getAlarm()).toBe(Date.parse(deleteAt))
		})
		expect((await send('/api/me', { cookie: guest })).status).toBe(401)
		expect((await openRoom(code, undefined, MEETING)).status).toBe(403)
		expect((await archived(owner)).meetings).toMatchObject([{ id: MEETING, name, deleteAt }])
		expect((await send('/api/meetings/archived', { cookie: guest })).status).toBe(403)

		expect(
			(await send(`/api/meetings/${MEETING}/restore`, { method: 'POST', cookie: owner })).status,
		).toBe(204)
		expect((await archived(owner)).meetings).toEqual([])
		expect((await openRoom(code, undefined, MEETING)).status).toBe(200)
		expect((await send('/api/me', { cookie: guest })).status).toBe(200)
		expect((await room(env, MEETING).contents('owner')).description).toBe('Agenda')
		expect(await directory(env).nameFor(MEETING)).toBe(name)
		await runInDurableObject(room(env, MEETING), async (_, state) => {
			expect(await state.storage.getAlarm()).toBeNull()
		})
	})

	it('deletes the room, its name, files and recordings when its time is up', async () => {
		const owner = await ownerCookie()
		await roomName(MEETING)
		fakeCloudflare()
		await fill(owner)
		await archive(owner)
		expect(await runDurableObjectAlarm(room(env, MEETING))).toBe(true)
		expect(await directory(env).nameFor(MEETING)).toBeNull()
		expect((await room(env, MEETING).contents('owner')).description).toBe('')
		expect((await env.FILES.list({ prefix: `rooms/${MEETING}/` })).objects).toHaveLength(0)
		expect((await env.RECORDINGS.list({ prefix: `recordings/${MEETING}/` })).objects).toHaveLength(
			0,
		)
		expect((await archived(owner)).meetings).toEqual([])
		expect(
			(await send(`/api/meetings/${MEETING}/restore`, { method: 'POST', cookie: owner })).status,
		).toBe(404)
	})

	it('deletes an archived room at once when the owner asks, and only an archived one', async () => {
		const owner = await ownerCookie()
		await roomName(MEETING)
		fakeCloudflare()
		await fill(owner)
		const now = () => send(`/api/meetings/${MEETING}/archived`, { method: 'DELETE', cookie: owner })
		expect((await now()).status).toBe(404)
		expect((await room(env, MEETING).contents('owner')).description).toBe('Agenda')
		await archive(owner)
		const guest = (await guestCookie(OTHER_MEETING)).cookie
		expect(
			(await send(`/api/meetings/${MEETING}/archived`, { method: 'DELETE', cookie: guest })).status,
		).toBe(403)
		expect((await now()).status).toBe(204)
		expect(await directory(env).nameFor(MEETING)).toBeNull()
		expect((await env.FILES.list({ prefix: `rooms/${MEETING}/` })).objects).toHaveLength(0)
	})

	/** Put the room partway through a change, as if another request were running it. */
	async function midway(state: string, since = Date.now()) {
		await runInDurableObject(room(env, MEETING), async (_, storage) => {
			await storage.storage.put({
				lifecycle: { state, since, archivedAt: Date.now() - 1000 },
				meetingId: MEETING,
			})
			await storage.storage.setAlarm(Date.now())
		})
	}

	it('runs one change at a time: no delete during a restore, no restore during a delete', async () => {
		const owner = await ownerCookie()
		await roomName(MEETING)
		fakeCloudflare()
		await fill(owner)
		const restore = () =>
			send(`/api/meetings/${MEETING}/restore`, { method: 'POST', cookie: owner })
		const deleteNow = () =>
			send(`/api/meetings/${MEETING}/archived`, { method: 'DELETE', cookie: owner })

		await midway('restoring')
		expect((await deleteNow()).status).toBe(409)
		expect((await archive(owner)).status).toBe(409)
		expect(await runDurableObjectAlarm(room(env, MEETING))).toBe(true)
		await runInDurableObject(room(env, MEETING), async (_, state) => {
			// The alarm only looks again later.
			expect(await state.storage.getAlarm()).toBeGreaterThan(Date.now())
		})
		expect((await room(env, MEETING).contents('owner')).description).toBe('Agenda')

		await midway('purging')
		expect((await restore()).status).toBe(404)
		expect((await archive(owner)).status).toBe(409)

		// A deletion RealtimeKit couldn't confirm stays listed, and is tried again soon.
		const down = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(Response.json({ success: false }, { status: 503 }))
		await midway('archived')
		expect((await deleteNow()).status).toBeGreaterThanOrEqual(500)
		down.mockRestore()
		fakeCloudflare().statuses.set(MEETING, 'INACTIVE')
		expect((await archived(owner)).meetings).toMatchObject([{ id: MEETING }])
		await runInDurableObject(room(env, MEETING), async (_, state) => {
			expect(await state.storage.getAlarm()).toBeLessThanOrEqual(Date.now() + 5 * 60 * 1000)
		})
		expect((await deleteNow()).status).toBe(204)
	})

	it('settles a change that stopped partway by what RealtimeKit says', async () => {
		const owner = await ownerCookie()
		await roomName(MEETING)
		const rtk = fakeCloudflare()
		const restore = () =>
			send(`/api/meetings/${MEETING}/restore`, { method: 'POST', cookie: owner })
		const lifecycle = () => room(env, MEETING).archiveState()
		const longAgo = Date.now() - 10 * 60 * 1000

		// Still running, perhaps: hands off.
		await midway('archiving')
		expect((await restore()).status).toBe(409)

		// An archive that stopped before RealtimeKit archived the meeting: in use.
		await midway('archiving', longAgo)
		expect((await restore()).status).toBe(204)
		expect(await lifecycle()).toBeNull()
		expect(rtk.some((call) => call.method === 'PATCH')).toBe(false)

		// One that stopped after: archived, and due for deletion.
		rtk.statuses.set(MEETING, 'INACTIVE')
		await midway('archiving', longAgo)
		const again = await archive(owner)
		expect(again.status).toBe(200)
		const { deleteAt } = await again.json<{ deleteAt: string }>()
		expect(await lifecycle()).toMatchObject({ state: 'archived' })
		await runInDurableObject(room(env, MEETING), async (_, state) => {
			expect(await state.storage.getAlarm()).toBe(Date.parse(deleteAt))
		})
	})

	it('never lets an archive that stalled undo a restore that came after it', async () => {
		const rtk = fakeCloudflare({
			// The archive reaches RealtimeKit, then its answer stalls.
			onStatus: (status) => (status === 'INACTIVE' ? stalled : undefined),
		})
		let resume = () => {}
		const stalled = new Promise<void>((done) => {
			resume = done
		})
		await runInDurableObject(room(env, MEETING), async (instance: MeetingRoomInstance) => {
			const start = Date.now()
			const archiving = instance.archive(MEETING, start)
			while (rtk.statuses.get(MEETING) !== 'INACTIVE') await new Promise((r) => setTimeout(r, 1))
			expect(await instance.restore(start + 10 * 60 * 1000)).toBeNull()
			resume()
			expect(await archiving).toBe('busy')
			expect(await instance.archiveState()).toBeNull()
		})
		expect(rtk.statuses.get(MEETING)).toBe('ACTIVE')
		await runInDurableObject(room(env, MEETING), async (_, state) => {
			expect(await state.storage.getAlarm()).toBeNull()
		})
	})

	it('keeps a room whose meeting RealtimeKit still has in use, whatever the room thought', async () => {
		const owner = await ownerCookie()
		await roomName(MEETING)
		fakeCloudflare()
		await fill(owner)
		await midway('archived')
		expect(
			(await send(`/api/meetings/${MEETING}/archived`, { method: 'DELETE', cookie: owner })).status,
		).toBe(404)
		expect(await runDurableObjectAlarm(room(env, MEETING))).toBe(false)
		expect(await room(env, MEETING).archiveState()).toBeNull()
		expect((await room(env, MEETING).contents('owner')).description).toBe('Agenda')
	})

	it('lists and restores a room RealtimeKit archived without the room knowing', async () => {
		const owner = await ownerCookie()
		const name = await roomName(MEETING)
		const rtk = fakeCloudflare()
		await midway('archived')
		await runInDurableObject(room(env, MEETING), async (_, state) => {
			await state.storage.delete('lifecycle')
			await state.storage.deleteAlarm()
		})
		rtk.statuses.set(MEETING, 'INACTIVE')
		expect((await archived(owner)).meetings).toMatchObject([{ id: MEETING, name, deleteAt: null }])
		expect(
			(await send(`/api/meetings/${MEETING}/restore`, { method: 'POST', cookie: owner })).status,
		).toBe(204)
		expect(rtk.statuses.get(MEETING)).toBe('ACTIVE')
		expect((await archived(owner)).meetings).toEqual([])
	})

	it('leaves the room as it was when RealtimeKit refuses to archive it', async () => {
		const owner = await ownerCookie()
		const code = await teamLinkCode(MEETING)
		fakeCloudflare({ refuseStatus: true })
		expect((await archive(owner)).status).toBe(502)
		expect(await room(env, MEETING).archiveState()).toBeNull()
		expect((await openRoom(code, undefined, MEETING)).status).toBe(200)
		await runInDurableObject(room(env, MEETING), async (_, state) => {
			expect(await state.storage.getAlarm()).toBeNull()
		})
	})
})

describe('recordings shown to the team', () => {
	let MEETING: string
	beforeEach(() => {
		MEETING = crypto.randomUUID()
	})
	const file = (n: number) => `meet_${MEETING}_179398798674${n}.mp4`
	const media = (n: number) => `/api/recordings/${MEETING}/${file(n)}`
	const list = async (cookie: string) =>
		(await send(`/api/meetings/${MEETING}/recordings`, { cookie })).json<{
			recordings: { file: string; shared: boolean }[]
		}>()
	const share = (cookie: string, n: number, shared: unknown) =>
		send(media(n), { method: 'PATCH', cookie, body: JSON.stringify({ shared }) })

	it('shows guests only the recordings the owner shares, and lets them play those', async () => {
		await env.RECORDINGS.put(`recordings/${MEETING}/${file(1)}`, 'one')
		await env.RECORDINGS.put(`recordings/${MEETING}/${file(2)}`, 'two')
		const owner = await ownerCookie()
		const guest = (await guestCookie(MEETING)).cookie
		const outsider = (await guestCookie(OTHER_MEETING)).cookie
		fakeCloudflare()

		expect((await list(guest)).recordings).toEqual([])
		expect((await send(media(1), { cookie: guest })).status).toBe(403)
		expect((await share(guest, 1, true)).status).toBe(403)
		expect((await share(owner, 1, 'yes')).status).toBe(400)
		expect((await share(owner, 3, true)).status).toBe(404)

		expect((await share(owner, 1, true)).status).toBe(204)
		expect((await list(owner)).recordings.map((r) => [r.file, r.shared]).sort()).toEqual([
			[file(1), true],
			[file(2), false],
		])
		expect((await list(guest)).recordings).toMatchObject([{ file: file(1), shared: true }])
		expect((await send(media(1), { cookie: guest })).status).toBe(200)
		expect((await send(media(2), { cookie: guest })).status).toBe(403)
		expect((await send(media(1), { cookie: outsider })).status).toBe(403)
		expect((await send(`/api/meetings/${MEETING}/recordings`, { cookie: outsider })).status).toBe(
			403,
		)

		expect((await share(owner, 1, false)).status).toBe(204)
		expect((await list(guest)).recordings).toEqual([])
		expect((await send(media(1), { cookie: guest })).status).toBe(403)
	})

	it('forgets a deleted recording was shared', async () => {
		await env.RECORDINGS.put(`recordings/${MEETING}/${file(1)}`, 'one')
		const owner = await ownerCookie()
		await share(owner, 1, true)
		expect((await send(media(1), { method: 'DELETE', cookie: owner })).status).toBe(204)
		expect(await room(env, MEETING).sharedRecordings()).toEqual([])
	})
})

describe('editing a room page', () => {
	let MEETING: string
	beforeEach(() => {
		MEETING = crypto.randomUUID()
	})
	type Room = {
		meetings: { id: string; title: string; start: string; minutes: number }[]
		polls: {
			id: string
			question: string
			minutes: number
			options: { id: string; start?: string; label?: string }[]
			answers: { name: string; choices: string[] }[]
		}[]
		resources: { id: string; kind: string; title: string; url?: string; embedUrl?: string }[]
	}
	const write = (method: string, path: string, cookie: string, body?: unknown) =>
		send(`/api/meetings/${MEETING}${path}`, {
			method,
			cookie,
			body: body === undefined ? undefined : JSON.stringify(body),
		})
	const read = async (cookie: string) =>
		(await send(`/api/meetings/${MEETING}`, { cookie })).json<Room>()

	it('changes a scheduled meeting, for the owner only', async () => {
		const owner = await ownerCookie()
		const guest = (await guestCookie(MEETING)).cookie
		fakeCloudflare()
		const added = await write('POST', '/schedule', owner, {
			title: 'Build night',
			start: '2026-11-18T22:00:00Z',
			minutes: 60,
		})
		const { meeting } = await added.json<{ meeting: { id: string } }>()
		const change = { title: 'Drive practice', start: '2026-11-19T23:00:00Z', minutes: 90 }
		expect((await write('PUT', `/schedule/${meeting.id}`, guest, change)).status).toBe(403)
		expect((await write('PUT', `/schedule/${meeting.id}`, owner, { title: 'x' })).status).toBe(400)
		expect((await write('PUT', '/schedule/nope', owner, change)).status).toBe(404)
		expect((await write('PUT', `/schedule/${meeting.id}`, owner, change)).status).toBe(204)
		expect((await read(owner)).meetings).toEqual([
			{ id: meeting.id, title: 'Drive practice', start: '2026-11-19T23:00:00.000Z', minutes: 90 },
		])
	})

	it('changes a poll, keeping answers to the options that stay', async () => {
		const owner = await ownerCookie()
		const guest = (await guestCookie(MEETING)).cookie
		fakeCloudflare()
		const created = await write('POST', '/polls', owner, {
			question: 'When?',
			options: [{ label: 'Mon' }, { label: 'Tue' }, { label: 'Wed' }],
		})
		const { id } = await created.json<{ id: string }>()
		await write('PUT', `/polls/${id}/answer`, guest, { name: 'Taylor', choices: ['1', '2'] })

		const change = {
			question: 'Which day?',
			minutes: 90,
			options: [{ id: '2', label: 'Tuesday' }, { id: '1', label: 'Mon' }, { label: 'Thu' }],
		}
		expect((await write('PUT', `/polls/${id}`, guest, change)).status).toBe(403)
		expect(
			(
				await write('PUT', `/polls/${id}`, owner, {
					...change,
					options: [{ id: '9', label: 'Fri' }],
				})
			).status,
		).toBe(400)
		expect(
			(
				await write('PUT', `/polls/${id}`, owner, {
					...change,
					options: [
						{ id: '1', label: 'A' },
						{ id: '1', label: 'B' },
					],
				})
			).status,
		).toBe(400)
		expect((await write('PUT', `/polls/${id}`, owner, change)).status).toBe(204)
		const [poll] = (await read(owner)).polls
		expect(poll).toMatchObject({
			question: 'Which day?',
			minutes: 90,
			options: [{ id: '2', label: 'Tuesday' }, { id: '1', label: 'Mon' }, { label: 'Thu' }],
		})
		const thu = poll?.options[2]?.id as string
		// A new option never takes a removed one's id, so an answer to Wed can't become Thu.
		expect(['1', '2', '3']).not.toContain(thu)
		expect(poll?.answers).toMatchObject([{ name: 'Taylor', choices: ['1', '2'] }])
		expect(
			(await write('PUT', `/polls/${id}/answer`, guest, { name: 'Taylor', choices: ['3'] })).status,
		).toBe(400)

		await write('PUT', `/polls/${id}`, owner, { ...change, options: [{ id: thu, label: 'Thu' }] })
		expect((await read(owner)).polls[0]?.answers).toMatchObject([{ name: 'Taylor', choices: [] }])
	})

	it('gives new polls their own option ids, whatever was sent', async () => {
		const owner = await ownerCookie()
		fakeCloudflare()
		await write('POST', '/polls', owner, {
			question: 'When?',
			options: [
				{ id: '7', label: 'Mon' },
				{ id: '7', label: 'Tue' },
			],
		})
		expect((await read(owner)).polls[0]?.options).toEqual([
			{ id: '1', label: 'Mon' },
			{ id: '2', label: 'Tue' },
		])
	})

	it('changes and reorders resources', async () => {
		const owner = await ownerCookie()
		const guest = (await guestCookie(MEETING)).cookie
		fakeCloudflare()
		const add = async (title: string) =>
			(
				await (
					await write('POST', '/resources', owner, { title, url: 'https://example.org/' })
				).json<{ id: string }>()
			).id
		const a = await add('A')
		const b = await add('B')
		const c = await add('C')
		const order = async () => (await read(owner)).resources.map((r) => r.title)

		expect((await write('POST', `/resources/${c}/move`, guest, { by: -1 })).status).toBe(403)
		expect((await write('POST', `/resources/${c}/move`, owner, { by: 2 })).status).toBe(400)
		expect((await write('POST', `/resources/${c}/move`, owner, { by: -1 })).status).toBe(204)
		expect(await order()).toEqual(['A', 'C', 'B'])
		await write('POST', `/resources/${a}/move`, owner, { by: -1 })
		expect(await order()).toEqual(['A', 'C', 'B'])
		await write('POST', `/resources/${a}/move`, owner, { by: 1 })
		expect(await order()).toEqual(['C', 'A', 'B'])

		const video = { title: 'Demo', url: 'https://youtu.be/dQw4w9WgXcQ', embed: true }
		expect((await write('PUT', `/resources/${b}`, guest, video)).status).toBe(403)
		expect((await write('PUT', `/resources/${b}`, owner, { url: 'nope' })).status).toBe(400)
		expect(
			(await write('PUT', `/resources/${b}`, owner, { url: 'https://example.org', embed: true }))
				.status,
		).toBe(400)
		expect((await write('PUT', `/resources/${b}`, owner, video)).status).toBe(204)
		expect((await read(owner)).resources[2]).toMatchObject({
			id: b,
			kind: 'embed',
			title: 'Demo',
			embedUrl: expect.stringContaining('dQw4w9WgXcQ'),
		})
		await write('PUT', `/resources/${b}`, owner, { title: '', url: 'https://example.org/x' })
		expect((await read(owner)).resources[2]).toMatchObject({ kind: 'link', title: 'example.org' })

		const upload = await send(`/api/meetings/${MEETING}/files?name=plan.pdf`, {
			method: 'POST',
			cookie: owner,
			headers: { 'Content-Type': 'application/pdf', 'Content-Length': '3' },
			body: 'pdf',
		})
		const { id: fileId } = await upload.json<{ id: string }>()
		expect(
			(
				await write('PUT', `/resources/${fileId}`, owner, {
					title: 'Build plan',
					url: 'https://x.org',
				})
			).status,
		).toBe(204)
		expect((await read(owner)).resources[3]).toMatchObject({
			kind: 'file',
			title: 'Build plan',
			fileName: 'plan.pdf',
		})
		expect((await write('PUT', '/resources/nope', owner, video)).status).toBe(404)
	})

	it('keeps the order resources were added in for rooms from before reordering', async () => {
		await runInDurableObject(room(env, MEETING), async (instance, state) => {
			const sql = state.storage.sql
			sql.exec('DROP TABLE resources')
			sql.exec(`CREATE TABLE resources (
				id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, url TEXT, embed_url TEXT,
				file_name TEXT, size INTEGER, type TEXT, added_at TEXT NOT NULL)`)
			for (const [id, at] of [
				['b', '2026-01-02'],
				['a', '2026-01-01'],
			]) {
				sql.exec(
					"INSERT INTO resources (id, kind, title, url, added_at) VALUES (?, 'link', ?, 'https://x.org/', ?)",
					id,
					id,
					at,
				)
			}
			;(instance as unknown as { createTables(): void }).createTables()
		})
		const contents = await room(env, MEETING).contents('owner')
		expect(contents.resources.map((r) => r.id)).toEqual(['b', 'a'])
	})

	it('lets only the owner change what the call is shown, and checks it', async () => {
		const owner = await ownerCookie()
		const guest = (await guestCookie(MEETING)).cookie
		fakeCloudflare()
		const upload = await send(`/api/meetings/${MEETING}/files?name=slides.pdf`, {
			method: 'POST',
			cookie: owner,
			headers: { 'Content-Type': 'application/pdf', 'Content-Length': '3' },
			body: 'pdf',
		})
		const { id: file } = await upload.json<{ id: string }>()
		const link = await write('POST', '/resources', owner, {
			title: 'Site',
			url: 'https://example.com',
		})
		const { id: linkId } = await link.json<{ id: string }>()
		type Answer = {
			presentation: Record<string, unknown>
			file: Record<string, unknown> | null
			now: number
		}
		const CALL = 'call-1'
		const shown = async (cookie: string, call = CALL) =>
			(await send(`/api/meetings/${MEETING}/presentation?call=${call}`, { cookie })).json<Answer>()

		expect((await shown(guest)).presentation).toMatchObject({ open: false, file: null, version: 0 })
		const change = { open: true, file, page: 3, playing: false, time: 0 }
		expect((await write('PUT', '/presentation', guest, { ...change, call: CALL })).status).toBe(403)

		const before = Date.now()
		const saved = await write('PUT', '/presentation', owner, { ...change, call: CALL })
		expect(saved.status).toBe(200)
		const answer = await saved.json<Answer>()
		expect(answer.presentation).toMatchObject({ ...change, version: 1 })
		expect(answer.presentation.at).toBeGreaterThanOrEqual(before)
		// The file comes with it, so a guest who joined before it was added can show it.
		expect(answer.file).toMatchObject({ id: file, kind: 'file', type: 'application/pdf', size: 3 })
		const seen = await shown(guest)
		expect(seen.presentation).toEqual(answer.presentation)
		expect(seen.file).toEqual(answer.file)
		expect(seen.now).toBeGreaterThanOrEqual(answer.presentation.at as number)

		for (const bad of [
			{ ...change, page: 0 },
			{ ...change, page: 1.5 },
			{ ...change, page: { poisoned: true } },
			{ ...change, time: -1 },
			{ ...change, time: Number.POSITIVE_INFINITY },
			{ ...change, playing: 'yes' },
			{ ...change, file: '<img src=x>' },
			{ page: 1 },
		]) {
			expect((await write('PUT', '/presentation', owner, { ...bad, call: CALL })).status).toBe(400)
		}
		expect((await write('PUT', '/presentation', owner, change)).status).toBe(400)
		expect((await send(`/api/meetings/${MEETING}/presentation`, { cookie: guest })).status).toBe(
			400,
		)
		// Only the room's files, not its links or anyone else's files.
		for (const other of [linkId, crypto.randomUUID()]) {
			const refused = await write('PUT', '/presentation', owner, {
				...change,
				file: other,
				call: CALL,
			})
			expect(refused.status).toBe(404)
		}
		expect((await shown(guest)).presentation).toMatchObject({ page: 3, version: 1 })

		// A new run of the meeting starts with nothing shown; the version carries on.
		expect(await shown(guest, 'call-2')).toMatchObject({
			presentation: { open: false, file: null, version: 1 },
			file: null,
		})

		// Deleting the shown file takes it off the screen; the presentation stays open.
		expect((await write('DELETE', `/resources/${file}`, owner)).status).toBe(204)
		expect(await shown(guest)).toMatchObject({
			presentation: { open: true, file: null, page: 1, version: 2 },
			file: null,
		})
		// Showing it is refused, but stopping with it still named works.
		expect((await write('PUT', '/presentation', owner, { ...change, call: CALL })).status).toBe(404)
		const closed = await write('PUT', '/presentation', owner, {
			...change,
			open: false,
			call: CALL,
		})
		expect(closed.status).toBe(200)
		expect((await closed.json<Answer>()).presentation).toMatchObject({
			open: false,
			file: null,
			version: 3,
		})
	})
})

describe('deployment configuration and bootstrap', () => {
	const BOOTSTRAP = 'bootstrap-secret-at-least-24-characters'

	it('works without Cloudflare Access or R2 recording credentials', async () => {
		const email = `${crypto.randomUUID()}@example.test`
		const minEnv = {
			...env,
			OWNER_EMAIL: email,
			OWNER_BOOTSTRAP_SECRET: BOOTSTRAP,
			ACCESS_TEAM_DOMAIN: undefined,
			ACCESS_AUD: undefined,
			R2_ACCESS_KEY_ID: undefined,
			R2_SECRET_ACCESS_KEY: undefined,
		} as unknown as Env
		fakeCloudflare()

		expect((await send('/owner/login', { env: minEnv })).status).toBe(404)
		expect(await (await send('/api/owner/sign-in', { env: minEnv })).json()).toEqual({
			passwordSignIn: false,
			emailSignIn: false,
			bootstrap: true,
		})

		const boot = await send('/api/owner/bootstrap', {
			method: 'POST',
			env: minEnv,
			body: JSON.stringify({ email, secret: BOOTSTRAP }),
		})
		expect(boot.status).toBe(204)
		const cookie = cookieFrom(boot)
		expect((await send('/api/meetings', { cookie, env: minEnv })).status).toBe(200)

		const recStatus = await send(`/api/meetings/${MEETING}/recording`, { cookie, env: minEnv })
		expect(recStatus.status).toBe(200)
		expect(await recStatus.json()).toEqual({ recording: null, enabled: false })
		expect(
			(await send(`/api/meetings/${MEETING}/recording`, { method: 'POST', cookie, env: minEnv }))
				.status,
		).toBe(503)
		expect(
			(await send(`/api/meetings/${MEETING}/recording`, { method: 'DELETE', cookie, env: minEnv }))
				.status,
		).toBe(503)
	})

	it('honors configured preset names, recording prefix, and recording bucket', async () => {
		const customEnv = {
			...env,
			RTK_HOST_PRESET: 'custom_host',
			RTK_GUEST_PRESET: 'custom_guest',
			RECORDING_PREFIX: 'studio',
			RECORDINGS_BUCKET: 'studio-recordings',
		} as unknown as Env
		const owner = await ownerCookie()
		const guest = (await guestCookie(MEETING)).cookie
		const calls = fakeCloudflare()

		await send(`/api/meetings/${MEETING}/join`, {
			method: 'POST',
			cookie: owner,
			env: customEnv,
			body: '{}',
		})
		await send(`/api/meetings/${MEETING}/join`, {
			method: 'POST',
			cookie: guest,
			env: customEnv,
			body: '{}',
		})
		expect(added(calls)[0]?.body).toMatchObject({ preset_name: 'custom_host' })
		expect(added(calls)[1]?.body).toMatchObject({ preset_name: 'custom_guest' })

		await send(`/api/meetings/${MEETING}/recording`, {
			method: 'POST',
			cookie: owner,
			env: customEnv,
		})
		const start = calls.find((call) => call.url.endsWith('/recordings'))
		expect(start?.body).toMatchObject({
			file_name_prefix: 'studio',
			storage_config: { bucket: 'studio-recordings' },
		})

		const customFile = `studio_${MEETING}_1793987986746.mp4`
		await env.RECORDINGS.put(`recordings/${MEETING}/${customFile}`, 'video')
		const listed = await send(`/api/meetings/${MEETING}/recordings`, {
			cookie: owner,
			env: customEnv,
		})
		expect((await listed.json<{ recordings: { file: string }[] }>()).recordings).toMatchObject([
			{ file: customFile },
		])
	})

	it('bootstraps only before a password is set and refuses bad secrets', async () => {
		const email = `${crypto.randomUUID()}@example.test`
		const noBootEnv = {
			...env,
			OWNER_EMAIL: email,
			OWNER_BOOTSTRAP_SECRET: undefined,
		} as unknown as Env
		expect(
			(
				await send('/api/owner/bootstrap', {
					method: 'POST',
					env: noBootEnv,
					body: JSON.stringify({ email, secret: BOOTSTRAP }),
				})
			).status,
		).toBe(404)

		const bootEnv = {
			...env,
			OWNER_EMAIL: email,
			OWNER_BOOTSTRAP_SECRET: BOOTSTRAP,
		} as unknown as Env
		expect(
			(
				await send('/api/owner/bootstrap', {
					method: 'POST',
					env: bootEnv,
					body: JSON.stringify({ email, secret: 'wrong-secret' }),
				})
			).status,
		).toBe(403)
		expect(
			(
				await send('/api/owner/bootstrap', {
					method: 'POST',
					env: bootEnv,
					body: JSON.stringify({ email: 'other@example.test', secret: BOOTSTRAP }),
				})
			).status,
		).toBe(403)

		const boot = await send('/api/owner/bootstrap', {
			method: 'POST',
			env: bootEnv,
			body: JSON.stringify({ email: email.toUpperCase(), secret: BOOTSTRAP }),
		})
		expect(boot.status).toBe(204)
		const session = cookieFrom(boot)
		const { secret } = await (
			await send('/api/owner/authenticator', { method: 'POST', cookie: session, env: bootEnv })
		).json<{ secret: string }>()
		const code = await totpCode(secret, Math.floor(Date.now() / 30000))
		const saved = await send('/api/owner/credentials', {
			method: 'PUT',
			cookie: session,
			env: bootEnv,
			body: JSON.stringify({ password: 'correct horse battery', secret, code }),
		})
		expect(saved.status).toBe(204)

		expect(await (await send('/api/owner/sign-in', { env: bootEnv })).json()).toMatchObject({
			passwordSignIn: true,
			bootstrap: false,
		})
		const after = await send('/api/owner/bootstrap', {
			method: 'POST',
			env: bootEnv,
			body: JSON.stringify({ email, secret: BOOTSTRAP }),
		})
		expect(after.status).toBe(409)
		expect(await after.json()).toEqual({ error: 'already_set_up' })
	})

	it('supports multiple owner emails without sharing trusted-browser cookies', async () => {
		const first = `${crypto.randomUUID()}@example.test`
		const second = `${crypto.randomUUID()}@example.test`
		const multiEnv = {
			...env,
			OWNER_EMAIL: `${first}, ${second}`,
			OWNER_BOOTSTRAP_SECRET: BOOTSTRAP,
		} as unknown as Env
		const step = () => Math.floor(Date.now() / 30000)

		const setupOwner = async (email: string) => {
			const boot = await send('/api/owner/bootstrap', {
				method: 'POST',
				env: multiEnv,
				body: JSON.stringify({ email, secret: BOOTSTRAP }),
			})
			expect(boot.status).toBe(204)
			const session = cookieFrom(boot)
			const { secret } = await (
				await send('/api/owner/authenticator', { method: 'POST', cookie: session, env: multiEnv })
			).json<{ secret: string }>()
			const code = await totpCode(secret, step())
			const saved = await send('/api/owner/credentials', {
				method: 'PUT',
				cookie: session,
				env: multiEnv,
				body: JSON.stringify({ password: 'correct horse battery', secret, code }),
			})
			expect(saved.status).toBe(204)
			return saved.headers
				.getSetCookie()
				.map((c) => c.split(';')[0])
				.join('; ')
		}

		const firstCookies = await setupOwner(first)
		await setupOwner(second)
		const trustedFirst = firstCookies.split('; ').find((c) => c.startsWith('__trusted='))
		const secondLoginWithFirstCookie = await send('/api/owner/sign-in', {
			method: 'POST',
			env: multiEnv,
			cookie: trustedFirst,
			body: JSON.stringify({ email: second, password: 'correct horse battery' }),
		})
		expect(secondLoginWithFirstCookie.status).toBe(401)
		expect(await secondLoginWithFirstCookie.json()).toEqual({ error: 'code_required' })
	})

	it('rejects file uploads whose stream length disagrees with Content-Length', async () => {
		const roomId = crypto.randomUUID()
		const owner = await ownerCookie()
		const tooShort = await send(`/api/meetings/${roomId}/files?name=short.pdf`, {
			method: 'POST',
			cookie: owner,
			headers: { 'Content-Type': 'application/pdf', 'Content-Length': '10' },
			body: 'abc',
		})
		expect(tooShort.status).toBe(400)
		expect(await tooShort.json()).toEqual({ error: 'invalid_file' })

		const tooLong = await send(`/api/meetings/${roomId}/files?name=long.pdf`, {
			method: 'POST',
			cookie: owner,
			headers: { 'Content-Type': 'application/pdf', 'Content-Length': '2' },
			body: 'abcdef',
		})
		expect(tooLong.status).toBe(400)
		expect(await tooLong.json()).toEqual({ error: 'invalid_file' })
		expect((await env.FILES.list({ prefix: `rooms/${roomId}/` })).objects).toHaveLength(0)
	})
})

describe('brand config and custom room backgrounds', () => {
	it('returns default and customized brand config from /api/config, sanitizing unsafe values', async () => {
		const defaults = await send('/api/config')
		expect(defaults.status).toBe(200)
		expect(await defaults.json()).toEqual({
			brand: {
				name: 'Core7 Meet',
				logo: null,
				accent: '#3b82f6',
				ink: null,
				heading: 'sans',
				parentName: null,
				parentUrl: null,
			},
			features: {
				recordings: true,
				emailSignIn: true,
				handoff: false,
			},
		})

		const customEnv = {
			...env,
			BRAND_NAME: 'Acme Rooms',
			BRAND_LOGO_URL: '/acme.png',
			BRAND_ACCENT: '11aa44',
			BRAND_INK: '#111827',
			BRAND_HEADING: 'serif',
			BRAND_PARENT_NAME: 'Acme',
			BRAND_PARENT_URL: 'https://acme.example',
		} as unknown as Env
		const custom = await send('/api/config', { env: customEnv })
		expect(await custom.json()).toMatchObject({
			brand: {
				name: 'Acme Rooms',
				logo: '/acme.png',
				accent: '#11aa44',
				ink: '#111827',
				heading: 'serif',
				parentName: 'Acme',
				parentUrl: 'https://acme.example/',
			},
		})

		const unsafeEnv = {
			...env,
			BRAND_LOGO_URL: 'javascript:alert(1)',
			BRAND_ACCENT: 'not-a-hex',
			BRAND_INK: '#123',
			BRAND_PARENT_URL: 'ftp://acme.example',
		} as unknown as Env
		const unsafe = await send('/api/config', { env: unsafeEnv })
		expect(await unsafe.json()).toMatchObject({
			brand: {
				logo: null,
				accent: '#3b82f6',
				ink: null,
				parentUrl: null,
			},
		})
	})

	it('uses BRAND_NAME as the TOTP issuer', async () => {
		const owner = await ownerCookie()
		const customEnv = { ...env, BRAND_NAME: 'Acme Rooms' } as unknown as Env
		const response = await send('/api/owner/authenticator', {
			method: 'POST',
			cookie: owner,
			env: customEnv,
		})
		expect(response.status).toBe(200)
		const { uri } = await response.json<{ uri: string }>()
		expect(uri).toContain('issuer=Acme+Rooms')
	})

	it('lets only the owner upload, serve with CSP sandbox, and remove custom backgrounds', async () => {
		const roomId = crypto.randomUUID()
		const owner = await ownerCookie()
		const guest = (await guestCookie(roomId)).cookie
		const otherGuest = (await guestCookie(OTHER_MEETING)).cookie
		fakeCloudflare()

		expect(
			(
				await send(`/api/meetings/${roomId}/background`, {
					method: 'PUT',
					cookie: guest,
					headers: { 'Content-Type': 'image/png', 'Content-Length': '3' },
					body: 'png',
				})
			).status,
		).toBe(403)

		expect(
			(
				await send(`/api/meetings/${roomId}/background`, {
					method: 'PUT',
					cookie: owner,
					headers: { 'Content-Type': 'text/html', 'Content-Length': '5' },
					body: '<htm>',
				})
			).status,
		).toBe(400)

		expect(
			(
				await send(`/api/meetings/${roomId}/background`, {
					method: 'PUT',
					cookie: owner,
					headers: { 'Content-Type': 'image/png', 'Content-Length': String(6 * 1024 * 1024) },
					body: 'x',
				})
			).status,
		).toBe(413)

		expect(
			(
				await send(`/api/meetings/${roomId}/background`, {
					method: 'PUT',
					cookie: owner,
					headers: { 'Content-Type': 'image/png', 'Content-Length': '10' },
					body: 'short',
				})
			).status,
		).toBe(400)

		const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>'
		const uploaded = await send(`/api/meetings/${roomId}/background`, {
			method: 'PUT',
			cookie: owner,
			headers: { 'Content-Type': 'image/svg+xml', 'Content-Length': String(svg.length) },
			body: svg,
		})
		expect(uploaded.status).toBe(200)
		const { theme, rev } = await uploaded.json<{ theme: string; rev: string }>()
		expect(theme).toBe('custom')
		expect(rev).toMatch(/^[0-9a-f-]{8}$/)

		const roomJson = await (await send(`/api/meetings/${roomId}`, { cookie: guest })).json<{
			theme: string | null
			hasCustomBackground: boolean
			backgroundRev: string | null
		}>()
		expect(roomJson).toMatchObject({
			theme: 'custom',
			hasCustomBackground: true,
			backgroundRev: rev,
		})

		const shown = await send(`/api/meetings/${roomId}/background`, { cookie: guest })
		expect(shown.status).toBe(200)
		expect(shown.headers.get('Content-Type')).toBe('image/svg+xml')
		expect(shown.headers.get('Content-Security-Policy')).toBe(
			"default-src 'none'; style-src 'unsafe-inline'; sandbox",
		)
		expect(shown.headers.get('X-Content-Type-Options')).toBe('nosniff')
		expect(shown.headers.get('Vary')).toBe('Cookie')
		expect(await shown.text()).toBe(svg)

		expect((await send(`/api/meetings/${roomId}/background`)).status).toBe(403)
		expect((await send(`/api/meetings/${roomId}/background`, { cookie: otherGuest })).status).toBe(
			403,
		)

		// Switching back to plain keeps the custom background available until deleted.
		expect(
			(
				await send(`/api/meetings/${roomId}`, {
					method: 'PATCH',
					cookie: owner,
					body: JSON.stringify({ theme: null }),
				})
			).status,
		).toBe(204)
		expect(
			(
				await send(`/api/meetings/${roomId}`, {
					method: 'PATCH',
					cookie: owner,
					body: JSON.stringify({ theme: 'custom' }),
				})
			).status,
		).toBe(204)

		expect(
			(await send(`/api/meetings/${roomId}/background`, { method: 'DELETE', cookie: guest }))
				.status,
		).toBe(403)
		expect(
			(await send(`/api/meetings/${roomId}/background`, { method: 'DELETE', cookie: owner }))
				.status,
		).toBe(204)
		expect(await env.FILES.head(`rooms/${roomId}/background`)).toBeNull()
		expect((await send(`/api/meetings/${roomId}/background`, { cookie: guest })).status).toBe(404)
		expect(await room(env, roomId).theme()).toBeNull()
	})
})

describe('API token, Ed25519 host handoff, health, and export', () => {
	const TOKEN = 'api-token-with-at-least-24-characters'

	it('authorizes server-to-server calls with Bearer API_TOKEN and blocks credential routes', async () => {
		const apiEnv = { ...env, API_TOKEN: TOKEN } as unknown as Env
		const calls = fakeCloudflare()

		// Works without Origin (server-to-server) and case-insensitive Bearer prefix.
		const created = await app.request(
			`${ORIGIN}/api/meetings`,
			{
				method: 'POST',
				headers: { Authorization: `bearer ${TOKEN}`, 'Content-Type': 'application/json' },
				body: JSON.stringify({ title: 'API Room' }),
			},
			apiEnv,
		)
		expect(created.status).toBe(201)

		// Invalid Bearer fails closed with 401 even when a valid owner cookie is also sent.
		const owner = await ownerCookie()
		const badAuth = await send('/api/meetings', {
			cookie: owner,
			env: apiEnv,
			headers: { Authorization: 'Bearer wrong-token' },
		})
		expect(badAuth.status).toBe(401)
		const emptyBearer = await send('/api/meetings', {
			cookie: owner,
			env: apiEnv,
			headers: { Authorization: 'Bearer ' },
		})
		expect(emptyBearer.status).toBe(401)
		const unconfigured = await send('/api/meetings', {
			cookie: owner,
			headers: { Authorization: `Bearer ${TOKEN}` },
		})
		expect(unconfigured.status).toBe(401)

		// API tokens cannot access interactive credential/session endpoints.
		for (const [method, path] of [
			['POST', '/api/owner/authenticator'],
			['PUT', '/api/owner/credentials'],
			['POST', '/api/owner/sign-out'],
		] as const) {
			const res = await app.request(
				`${ORIGIN}${path}`,
				{ method, headers: { Authorization: `Bearer ${TOKEN}` }, body: '{}' },
				apiEnv,
			)
			expect(res.status).toBe(403)
		}
		expect(calls.length).toBeGreaterThan(0)
	})

	it('signs the owner in once with an Ed25519 handoff token, and refuses replays or revoked tokens', async () => {
		const email = `${crypto.randomUUID()}@example.test`
		const kp = (await crypto.subtle.generateKey('Ed25519', true, [
			'sign',
			'verify',
		])) as CryptoKeyPair
		const rawPub = new Uint8Array(
			(await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer,
		)
		const publicKey = btoa(String.fromCharCode(...rawPub))
			.replace(/\+/g, '-')
			.replace(/\//g, '_')
			.replace(/=+$/, '')

		// 404 when HANDOFF_PUBLIC_KEY is unset.
		expect(
			(
				await send('/api/owner/handoff', {
					method: 'POST',
					body: JSON.stringify({ token: 'x' }),
				})
			).status,
		).toBe(404)

		const handoffEnv = {
			...env,
			OWNER_EMAIL: email,
			HANDOFF_PUBLIC_KEY: publicKey,
		} as unknown as Env
		const now = Math.floor(Date.now() / 1000)
		const mint = (overrides: Record<string, unknown> = {}) =>
			signHandoffToken(kp.privateKey, {
				typ: HANDOFF_TYPE,
				v: 1,
				aud: ORIGIN,
				email,
				nonce: crypto.randomUUID(),
				iat: now,
				exp: now + 60,
				...overrides,
			})

		const valid = await mint()
		const signedIn = await send('/api/owner/handoff', {
			method: 'POST',
			env: handoffEnv,
			body: JSON.stringify({ token: valid }),
		})
		expect(signedIn.status).toBe(204)
		const cookies = signedIn.headers.getSetCookie().join('; ')
		expect(cookies).toContain('__owner=')
		expect(cookies).not.toContain('__trusted=')

		const owner = cookieFrom(signedIn)
		expect(await (await send('/api/me', { cookie: owner, env: handoffEnv })).json()).toEqual({
			role: 'owner',
			email,
		})

		// Replay is refused.
		expect(
			(
				await send('/api/owner/handoff', {
					method: 'POST',
					env: handoffEnv,
					body: JSON.stringify({ token: valid }),
				})
			).status,
		).toBe(403)

		// Wrong email or wrong origin is refused.
		expect(
			(
				await send('/api/owner/handoff', {
					method: 'POST',
					env: handoffEnv,
					body: JSON.stringify({ token: await mint({ email: 'other@example.test' }) }),
				})
			).status,
		).toBe(403)
		expect(
			(
				await send('/api/owner/handoff', {
					method: 'POST',
					env: handoffEnv,
					body: JSON.stringify({ token: await mint({ aud: 'https://other.example' }) }),
				})
			).status,
		).toBe(403)

		// Signing out everywhere invalidates earlier-issued handoff tokens.
		expect(
			(
				await send('/api/owner/sign-out', {
					method: 'POST',
					cookie: owner,
					env: handoffEnv,
					body: JSON.stringify({ everywhere: true }),
				})
			).status,
		).toBe(204)
		const earlier = await mint({ iat: now - 30, exp: now + 30 })
		expect(
			(
				await send('/api/owner/handoff', {
					method: 'POST',
					env: handoffEnv,
					body: JSON.stringify({ token: earlier }),
				})
			).status,
		).toBe(403)
	})

	it('reports readiness and enabled features on /api/health', async () => {
		const healthy = await send('/api/health')
		expect(healthy.status).toBe(200)
		expect(await healthy.json()).toEqual({
			status: 'ok',
			version: '0.2.0',
			features: {
				access: true,
				recordings: true,
				bootstrap: false,
				apiToken: false,
				handoff: false,
			},
		})

		const broken = await app.request(`${ORIGIN}/api/health`, {}, {
			...env,
			SESSION_SECRET: 'short',
			OWNER_EMAIL: '',
		} as unknown as Env)
		expect(broken.status).toBe(503)
		expect(await broken.json()).toEqual({
			status: 'unconfigured',
			missing: ['OWNER_EMAIL', 'SESSION_SECRET'],
		})
	})

	it('exports active and archived rooms with poll answers stripped of voter identity', async () => {
		const apiEnv = { ...env, API_TOKEN: TOKEN } as unknown as Env
		const owner = await ownerCookie()
		const guest = (await guestCookie(MEETING)).cookie
		fakeCloudflare()

		await send(`/api/meetings/${MEETING}/description`, {
			method: 'PUT',
			cookie: owner,
			body: JSON.stringify({ text: 'Export test' }),
		})
		const pollRes = await send(`/api/meetings/${MEETING}/polls`, {
			method: 'POST',
			cookie: owner,
			body: JSON.stringify({ question: 'Time?', options: [{ label: '10am' }] }),
		})
		const { id: pollId } = await pollRes.json<{ id: string }>()
		await send(`/api/meetings/${MEETING}/polls/${pollId}/answer`, {
			method: 'PUT',
			cookie: guest,
			body: JSON.stringify({ name: 'Alex', choices: ['1'] }),
		})
		const recFile = `meet_${MEETING}_1793987986746.mp4`
		await env.RECORDINGS.put(`recordings/${MEETING}/${recFile}`, 'video')
		await send(`/api/recordings/${MEETING}/${recFile}`, {
			method: 'PATCH',
			cookie: owner,
			body: JSON.stringify({ shared: true }),
		})
		await roomName(ARCHIVED_MEETING)

		expect((await send('/api/export', { cookie: guest, env: apiEnv })).status).toBe(403)

		const exported = await app.request(
			`${ORIGIN}/api/export`,
			{ headers: { Authorization: `Bearer ${TOKEN}` } },
			apiEnv,
		)
		expect(exported.status).toBe(200)
		const data = await exported.json<{
			schemaVersion: number
			exportedAt: string
			rooms: Array<{
				id: string
				archived: boolean
				description: string
				polls: Array<{ answers: Record<string, unknown>[] }>
				recordings: Array<{ file: string; shared: boolean }>
			}>
		}>()
		expect(data.schemaVersion).toBe(1)
		const activeRoom = data.rooms.find((r) => r.id === MEETING)
		expect(activeRoom).toMatchObject({
			id: MEETING,
			archived: false,
			description: 'Export test',
		})
		expect(activeRoom?.recordings).toEqual(
			expect.arrayContaining([expect.objectContaining({ file: recFile, shared: true })]),
		)
		expect(activeRoom?.polls[0]?.answers).toEqual([{ name: 'Alex', choices: ['1'] }])
		expect(data.rooms.find((r) => r.id === ARCHIVED_MEETING)).toMatchObject({
			id: ARCHIVED_MEETING,
			archived: true,
		})
	})
})

describe('curated room themes and per-room settings', () => {
	const assets = {
		fetch: async () =>
			new Response(
				'<!doctype html><html><head><title>Core7 Meet</title></head><body></body></html>',
				{
					headers: { 'Content-Type': 'text/html' },
				},
			),
	}

	it('returns default settings on fresh rooms and supports partial PATCH + clearing', async () => {
		const owner = await ownerCookie()
		fakeCloudflare()

		const initial = await send(`/api/meetings/${MEETING}`, { cookie: owner })
		expect(await initial.json()).toMatchObject({ settings: DEFAULT_ROOM_SETTINGS })

		const patched = await send(`/api/meetings/${MEETING}`, {
			method: 'PATCH',
			cookie: owner,
			body: JSON.stringify({
				settings: {
					subtitle: '  Weekly   architecture   review  ',
					accent: '#F59E0B',
					sections: { polls: false, schedule: false },
					muteOnJoin: true,
				},
			}),
		})
		expect(patched.status).toBe(204)

		const guest = (await guestCookie()).cookie
		const updated = await send(`/api/meetings/${MEETING}`, { cookie: guest })
		expect(await updated.json()).toMatchObject({
			settings: {
				subtitle: 'Weekly architecture review',
				accent: '#f59e0b',
				sections: {
					description: true,
					schedule: false,
					polls: false,
					resources: true,
					recordings: true,
				},
				muteOnJoin: true,
				cameraOffOnJoin: false,
			},
		})

		const partial = await send(`/api/meetings/${MEETING}`, {
			method: 'PATCH',
			cookie: owner,
			body: JSON.stringify({
				settings: {
					subtitle: null,
					accent: null,
					cameraOffOnJoin: true,
				},
			}),
		})
		expect(partial.status).toBe(204)
		const cleared = await send(`/api/meetings/${MEETING}`, { cookie: owner })
		expect(await cleared.json()).toMatchObject({
			settings: {
				subtitle: null,
				accent: null,
				sections: {
					description: true,
					schedule: false,
					polls: false,
					resources: true,
					recordings: true,
				},
				muteOnJoin: true,
				cameraOffOnJoin: true,
			},
		})

		expect(
			(
				await send(`/api/meetings/${MEETING}`, {
					method: 'PATCH',
					cookie: guest,
					body: JSON.stringify({ settings: { muteOnJoin: false } }),
				})
			).status,
		).toBe(403)
	})

	it('rejects invalid room settings atomically without mutating title or theme', async () => {
		const roomId = crypto.randomUUID()
		const owner = await ownerCookie()
		const calls = fakeCloudflare()

		for (const badSettings of [
			'not-an-object',
			[],
			{ accent: 'red' },
			{ accent: '#123' },
			{ subtitle: 42 },
			{ sections: { polls: 'yes' } },
			{ sections: { unknown: false } },
			{ muteOnJoin: 1 },
			{ cameraOffOnJoin: 'true' },
			{ extraField: true },
		]) {
			const res = await send(`/api/meetings/${roomId}`, {
				method: 'PATCH',
				cookie: owner,
				body: JSON.stringify({
					title: 'Should Not Change',
					theme: 'aurora',
					settings: badSettings,
				}),
			})
			expect(res.status).toBe(400)
			expect(await res.json()).toEqual({ error: 'invalid_settings' })
		}

		expect(await room(env, roomId).theme()).toBeNull()
		expect(await room(env, roomId).settings()).toEqual(DEFAULT_ROOM_SETTINGS)
		expect(calls.some((call) => call.method === 'PATCH')).toBe(false)
	})

	it('supports initial theme and purpose settings on POST /api/meetings and exports settings', async () => {
		const owner = await ownerCookie()
		const apiEnv = { ...env, API_TOKEN: 'api-secret-token-value-1234' } as unknown as Env
		const calls = fakeCloudflare()

		const badTheme = await send('/api/meetings', {
			method: 'POST',
			cookie: owner,
			body: JSON.stringify({ title: 'Bad Theme Room', theme: 'unknown-theme' }),
		})
		expect(badTheme.status).toBe(400)
		expect(await badTheme.json()).toEqual({ error: 'invalid_theme' })

		const badSettings = await send('/api/meetings', {
			method: 'POST',
			cookie: owner,
			body: JSON.stringify({ title: 'Bad Settings Room', settings: { muteOnJoin: 'yes' } }),
		})
		expect(badSettings.status).toBe(400)
		expect(await badSettings.json()).toEqual({ error: 'invalid_settings' })
		expect(calls.some((c) => c.method === 'POST')).toBe(false)

		const created = await send('/api/meetings', {
			method: 'POST',
			cookie: owner,
			body: JSON.stringify({
				title: 'Workshop Room',
				theme: 'constellation',
				settings: {
					subtitle: 'Hands-on session',
					accent: '#10b981',
					sections: { polls: false },
					muteOnJoin: true,
				},
			}),
		})
		expect(created.status).toBe(201)

		const roomRes = await send(`/api/meetings/${MEETING}`, { cookie: owner })
		expect(await roomRes.json()).toMatchObject({
			theme: 'constellation',
			settings: {
				subtitle: 'Hands-on session',
				accent: '#10b981',
				sections: {
					description: true,
					schedule: true,
					polls: false,
					resources: true,
					recordings: true,
				},
				muteOnJoin: true,
				cameraOffOnJoin: false,
			},
		})

		const exported = await app.request(
			`${ORIGIN}/api/export`,
			{ headers: { Authorization: 'Bearer api-secret-token-value-1234' } },
			apiEnv,
		)
		expect(exported.status).toBe(200)
		const body = await exported.json<{
			rooms: Array<{ id: string; theme: string | null; settings: typeof DEFAULT_ROOM_SETTINGS }>
		}>()
		expect(body.rooms.find((r) => r.id === MEETING)).toMatchObject({
			theme: 'constellation',
			settings: { subtitle: 'Hands-on session', accent: '#10b981', muteOnJoin: true },
		})
	})

	it('serves all five curated built-in themes and room Open Graph cards', async () => {
		const owner = await ownerCookie()
		const slug = await roomName(MEETING)
		fakeCloudflare()

		for (const id of ['constellation', 'blueprint', 'topography', 'aurora', 'studio']) {
			const res = await send(`/api/meetings/${MEETING}`, {
				method: 'PATCH',
				cookie: owner,
				body: JSON.stringify({ theme: id }),
			})
			expect(res.status).toBe(204)

			const bg = await send(`/api/meetings/${MEETING}/background?theme=${id}`, { cookie: owner })
			expect(bg.status).toBe(200)
			expect(bg.headers.get('Content-Type')).toBe('image/svg+xml')
			expect(await bg.text()).toContain('<svg')

			const ogRes = await app.request(
				`${ORIGIN}/${slug}`,
				{},
				{ ...env, ASSETS: assets as unknown as Fetcher },
			)
			expect(await ogRes.text()).toContain(
				`<meta property="og:image" content="${ORIGIN}/cards/${id}.png">`,
			)
		}
	})
})
