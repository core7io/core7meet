import { createRemoteJWKSet, jwtVerify } from 'jose'
import { hasAccess, isOwnerEmail } from './config'

type AccessEnv = Pick<Env, 'ACCESS_TEAM_DOMAIN' | 'ACCESS_AUD' | 'OWNER_EMAIL'>

let keyIssuer: string | undefined
let keys: ReturnType<typeof createRemoteJWKSet> | undefined

/**
 * The owner's email and the assertion's expiry and issue time, from the signed Cloudflare
 * Access assertion on a request to the Access-protected sign-in path, or null.
 */
export async function verifyAccessAssertion(
	token: string | null | undefined,
	env: AccessEnv,
): Promise<{ email: string; exp: number; iat: number } | null> {
	if (!token || !hasAccess(env)) return null
	try {
		const issuer = `https://${env.ACCESS_TEAM_DOMAIN?.trim()}`
		if (!keys || keyIssuer !== issuer) {
			keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`))
			keyIssuer = issuer
		}
		const { payload } = await jwtVerify(token, keys, {
			issuer,
			audience: env.ACCESS_AUD?.trim(),
			algorithms: ['RS256'],
			requiredClaims: ['exp', 'iat', 'sub', 'email'],
		})
		if (
			payload.type !== 'app' ||
			typeof payload.email !== 'string' ||
			!isOwnerEmail(payload.email, env)
		) {
			return null
		}
		return { email: payload.email, exp: payload.exp as number, iat: payload.iat as number }
	} catch {
		return null
	}
}
