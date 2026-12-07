import { useEffect, useRef } from 'react'
import { brandScale } from './brand'

export type PointCloudVariant = 'hero' | 'constellation' | 'subtle'

type Point = {
	u: number
	v: number
	seed: number
	kind: 'lattice' | 'mote'
	highlight: boolean
	xJitter: number
	zJitter: number
}

type Ripple = { x: number; y: number; start: number }

/** Neutral greys for the cloud itself; the accent only where it's excited or highlighted. */
type Palette = {
	dark: boolean
	far: string
	near: string
	accent: string
	accentBright: string
	bloom: string
}

function hexToRgb(hex: string): [number, number, number] {
	const raw = hex.trim().replace(/^#/, '')
	if (/^[0-9a-f]{3}$/i.test(raw)) {
		const [a = '0', b = '0', c = '0'] = raw
		return [Number.parseInt(a + a, 16), Number.parseInt(b + b, 16), Number.parseInt(c + c, 16)]
	}
	if (/^[0-9a-f]{6}$/i.test(raw)) {
		return [
			Number.parseInt(raw.slice(0, 2), 16),
			Number.parseInt(raw.slice(2, 4), 16),
			Number.parseInt(raw.slice(4, 6), 16),
		]
	}
	return [59, 130, 246]
}

function rgba(rgb: [number, number, number], alpha: number) {
	return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`
}

function readPalette(variant: PointCloudVariant, accent?: string | null): Palette {
	const root = document.documentElement
	const styles = getComputedStyle(root)
	const cssAccent = accent && /^#[0-9a-f]{6}$/i.test(accent) ? accent : null
	const scale = cssAccent
		? brandScale(cssAccent)
		: {
				300: styles.getPropertyValue('--brand-300').trim() || '#93c5fd',
				400: styles.getPropertyValue('--brand-400').trim() || '#60a5fa',
				500: styles.getPropertyValue('--brand-500').trim() || '#3b82f6',
				600: styles.getPropertyValue('--brand-600').trim() || '#2563eb',
			}
	const dark = variant === 'constellation' || root.dataset.theme === 'dark'
	return dark
		? {
				dark,
				far: '#52525b',
				near: '#a1a1aa',
				accent: scale[400],
				accentBright: scale[300],
				bloom: scale[500],
			}
		: {
				dark,
				far: '#d4d4d8',
				near: '#71717a',
				accent: scale[500],
				accentBright: scale[600],
				bloom: scale[500],
			}
}

function buildPoints(cols: number, rows: number, motes: number): Point[] {
	const points: Point[] = []
	let n = 0
	for (let ix = 0; ix < cols; ix++) {
		const u = cols > 1 ? (ix / (cols - 1)) * 2 - 1 : 0
		for (let iz = 0; iz < rows; iz++) {
			const v = rows > 1 ? (iz / (rows - 1)) * 2 - 1 : 0
			n += 1
			// Deterministic low-discrepancy jitter so rows read as a natural cloud.
			const h1 = Math.sin(n * 12.9898) * 43758.5453
			const h2 = Math.sin(n * 78.233) * 43758.5453
			const jx = (h1 - Math.floor(h1) - 0.5) * 0.045
			const jz = (h2 - Math.floor(h2) - 0.5) * 0.055
			points.push({
				u,
				v,
				seed: n * 0.61803398875,
				kind: 'lattice',
				highlight: n % 17 === 0,
				xJitter: jx,
				zJitter: jz,
			})
		}
	}
	for (let m = 0; m < motes; m++) {
		const angle = m * 2.3999632297 // Golden angle
		const radius = Math.sqrt((m + 0.5) / Math.max(1, motes))
		points.push({
			u: Math.cos(angle) * radius * 1.15,
			v: Math.sin(angle) * radius * 1.15,
			seed: (m + 1) * 1.3247179572,
			kind: 'mote',
			highlight: m % 7 === 0,
			xJitter: 0,
			zJitter: 0,
		})
	}
	return points
}

/**
 * Interactive 3D harmonic point cloud with cursor reactivity, constellation
 * filaments, click ripple waves, light/dark adaptation, and reduced-motion support.
 */
export function PointCloud({
	variant = 'hero',
	accent = null,
	paused = false,
	className = '',
}: {
	variant?: PointCloudVariant
	accent?: string | null
	paused?: boolean
	className?: string
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null)

	useEffect(() => {
		const maybeCanvas = canvasRef.current
		if (!maybeCanvas) return
		const maybeCtx = maybeCanvas.getContext('2d')
		if (!maybeCtx) return

		const el = maybeCanvas
		const g = maybeCtx
		const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
		let palette = readPalette(variant, accent)
		let width = 0
		let height = 0
		let dpr = 1
		let points: Point[] = []
		let raf = 0

		// Pointer state in normalized canvas space; active fades smoothly when leaving.
		const pointer = { x: 0.66, y: 0.42, tx: 0.66, ty: 0.42, active: 0, targetActive: 0 }
		const ripples: Ripple[] = []

		function rebuildGeometry() {
			const rect = el.getBoundingClientRect()
			width = Math.max(1, Math.round(rect.width))
			height = Math.max(1, Math.round(rect.height))
			dpr = Math.min(window.devicePixelRatio || 1, 2)
			el.width = Math.round(width * dpr)
			el.height = Math.round(height * dpr)

			const area = width * height
			const density = variant === 'subtle' ? 0.65 : variant === 'constellation' ? 0.85 : 1
			const total = Math.max(180, Math.min(540, Math.round((area / 2800) * density)))
			const cols = Math.max(14, Math.round(Math.sqrt(total * 1.75)))
			const rows = Math.max(10, Math.round(total / cols))
			const motes = variant === 'subtle' ? 28 : 56
			points = buildPoints(cols, rows, motes)
		}

		type Projected = {
			sx: number
			sy: number
			depth: number
			excite: number
			radius: number
			alpha: number
			highlight: boolean
			kind: 'lattice' | 'mote'
		}
		const projected: Projected[] = []

		function drawFrame(now: number) {
			const t = now * 0.001
			pointer.x += (pointer.tx - pointer.x) * 0.08
			pointer.y += (pointer.ty - pointer.y) * 0.08
			pointer.active += (pointer.targetActive - pointer.active) * 0.06

			const rgbBright = hexToRgb(palette.accentBright)
			const rgbAccent = hexToRgb(palette.accent)
			const rgbMid = hexToRgb(palette.near)
			const rgbDeep = hexToRgb(palette.far)

			g.setTransform(dpr, 0, 0, dpr, 0, 0)
			g.clearRect(0, 0, width, height)

			// Subtle atmospheric bloom around focal region and cursor.
			const cursorX = pointer.x * width
			const cursorY = pointer.y * height
			if (variant === 'constellation') {
				const base = g.createRadialGradient(
					width * 0.56,
					height * 0.42,
					0,
					width * 0.56,
					height * 0.42,
					Math.max(width, height) * 0.72,
				)
				base.addColorStop(0, rgba(hexToRgb(palette.bloom), 0.16))
				base.addColorStop(0.55, rgba(hexToRgb(palette.bloom), 0.05))
				base.addColorStop(1, rgba(hexToRgb(palette.bloom), 0))
				g.fillStyle = base
				g.fillRect(0, 0, width, height)
			}

			if (pointer.active > 0.02 || variant === 'hero') {
				const haloRadius = Math.min(width, height) * (variant === 'subtle' ? 0.34 : 0.42)
				const gx = pointer.active > 0.05 ? cursorX : width * 0.68
				const gy = pointer.active > 0.05 ? cursorY : height * 0.42
				const strength =
					(palette.dark ? 0.13 : 0.08) *
					(variant === 'subtle' ? 0.5 : 1) *
					Math.max(0.45, pointer.active)
				const glow = g.createRadialGradient(gx, gy, 0, gx, gy, haloRadius)
				glow.addColorStop(0, rgba(rgbAccent, strength))
				glow.addColorStop(1, rgba(rgbAccent, 0))
				g.fillStyle = glow
				g.fillRect(0, 0, width, height)
			}

			while (ripples[0] && now - ripples[0].start > 1600) {
				ripples.shift()
			}

			const camTiltX = 0.48 + (pointer.y - 0.5) * pointer.active * 0.16
			const camYaw = -0.14 + (pointer.x - 0.5) * pointer.active * 0.22 + Math.sin(t * 0.14) * 0.06
			const sinX = Math.sin(camTiltX)
			const cosX = Math.cos(camTiltX)
			const sinY = Math.sin(camYaw)
			const cosY = Math.cos(camYaw)

			const focal = Math.min(width, height) * (variant === 'hero' ? 1.08 : 1.0)
			const yOffset = variant === 'hero' ? height * 0.55 : height * 0.52
			const xOffset = variant === 'hero' ? width * 0.54 : width * 0.5
			const influenceR = Math.min(width, height) * 0.28

			projected.length = 0

			for (const p of points) {
				let px3: number
				let py3: number
				let pz3: number

				if (p.kind === 'lattice') {
					px3 = (p.u + p.xJitter) * 1.55
					pz3 = (p.v + p.zJitter) * 1.2
					py3 =
						0.32 * Math.sin(p.u * 2.5 + t * 0.55 + p.v * 1.2) +
						0.17 * Math.cos(p.v * 3.3 - t * 0.42 + p.u * 1.4) +
						0.1 * Math.sin((p.u * p.u + p.v * p.v) * 3.1 - t * 0.68)
				} else {
					const drift = t * 0.12 + p.seed
					px3 = p.u * 1.7 + Math.sin(drift) * 0.08
					pz3 = p.v * 1.3 + Math.cos(drift * 0.8) * 0.08
					py3 = 0.45 * Math.cos(p.seed + t * 0.25) + 0.2
				}

				// Rotate yaw (Y axis), then pitch (X axis).
				const x1 = px3 * cosY - pz3 * sinY
				const z1 = px3 * sinY + pz3 * cosY
				const y2 = py3 * cosX - z1 * sinX
				const z2 = py3 * sinX + z1 * cosX + 2.65
				if (z2 <= 0.35) continue

				const scale = focal / z2
				let sx = xOffset + x1 * scale
				let sy = yOffset - y2 * scale

				// Screen-space cursor magnetic lift + gentle radial displacement.
				let excite = 0
				if (pointer.active > 0.01) {
					const dx = sx - cursorX
					const dy = sy - cursorY
					const dist = Math.hypot(dx, dy)
					if (dist < influenceR) {
						const k = (1 - dist / influenceR) ** 2 * pointer.active
						excite = k
						sy -= k * 24
						if (dist > 1) {
							sx += (dx / dist) * k * 11
						}
					}
				}

				// Expanding kinetic ring wave on click/tap.
				for (const rip of ripples) {
					const age = (now - rip.start) / 1600
					const ringRadius = age * Math.max(width, height) * 0.55
					const d = Math.hypot(sx - rip.x, sy - rip.y)
					const band = Math.exp(-(((d - ringRadius) / 52) ** 2)) * (1 - age)
					if (band > 0.02) {
						excite = Math.min(1.25, excite + band * 0.95)
						sy -= band * 18
					}
				}

				if (sx < -60 || sx > width + 60 || sy < -60 || sy > height + 60) continue

				const depth = Math.max(0, Math.min(1, 1 - (z2 - 1.25) / 2.65))
				const variantFade = variant === 'subtle' ? 0.58 : variant === 'constellation' ? 0.92 : 1
				const baseSize = p.kind === 'mote' ? 0.9 + depth * 1.4 : 1.15 + depth * 2.55
				const radius = baseSize + excite * 1.6
				const baseAlpha =
					(p.kind === 'mote' ? 0.14 + depth * 0.25 : 0.18 + depth * 0.56) * variantFade
				const alpha = Math.min(0.96, baseAlpha + excite * 0.45)

				projected.push({
					sx,
					sy,
					depth,
					excite,
					radius,
					alpha,
					highlight: p.highlight || excite > 0.72,
					kind: p.kind,
				})
			}

			// Paint back-to-front for crisp depth occlusion.
			projected.sort((a, b) => a.depth - b.depth)

			// Draw constellation filaments among excited nodes and bright foreground lattice peaks.
			const connectCandidates: Projected[] = []
			for (let i = projected.length - 1; i >= 0 && connectCandidates.length < 95; i--) {
				const node = projected[i]
				if (node && node.kind === 'lattice' && (node.excite > 0.12 || node.depth > 0.58)) {
					connectCandidates.push(node)
				}
			}

			const maxDist = Math.min(width, height) * 0.14
			g.lineWidth = 1
			for (let i = 0; i < connectCandidates.length; i++) {
				const a = connectCandidates[i]
				if (!a) continue
				let links = 0
				for (let j = i + 1; j < connectCandidates.length && links < 3; j++) {
					const b = connectCandidates[j]
					if (!b) continue
					const d = Math.hypot(b.sx - a.sx, b.sy - a.sy)
					if (d > 8 && d < maxDist) {
						const boost = Math.max(a.excite, b.excite)
						const baseLine = variant === 'subtle' ? 0.07 : 0.12
						const lineAlpha =
							(1 - d / maxDist) * (baseLine + boost * 0.44) * Math.min(a.depth, b.depth)
						if (lineAlpha > 0.018) {
							g.strokeStyle =
								boost > 0.42 ? rgba(rgbBright, lineAlpha) : rgba(rgbMid, lineAlpha * 0.8)
							g.beginPath()
							g.moveTo(a.sx, a.sy)
							g.lineTo(b.sx, b.sy)
							g.stroke()
							links += 1
						}
					}
				}
			}

			// Draw soft glow halos on brightest / cursor-excited nodes, then crisp cores.
			for (const node of projected) {
				const color =
					node.highlight && (node.depth > 0.48 || node.excite > 0.25)
						? rgbAccent
						: node.excite > 0.22
							? rgbBright
							: node.depth > 0.45
								? rgbMid
								: rgbDeep

				if (node.excite > 0.2 || (node.highlight && node.depth > 0.72)) {
					const glowR = node.radius * (2 + node.excite * 0.9)
					g.fillStyle = rgba(color, node.alpha * (palette.dark ? 0.12 : 0.1))
					g.beginPath()
					g.arc(node.sx, node.sy, glowR, 0, Math.PI * 2)
					g.fill()
				}

				g.fillStyle = rgba(color, node.alpha)
				g.beginPath()
				g.arc(node.sx, node.sy, node.radius, 0, Math.PI * 2)
				g.fill()
			}
		}

		function step(now: number) {
			drawFrame(now)
			if (!paused && !reduceMotion.matches && document.visibilityState === 'visible') {
				raf = requestAnimationFrame(step)
			} else {
				raf = 0
			}
		}

		function startLoop() {
			cancelAnimationFrame(raf)
			raf = 0
			if (paused || reduceMotion.matches || document.visibilityState !== 'visible') {
				drawFrame(performance.now())
				return
			}
			raf = requestAnimationFrame(step)
		}

		function toLocalCoords(clientX: number, clientY: number) {
			const rect = el.getBoundingClientRect()
			if (rect.width <= 0 || rect.height <= 0) return null
			return {
				nx: (clientX - rect.left) / rect.width,
				ny: (clientY - rect.top) / rect.height,
				lx: clientX - rect.left,
				ly: clientY - rect.top,
			}
		}

		function onPointerMove(event: PointerEvent) {
			const pos = toLocalCoords(event.clientX, event.clientY)
			if (!pos) return
			if (pos.nx >= -0.15 && pos.nx <= 1.15 && pos.ny >= -0.15 && pos.ny <= 1.15) {
				pointer.tx = pos.nx
				pointer.ty = pos.ny
				pointer.targetActive = 1
			} else {
				pointer.targetActive = 0
			}
		}

		function onPointerDown(event: PointerEvent) {
			if (paused || reduceMotion.matches) return
			const pos = toLocalCoords(event.clientX, event.clientY)
			if (!pos) return
			if (pos.nx >= 0 && pos.nx <= 1 && pos.ny >= 0 && pos.ny <= 1) {
				pointer.tx = pos.nx
				pointer.ty = pos.ny
				pointer.targetActive = 1
				ripples.push({ x: pos.lx, y: pos.ly, start: performance.now() })
			}
		}

		function onPointerLeave() {
			pointer.targetActive = 0
		}

		const resizeObserver = new ResizeObserver(() => {
			rebuildGeometry()
			drawFrame(performance.now())
		})
		resizeObserver.observe(el)

		const themeObserver = new MutationObserver(() => {
			palette = readPalette(variant, accent)
			drawFrame(performance.now())
		})
		themeObserver.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['data-theme', 'style'],
		})

		const onVisibility = () => startLoop()
		const onMotionChange = () => startLoop()

		window.addEventListener('pointermove', onPointerMove, { passive: true })
		window.addEventListener('pointerdown', onPointerDown, { passive: true })
		document.addEventListener('mouseleave', onPointerLeave)
		document.addEventListener('visibilitychange', onVisibility)
		reduceMotion.addEventListener('change', onMotionChange)

		rebuildGeometry()
		startLoop()

		return () => {
			cancelAnimationFrame(raf)
			resizeObserver.disconnect()
			themeObserver.disconnect()
			window.removeEventListener('pointermove', onPointerMove)
			window.removeEventListener('pointerdown', onPointerDown)
			document.removeEventListener('mouseleave', onPointerLeave)
			document.removeEventListener('visibilitychange', onVisibility)
			reduceMotion.removeEventListener('change', onMotionChange)
		}
	}, [variant, accent, paused])

	return (
		<canvas
			ref={canvasRef}
			aria-hidden="true"
			tabIndex={-1}
			className={`pointer-events-none block h-full w-full ${className}`}
		/>
	)
}
