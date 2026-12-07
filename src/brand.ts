import { useEffect, useState } from 'react'

export type BrandConfig = {
	name: string
	logo: string | null
	accent: string
	ink: string | null
	heading: 'sans' | 'serif'
	parentName: string | null
	parentUrl: string | null
}

export type AppConfig = {
	brand: BrandConfig
	features: {
		recordings: boolean
		emailSignIn: boolean
		handoff: boolean
	}
}

export const DEFAULT_CONFIG: AppConfig = {
	brand: {
		name: 'Core7 Meet',
		logo: null,
		accent: '#3b82f6',
		ink: null,
		heading: 'sans',
		parentName: null,
		parentUrl: null,
	},
	features: {
		recordings: true,
		emailSignIn: false,
		handoff: false,
	},
}

/** Core7 Meet's accent, Signal Cobalt, with hand-tuned stops. */
const CORE7_SCALE = {
	300: '#93c5fd',
	400: '#60a5fa',
	500: '#3b82f6',
	600: '#2563eb',
	700: '#1d4ed8',
} as const

declare global {
	interface Window {
		__MEET_CONFIG__?: AppConfig
	}
}

function mixHex(hex: string, target: string, ratio: number) {
	const parse = (value: string) => [
		Number.parseInt(value.slice(1, 3), 16),
		Number.parseInt(value.slice(3, 5), 16),
		Number.parseInt(value.slice(5, 7), 16),
	]
	const a = parse(hex)
	const b = parse(target)
	const channel = (i: number) =>
		Math.round((a[i] as number) * (1 - ratio) + (b[i] as number) * ratio)
			.toString(16)
			.padStart(2, '0')
	return `#${channel(0)}${channel(1)}${channel(2)}`
}

/** Standard Tailwind brand stops (`300` lightest .. `700` darkest). */
export function brandScale(accent: string) {
	const hex = /^#[0-9a-f]{6}$/i.test(accent) ? accent.toLowerCase() : CORE7_SCALE[500]
	if (hex === CORE7_SCALE[500]) return { ...CORE7_SCALE }
	return {
		300: mixHex(hex, '#ffffff', 0.54),
		400: mixHex(hex, '#ffffff', 0.32),
		500: hex,
		600: mixHex(hex, '#000000', 0.18),
		700: mixHex(hex, '#000000', 0.34),
	}
}

/** RealtimeKit design-system brand stops (`300` darkest .. `700` lightest). */
export function brandPalette(accent: string) {
	const scale = brandScale(accent)
	return {
		300: scale[700],
		400: scale[600],
		500: scale[500],
		600: scale[400],
		700: scale[300],
	}
}

export function applyAccent(accent: string) {
	if (typeof document === 'undefined') return
	const root = document.documentElement.style
	const scale = brandScale(accent)
	root.setProperty('--brand-300', scale[300])
	root.setProperty('--brand-400', scale[400])
	root.setProperty('--brand-500', scale[500])
	root.setProperty('--brand-600', scale[600])
	root.setProperty('--brand-700', scale[700])
}

export function applyBrand(brand: BrandConfig) {
	if (typeof document === 'undefined') return
	const root = document.documentElement.style
	applyAccent(brand.accent)
	if (brand.ink && /^#[0-9a-f]{6}$/i.test(brand.ink)) {
		root.setProperty('--ink-override', brand.ink)
	} else {
		root.removeProperty('--ink-override')
	}
	root.setProperty(
		'--font-heading',
		brand.heading === 'serif'
			? 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif'
			: 'var(--font-sans)',
	)
}

let currentConfig: AppConfig =
	(typeof window !== 'undefined' && window.__MEET_CONFIG__) || DEFAULT_CONFIG
let fetched = typeof window !== 'undefined' && Boolean(window.__MEET_CONFIG__)
let pendingFetch: Promise<void> | null = null
const listeners = new Set<(config: AppConfig) => void>()

export function getAppConfig(): AppConfig {
	return currentConfig
}

export function parentLabel(brand: BrandConfig): string | null {
	if (brand.parentName) return brand.parentName
	if (!brand.parentUrl) return null
	try {
		return new URL(brand.parentUrl).hostname
	} catch {
		return null
	}
}

/** Runtime brand and feature configuration, populated synchronously when HTML-injected. */
export function useAppConfig(): AppConfig {
	const [config, setConfig] = useState<AppConfig>(currentConfig)

	useEffect(() => {
		listeners.add(setConfig)
		if (!fetched && !pendingFetch) {
			pendingFetch = fetch('/api/config')
				.then((r) => (r.ok ? (r.json() as Promise<AppConfig>) : null))
				.then((next) => {
					fetched = true
					if (!next) return
					currentConfig = next
					window.__MEET_CONFIG__ = next
					applyBrand(next.brand)
					for (const listener of listeners) listener(next)
				})
				.catch(() => {})
		}
		return () => {
			listeners.delete(setConfig)
		}
	}, [])

	return config
}
