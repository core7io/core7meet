/**
 * Signed, expiring JSON tokens: recording share links, and the owner, guest,
 * recording and trusted-browser cookies.
 * Each kind signs with its own key, derived from SESSION_SECRET, so one kind
 * can never be passed off as another.
 */

export type TokenKind = 'guest' | 'owner' | 'recording' | 'trusted'

const encoder = new TextEncoder()

function base64url(bytes: ArrayBuffer | Uint8Array) {
	return btoa(String.fromCharCode(...new Uint8Array(bytes)))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '')
}

function fromBase64url(text: string) {
	const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
	return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

async function keyFor(kind: TokenKind, secret: string) {
	const base = await crypto.subtle.importKey(
		'raw',
		encoder.encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	)
	const derived = await crypto.subtle.sign('HMAC', base, encoder.encode(`core7meet ${kind} v2`))
	return crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, [
		'sign',
		'verify',
	])
}

/**
 * A fingerprint of the secret, stored with each team link so that rotating
 * SESSION_SECRET retires every link along with every session.
 */
export async function secretGeneration(secret: string) {
	const key = await crypto.subtle.importKey(
		'raw',
		encoder.encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	)
	const mac = await crypto.subtle.sign('HMAC', key, encoder.encode('core7meet link generation v1'))
	return base64url(new Uint8Array(mac).slice(0, 12))
}

/** Sign `payload`, which must carry `exp` in seconds since the epoch. */
export async function signToken<T extends { exp: number }>(
	kind: TokenKind,
	payload: T,
	secret: string,
) {
	const body = base64url(encoder.encode(JSON.stringify(payload)))
	const signature = await crypto.subtle.sign(
		'HMAC',
		await keyFor(kind, secret),
		encoder.encode(body),
	)
	return `${body}.${base64url(signature)}`
}

/** The payload if the token is this kind's, unaltered and unexpired; else null. */
export async function readToken(
	kind: TokenKind,
	token: string | undefined,
	secret: string,
	now = Date.now(),
): Promise<Record<string, unknown> | null> {
	if (!token) return null
	const [body, signature, extra] = token.split('.')
	if (!body || !signature || extra !== undefined) return null
	try {
		const valid = await crypto.subtle.verify(
			'HMAC',
			await keyFor(kind, secret),
			fromBase64url(signature),
			encoder.encode(body),
		)
		if (!valid) return null
		const payload = JSON.parse(new TextDecoder().decode(fromBase64url(body)))
		if (typeof payload?.exp !== 'number' || payload.exp * 1000 <= now) return null
		return payload
	} catch {
		return null
	}
}
