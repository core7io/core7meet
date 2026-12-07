#!/usr/bin/env node
/**
 * Idempotently provision Cloudflare RealtimeKit (app + host/guest presets)
 * and R2 buckets for a deployment.
 *
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... pnpm setup
 *   pnpm setup --dry-run
 */
import { readFileSync } from 'node:fs'

const args = new Set(process.argv.slice(2))
if (args.has('--help') || args.has('-h')) {
	console.log(`Usage: pnpm setup [--dry-run]

Provisions the Cloudflare RealtimeKit app, host/guest presets, and R2 buckets.

Required environment variables:
  CLOUDFLARE_ACCOUNT_ID   Target Cloudflare account ID
  CLOUDFLARE_API_TOKEN    API token with Realtime Admin (falling back to REALTIMEKIT_API_TOKEN)

Optional environment variables:
  REALTIMEKIT_APP_ID      Existing RealtimeKit app ID (created/reused by RTK_APP_NAME if omitted)
  RTK_APP_NAME            RealtimeKit app name (default: core7meet)
  RTK_HOST_PRESET         Host preset name (default: meet_host)
  RTK_GUEST_PRESET        Guest preset name (default: meet_guest)
  RECORDINGS_BUCKET       Recordings R2 bucket name (default: meet-recordings)
  FILES_BUCKET            Room files R2 bucket name (default: meet-files)
  BRAND_ACCENT            6-digit hex color for preset brand tokens
  BRAND_LOGO_URL          Public https:// logo URL for RealtimeKit UI
`)
	process.exit(0)
}

const dryRun = args.has('--dry-run')
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
const apiToken = (process.env.CLOUDFLARE_API_TOKEN || process.env.REALTIMEKIT_API_TOKEN)?.trim()

if (!accountId || !apiToken) {
	console.error('Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN (or REALTIMEKIT_API_TOKEN).')
	process.exit(2)
}

const appName = process.env.RTK_APP_NAME?.trim() || 'core7meet'
const hostPresetName = process.env.RTK_HOST_PRESET?.trim() || 'meet_host'
const guestPresetName = process.env.RTK_GUEST_PRESET?.trim() || 'meet_guest'
const recordingsBucket = process.env.RECORDINGS_BUCKET?.trim() || 'meet-recordings'
const filesBucket = process.env.FILES_BUCKET?.trim() || 'meet-files'
const brandAccent = normalizeHex(process.env.BRAND_ACCENT)
const brandLogoUrl = process.env.BRAND_LOGO_URL?.trim()

const API = `https://api.cloudflare.com/client/v4/accounts/${accountId}`

function normalizeHex(value) {
	const raw = value?.trim()
	if (!raw || !/^#?[0-9a-f]{6}$/i.test(raw)) return null
	return `#${raw.replace(/^#/, '').toLowerCase()}`
}

function mixHex(hex, target, ratio) {
	const parse = (v) => [
		Number.parseInt(v.slice(1, 3), 16),
		Number.parseInt(v.slice(3, 5), 16),
		Number.parseInt(v.slice(5, 7), 16),
	]
	const a = parse(hex)
	const b = parse(target)
	return `#${[0, 1, 2]
		.map((i) =>
			Math.round(a[i] * (1 - ratio) + b[i] * ratio)
				.toString(16)
				.padStart(2, '0'),
		)
		.join('')}`
}

/** RealtimeKit design-system stops (300 darkest .. 700 lightest). */
function rtkBrandPalette(accent) {
	if (accent === '#3b82f6') {
		return { 300: '#1d4ed8', 400: '#2563eb', 500: '#3b82f6', 600: '#60a5fa', 700: '#93c5fd' }
	}
	return {
		300: mixHex(accent, '#000000', 0.34),
		400: mixHex(accent, '#000000', 0.18),
		500: accent,
		600: mixHex(accent, '#ffffff', 0.32),
		700: mixHex(accent, '#ffffff', 0.54),
	}
}

function loadPreset(file, name) {
	const preset = JSON.parse(
		readFileSync(new URL(`../realtimekit/${file}`, import.meta.url), 'utf8'),
	)
	preset.name = name
	if (brandAccent) {
		preset.ui ??= {}
		preset.ui.design_tokens ??= {}
		preset.ui.design_tokens.colors ??= {}
		preset.ui.design_tokens.colors.brand = rtkBrandPalette(brandAccent)
	}
	if (brandLogoUrl?.startsWith('https://')) {
		preset.ui ??= {}
		preset.ui.design_tokens ??= {}
		preset.ui.design_tokens.logo = brandLogoUrl
	}
	return preset
}

async function cf(method, path, body) {
	const response = await fetch(`${API}${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${apiToken}`,
			'Content-Type': 'application/json',
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	})
	const json = await response.json().catch(() => null)
	return { ok: response.ok, status: response.status, result: json }
}

async function ensureApp() {
	const givenId = process.env.REALTIMEKIT_APP_ID?.trim()
	if (givenId) {
		console.log(`Using RealtimeKit app ${givenId}`)
		return givenId
	}
	if (dryRun) {
		console.log(`[dry-run] Find or create RealtimeKit app "${appName}"`)
		return '<REALTIMEKIT_APP_ID>'
	}
	const listed = await cf('GET', '/realtime/kit/apps?per_page=100')
	if (!listed.ok || !listed.result?.success) {
		throw new Error(`Could not list RealtimeKit apps (${listed.status})`)
	}
	const existing = (listed.result.data ?? []).find((app) => app.name === appName)
	if (existing) {
		console.log(`Found existing RealtimeKit app "${appName}" (${existing.id})`)
		return existing.id
	}
	const created = await cf('POST', '/realtime/kit/apps', { name: appName })
	if (!created.ok || !created.result?.success || !created.result?.data?.id) {
		throw new Error(`Could not create RealtimeKit app "${appName}" (${created.status})`)
	}
	console.log(`Created RealtimeKit app "${appName}" (${created.result.data.id})`)
	return created.result.data.id
}

async function ensurePresets(appId) {
	const specs = [loadPreset('host.json', hostPresetName), loadPreset('guest.json', guestPresetName)]
	if (dryRun) {
		for (const spec of specs) {
			console.log(`[dry-run] Create or update RealtimeKit preset "${spec.name}" on app ${appId}`)
		}
		return
	}
	const listed = await cf('GET', `/realtime/kit/${appId}/presets?per_page=100`)
	if (!listed.ok || !listed.result?.success) {
		throw new Error(`Could not list RealtimeKit presets (${listed.status})`)
	}
	const existing = new Map((listed.result.data ?? []).map((p) => [p.name, p.id]))
	for (const spec of specs) {
		const presetId = existing.get(spec.name)
		if (presetId) {
			const updated = await cf('PUT', `/realtime/kit/${appId}/presets/${presetId}`, spec)
			if (!updated.ok || !updated.result?.success) {
				throw new Error(`Could not update preset "${spec.name}" (${updated.status})`)
			}
			console.log(`Updated preset "${spec.name}" (${presetId})`)
		} else {
			const created = await cf('POST', `/realtime/kit/${appId}/presets`, spec)
			if (!created.ok || !created.result?.success) {
				throw new Error(`Could not create preset "${spec.name}" (${created.status})`)
			}
			console.log(`Created preset "${spec.name}" (${created.result.data?.id ?? 'ok'})`)
		}
	}
}

async function ensureBuckets() {
	const fallback = []
	for (const name of [recordingsBucket, filesBucket]) {
		if (dryRun) {
			console.log(`[dry-run] Check or create R2 bucket "${name}"`)
			continue
		}
		const check = await cf('GET', `/r2/buckets/${encodeURIComponent(name)}`)
		if (check.ok && check.result?.success) {
			console.log(`R2 bucket "${name}" already exists`)
			continue
		}
		if (check.status === 404) {
			const created = await cf('POST', '/r2/buckets', { name })
			if (created.ok && created.result?.success) {
				console.log(`Created R2 bucket "${name}"`)
				continue
			}
		}
		fallback.push(name)
	}
	return fallback
}

const appId = await ensureApp()
await ensurePresets(appId)
const manualBuckets = await ensureBuckets()

if (brandLogoUrl && !brandLogoUrl.startsWith('https://')) {
	console.log(
		`\nNote: BRAND_LOGO_URL ("${brandLogoUrl}") is not https://, so RealtimeKit preset logo was skipped.`,
	)
}

if (manualBuckets.length > 0) {
	console.log('\nCreate the remaining R2 bucket(s) with Wrangler (API token lacked R2 scope):')
	for (const name of manualBuckets) {
		console.log(`  pnpm wrangler r2 bucket create ${name}`)
	}
}

console.log(`
Next steps:
1. Set these vars in your deployment wrangler.jsonc (or .dev.vars):
   "CLOUDFLARE_ACCOUNT_ID": "${accountId}",
   "REALTIMEKIT_APP_ID": "${appId}",
   "OWNER_EMAIL": "<your-email@example.com>",
   "RTK_HOST_PRESET": "${hostPresetName}",
   "RTK_GUEST_PRESET": "${guestPresetName}",
   "RECORDINGS_BUCKET": "${recordingsBucket}"

2. Upload required secrets via stdin (never command arguments):
   pnpm wrangler secret put REALTIMEKIT_API_TOKEN < /path/to/realtimekit-token
   pnpm wrangler secret put SESSION_SECRET < /path/to/session-secret

3. Optional secrets:
   - OWNER_BOOTSTRAP_SECRET (first-run owner setup without Cloudflare Access)
   - R2_ACCESS_KEY_ID & R2_SECRET_ACCESS_KEY (for RealtimeKit recordings)
   - API_TOKEN (for server-to-server integration)
`)
