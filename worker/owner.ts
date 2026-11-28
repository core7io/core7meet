import { DurableObject } from 'cloudflare:workers'
import { matchTotp } from './totp'

/**
 * The owner's sign-in: a password, and an authenticator code on a browser
 * that hasn't signed in with one before. One Durable Object per owner email
 * holds the password's hash, the authenticator secret, recent failures, and
 * the session epoch. Every owner session and trusted browser carries the epoch
 * it began in, so bumping it signs out everywhere. It also refuses Cloudflare
 * Access sign-ins issued before the last bump.
 */

type OwnerEnv = Pick<Env, 'OWNER_ACCOUNTS'>

type Credentials = {
	salt: Uint8Array
	hash: Uint8Array
	iterations: number
	totpSecret: string
}

type Failures = { count: number; last: number }

export type SignInRefusal = 'not_set_up' | 'locked' | 'wrong' | 'code_required' | 'wrong_code'

/** Failed tries before sign-in pauses, and for how long. */
export const MAX_FAILURES = 10
const LOCK_MS = 15 * 60 * 1000
/** The most the Workers runtime allows for PBKDF2. */
const ITERATIONS = 100_000

export class OwnerAccount extends DurableObject<Env> {
	private kv = this.ctx.storage
	private sql = this.ctx.storage.sql

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env)
		this.sql.exec(
			'CREATE TABLE IF NOT EXISTS handoff_nonces (nonce TEXT PRIMARY KEY, exp INTEGER NOT NULL)',
		)
	}

	async passwordSignIn(): Promise<boolean> {
		return Boolean(await this.kv.get('credentials'))
	}

	async epoch(): Promise<number> {
		return (await this.kv.get<number>('epoch')) ?? 0
	}

	/**
	 * The epoch to sign in with from a Cloudflare Access assertion issued at
	 * `issuedAt` (seconds), or null when it was issued before everyone was last
	 * signed out.
	 */
	async emailSignIn(issuedAt: number): Promise<number | null> {
		const revokedAt = (await this.kv.get<number>('revokedAt')) ?? 0
		return issuedAt < revokedAt ? null : this.epoch()
	}

	/**
	 * Consume a single-use Ed25519 handoff nonce and return the current epoch,
	 * or null if issued before the last sign-out everywhere or already used.
	 */
	async handoffSignIn(
		nonce: string,
		issuedAt: number,
		expiresAt: number,
		now = Math.floor(Date.now() / 1000),
	): Promise<number | null> {
		const revokedAt = (await this.kv.get<number>('revokedAt')) ?? 0
		if (issuedAt < revokedAt) return null
		this.sql.exec('DELETE FROM handoff_nonces WHERE exp < ?', now - 60)
		const inserted = this.sql.exec(
			'INSERT OR IGNORE INTO handoff_nonces (nonce, exp) VALUES (?, ?)',
			nonce,
			expiresAt,
		).rowsWritten
		// SQLite writes both the table row and primary-key index on insert; 0 means ignored duplicate.
		if (inserted === 0) return null
		return this.epoch()
	}

	/**
	 * Check a sign-in. A browser not trusted in the current epoch (`trustedIn`,
	 * from its cookie) also needs a current authenticator code, which works
	 * once. Answers the epoch to sign in with.
	 */
	async signIn(
		password: string,
		code: string,
		trustedIn: number | null,
		now = Date.now(),
	): Promise<{ epoch: number } | { refused: SignInRefusal }> {
		const credentials = await this.kv.get<Credentials>('credentials')
		if (!credentials) return { refused: 'not_set_up' }
		const failures = await this.failures(now)
		if (failures.count >= MAX_FAILURES) return { refused: 'locked' }
		// Count the try before checking it, so tries that overlap still count.
		await this.kv.put('failures', { count: failures.count + 1, last: now })

		if (!(await matchesPassword(password, credentials))) return { refused: 'wrong' }
		// Read the epoch after the slow check, so a sign-out meanwhile counts.
		if (trustedIn !== (await this.epoch())) {
			if (!code) {
				// The password was right; asking for the code isn't a failed try.
				await this.forgiveOne(now)
				return { refused: 'code_required' }
			}
			const step = await matchTotp(credentials.totpSecret, code, await this.lastStep(), now)
			// Read the last step again: another sign-in may have used the code meanwhile.
			if (step === null || step <= (await this.lastStep())) return { refused: 'wrong_code' }
			await this.kv.put('lastStep', step)
		}
		await this.kv.delete('failures')
		return { epoch: await this.epoch() }
	}

	/**
	 * Replace the password and authenticator secret, for a session from
	 * `sessionEpoch`, once `code` shows the authenticator has the new secret.
	 * Signs out everywhere else; answers the new epoch.
	 */
	async setCredentials(
		sessionEpoch: number,
		password: string,
		totpSecret: string,
		code: string,
		now = Date.now(),
	): Promise<{ epoch: number } | { refused: 'wrong_code' | 'signed_out' }> {
		const step = await matchTotp(totpSecret, code, 0, now)
		if (step === null) return { refused: 'wrong_code' }
		const salt = crypto.getRandomValues(new Uint8Array(16))
		const credentials: Credentials = {
			salt,
			hash: await derive(password, salt, ITERATIONS),
			iterations: ITERATIONS,
			totpSecret,
		}
		// Check the session after the slow work: it may have been signed out meanwhile.
		const current = await this.epoch()
		if (current !== sessionEpoch) return { refused: 'signed_out' }
		const epoch = current + 1
		await this.kv.put({ credentials, epoch, lastStep: step, revokedAt: seconds(now) })
		await this.kv.delete('failures')
		return { epoch }
	}

	/** End every owner session, forget every trusted browser, and refuse earlier Access sign-ins. */
	async signOutEverywhere(now = Date.now()): Promise<number> {
		const epoch = (await this.epoch()) + 1
		await this.kv.put({ epoch, revokedAt: seconds(now) })
		return epoch
	}

	private async failures(now: number): Promise<Failures> {
		const failures = await this.kv.get<Failures>('failures')
		return failures && now - failures.last < LOCK_MS ? failures : { count: 0, last: 0 }
	}

	private async forgiveOne(now: number) {
		const failures = await this.failures(now)
		await this.kv.put('failures', { ...failures, count: Math.max(0, failures.count - 1) })
	}

	private async lastStep() {
		return (await this.kv.get<number>('lastStep')) ?? 0
	}
}

const seconds = (ms: number) => Math.floor(ms / 1000)

async function derive(password: string, salt: Uint8Array, iterations: number) {
	const key = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(password),
		'PBKDF2',
		false,
		['deriveBits'],
	)
	const bits = await crypto.subtle.deriveBits(
		{ name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
		key,
		256,
	)
	return new Uint8Array(bits)
}

async function matchesPassword(password: string, credentials: Credentials) {
	const hash = await derive(password, credentials.salt, credentials.iterations)
	return crypto.subtle.timingSafeEqual(hash, credentials.hash)
}

export const ownerAccount = (env: OwnerEnv, email: string) =>
	env.OWNER_ACCOUNTS.getByName(email.toLowerCase())
