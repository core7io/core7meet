import { type ChangeEvent, useEffect, useState } from 'react'
import { ApiError, uploadFile } from '../api'
import { CloseIcon, FileIcon, PlayIcon, PlusIcon } from '../icons'
import { quietButton, secondaryButton } from '../ui'
import { kindOf, presentableType, type RoomFile } from './files'

const MAX_FILE_BYTES = 50 * 1024 * 1024

/**
 * Local file chooser for the host before or during a presentation: lets the
 * host pick a room file or upload one mid-call without blanking the stage for
 * everyone else first.
 */
export function PresentPicker({
	meetingId,
	files,
	activeFileId,
	onRefresh,
	onPick,
	onClose,
}: {
	meetingId: string
	files: RoomFile[]
	activeFileId: string | null
	onRefresh: () => Promise<RoomFile[]>
	onPick: (file: RoomFile) => void
	onClose: () => void
}) {
	const [uploading, setUploading] = useState(false)
	const [error, setError] = useState<string | null>(null)

	useEffect(() => {
		onRefresh().catch(() => {})
	}, [onRefresh])

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') onClose()
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [onClose])

	async function upload(event: ChangeEvent<HTMLInputElement>) {
		const chosen = event.target.files?.[0]
		event.target.value = ''
		if (!chosen) return
		const type = presentableType(chosen)
		if (!type) {
			setError('Use a PDF, PNG, JPEG, GIF, WebP, MP4 or WebM file.')
			return
		}
		if (chosen.size > MAX_FILE_BYTES) {
			setError('That file is over 50 MB. Share a link to it on the room page instead.')
			return
		}
		setUploading(true)
		setError(null)
		try {
			const { id } = await uploadFile(meetingId, chosen, '', type)
			const latest = await onRefresh()
			const uploaded: RoomFile = latest.find((f) => f.id === id) ?? {
				id,
				kind: 'file',
				title: chosen.name,
				fileName: chosen.name,
				size: chosen.size,
				type,
			}
			onPick(uploaded)
		} catch (err) {
			const code = err instanceof ApiError ? err.code : undefined
			setError(
				code === 'too_large'
					? 'That file is over 50 MB. Share a link to it on the room page instead.'
					: code === 'full'
						? 'This room has as many resources as it can hold. Remove one on the room page first.'
						: 'Could not upload that file. Try again.',
			)
		} finally {
			setUploading(false)
		}
	}

	return (
		<div className="fixed inset-0 z-40 flex items-center justify-center p-4">
			<button
				type="button"
				aria-label="Close presentation picker"
				onClick={onClose}
				className="fixed inset-0 bg-black/50 backdrop-blur-xs"
			/>
			<section
				role="dialog"
				aria-modal="true"
				aria-label="Show the call"
				className="relative z-10 flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-line bg-panel text-ink shadow-2xl"
			>
				<header className="flex items-center justify-between gap-2 border-b border-line px-5 py-3.5">
					<div>
						<h2 className="heading text-base font-semibold">Show the call</h2>
						<p className="text-xs text-muted">Drawn directly on every participant’s device</p>
					</div>
					<button type="button" aria-label="Close" onClick={onClose} className={quietButton}>
						<CloseIcon />
					</button>
				</header>

				<div className="flex-1 overflow-y-auto p-3">
					{files.length === 0 ? (
						<p className="px-2 py-8 text-center text-sm text-muted">
							Add a PDF, image or video to show it on everyone’s screen.
						</p>
					) : (
						<ul className="space-y-1">
							{files.map((file) => {
								const showing = file.id === activeFileId
								return (
									<li key={file.id}>
										<button
											type="button"
											disabled={uploading}
											onClick={() => onPick(file)}
											className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50 ${
												showing ? 'bg-sunken font-medium' : ''
											}`}
										>
											<span className="text-muted">
												{kindOf(file) === 'video' ? <PlayIcon /> : <FileIcon />}
											</span>
											<span className="min-w-0 flex-1 truncate">{file.title}</span>
											{showing && (
												<span className="rounded-full border border-line px-2 py-0.5 text-[11px] font-medium text-muted">
													Showing
												</span>
											)}
											<span className="shrink-0 text-xs text-muted tabular-nums">
												{formatSize(file.size)}
											</span>
										</button>
									</li>
								)
							})}
						</ul>
					)}
				</div>

				<footer className="space-y-2 border-t border-line px-4 py-3">
					{error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
					<div className="flex items-center justify-between gap-2">
						<label
							className={`${secondaryButton} cursor-pointer text-sm ${uploading ? 'pointer-events-none opacity-60' : ''}`}
						>
							<PlusIcon />
							<span>{uploading ? 'Uploading…' : 'Upload PDF, image or video'}</span>
							<input
								type="file"
								accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.mp4,.webm,application/pdf,image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm"
								disabled={uploading}
								onChange={upload}
								className="sr-only"
							/>
						</label>
						<button type="button" onClick={onClose} className={quietButton}>
							Cancel
						</button>
					</div>
				</footer>
			</section>
		</div>
	)
}

function formatSize(bytes: number) {
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
