/**
 * Time-based one-time codes (RFC 6238), the kind authenticator apps and
 * password managers show: six digits from HMAC-SHA1 over the current
 * 30-second step.
 */

const STEP_SECONDS = 30
const DIGITS = 6
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** A new random secret, 20 bytes in base32, as authenticators expect. */
export function newTotpSecret() {
	return toBase32(crypto.getRandomValues(new Uint8Array(20)))
}

export const isTotpSecret = (secret: string) => /^[A-Z2-7]{32}$/.test(secret)

/** The link an authenticator imports, as text or a QR code. */
export function totpUri(secret: string, account: string, issuer = 'Core7 Meet') {
	const label = encodeURIComponent(`${issuer}:${account}`)
	const params = new URLSearchParams({
		secret,
		issuer,
		algorithm: 'SHA1',
		digits: '6',
		period: '30',
	})
	return `otpauth://totp/${label}?${params}`
}

/** The code for one time step. */
export async function totpCode(secret: string, step: number) {
	const key = await crypto.subtle.importKey(
		'raw',
		fromBase32(secret),
		{ name: 'HMAC', hash: 'SHA-1' },
		false,
		['sign'],
	)
	const counter = new DataView(new ArrayBuffer(8))
	counter.setBigUint64(0, BigInt(step))
	const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter.buffer))
	const offset = (mac[19] as number) & 0x0f
	const value = new DataView(mac.buffer).getUint32(offset) & 0x7fffffff
	return String(value % 10 ** DIGITS).padStart(DIGITS, '0')
}

/**
 * The time step `code` belongs to, allowing one step either side for clock
 * drift, or null. Only steps after `after` count, so a code works once.
 */
export async function matchTotp(secret: string, code: string, after: number, now = Date.now()) {
	if (!/^\d{6}$/.test(code)) return null
	const current = Math.floor(now / 1000 / STEP_SECONDS)
	for (const step of [current - 1, current, current + 1]) {
		if (step > after && (await totpCode(secret, step)) === code) return step
	}
	return null
}

function toBase32(bytes: Uint8Array) {
	let bits = 0
	let value = 0
	let out = ''
	for (const byte of bytes) {
		value = (value << 8) | byte
		bits += 8
		while (bits >= 5) {
			out += ALPHABET[(value >>> (bits - 5)) & 31]
			bits -= 5
		}
	}
	if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
	return out
}

function fromBase32(text: string) {
	const bytes: number[] = []
	let bits = 0
	let value = 0
	for (const char of text.replace(/=+$/, '')) {
		value = (value << 5) | ALPHABET.indexOf(char)
		bits += 5
		if (bits >= 8) {
			bytes.push((value >>> (bits - 8)) & 255)
			bits -= 8
		}
	}
	return new Uint8Array(bytes)
}
