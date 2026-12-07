import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { fileSrc, type PresentationChange, type Presentation as Shown } from '../api'
import { FileIcon, PlayIcon } from '../icons'
import { kindOf, loadFile, type RoomFile } from './files'
import { PdfSlide } from './PdfSlide'
import { changeOf } from './plugin'

const toolButton =
	'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-white hover:bg-white/15 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-signal'

/**
 * What the owner presents in the call: a room file drawn on each device. The
 * owner picks it from `files`, which `onPicking` refreshes, and moves through
 * it; everyone else follows. `shownFile` is the file the Worker says is
 * shown. Nothing renders while it's closed.
 */
export function Presentation({
	meetingId,
	files,
	shownFile,
	owner,
	open,
	shown,
	offset,
	onChange,
	onPicking,
}: {
	meetingId: string
	files: RoomFile[]
	shownFile: RoomFile | null
	owner: boolean
	open: boolean
	shown: Shown | null
	offset: number
	onChange: (change: PresentationChange, file?: RoomFile | null) => void
	onPicking: () => void
}) {
	const [pages, setPages] = useState(0)
	const file = (shown?.file && shownFile?.id === shown.file && shownFile) || null
	const fileId = file?.id
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new file starts uncounted.
	useEffect(() => setPages(0), [fileId])

	const turn = useCallback(
		(by: number) => {
			if (!shown || !pages) return
			const page = Math.min(Math.max(shown.page + by, 1), pages)
			if (page !== shown.page) onChange({ ...changeOf(shown), page })
		},
		[shown, pages, onChange],
	)

	// The owner's arrow keys turn slides, unless they're typing (in chat, say);
	// Space too, except on a button, which it presses.
	const turning = owner && open && file !== null && kindOf(file) === 'pdf'
	useEffect(() => {
		if (!turning) return
		const onKey = (event: KeyboardEvent) => {
			const target = event.composedPath()[0]
			if (!(target instanceof HTMLElement)) return
			if (target.closest('input, textarea, select, [contenteditable]')) return
			if (event.key === ' ' && target.closest('button, a, summary')) return
			if (['ArrowRight', 'PageDown', ' '].includes(event.key)) turn(1)
			else if (['ArrowLeft', 'PageUp'].includes(event.key)) turn(-1)
			else return
			event.preventDefault()
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [turning, turn])

	if (!open || !shown) return null
	return (
		<div className="relative flex size-full flex-col bg-board text-white">
			<div className="min-h-0 flex-1 p-2 sm:p-4">
				{!file ? (
					owner ? (
						<FilePicker
							files={files}
							onOpen={onPicking}
							onPick={(picked) =>
								onChange({ open: true, file: picked.id, page: 1, playing: false, time: 0 }, picked)
							}
						/>
					) : (
						<p className="grid size-full place-content-center text-sm text-white/70">
							The host is choosing what to show…
						</p>
					)
				) : (
					<Shows
						meetingId={meetingId}
						file={file}
						shown={shown}
						offset={offset}
						owner={owner}
						onChange={onChange}
						onPages={setPages}
					/>
				)}
			</div>
			{owner && file && (
				<div className="flex flex-wrap items-center justify-center gap-1 border-t border-white/10 px-2 py-1.5">
					{kindOf(file) === 'pdf' && (
						<>
							<button
								type="button"
								className={toolButton}
								onClick={() => turn(-1)}
								disabled={shown.page <= 1}
							>
								‹ Back
							</button>
							<span className="px-2 text-sm text-white/80 tabular-nums">
								{shown.page} / {pages || '…'}
							</span>
							<button
								type="button"
								className={toolButton}
								onClick={() => turn(1)}
								disabled={!pages || shown.page >= pages}
							>
								Next ›
							</button>
						</>
					)}
					<button
						type="button"
						className={`${toolButton} ml-2`}
						onClick={() =>
							onChange({ ...changeOf(shown), file: null, page: 1, playing: false, time: 0 })
						}
					>
						Show something else
					</button>
				</div>
			)}
		</div>
	)
}

/** The room's presentable files, read again each time it opens: one may have just been added. */
function FilePicker({
	files,
	onOpen,
	onPick,
}: {
	files: RoomFile[]
	onOpen: () => void
	onPick: (file: RoomFile) => void
}) {
	// biome-ignore lint/correctness/useExhaustiveDependencies: once per opening.
	useEffect(onOpen, [])
	if (!files.length) {
		return (
			<p className="mx-auto grid size-full max-w-sm place-content-center text-center text-sm text-white/70">
				Add PDFs, images or videos to the room page’s resources, and you can show them here.
			</p>
		)
	}
	return (
		<div className="mx-auto flex size-full max-w-md flex-col justify-center gap-3">
			<p className="heading text-lg font-semibold">Show the call</p>
			<ul className="max-h-full space-y-1 overflow-y-auto">
				{files.map((file) => (
					<li key={file.id}>
						<button
							type="button"
							onClick={() => onPick(file)}
							className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-signal"
						>
							{kindOf(file) === 'video' ? <PlayIcon /> : <FileIcon />}
							<span className="min-w-0 flex-1 truncate">{file.title}</span>
							<span className="text-xs text-white/60">
								{Math.max(1, Math.round(file.size / 1e6))} MB
							</span>
						</button>
					</li>
				))}
			</ul>
		</div>
	)
}

/** The file itself: a page of a PDF, an image, or a video kept in step with the owner's. */
function Shows({
	meetingId,
	file,
	shown,
	offset,
	owner,
	onChange,
	onPages,
}: {
	meetingId: string
	file: RoomFile
	shown: Shown
	offset: number
	owner: boolean
	onChange: (change: PresentationChange) => void
	onPages: (pages: number) => void
}) {
	const kind = kindOf(file)
	const src = fileSrc(meetingId, file.id)
	// "Try again" starts over: fetch the file again and draw it afresh.
	const [attempt, setAttempt] = useState(0)
	const again = () => setAttempt((n) => n + 1)
	const data = useFileData(meetingId, file, kind !== 'video', attempt)
	const trouble = (text: string) => <Trouble text={text} src={src} onRetry={again} />
	if (kind === 'video') {
		return (
			<SyncedVideo
				key={attempt}
				src={src}
				shown={shown}
				offset={offset}
				owner={owner}
				onChange={onChange}
				failure={trouble(`Could not play “${file.title}”.`)}
			/>
		)
	}
	if (data === 'failed') return trouble(`Could not load “${file.title}”.`)
	if (!data) {
		return (
			<p className="grid size-full place-content-center text-sm text-white/70">
				Loading “{file.title}”…
			</p>
		)
	}
	if (kind === 'pdf') {
		return (
			<PdfSlide
				key={`${file.id}:${attempt}`}
				data={data}
				page={shown.page}
				onPages={onPages}
				failure={trouble(`Could not show “${file.title}”.`)}
			/>
		)
	}
	return <ImageSlide data={data} title={file.title} />
}

/** What to do when this device can't show the file: try again, or open it as it is. */
function Trouble({ text, src, onRetry }: { text: string; src: string; onRetry: () => void }) {
	return (
		<div className="grid size-full place-content-center justify-items-center gap-3 text-center text-sm text-white/80">
			<p>{text}</p>
			<div className="flex flex-wrap justify-center gap-2">
				<button type="button" onClick={onRetry} className={`${toolButton} bg-white/10`}>
					Try again
				</button>
				<a href={src} target="_blank" rel="noreferrer" className={`${toolButton} bg-white/10`}>
					Open the original
				</a>
			</div>
		</div>
	)
}

/** Waits before each automatic retry of a failed load; then it's up to the viewer. */
const RETRY_DELAYS_MS = [2000, 5000, 10_000]

/**
 * The file's bytes, fetched once `wanted`. A failed fetch is tried again a few
 * times on its own; a new `attempt` starts over. Each read of the presentation
 * brings a new copy of the file's details, so only its id starts a new fetch.
 */
function useFileData(meetingId: string, file: RoomFile, wanted: boolean, attempt: number) {
	const [data, setData] = useState<Blob | 'failed' | null>(null)
	const details = useRef(file)
	details.current = file
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new `attempt` asks for a fresh start.
	useEffect(() => {
		setData(null)
		if (!wanted) return
		let stale = false
		let timer: ReturnType<typeof setTimeout> | undefined
		const fetchIt = (tries: number) => {
			loadFile(meetingId, details.current)
				.then((blob) => stale || setData(blob))
				.catch(() => {
					if (stale) return
					const delay = RETRY_DELAYS_MS[tries]
					if (delay === undefined) setData('failed')
					else timer = setTimeout(() => fetchIt(tries + 1), delay)
				})
		}
		fetchIt(0)
		return () => {
			stale = true
			clearTimeout(timer)
		}
	}, [meetingId, file.id, wanted, attempt])
	return data
}

function ImageSlide({ data, title }: { data: Blob; title: string }) {
	const [url, setUrl] = useState<string | null>(null)
	useEffect(() => {
		const made = URL.createObjectURL(data)
		setUrl(made)
		return () => URL.revokeObjectURL(made)
	}, [data])
	return url && <img src={url} alt={title} className="size-full object-contain" />
}

/** How far a guest's playing video may drift before it jumps back in step. */
const DRIFT_SECONDS = 1.5

/**
 * A video each device streams for itself. The owner plays, pauses and seeks
 * it; everyone else's lands on each of those changes and is nudged back if it
 * drifts while playing. `offset` puts the Worker's clock, which stamped the
 * change, on this device.
 */
function SyncedVideo({
	src,
	shown,
	offset,
	owner,
	onChange,
	failure,
}: {
	src: string
	shown: Shown
	offset: number
	owner: boolean
	onChange: (change: PresentationChange) => void
	failure: ReactNode
}) {
	const video = useRef<HTMLVideoElement>(null)
	const [blocked, setBlocked] = useState(false)
	const [broken, setBroken] = useState(false)
	const landed = useRef<number | null>(null)

	useEffect(() => {
		const element = video.current
		if (owner || !element) return
		const follow = (within: number) => {
			const elapsed = shown.playing ? Math.max(0, Date.now() + offset - shown.at) / 1000 : 0
			const expected = shown.time + elapsed
			const off = Math.abs(element.currentTime - expected)
			if (off > Math.max(within, 0.001)) element.currentTime = expected
			if (shown.playing && element.paused) {
				element.play().then(
					() => setBlocked(false),
					() => setBlocked(true),
				)
			}
			if (!shown.playing && !element.paused) element.pause()
		}
		// Land exactly on each change the owner makes; between them, only correct drift.
		const exact = landed.current !== shown.version || element.readyState === 0
		landed.current = shown.version
		follow(exact ? 0 : DRIFT_SECONDS)
		const timer = setInterval(() => follow(DRIFT_SECONDS), 5000)
		const onReady = () => follow(0)
		element.addEventListener('loadedmetadata', onReady)
		return () => {
			clearInterval(timer)
			element.removeEventListener('loadedmetadata', onReady)
		}
	}, [owner, shown, offset])

	const report = () => {
		const element = video.current
		if (!owner || !element) return
		onChange({ ...changeOf(shown), playing: !element.paused, time: element.currentTime })
	}

	if (broken) return failure
	return (
		<div className="relative size-full">
			{/* biome-ignore lint/a11y/useMediaCaption: room videos have no captions. */}
			<video
				ref={video}
				src={src}
				preload="auto"
				playsInline
				controls={owner}
				onPlay={report}
				onPause={report}
				onSeeked={report}
				onError={() => setBroken(true)}
				className="size-full object-contain"
			/>
			{blocked && (
				<button
					type="button"
					onClick={() =>
						video.current?.play().then(
							() => setBlocked(false),
							() => {},
						)
					}
					className="absolute inset-0 m-auto flex h-fit w-fit items-center gap-2 rounded-lg bg-signal px-5 py-3 font-bold text-board"
				>
					<PlayIcon /> Play the video
				</button>
			)}
		</div>
	)
}
