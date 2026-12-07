#!/usr/bin/env node
/**
 * Render the link-preview cards in public/cards/: 1200×630 pictures chat apps
 * show for a room link. Built-in theme cards come from worker/themes/*.svg
 * (with <title> and <text> stripped); default.png is for plain rooms and custom
 * backgrounds. Rerun after changing a background in worker/themes/ or the brand.
 *
 *   node scripts/render-cards.mjs
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { chromium } from 'playwright-core'

const themes = new URL('../worker/themes/', import.meta.url)
const cards = new URL('../public/cards/', import.meta.url)
const fontFiles = new URL('../node_modules/@fontsource/chakra-petch/files/', import.meta.url)
const brandName = (process.env.BRAND_NAME || 'Core7 Meet').trim()
const isDefaultCore7 = brandName === 'Core7 Meet' && !process.env.BRAND_LOGO
const logoPath = process.env.BRAND_LOGO
	? new URL(process.env.BRAND_LOGO, `file://${process.cwd()}/`).pathname
	: new URL('../public/core7-icon.png', import.meta.url).pathname

const mimeFor = (file) =>
	({ '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' })[
		extname(file).toLowerCase()
	] || 'image/png'

const escapeHtml = (text) =>
	text.replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	)

const iconMarkup = existsSync(logoPath)
	? `<img src="data:${mimeFor(logoPath)};base64,${readFileSync(logoPath).toString('base64')}" style="width:140px;height:140px;border-radius:32px;object-fit:cover;box-shadow:0 20px 50px rgba(0,0,0,0.45)">`
	: ''

const executablePath =
	process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
const browser = await chromium.launch({ executablePath })
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })

for (const file of readdirSync(themes).filter((name) => name.endsWith('.svg'))) {
	const svg = readFileSync(new URL(file, themes), 'utf8')
		.replace(/<title>[\s\S]*?<\/title>/g, '')
		.replace(/<text\b[\s\S]*?<\/text>/g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
	if (/<text\b/.test(svg)) throw new Error(`${file}: text remains`)
	await page.setContent(
		`<body style="margin:0"><img style="width:1200px;height:630px;object-fit:cover;display:block" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body>`,
	)
	await page.screenshot({ path: new URL(file.replace(/\.svg$/, '.png'), cards).pathname })
	console.log(`cards/${file.replace(/\.svg$/, '.png')}`)
}

const constellationBg = readFileSync(new URL('constellation.svg', themes), 'utf8')
	.replace(/<title>[\s\S]*?<\/title>/g, '')
	.replace(/<text\b[\s\S]*?<\/text>/g, '')

if (isDefaultCore7) {
	const w400 = readFileSync(new URL('chakra-petch-latin-400-normal.woff2', fontFiles)).toString(
		'base64',
	)
	const w600 = readFileSync(new URL('chakra-petch-latin-600-normal.woff2', fontFiles)).toString(
		'base64',
	)
	const core7IconSvg = readFileSync(new URL('../public/core7-icon.svg', import.meta.url), 'utf8')
	const core7Badge = `<img src="data:image/svg+xml;base64,${Buffer.from(core7IconSvg).toString('base64')}" style="width:140px;height:140px;border-radius:32px;display:block;box-shadow:0 24px 56px rgba(0,0,0,0.52)">`

	await page.setContent(`
<style>
	@font-face {
		font-family: 'Chakra Petch';
		font-weight: 400;
		font-style: normal;
		src: url(data:font/woff2;base64,${w400}) format('woff2');
	}
	@font-face {
		font-family: 'Chakra Petch';
		font-weight: 600;
		font-style: normal;
		src: url(data:font/woff2;base64,${w600}) format('woff2');
	}
</style>
<body style="margin:0;width:1200px;height:630px;position:relative;overflow:hidden;display:grid;place-content:center;justify-items:center;background:#070d1f;font-family:'Chakra Petch',system-ui,sans-serif">
	<img src="data:image/svg+xml;base64,${Buffer.from(constellationBg).toString('base64')}" style="position:absolute;inset:0;width:1200px;height:630px;object-fit:cover;opacity:0.65">
	<div style="position:absolute;inset:0;background:radial-gradient(ellipse 70% 72% at center,rgba(7,13,31,0.78),rgba(7,13,31,0.34))"></div>
	<div style="position:relative;display:grid;place-items:center;gap:22px;text-align:center">
		${core7Badge}
		<div style="display:flex;flex-direction:column;align-items:center;gap:10px">
			<div style="display:inline-flex;align-items:baseline;gap:16px;font-size:74px;line-height:1;letter-spacing:0.01em;text-shadow:0 4px 28px rgba(0,0,0,0.6)">
				<span style="font-weight:600;color:#fafafa">core7</span>
				<span style="font-weight:400;color:rgba(250,250,250,0.62)">meet</span>
			</div>
			<div style="font-family:system-ui,-apple-system,sans-serif;font-size:24px;font-weight:400;color:#9ca8bf;letter-spacing:0.01em">Own your core.</div>
		</div>
	</div>
</body>`)
	await page.evaluate(() => document.fonts.ready)
} else {
	await page.setContent(`
<body style="margin:0;width:1200px;height:630px;position:relative;overflow:hidden;display:grid;place-content:center;justify-items:center;gap:26px;background:#070d1f;font-family:system-ui,-apple-system,sans-serif">
	<img src="data:image/svg+xml;base64,${Buffer.from(constellationBg).toString('base64')}" style="position:absolute;inset:0;width:1200px;height:630px;object-fit:cover;opacity:0.65">
	<div style="position:absolute;inset:0;background:radial-gradient(ellipse 68% 70% at center,rgba(7,13,31,0.72),rgba(7,13,31,0.28))"></div>
	<div style="position:relative;display:grid;place-items:center;gap:24px;text-align:center">
		${iconMarkup}
		<div style="font-size:66px;font-weight:800;color:#e6eefc;letter-spacing:-0.025em;text-shadow:0 4px 24px rgba(0,0,0,0.6)">${escapeHtml(brandName)}</div>
	</div>
</body>`)
}

await page.screenshot({ path: new URL('default.png', cards).pathname })
console.log('cards/default.png')
await browser.close()
