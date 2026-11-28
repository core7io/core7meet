import { beforeAll, describe, expect, it } from 'vitest'
import {
	HANDOFF_MAX_BYTES,
	HANDOFF_PREFIX,
	HANDOFF_TYPE,
	type HandoffClaims,
	signHandoffToken,
	verifyHandoffToken,
} from './handoff'

const ORIGIN = 'https://meet.example.test'
const NOW = 1_795_000_000

let keys: CryptoKeyPair
let publicKey: string

function toBase64url(bytes: ArrayBuffer | Uint8Array) {
	return btoa(String.fromCharCode(...new Uint8Array(bytes)))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '')
}

beforeAll(async () => {
	keys = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair
	const raw = (await crypto.subtle.exportKey('raw', keys.publicKey)) as ArrayBuffer
	publicKey = toBase64url(raw)
})

function validClaims(overrides: Partial<HandoffClaims> = {}): HandoffClaims {
	return {
		typ: HANDOFF_TYPE,
		v: 1,
		aud: ORIGIN,
		email: 'owner@example.test',
		nonce: 'nonce_1234567890abcdef',
		iat: NOW,
		exp: NOW + 60,
		...overrides,
	}
}

describe('host handoff tokens', () => {
	it('accepts a valid Ed25519 handoff token', async () => {
		const token = await signHandoffToken(keys.privateKey, validClaims())
		expect(await verifyHandoffToken(token, { publicKey, origin: ORIGIN, now: NOW })).toEqual({
			ok: true,
			claims: validClaims(),
		})
	})

	it('refuses a bad public key or oversized token', async () => {
		const token = await signHandoffToken(keys.privateKey, validClaims())
		expect(
			await verifyHandoffToken(token, { publicKey: 'short', origin: ORIGIN, now: NOW }),
		).toEqual({ ok: false, reason: 'key' })
		expect(
			await verifyHandoffToken('x'.repeat(HANDOFF_MAX_BYTES + 1), {
				publicKey,
				origin: ORIGIN,
				now: NOW,
			}),
		).toEqual({ ok: false, reason: 'size' })
	})

	it('refuses bad prefix, shape, or claims', async () => {
		const token = await signHandoffToken(keys.privateKey, validClaims())
		const [, body, sig] = token.split('.')

		expect(
			await verifyHandoffToken(`c7h1.${body}.${sig}`, { publicKey, origin: ORIGIN, now: NOW }),
		).toEqual({ ok: false, reason: 'prefix' })
		expect(
			await verifyHandoffToken(`${HANDOFF_PREFIX}.${body}`, {
				publicKey,
				origin: ORIGIN,
				now: NOW,
			}),
		).toEqual({ ok: false, reason: 'shape' })
		expect(
			await verifyHandoffToken(`${HANDOFF_PREFIX}.${body}.${sig}.extra`, {
				publicKey,
				origin: ORIGIN,
				now: NOW,
			}),
		).toEqual({ ok: false, reason: 'shape' })
		expect(
			await verifyHandoffToken(`${HANDOFF_PREFIX}.not-json!.${sig}`, {
				publicKey,
				origin: ORIGIN,
				now: NOW,
			}),
		).toEqual({ ok: false, reason: 'shape' })

		const shortNonce = await signHandoffToken(keys.privateKey, validClaims({ nonce: 'too-short' }))
		expect(await verifyHandoffToken(shortNonce, { publicKey, origin: ORIGIN, now: NOW })).toEqual({
			ok: false,
			reason: 'claims',
		})

		const extraClaim = toBase64url(
			new TextEncoder().encode(JSON.stringify({ ...validClaims(), extra: true })),
		)
		expect(
			await verifyHandoffToken(`${HANDOFF_PREFIX}.${extraClaim}.${sig}`, {
				publicKey,
				origin: ORIGIN,
				now: NOW,
			}),
		).toEqual({ ok: false, reason: 'claims' })
	})

	it('refuses wrong audience, excessive lifetime, future iat, or expired token', async () => {
		const wrongAud = await signHandoffToken(
			keys.privateKey,
			validClaims({ aud: 'https://other.example' }),
		)
		expect(await verifyHandoffToken(wrongAud, { publicKey, origin: ORIGIN, now: NOW })).toEqual({
			ok: false,
			reason: 'audience',
		})

		const tooLong = await signHandoffToken(keys.privateKey, validClaims({ exp: NOW + 61 }))
		expect(await verifyHandoffToken(tooLong, { publicKey, origin: ORIGIN, now: NOW })).toEqual({
			ok: false,
			reason: 'lifetime',
		})

		const notYet = await signHandoffToken(
			keys.privateKey,
			validClaims({ iat: NOW + 10, exp: NOW + 50 }),
		)
		expect(await verifyHandoffToken(notYet, { publicKey, origin: ORIGIN, now: NOW })).toEqual({
			ok: false,
			reason: 'not_yet_valid',
		})

		const expired = await signHandoffToken(keys.privateKey, validClaims())
		expect(await verifyHandoffToken(expired, { publicKey, origin: ORIGIN, now: NOW + 60 })).toEqual(
			{ ok: false, reason: 'expired' },
		)
	})

	it('refuses an altered payload or foreign signature', async () => {
		const token = await signHandoffToken(keys.privateKey, validClaims())
		const [, , sig] = token.split('.')
		const tamperedBody = toBase64url(
			new TextEncoder().encode(JSON.stringify(validClaims({ email: 'other@example.test' }))),
		)
		expect(
			await verifyHandoffToken(`${HANDOFF_PREFIX}.${tamperedBody}.${sig}`, {
				publicKey,
				origin: ORIGIN,
				now: NOW,
			}),
		).toEqual({ ok: false, reason: 'signature' })

		const otherKeys = (await crypto.subtle.generateKey('Ed25519', true, [
			'sign',
			'verify',
		])) as CryptoKeyPair
		const forged = await signHandoffToken(otherKeys.privateKey, validClaims())
		expect(await verifyHandoffToken(forged, { publicKey, origin: ORIGIN, now: NOW })).toEqual({
			ok: false,
			reason: 'signature',
		})
	})
})
