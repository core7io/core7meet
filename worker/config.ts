/**
 * Deployment configuration, brand settings, and feature flags read from Worker `Env`.
 * Centralizes required settings, optional capabilities (Access, recordings,
 * bootstrap, API token, signed handoff), and secret comparison.
 */

const PREFIX_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/i
const ACCESS_DOMAIN_PATTERN = /^[a-z0-9][a-z0-9-]*\.cloudflareaccess\.com$/i
const ED25519_PUBKEY_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/
const HEX_COLOR_PATTERN = /^#?[0-9a-f]{6}$/i

export type BrandConfig = {
	name: string
	logo: string | null
	accent: string
	ink: string | null
	heading: 'sans' | 'serif'
	parentName: string | null
	parentUrl: string | null
}

export type PublicConfig = {
	brand: BrandConfig
	features: {
		recordings: boolean
		emailSignIn: boolean
		handoff: boolean
	}
}

/** Configured owner email addresses, normalized to lowercase and deduplicated. */
export function ownerEmails(env: Pick<Env, 'OWNER_EMAIL'>): string[] {
	if (!env.OWNER_EMAIL) return []
	const list = env.OWNER_EMAIL.split(',')
		.map((item) => item.trim().toLowerCase())
		.filter((item) => item.length > 0 && item.includes('@'))
	return [...new Set(list)]
}

/** Case-insensitive match against configured owner emails. */
export function isOwnerEmail(email: string, env: Pick<Env, 'OWNER_EMAIL'>): boolean {
	return canonicalOwnerEmail(email, env) !== null
}

/** Normalized configured owner email matching `email`, or null. */
export function canonicalOwnerEmail(email: string, env: Pick<Env, 'OWNER_EMAIL'>): string | null {
	const target = email.trim().toLowerCase()
	if (!target) return null
	return ownerEmails(env).find((owner) => owner === target) ?? null
}

/** Whether Cloudflare Access emailed-code fallback sign-in is configured. */
export function hasAccess(env: Pick<Env, 'ACCESS_TEAM_DOMAIN' | 'ACCESS_AUD'>): boolean {
	return Boolean(
		env.ACCESS_TEAM_DOMAIN &&
			ACCESS_DOMAIN_PATTERN.test(env.ACCESS_TEAM_DOMAIN.trim()) &&
			env.ACCESS_AUD?.trim(),
	)
}

/** Whether RealtimeKit recording uploads to R2 are configured. */
export function hasRecordings(
	env: Pick<Env, 'R2_ACCESS_KEY_ID' | 'R2_SECRET_ACCESS_KEY' | 'RECORDINGS_BUCKET'>,
): boolean {
	return Boolean(
		env.R2_ACCESS_KEY_ID?.trim() && env.R2_SECRET_ACCESS_KEY?.trim() && recordingsBucket(env),
	)
}

/** Whether first-run non-Access owner bootstrap is configured. */
export function hasBootstrap(env: Pick<Env, 'OWNER_BOOTSTRAP_SECRET'>): boolean {
	return Boolean(env.OWNER_BOOTSTRAP_SECRET && env.OWNER_BOOTSTRAP_SECRET.length >= 24)
}

/** Whether server-to-server Bearer API authentication is configured. */
export function hasApiToken(env: Pick<Env, 'API_TOKEN'>): boolean {
	return Boolean(env.API_TOKEN && env.API_TOKEN.length >= 24)
}

/** Whether Ed25519 signed host handoff is configured. */
export function hasHandoff(env: Pick<Env, 'HANDOFF_PUBLIC_KEY'>): boolean {
	return Boolean(env.HANDOFF_PUBLIC_KEY && ED25519_PUBKEY_PATTERN.test(env.HANDOFF_PUBLIC_KEY))
}

/** Host and guest RealtimeKit preset names for this deployment. */
export function presetsOf(env: Pick<Env, 'RTK_HOST_PRESET' | 'RTK_GUEST_PRESET'>) {
	return {
		host: env.RTK_HOST_PRESET?.trim() || 'meet_host',
		guest: env.RTK_GUEST_PRESET?.trim() || 'meet_guest',
	}
}

/** Filename prefix used for RealtimeKit recordings in R2. */
export function recordingPrefixOf(env: Pick<Env, 'RECORDING_PREFIX'>): string {
	const raw = env.RECORDING_PREFIX?.trim()
	return raw && PREFIX_PATTERN.test(raw) ? raw : 'meet'
}

/** Target R2 bucket name passed to RealtimeKit for recording uploads. */
export function recordingsBucket(env: Pick<Env, 'RECORDINGS_BUCKET'>): string {
	return env.RECORDINGS_BUCKET?.trim() || 'meet-recordings'
}

/** Brand configuration read from Worker `Env`, matching core7web's site look shape. */
export function brandOf(
	env: Pick<
		Env,
		| 'BRAND_NAME'
		| 'BRAND_LOGO_URL'
		| 'BRAND_ACCENT'
		| 'BRAND_INK'
		| 'BRAND_HEADING'
		| 'BRAND_PARENT_NAME'
		| 'BRAND_PARENT_URL'
	>,
): BrandConfig {
	return {
		name: cleanBrandText(env.BRAND_NAME, 80) || 'Core7 Meet',
		logo: safeAssetUrl(env.BRAND_LOGO_URL),
		accent: normalizeHexColor(env.BRAND_ACCENT) ?? '#0a7cfe',
		ink: normalizeHexColor(env.BRAND_INK),
		heading: env.BRAND_HEADING?.trim().toLowerCase() === 'serif' ? 'serif' : 'sans',
		parentName: cleanBrandText(env.BRAND_PARENT_NAME, 80) || null,
		parentUrl: safeHttpUrl(env.BRAND_PARENT_URL),
	}
}

/** Public configuration sent to the SPA and embedded in HTML responses. */
export function publicConfig(env: Env): PublicConfig {
	return {
		brand: brandOf(env),
		features: {
			recordings: hasRecordings(env),
			emailSignIn: hasAccess(env),
			handoff: hasHandoff(env),
		},
	}
}

/** Required environment variable names that are missing or invalid. */
export function readinessIssues(env: Env): string[] {
	const missing: string[] = []
	if (ownerEmails(env).length === 0) missing.push('OWNER_EMAIL')
	if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) missing.push('SESSION_SECRET')
	if (!env.REALTIMEKIT_API_TOKEN?.trim()) missing.push('REALTIMEKIT_API_TOKEN')
	if (!env.REALTIMEKIT_APP_ID?.trim()) missing.push('REALTIMEKIT_APP_ID')
	if (!env.CLOUDFLARE_ACCOUNT_ID?.trim()) missing.push('CLOUDFLARE_ACCOUNT_ID')
	return missing
}

/** Whether all required Worker bindings and secrets are present. */
export function isReady(env: Env): boolean {
	return readinessIssues(env).length === 0
}

const encoder = new TextEncoder()

/** Constant-time string equality check for codes, tokens, and secrets. */
export function sameSecret(given: string, expected: string): boolean {
	const a = encoder.encode(given)
	const b = encoder.encode(expected)
	return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b)
}

function cleanBrandText(value: string | undefined, max: number) {
	return value ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

function normalizeHexColor(value: string | undefined) {
	const raw = value?.trim()
	if (!raw || !HEX_COLOR_PATTERN.test(raw)) return null
	return `#${raw.replace(/^#/, '').toLowerCase()}`
}

function safeAssetUrl(value: string | undefined): string | null {
	const raw = value?.trim()
	if (!raw || raw.length > 2000) return null
	if (raw.startsWith('/') && !raw.startsWith('//') && !/[\r\n"'<>]/.test(raw)) return raw
	try {
		const url = new URL(raw)
		if (
			url.protocol === 'https:' ||
			(url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1'))
		) {
			return url.toString()
		}
		return null
	} catch {
		return null
	}
}

function safeHttpUrl(value: string | undefined): string | null {
	const raw = value?.trim()
	if (!raw || raw.length > 2000) return null
	try {
		const url = new URL(raw)
		return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
	} catch {
		return null
	}
}
