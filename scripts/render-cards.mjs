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
const brandName = (process.env.BRAND_NAME || 'Core7 Meet').trim()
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

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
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

await page.setContent(`
<body style="margin:0;width:1200px;height:630px;position:relative;overflow:hidden;display:grid;place-content:center;justify-items:center;gap:26px;background:#070d1f;font-family:system-ui,-apple-system,sans-serif">
	<img src="data:image/svg+xml;base64,${Buffer.from(constellationBg).toString('base64')}" style="position:absolute;inset:0;width:1200px;height:630px;object-fit:cover;opacity:0.65">
	<div style="position:absolute;inset:0;background:radial-gradient(ellipse 68% 70% at center,rgba(7,13,31,0.72),rgba(7,13,31,0.28))"></div>
	<div style="position:relative;display:grid;place-items:center;gap:24px;text-align:center">
		${iconMarkup}
		<div style="font-size:66px;font-weight:800;color:#e6eefc;letter-spacing:-0.025em;text-shadow:0 4px 24px rgba(0,0,0,0.6)">${escapeHtml(brandName)}</div>
	</div>
</body>`)
await page.screenshot({ path: new URL('default.png', cards).pathname })
console.log('cards/default.png')
await browser.close()
