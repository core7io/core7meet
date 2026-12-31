#!/usr/bin/env node
/**
 * A real two-person call through the app: two headless Chromium browsers with
 * fake cameras and microphones open the same team link, join the call from
 * the room page,
 * and check that each receives the other's audio and video. One then shares a
 * screen and the other checks it receives it.
 *
 *   pnpm smoke <team-link> [owner-session-file]
 *
 * With a file holding an owner session (the `__owner` cookie's value), the
 * first browser is the owner: it adds a one-page PDF to the room mid-call,
 * presents it, checks the second browser draws it, then stops and removes it.
 *
 * Uses CHROMIUM_PATH when set, then an installed Chromium or Google Chrome,
 * then Playwright's.
 * Exits non-zero, with what failed, if any check fails.
 */
import { existsSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const [invite, ownerFile] = process.argv.slice(2)
if (!invite) {
	console.error('Usage: pnpm smoke <team-link> [owner-session-file]')
	process.exit(2)
}
const ownerSession = ownerFile ? readFileSync(ownerFile, 'utf8').trim() : null

const executablePath =
	process.env.CHROMIUM_PATH ||
	['/usr/bin/chromium', '/usr/bin/google-chrome-stable'].find((path) => existsSync(path))
const browser = await chromium.launch({
	executablePath,
	args: [
		'--use-fake-ui-for-media-stream',
		'--use-fake-device-for-media-stream',
		'--auto-select-desktop-capture-source=Entire screen',
		'--autoplay-policy=no-user-gesture-required',
	],
})

// Collect every peer connection the page makes, to read its stats later.
const trackConnections = () => {
	window.__connections = []
	window.RTCPeerConnection = class extends window.RTCPeerConnection {
		constructor(...args) {
			super(...args)
			window.__connections.push(this)
		}
	}
}

async function join(name, owner = false) {
	const context = await browser.newContext({ permissions: ['camera', 'microphone'] })
	if (owner) {
		await context.addCookies([
			{ name: '__owner', value: ownerSession, url: new URL(invite).origin },
		])
	}
	await context.addInitScript(trackConnections)
	const page = await context.newPage()
	page.on('pageerror', (error) => console.error(`[${name}] page error:`, error.message))
	await page.goto(invite)
	await page.getByRole('link', { name: 'Join call' }).click()
	await page.waitForURL(/\/m\/[0-9a-f-]+$/)
	const nameField = page.locator('rtk-setup-screen input').first()
	await nameField.waitFor({ timeout: 30_000 })
	await nameField.fill(name)
	await page.getByRole('button', { name: /^join/i }).click()
	await page.locator('rtk-controlbar, rtk-grid').first().waitFor({ timeout: 30_000 })
	return page
}

/** Bytes received so far, by kind, across the page's connections. */
function received(page) {
	return page.evaluate(async () => {
		const totals = { audio: 0, video: 0, framesDecoded: 0, videoStreams: 0 }
		for (const connection of window.__connections) {
			const stats = await connection.getStats()
			for (const report of stats.values()) {
				if (report.type !== 'inbound-rtp') continue
				totals[report.kind] += report.bytesReceived ?? 0
				totals.framesDecoded += report.framesDecoded ?? 0
				if (report.kind === 'video' && report.framesDecoded > 0) totals.videoStreams += 1
			}
		}
		return totals
	})
}

/** Whether media keeps arriving: compares two samples a few seconds apart. */
async function flowing(page) {
	const before = await received(page)
	await page.waitForTimeout(4000)
	const after = await received(page)
	return {
		audio: after.audio > before.audio,
		video: after.video > before.video && after.framesDecoded > before.framesDecoded,
		after,
	}
}

/** A one-page PDF with a line of text, made here so the check needs no files. */
function onePagePdf() {
	const text = 'BT /F1 48 Tf 72 400 Td (core7meet smoke) Tj ET'
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 600] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
	]
	let pdf = '%PDF-1.4\n'
	const offsets = objects.map((body, i) => {
		const at = pdf.length
		pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
		return at
	})
	const xref = pdf.length
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
	for (const at of offsets) pdf += `${String(at).padStart(10, '0')} 00000 n \n`
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
	return pdf
}

/**
 * The owner adds a PDF to the room during the call and presents it; the guest,
 * who joined before it existed, must draw it. Then it's put away.
 */
async function present(owner, guest) {
	const meetingId = new URL(owner.url()).pathname.split('/').pop()
	const fileId = await owner.evaluate(
		async ({ meetingId, pdf }) => {
			const response = await fetch(
				`/api/meetings/${meetingId}/files?name=smoke.pdf&title=${encodeURIComponent('Smoke slides')}`,
				{ method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: pdf },
			)
			return response.ok ? (await response.json()).id : null
		},
		{ meetingId, pdf: onePagePdf() },
	)
	check(!!fileId, 'the owner adds a PDF to the room mid-call')
	if (!fileId) return
	try {
		await owner.getByRole('button', { name: 'Present', exact: true }).click()
		await owner.getByRole('button', { name: /Smoke slides/ }).click()
		// Drawn means the page's black text is on the canvas, not just that it exists.
		const slide = guest.getByRole('img', { name: 'Page 1' })
		await slide.waitFor({ timeout: 20_000 }).catch(() => {})
		let drawn = false
		for (let tries = 0; tries < 20 && !drawn; tries++) {
			drawn = await slide
				.evaluate((canvas) => {
					const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
					for (let i = 0; i < data.length; i += 4) {
						if (data[i + 3] > 0 && data[i] < 64 && data[i + 1] < 64 && data[i + 2] < 64) return true
					}
					return false
				})
				.catch(() => false)
			if (!drawn) await guest.waitForTimeout(500)
		}
		check(drawn, 'B draws the PDF A presents, added after B joined')
		await guest.screenshot({ path: process.env.SMOKE_PRESENT_SCREENSHOT || 'smoke-present.png' })
		await owner.getByRole('button', { name: 'Stop presenting' }).click()
	} finally {
		await owner.evaluate(
			({ meetingId, fileId }) =>
				fetch(`/api/meetings/${meetingId}/resources/${fileId}`, { method: 'DELETE' }),
			{ meetingId, fileId },
		)
	}
}

const failures = []
const check = (ok, message) => {
	console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`)
	if (!ok) failures.push(message)
}

try {
	const first = await join('Smoke A', !!ownerSession)
	const second = await join('Smoke B')
	await first.waitForTimeout(6000)

	for (const [name, page] of [
		['A', first],
		['B', second],
	]) {
		const result = await flowing(page)
		check(result.audio, `${name} receives audio`)
		check(result.video, `${name} receives video`)
	}

	const share = first.locator('rtk-screen-share-toggle').first()
	if (await share.count()) {
		const before = await received(second)
		await share.click()
		await first.waitForTimeout(8000)
		const after = await received(second)
		const tiles = await second.locator('rtk-screenshare-view').count()
		// The share is a second video stream from A, on top of A's camera.
		check(
			tiles > 0 && after.videoStreams > before.videoStreams,
			`B receives A’s screen share (${before.videoStreams} → ${after.videoStreams} video streams)`,
		)
		await second.screenshot({ path: process.env.SMOKE_SCREENSHOT || 'smoke-call.png' })
	} else {
		check(false, 'A has a screen share button')
	}

	if (ownerSession) await present(first, second)
} catch (error) {
	check(false, `the call ran (${error.message})`)
} finally {
	await browser.close()
}

if (failures.length) {
	console.error(`\n${failures.length} check(s) failed.`)
	process.exit(1)
}
console.log('\nAll call checks passed.')
