import { type Context, Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import {
	brandOf,
	canonicalOwnerEmail,
	hasAccess,
	hasBootstrap,
	hasHandoff,
	isOwnerEmail,
	ownerEmails,
	sameSecret,
} from './config'
import { verifyHandoffToken } from './handoff'
import { type App, asString, forbidden, log, readJson, sessionCookie } from './http'
import { ownerAccount, type SignInRefusal } from './owner'
import { readToken, signToken } from './tokens'
import { isTotpSecret, newTotpSecret, totpUri } from './totp'

/**
 * The owner's sessions, and signing in with a password and authenticator code
 * (`worker/owner.ts`). First-run setup uses either Cloudflare Access's emailed
 * code (`/owner/login`) or `OWNER_BOOTSTRAP_SECRET` (`/api/owner/bootstrap`).
 */

const OWNER_COOKIE = '__owner'
/** Marks a browser where the owner has entered an authenticator code. */
const TRUSTED_COOKIE = '__trusted'

export const OWNER_SESSION_SECONDS = 30 * 24 * 60 * 60
export const TRUSTED_BROWSER_SECONDS = 365 * 24 * 60 * 60
const BOOTSTRAP_SESSION_SECONDS = 60 * 60
const HANDOFF_SESSION_SECONDS = 24 * 60 * 60
const MIN_PASSWORD = 12
const MAX_PASSWORD = 256

const STATUS: Record<SignInRefusal, 400 | 401 | 429> = {
	not_set_up: 400,
	locked: 429,
	wrong: 401,
	code_required: 401,
	wrong_code: 401,
}

const inSeconds = (seconds: number) => Math.floor(Date.now() / 1000) + seconds

/** Sign this browser in as the owner until `exp`, in the account's current epoch. */
export async function startOwnerSession(
	c: Context<App>,
	email: string,
	epoch: number,
	exp: number,
) {
	const token = await signToken('owner', { email, epoch, exp }, c.env.SESSION_SECRET)
	setCookie(c, OWNER_COOKIE, token, sessionCookie(exp))
}

/** The owner, when this browser's session is theirs and from the current epoch. */
export async function readOwner(c: Context<App>) {
	const owner = await readToken('owner', getCookie(c, OWNER_COOKIE), c.env.SESSION_SECRET)
	if (typeof owner?.email !== 'string' || !isOwnerEmail(owner.email, c.env)) return null
	const epoch = await ownerAccount(c.env, owner.email).epoch()
	if (owner.epoch !== epoch) return null
	return { role: 'owner' as const, email: owner.email, epoch }
}

async function trustBrowser(c: Context<App>, email: string, epoch: number) {
	const exp = inSeconds(TRUSTED_BROWSER_SECONDS)
	const token = await signToken('trusted', { email, epoch, exp }, c.env.SESSION_SECRET)
	setCookie(c, TRUSTED_COOKIE, token, sessionCookie(exp))
}

/** The epoch this browser was trusted in for `email`, or null. */
async function trustedIn(c: Context<App>, email: string) {
	const trusted = await readToken('trusted', getCookie(c, TRUSTED_COOKIE), c.env.SESSION_SECRET)
	if (typeof trusted?.email !== 'string' || trusted.email.toLowerCase() !== email.toLowerCase()) {
		return null
	}
	return typeof trusted.epoch === 'number' ? trusted.epoch : null
}

export const ownerApi = new Hono<App>()

/** Which owner sign-in options are currently available. */
ownerApi.get('/owner/sign-in', async (c) => {
	const states = await Promise.all(
		ownerEmails(c.env).map((email) => ownerAccount(c.env, email).passwordSignIn()),
	)
	const passwordSignIn = states.some(Boolean)
	return c.json({
		passwordSignIn,
		emailSignIn: hasAccess(c.env),
		bootstrap: hasBootstrap(c.env) && !passwordSignIn,
	})
})

/** First-run sign-in with OWNER_BOOTSTRAP_SECRET before a password is set. */
ownerApi.post('/owner/bootstrap', async (c) => {
	if (!hasBootstrap(c.env)) return c.json({ error: 'not_found' }, 404)
	const body = await readJson(c)
	const email = asString(body.email).trim()
	const secret = asString(body.secret)
	const canonical = canonicalOwnerEmail(email, c.env)
	if (!canonical || !sameSecret(secret, c.env.OWNER_BOOTSTRAP_SECRET as string)) {
		return c.json({ error: 'forbidden' }, 403)
	}
	const account = ownerAccount(c.env, canonical)
	if (await account.passwordSignIn()) return c.json({ error: 'already_set_up' }, 409)
	await startOwnerSession(c, canonical, await account.epoch(), inSeconds(BOOTSTRAP_SESSION_SECONDS))
	log('owner_signed_in', { method: 'bootstrap' })
	return c.body(null, 204)
})

/** Sign the owner in with a single-use Ed25519 handoff token. */
ownerApi.post('/owner/handoff', async (c) => {
	if (!hasHandoff(c.env)) return c.json({ error: 'not_found' }, 404)
	const token = asString((await readJson(c)).token)
	const verified = await verifyHandoffToken(token, {
		publicKey: c.env.HANDOFF_PUBLIC_KEY as string,
		origin: new URL(c.req.url).origin,
	})
	if (!verified.ok) {
		log('owner_handoff_refused', { reason: verified.reason })
		return c.json({ error: 'invalid_handoff' }, 403)
	}
	const canonical = canonicalOwnerEmail(verified.claims.email, c.env)
	if (!canonical) {
		log('owner_handoff_refused', { reason: 'email' })
		return c.json({ error: 'invalid_handoff' }, 403)
	}
	const epoch = await ownerAccount(c.env, canonical).handoffSignIn(
		verified.claims.nonce,
		verified.claims.iat,
		verified.claims.exp,
	)
	if (epoch === null) {
		log('owner_handoff_refused', { reason: 'replayed_or_revoked' })
		return c.json({ error: 'invalid_handoff' }, 403)
	}
	await startOwnerSession(c, canonical, epoch, inSeconds(HANDOFF_SESSION_SECONDS))
	log('owner_signed_in', { method: 'handoff' })
	return c.body(null, 204)
})

ownerApi.post('/owner/sign-in', async (c) => {
	const body = await readJson(c)
	const email = asString(body.email).trim()
	const password = asString(body.password)
	const code = asString(body.code).replace(/\s/g, '')
	const canonical = canonicalOwnerEmail(email, c.env)
	if (!canonical || !password || password.length > MAX_PASSWORD) {
		return c.json({ error: 'wrong' }, 401)
	}
	const trusted = await trustedIn(c, canonical)
	const result = await ownerAccount(c.env, canonical).signIn(password, code, trusted)
	if ('refused' in result) {
		log('owner_sign_in_refused', { reason: result.refused })
		return c.json({ error: result.refused }, STATUS[result.refused])
	}
	await startOwnerSession(c, canonical, result.epoch, inSeconds(OWNER_SESSION_SECONDS))
	const newBrowser = trusted !== result.epoch
	if (newBrowser) await trustBrowser(c, canonical, result.epoch)
	log('owner_signed_in', { method: 'password', newBrowser })
	return c.body(null, 204)
})

/** A new authenticator secret for the owner to add to their password manager. */
ownerApi.post('/owner/authenticator', (c) => {
	const viewer = c.get('viewer')
	if (viewer?.role !== 'owner' || viewer.via === 'api') return forbidden(c)
	const secret = newTotpSecret()
	return c.json({ secret, uri: totpUri(secret, viewer.email, brandOf(c.env).name) })
})

/**
 * Set or replace the password and authenticator secret. This browser stays
 * signed in and trusted; every other session and browser is signed out.
 */
ownerApi.put('/owner/credentials', async (c) => {
	const viewer = c.get('viewer')
	if (viewer?.role !== 'owner' || viewer.via === 'api') return forbidden(c)
	const body = await readJson(c)
	const password = asString(body.password)
	const secret = asString(body.secret)
	if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD || !isTotpSecret(secret)) {
		return c.json({ error: 'invalid' }, 400)
	}
	const code = asString(body.code).replace(/\s/g, '')
	// The session's epoch goes along, so a session signed out while this
	// request was arriving can't replace the password.
	const result = await ownerAccount(c.env, viewer.email).setCredentials(
		viewer.epoch,
		password,
		secret,
		code,
	)
	if ('refused' in result) {
		return result.refused === 'signed_out' ? forbidden(c) : c.json({ error: 'wrong_code' }, 400)
	}
	await startOwnerSession(c, viewer.email, result.epoch, inSeconds(OWNER_SESSION_SECONDS))
	await trustBrowser(c, viewer.email, result.epoch)
	log('owner_credentials_set')
	return c.body(null, 204)
})

/** Sign this browser out, or with `everywhere`, every session and trusted browser. */
ownerApi.post('/owner/sign-out', async (c) => {
	const viewer = c.get('viewer')
	if (viewer?.role === 'owner' && viewer.via === 'api') return forbidden(c)
	if ((await readJson(c)).everywhere === true) {
		if (viewer?.role !== 'owner') return forbidden(c)
		await ownerAccount(c.env, viewer.email).signOutEverywhere()
		deleteCookie(c, TRUSTED_COOKIE, { path: '/', secure: true })
		log('owner_signed_out_everywhere')
	}
	deleteCookie(c, OWNER_COOKIE, { path: '/', secure: true })
	return c.body(null, 204)
})
