import { describe, expect, it } from 'vitest'
import { isTotpSecret, matchTotp, newTotpSecret, totpCode, totpUri } from './totp'

// RFC 6238's test key, "12345678901234567890", in base32.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'

describe('one-time codes', () => {
	it.each([
		[59, '287082'],
		[1111111109, '081804'],
		[1234567890, '005924'],
		[2000000000, '279037'],
	])('match RFC 6238 at %i seconds', async (seconds, code) => {
		expect(await totpCode(RFC_SECRET, Math.floor(seconds / 30))).toBe(code)
	})

	it('accepts a code from the step either side, but each step only once', async () => {
		const now = 1111111109 * 1000
		const step = Math.floor(now / 30000)
		expect(await matchTotp(RFC_SECRET, await totpCode(RFC_SECRET, step - 1), 0, now)).toBe(step - 1)
		expect(await matchTotp(RFC_SECRET, await totpCode(RFC_SECRET, step + 1), 0, now)).toBe(step + 1)
		expect(await matchTotp(RFC_SECRET, await totpCode(RFC_SECRET, step - 2), 0, now)).toBeNull()
		expect(await matchTotp(RFC_SECRET, await totpCode(RFC_SECRET, step), step, now)).toBeNull()
		expect(await matchTotp(RFC_SECRET, 'abcdef', 0, now)).toBeNull()
	})

	it('makes secrets and links authenticators import', () => {
		const secret = newTotpSecret()
		expect(isTotpSecret(secret)).toBe(true)
		expect(totpUri(secret, 'owner@example.test')).toBe(
			`otpauth://totp/Core7%20Meet%3Aowner%40example.test?secret=${secret}&issuer=Core7+Meet&algorithm=SHA1&digits=6&period=30`,
		)
	})
})
