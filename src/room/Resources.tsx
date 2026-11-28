import { type FormEvent, useState } from 'react'
import {
	ApiError,
	addLink,
	fileSrc,
	moveResource,
	type Resource,
	type Room,
	removeResource,
	updateResource,
	uploadFile,
} from '../api'
import {
	DownIcon,
	EditIcon,
	FileIcon,
	LinkIcon,
	PlusIcon,
	ScreenIcon,
	TrashIcon,
	UpIcon,
} from '../icons'
import {
	card,
	field,
	iconButton,
	primaryButton,
	quietButton,
	Section,
	secondaryButton,
} from '../ui'

/** The Worker's limit (worker/files.ts). */
const MAX_FILE_MB = 50
/** The sites the Worker can show on the page (worker/embeds.ts). */
const EMBEDDABLE = 'YouTube, Vimeo, Loom, and Google Docs, Slides, Sheets, Forms and Drive'

/** What the owner shares with the room: links, files, and videos or documents shown in place. */
export function Resources({
	room,
	owner,
	onChanged,
}: {
	room: Room
	owner: boolean
	onChanged: () => Promise<unknown>
}) {
	const [adding, setAdding] = useState<'link' | 'file' | null>(null)
	const [editing, setEditing] = useState<string | null>(null)
	if (!owner && room.resources.length === 0) return null
	const meetingId = room.meeting.id

	async function remove(resource: Resource) {
		if (!confirm(`Remove “${resource.title}”?`)) return
		await removeResource(meetingId, resource.id).catch(() => alert('Could not remove it.'))
		await onChanged()
	}

	async function move(resource: Resource, by: -1 | 1) {
		await moveResource(meetingId, resource.id, by).catch(() => alert('Could not move it.'))
		await onChanged()
	}

	const done = async (saved: boolean) => {
		if (saved) await onChanged()
		setAdding(null)
		setEditing(null)
	}

	return (
		<Section
			title="Resources"
			actions={
				owner &&
				!adding && (
					<div className="flex gap-1 text-sm">
						<button type="button" onClick={() => setAdding('link')} className={quietButton}>
							<PlusIcon />
							Link
						</button>
						<button type="button" onClick={() => setAdding('file')} className={quietButton}>
							<PlusIcon />
							File
						</button>
					</div>
				)
			}
		>
			{owner && adding === 'link' && <LinkForm meetingId={meetingId} onDone={done} />}
			{owner && adding === 'file' && <FileForm meetingId={meetingId} onDone={done} />}
			{room.resources.length === 0 && !adding && (
				<p className="text-sm text-muted">
					Share links, files, and videos or slides everyone can watch right here.
				</p>
			)}
			{room.resources.length > 0 && (
				<ul className="space-y-1">
					{room.resources.map((resource, n) => (
						<li key={resource.id} className="space-y-2">
							{owner && editing === resource.id ? (
								resource.kind === 'file' ? (
									<FileTitleForm meetingId={meetingId} resource={resource} onDone={done} />
								) : (
									<LinkForm meetingId={meetingId} resource={resource} onDone={done} />
								)
							) : (
								<div className="group -mx-2 flex items-center gap-1 rounded-xl px-2 hover:bg-sunken/60">
									<ResourceLink meetingId={meetingId} resource={resource} />
									{owner && (
										<div className="flex items-center">
											<button
												type="button"
												onClick={() => move(resource, -1)}
												disabled={n === 0}
												className={iconButton}
												aria-label={`Move “${resource.title}” up`}
												title="Move up"
											>
												<UpIcon />
											</button>
											<button
												type="button"
												onClick={() => move(resource, 1)}
												disabled={n === room.resources.length - 1}
												className={iconButton}
												aria-label={`Move “${resource.title}” down`}
												title="Move down"
											>
												<DownIcon />
											</button>
											<button
												type="button"
												onClick={() => setEditing(resource.id)}
												className={iconButton}
												aria-label={`Edit “${resource.title}”`}
												title="Edit"
											>
												<EditIcon />
											</button>
											<button
												type="button"
												onClick={() => remove(resource)}
												className={iconButton}
												aria-label={`Remove “${resource.title}”`}
												title="Remove"
											>
												<TrashIcon />
											</button>
										</div>
									)}
								</div>
							)}
							{resource.kind === 'embed' && !(owner && editing === resource.id) && (
								<iframe
									src={resource.embedUrl}
									title={resource.title}
									loading="lazy"
									allow="fullscreen; picture-in-picture; encrypted-media; clipboard-write"
									allowFullScreen
									referrerPolicy="strict-origin-when-cross-origin"
									sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-forms"
									className="mb-4 aspect-video w-full rounded-xl border border-line bg-sunken"
								/>
							)}
						</li>
					))}
				</ul>
			)}
		</Section>
	)
}

const KIND_ICON = { link: LinkIcon, file: FileIcon, embed: ScreenIcon }

function ResourceLink({ meetingId, resource }: { meetingId: string; resource: Resource }) {
	const href = resource.kind === 'file' ? fileSrc(meetingId, resource.id) : resource.url
	const detail =
		resource.kind === 'file'
			? `${resource.fileName}, ${formatSize(resource.size)}`
			: new URL(resource.url).hostname.replace(/^www\./, '')
	const Icon = KIND_ICON[resource.kind]
	return (
		<a
			href={href}
			target="_blank"
			rel="noreferrer"
			className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-2 focus-visible:outline-2 focus-visible:outline-brand-500"
		>
			<span className="grid size-10 shrink-0 place-content-center rounded-lg border border-line bg-panel text-brand-ink">
				<Icon className="size-5" />
			</span>
			<span className="min-w-0">
				<span className="block truncate font-medium group-hover:underline">{resource.title}</span>
				<span className="block truncate text-sm text-muted">{detail}</span>
			</span>
		</a>
	)
}

/** Add a link, or change one (`resource`). */
function LinkForm({
	meetingId,
	resource,
	onDone,
}: {
	meetingId: string
	resource?: Extract<Resource, { kind: 'link' | 'embed' }>
	onDone: (saved: boolean) => void
}) {
	const [url, setUrl] = useState(resource?.url ?? '')
	const [title, setTitle] = useState(resource?.title ?? '')
	const [embed, setEmbed] = useState(resource?.kind === 'embed')
	const [error, setError] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)

	async function submit(event: FormEvent) {
		event.preventDefault()
		setBusy(true)
		setError(null)
		try {
			if (resource) await updateResource(meetingId, resource.id, { url, title, embed })
			else await addLink(meetingId, { url, title, embed })
			onDone(true)
		} catch (error) {
			const code = error instanceof ApiError ? error.code : undefined
			setError(
				code === 'not_embeddable'
					? `That site can't be shown on the page. Untick “Show it on the page” to add it as a link.`
					: code === 'invalid_url'
						? 'That doesn’t look like a web address.'
						: code === 'full'
							? 'This room has as many resources as it can hold. Remove one first.'
							: 'Could not add it. Try again.',
			)
			setBusy(false)
		}
	}

	return (
		<form onSubmit={submit} className={`${card} space-y-3 text-sm`}>
			<div className="flex flex-wrap gap-3">
				<label className="flex min-w-56 flex-[2] flex-col gap-1">
					<span className="text-muted">Address</span>
					<input
						type="url"
						value={url}
						onChange={(event) => setUrl(event.target.value)}
						placeholder="https://"
						required
						className={field}
					/>
				</label>
				<label className="flex min-w-40 flex-1 flex-col gap-1">
					<span className="text-muted">Title (optional)</span>
					<input
						value={title}
						onChange={(event) => setTitle(event.target.value)}
						maxLength={100}
						className={field}
					/>
				</label>
			</div>
			<label className="flex items-start gap-2">
				<input
					type="checkbox"
					checked={embed}
					onChange={(event) => setEmbed(event.target.checked)}
					className="mt-0.5 size-4 accent-brand-500"
				/>
				<span>
					Show it on the page
					<span className="block text-muted">
						Works for {EMBEDDABLE}. Google files need sharing set to “Anyone with the link”.
					</span>
				</span>
			</label>
			{error && <p className="text-red-600 dark:text-red-400">{error}</p>}
			<div className="flex gap-2">
				<button type="submit" disabled={busy} className={primaryButton}>
					{resource ? 'Save' : 'Add link'}
				</button>
				<button type="button" onClick={() => onDone(false)} className={secondaryButton}>
					Cancel
				</button>
			</div>
		</form>
	)
}

function FileForm({ meetingId, onDone }: { meetingId: string; onDone: (saved: boolean) => void }) {
	const [file, setFile] = useState<File | null>(null)
	const [title, setTitle] = useState('')
	const [error, setError] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)

	async function submit(event: FormEvent) {
		event.preventDefault()
		if (!file) return
		if (file.size > MAX_FILE_MB * 1024 * 1024) {
			return setError(`That file is over ${MAX_FILE_MB} MB. Share a link to it instead.`)
		}
		setBusy(true)
		setError(null)
		try {
			await uploadFile(meetingId, file, title)
			onDone(true)
		} catch (error) {
			setError(
				error instanceof ApiError && error.code === 'full'
					? 'This room has as many resources as it can hold. Remove one first.'
					: 'Could not upload it. Try again.',
			)
			setBusy(false)
		}
	}

	return (
		<form onSubmit={submit} className={`${card} space-y-3 text-sm`}>
			<div className="flex flex-wrap gap-3">
				<label className="flex min-w-56 flex-[2] flex-col gap-1">
					<span className="text-muted">File, up to {MAX_FILE_MB} MB</span>
					<input
						type="file"
						onChange={(event) => setFile(event.target.files?.[0] ?? null)}
						required
						className="text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-panel file:px-3 file:py-1.5 file:font-medium file:text-ink"
					/>
				</label>
				<label className="flex min-w-40 flex-1 flex-col gap-1">
					<span className="text-muted">Title (optional)</span>
					<input
						value={title}
						onChange={(event) => setTitle(event.target.value)}
						placeholder={file?.name}
						maxLength={100}
						className={field}
					/>
				</label>
			</div>
			{error && <p className="text-red-600 dark:text-red-400">{error}</p>}
			<div className="flex gap-2">
				<button type="submit" disabled={busy} className={primaryButton}>
					{busy ? 'Uploading…' : 'Upload'}
				</button>
				<button type="button" onClick={() => onDone(false)} className={secondaryButton}>
					Cancel
				</button>
			</div>
		</form>
	)
}

/** Change a file's title; its file stays as it is. */
function FileTitleForm({
	meetingId,
	resource,
	onDone,
}: {
	meetingId: string
	resource: Extract<Resource, { kind: 'file' }>
	onDone: (saved: boolean) => void
}) {
	const [title, setTitle] = useState(resource.title)
	const [busy, setBusy] = useState(false)

	async function submit(event: FormEvent) {
		event.preventDefault()
		setBusy(true)
		try {
			await updateResource(meetingId, resource.id, { title })
			onDone(true)
		} catch {
			alert('Could not save it. Try again.')
			setBusy(false)
		}
	}

	return (
		<form onSubmit={submit} className={`${card} flex flex-wrap items-end gap-3 text-sm`}>
			<label className="flex min-w-56 flex-1 flex-col gap-1">
				<span className="text-muted">Title of {resource.fileName}</span>
				<input
					value={title}
					onChange={(event) => setTitle(event.target.value)}
					placeholder={resource.fileName}
					maxLength={100}
					className={field}
				/>
			</label>
			<div className="flex gap-2">
				<button type="submit" disabled={busy} className={primaryButton}>
					Save
				</button>
				<button type="button" onClick={() => onDone(false)} className={secondaryButton}>
					Cancel
				</button>
			</div>
		</form>
	)
}

function formatSize(bytes: number) {
	if (bytes < 1024) return `${bytes} B`
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
