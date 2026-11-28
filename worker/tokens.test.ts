import { describe, expect, it } from 'vitest'
import { readToken, signToken, type TokenKind } from './tokens'

const SECRET = 'test-secret-with-at-least-32-characters!!'
const exp = () => Math.floor(Date.now() / 1000) + 60

// A payload each kind would accept, so only the signing key can tell them apart.
const payload = { meetingId: 'm', browser: 'b', link: 'l', file: 'f', email: 'e', epoch: 0, exp: 0 }
const KINDS: TokenKind[] = ['guest', 'owner', 'recording', 'trusted']

describe('signed tokens', () => {
	it('reads back what it signed', async () => {
		const token = await signToken('guest', { ...payload, exp: exp() }, SECRET)
		expect(await readToken('guest', token, SECRET)).toMatchObject({ meetingId: 'm' })
	})

	it.each(
		KINDS.flatMap((signed) => KINDS.filter((k) => k !== signed).map((read) => [signed, read])),
	)('never accepts a %s token as a %s token', async (signed, read) => {
		const token = await signToken(signed as TokenKind, { ...payload, exp: exp() }, SECRET)
		expect(await readToken(read as TokenKind, token, SECRET)).toBeNull()
	})

	it('refuses an expired, altered or foreign token', async () => {
		const expired = await signToken('owner', { ...payload, exp: exp() - 120 }, SECRET)
		expect(await readToken('owner', expired, SECRET)).toBeNull()
		const token = await signToken('owner', { ...payload, exp: exp() }, SECRET)
		const [body, signature] = token.split('.')
		const altered = `${btoa(JSON.stringify({ ...payload, email: 'x', exp: exp() }))}.${signature}`
		expect(await readToken('owner', altered, SECRET)).toBeNull()
		expect(await readToken('owner', `${body}.${signature}.extra`, SECRET)).toBeNull()
		expect(await readToken('owner', token, `${SECRET}-other`)).toBeNull()
	})
})
