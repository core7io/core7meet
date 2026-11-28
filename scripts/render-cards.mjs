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
	? `<img src="data:${mimeFor(logoPath)};base64,${readFileSync(logoPath).toString('base64')}" style="width:180px;height:180px;border-radius:40px;object-fit:cover">`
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

await page.setContent(`<body style="margin:0;height:630px;display:grid;place-content:center;justify-items:center;gap:28px;background:#f4f4f5;font-family:system-ui,sans-serif">
	${iconMarkup}
	<div style="font-size:64px;font-weight:700;color:#18181b;letter-spacing:-1px">${escapeHtml(brandName)}</div>
</body>`)
await page.screenshot({ path: new URL('default.png', cards).pathname })
console.log('cards/default.png')
await browser.close()
