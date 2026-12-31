#!/usr/bin/env node
/**
 * Generate the Core7 Meet vector and raster app icons / favicons in public/
 * from the canonical Octa-7 Vault SVG geometry:
 *
 *   node scripts/render-icons.mjs
 *   node scripts/render-icons.mjs --brand-kit /path/to/output-dir
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const OCTA_POINTS =
	'52.5,40.5 40.5,52.5 23.5,52.5 11.5,40.5 11.5,23.5 23.5,11.5 40.5,11.5 52.5,23.5'
const publicDir = new URL('../public/', import.meta.url).pathname
const fontFilesDir = new URL('../node_modules/@fontsource/chakra-petch/files/', import.meta.url)
	.pathname

function parseBrandKitDir(argv) {
	const flagIndex = argv.indexOf('--brand-kit')
	if (flagIndex === -1) return null
	const dir = argv[flagIndex + 1]?.trim()
	if (!dir) throw new Error('Missing directory path after --brand-kit')
	return dir
}

function badgeSvg({
	title = 'Core7 Meet',
	strokeWidth,
	coreRadius,
	coreFill = '#3b82f6',
	wallStroke = '#fafafa',
	scale = 0.78,
	fullBleed = false,
}) {
	const background = fullBleed
		? '<rect width="64" height="64" fill="#09090b"/>'
		: '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#18181b"/><stop offset="100%" stop-color="#09090b"/></linearGradient></defs><rect x="0.5" y="0.5" width="63" height="63" rx="14.5" fill="url(#bg)" stroke="#27272a" stroke-width="1"/>'

	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <title>${title}</title>
  ${background}
  <g transform="translate(32 32) scale(${scale}) translate(-32 -32)">
    <polyline points="${OCTA_POINTS}" stroke="${wallStroke}" stroke-width="${strokeWidth}" stroke-linejoin="miter" stroke-miterlimit="4" stroke-linecap="butt"/>
    <circle cx="32" cy="32" r="${coreRadius}" fill="${coreFill}"/>
  </g>
</svg>
`
}

function markSvg({ wallStroke, coreFill, strokeWidth = 6.3, coreRadius = 8.5 }) {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <title>Core7</title>
  <polyline points="${OCTA_POINTS}" stroke="${wallStroke}" stroke-width="${strokeWidth}" stroke-linejoin="miter" stroke-miterlimit="4" stroke-linecap="butt"/>
  <circle cx="32" cy="32" r="${coreRadius}" fill="${coreFill}"/>
</svg>
`
}

function lockupSvg({ wallStroke, textColor, coreFill, mutedColor }) {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 64" fill="none">
  <title>Core7 — Own your core</title>
  <g transform="translate(8 8) scale(0.75)">
    <polyline points="${OCTA_POINTS}" stroke="${wallStroke}" stroke-width="6.4" stroke-linejoin="miter" stroke-miterlimit="4" stroke-linecap="butt"/>
    <circle cx="32" cy="32" r="8.6" fill="${coreFill}"/>
  </g>
  <text x="68" y="42" fill="${textColor}" font-family="'Chakra Petch', system-ui, sans-serif" font-size="34" font-weight="600" letter-spacing="0.3">core7</text>
  <circle cx="170" cy="32" r="1.5" fill="${mutedColor}" opacity="0.45"/>
  <text x="182" y="37" fill="${mutedColor}" font-family="'Chakra Petch', system-ui, sans-serif" font-size="13" font-weight="400" letter-spacing="0.2">core7.io</text>
</svg>
`
}

function buildIco(entries) {
	const header = Buffer.alloc(6)
	header.writeUInt16LE(0, 0)
	header.writeUInt16LE(1, 2)
	header.writeUInt16LE(entries.length, 4)

	const directory = Buffer.alloc(entries.length * 16)
	let offset = header.length + directory.length
	for (const [index, { size, png }] of entries.entries()) {
		const base = index * 16
		directory.writeUInt8(size >= 256 ? 0 : size, base)
		directory.writeUInt8(size >= 256 ? 0 : size, base + 1)
		directory.writeUInt8(0, base + 2)
		directory.writeUInt8(0, base + 3)
		directory.writeUInt16LE(1, base + 4)
		directory.writeUInt16LE(32, base + 6)
		directory.writeUInt32LE(png.length, base + 8)
		directory.writeUInt32LE(offset, base + 12)
		offset += png.length
	}
	return Buffer.concat([header, directory, ...entries.map((entry) => entry.png)])
}

async function renderSvgToPng(page, svg, size) {
	await page.setViewportSize({ width: size, height: size })
	await page.setContent(
		`<body style="margin:0;width:${size}px;height:${size}px;overflow:hidden;background:transparent"><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" style="width:${size}px;height:${size}px;display:block"/></body>`,
	)
	return page.screenshot({ omitBackground: true })
}

const faviconSvg = badgeSvg({ strokeWidth: 7.0, coreRadius: 9.0, scale: 0.82 })
const iconSvg = badgeSvg({ strokeWidth: 6.4, coreRadius: 8.6, scale: 0.78 })
const appleIconSvg = badgeSvg({
	strokeWidth: 6.4,
	coreRadius: 8.6,
	scale: 0.74,
	fullBleed: true,
})
const icon32Svg = badgeSvg({ strokeWidth: 7.4, coreRadius: 9.4, scale: 0.84 })
const icon16Svg = badgeSvg({ strokeWidth: 8.2, coreRadius: 9.8, scale: 0.85 })

writeFileSync(join(publicDir, 'favicon.svg'), faviconSvg)
writeFileSync(join(publicDir, 'core7-icon.svg'), iconSvg)

const executablePath =
	process.env.CHROMIUM_PATH ||
	['/usr/bin/chromium', '/usr/bin/google-chrome-stable'].find((path) => existsSync(path))
const browser = await chromium.launch({ executablePath })

try {
	const page = await browser.newPage({ viewport: { width: 512, height: 512 } })

	const png512 = await renderSvgToPng(page, iconSvg, 512)
	const png192 = await renderSvgToPng(page, iconSvg, 192)
	const png180 = await renderSvgToPng(page, appleIconSvg, 180)
	const png32 = await renderSvgToPng(page, icon32Svg, 32)
	const png16 = await renderSvgToPng(page, icon16Svg, 16)

	writeFileSync(join(publicDir, 'core7-icon.png'), png512)
	writeFileSync(join(publicDir, 'android-chrome-512x512.png'), png512)
	writeFileSync(join(publicDir, 'android-chrome-192x192.png'), png192)
	writeFileSync(join(publicDir, 'apple-touch-icon.png'), png180)
	writeFileSync(join(publicDir, 'favicon-32x32.png'), png32)
	writeFileSync(join(publicDir, 'favicon-16x16.png'), png16)
	writeFileSync(
		join(publicDir, 'favicon.ico'),
		buildIco([
			{ size: 16, png: png16 },
			{ size: 32, png: png32 },
		]),
	)
	console.log('Generated Core7 Meet SVGs, PNGs, and multi-image favicon.ico in public/')

	const brandKitDir = parseBrandKitDir(process.argv.slice(2))
	if (brandKitDir) {
		mkdirSync(brandKitDir, { recursive: true })
		const orgAvatarSvg = badgeSvg({
			strokeWidth: 6.4,
			coreRadius: 8.6,
			coreFill: '#a1a1aa',
			wallStroke: '#fafafa',
			scale: 0.72,
			fullBleed: true,
		})
		const orgAvatarPng = await renderSvgToPng(page, orgAvatarSvg, 512)
		writeFileSync(join(brandKitDir, 'core7-org-avatar.png'), orgAvatarPng)
		writeFileSync(
			join(brandKitDir, 'core7-mark-dark.svg'),
			markSvg({ wallStroke: '#fafafa', coreFill: '#a1a1aa' }),
		)
		writeFileSync(
			join(brandKitDir, 'core7-mark-light.svg'),
			markSvg({ wallStroke: '#09090b', coreFill: '#52525b' }),
		)
		writeFileSync(
			join(brandKitDir, 'core7-lockup-dark.svg'),
			lockupSvg({
				wallStroke: '#fafafa',
				textColor: '#fafafa',
				coreFill: '#a1a1aa',
				mutedColor: '#a1a1aa',
			}),
		)
		writeFileSync(
			join(brandKitDir, 'core7-lockup-light.svg'),
			lockupSvg({
				wallStroke: '#09090b',
				textColor: '#09090b',
				coreFill: '#52525b',
				mutedColor: '#52525b',
			}),
		)

		// Also render crisp raster lockups using self-hosted Chakra Petch so any system can preview them.
		const w400 = readFileSync(join(fontFilesDir, 'chakra-petch-latin-400-normal.woff2')).toString(
			'base64',
		)
		const w600 = readFileSync(join(fontFilesDir, 'chakra-petch-latin-600-normal.woff2')).toString(
			'base64',
		)
		const lockupFontCss = `
			@font-face { font-family: 'Chakra Petch'; font-weight: 400; src: url(data:font/woff2;base64,${w400}) format('woff2'); }
			@font-face { font-family: 'Chakra Petch'; font-weight: 600; src: url(data:font/woff2;base64,${w600}) format('woff2'); }
		`
		for (const [name, bg, fg, core, muted] of [
			['core7-lockup-dark.png', '#09090b', '#fafafa', '#a1a1aa', '#a1a1aa'],
			['core7-lockup-light.png', '#fafafa', '#09090b', '#52525b', '#52525b'],
		]) {
			await page.setViewportSize({ width: 960, height: 320 })
			await page.setContent(`<style>${lockupFontCss}*{box-sizing:border-box;margin:0;padding:0}</style>
				<body style="width:960px;height:320px;background:${bg};color:${fg};display:flex;align-items:center;justify-content:center;gap:42px;font-family:'Chakra Petch',sans-serif">
					<svg width="112" height="112" viewBox="0 0 64 64" fill="none">
						<polyline points="${OCTA_POINTS}" stroke="${fg}" stroke-width="6.3" stroke-linejoin="miter" stroke-miterlimit="4" stroke-linecap="butt"/>
						<circle cx="32" cy="32" r="8.5" fill="${core}"/>
					</svg>
					<div style="display:flex;flex-direction:column;gap:8px">
						<div style="font-size:84px;font-weight:600;letter-spacing:0.01em;line-height:0.95">core7</div>
						<div style="font-size:24px;font-weight:400;color:${muted};letter-spacing:0.01em">Own your core · core7.io</div>
					</div>
				</body>`)
			await page.evaluate(() => document.fonts.ready)
			await page.screenshot({ path: join(brandKitDir, name) })
		}
		console.log(`Exported parent Core7 brand kit to ${brandKitDir}`)
	}
} finally {
	await browser.close()
}
