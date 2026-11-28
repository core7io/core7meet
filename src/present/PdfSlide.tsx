import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { type ReactNode, useEffect, useRef, useState } from 'react'

/** Start reading a PDF with pdf.js, which is loaded only when a PDF is shown. */
async function openPdf(data: Blob) {
	const [pdfjs, worker, bytes] = await Promise.all([
		import('pdfjs-dist'),
		import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
		data.arrayBuffer(),
	])
	pdfjs.GlobalWorkerOptions.workerSrc = worker.default
	return pdfjs.getDocument({ data: new Uint8Array(bytes) })
}

/**
 * One page of a PDF, drawn at this screen's own resolution to fit the space
 * it has: as sharp on a phone as on the presenter's laptop. `failure` shows
 * instead if pdf.js can't read or draw it.
 */
export function PdfSlide({
	data,
	page,
	onPages,
	failure,
}: {
	data: Blob
	page: number
	onPages: (pages: number) => void
	failure: ReactNode
}) {
	const box = useRef<HTMLDivElement>(null)
	const canvas = useRef<HTMLCanvasElement>(null)
	const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
	const [size, setSize] = useState({ width: 0, height: 0 })
	const [failed, setFailed] = useState(false)

	useEffect(() => {
		let task: PDFDocumentLoadingTask | null = null
		let stale = false
		openPdf(data)
			.then((opened) => {
				task = opened
				if (stale) opened.destroy()
				return opened.promise
			})
			.then((loaded) => {
				if (stale) return
				setPdf(loaded)
				onPages(loaded.numPages)
			})
			.catch(() => stale || setFailed(true))
		return () => {
			stale = true
			task?.destroy()
		}
	}, [data, onPages])

	useEffect(() => {
		const element = box.current
		if (!element) return
		const observer = new ResizeObserver(([entry]) => {
			if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
		})
		observer.observe(element)
		return () => observer.disconnect()
	}, [])

	useEffect(() => {
		if (!pdf || !canvas.current || !size.width || !size.height) return
		let task: RenderTask | null = null
		let stale = false
		const target = canvas.current
		pdf
			.getPage(Math.min(Math.max(page, 1), pdf.numPages))
			.then((slide) => {
				if (stale) return
				const natural = slide.getViewport({ scale: 1 })
				const fit = Math.min(size.width / natural.width, size.height / natural.height)
				const viewport = slide.getViewport({ scale: fit * (window.devicePixelRatio || 1) })
				target.width = Math.floor(viewport.width)
				target.height = Math.floor(viewport.height)
				target.style.width = `${Math.floor(natural.width * fit)}px`
				target.style.height = `${Math.floor(natural.height * fit)}px`
				task = slide.render({ canvas: target, viewport })
				return task.promise
			})
			.catch((error) => {
				if (error?.name !== 'RenderingCancelledException') setFailed(true)
			})
		return () => {
			stale = true
			task?.cancel()
		}
	}, [pdf, page, size])

	return (
		<div ref={box} className="grid size-full place-items-center overflow-hidden">
			{failed ? (
				failure
			) : (
				<canvas
					ref={canvas}
					role="img"
					aria-label={`Page ${page}`}
					className="bg-white shadow-lg"
				/>
			)}
		</div>
	)
}
