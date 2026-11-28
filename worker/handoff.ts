/**
 * Single-use Ed25519 host handoff tokens (`c7m1.<claims>.<signature>`).
 * Used by external tools (such as core7web) to sign the owner in without
 * exposing long-lived secrets or requiring a second password.
 */

export const HANDOFF_PREFIX = 'c7m1'
export const HANDOFF_TYPE = 'core7meet.handoff'
export const HANDOFF_MAX_LIFETIME_S = 60
export const HANDOFF_SKEW_S = 5
export const HANDOFF_MAX_BYTES = 4096

const PUBKEY_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/
const NONCE_PATTERN = /^[A-Za-z0-9_-]{22,64}$/
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/
const EXPECTED_KEYS = ['typ', 'v', 'aud', 'email', 'nonce', 'iat', 'exp']

export type HandoffClaims = {
	typ: typeof HANDOFF_TYPE
	v: 1
	aud: string
	email: string
	nonce: string
	iat: number
	exp: number
}

export type HandoffRefusal =
	| 'key'
	| 'size'
	| 'prefix'
	| 'shape'
	| 'claims'
	| 'audience'
	| 'lifetime'
	| 'not_yet_valid'
	| 'expired'
	| 'signature'

export type HandoffResult =
	| { ok: true; claims: HandoffClaims }
	| { ok: false; reason: HandoffRefusal }

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false })

function toBase64url(bytes: Uint8Array) {
	return btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '')
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> | null {
	if (!text || !BASE64URL_PATTERN.test(text) || text.length % 4 === 1) return null
	const padded = text
		.replace(/-/g, '+')
		.replace(/_/g, '/')
		.padEnd(Math.ceil(text.length / 4) * 4, '=')
	try {
		const binary = atob(padded)
		const out = new Uint8Array(new ArrayBuffer(binary.length))
		for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
		return out
	} catch {
		return null
	}
}

/** Sign `claims` with an Ed25519 private key. */
export async function signHandoffToken(
	privateKey: CryptoKey,
	claims: HandoffClaims,
): Promise<string> {
	const head = `${HANDOFF_PREFIX}.${toBase64url(encoder.encode(JSON.stringify(claims)))}`
	const sig = await crypto.subtle.sign({ name: 'Ed25519' }, privateKey, encoder.encode(head))
	return `${head}.${toBase64url(new Uint8Array(sig))}`
}

/** Verify a `c7m1` handoff token against `publicKey` (32-byte raw Ed25519 base64url) and `origin`. */
export async function verifyHandoffToken(
	token: string,
	{
		publicKey,
		origin,
		now = Math.floor(Date.now() / 1000),
	}: { publicKey: string; origin: string; now?: number },
): Promise<HandoffResult> {
	const refuse = (reason: HandoffRefusal): HandoffResult => ({ ok: false, reason })
	const keyBytes = PUBKEY_PATTERN.test(publicKey) ? fromBase64url(publicKey) : null
	if (keyBytes?.length !== 32) return refuse('key')
	if (!keyBytes) return refuse('key')
	if (typeof token !== 'string' || token.length === 0 || token.length > HANDOFF_MAX_BYTES) {
		return refuse('size')
	}
	const parts = token.split('.')
	if (parts[0] !== HANDOFF_PREFIX) return refuse('prefix')
	if (parts.length !== 3) return refuse('shape')
	const [, body, sigPart] = parts as [string, string, string]
	const claimBytes = fromBase64url(body)
	const signature = fromBase64url(sigPart)
	if (!claimBytes || !signature || signature.length !== 64) return refuse('shape')

	let raw: unknown
	try {
		raw = JSON.parse(decoder.decode(claimBytes))
	} catch {
		return refuse('shape')
	}
	const claims = parseClaims(raw)
	if (!claims) return refuse('claims')
	if (claims.aud !== origin) return refuse('audience')
	if (claims.exp <= claims.iat || claims.exp - claims.iat > HANDOFF_MAX_LIFETIME_S) {
		return refuse('lifetime')
	}
	if (claims.iat > now + HANDOFF_SKEW_S) return refuse('not_yet_valid')
	if (now >= claims.exp) return refuse('expired')

	try {
		const verifier = await crypto.subtle.importKey('raw', keyBytes, { name: 'Ed25519' }, false, [
			'verify',
		])
		const valid = await crypto.subtle.verify(
			{ name: 'Ed25519' },
			verifier,
			signature,
			encoder.encode(`${parts[0]}.${body}`),
		)
		return valid ? { ok: true, claims } : refuse('signature')
	} catch {
		return refuse('signature')
	}
}

function parseClaims(raw: unknown): HandoffClaims | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
	const obj = raw as Record<string, unknown>
	const keys = Object.keys(obj)
	if (keys.length !== EXPECTED_KEYS.length || !EXPECTED_KEYS.every((k) => Object.hasOwn(obj, k))) {
		return null
	}
	if (obj.typ !== HANDOFF_TYPE || obj.v !== 1) return null
	if (typeof obj.aud !== 'string' || obj.aud.length === 0) return null
	if (typeof obj.email !== 'string' || obj.email.length < 3 || obj.email.length > 254) return null
	if (typeof obj.nonce !== 'string' || !NONCE_PATTERN.test(obj.nonce)) return null
	if (!Number.isInteger(obj.iat) || !Number.isInteger(obj.exp)) return null
	return {
		typ: HANDOFF_TYPE,
		v: 1,
		aud: obj.aud,
		email: obj.email,
		nonce: obj.nonce,
		iat: obj.iat as number,
		exp: obj.exp as number,
	}
}
