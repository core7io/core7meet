import { type ChangeEvent, type FormEvent, useEffect, useState } from 'react'
import {
	ApiError,
	backgroundSrc,
	getRoom,
	type Meeting,
	removeBackground,
	updateRoom,
	uploadBackground,
} from './api'
import { CUSTOM_THEME, findTheme, ROOM_THEMES } from './themes'
import { field, quietButton, secondaryButton } from './ui'

type Changes = { title?: string; name?: string; theme?: string | null }

const MAX_BACKGROUND_BYTES = 5 * 1024 * 1024

/**
 * A room's title, which everyone sees in the call; its name, which is its
 * link; and its background theme or custom uploaded background.
 */
export function RoomSettings({ meeting, onChanged }: { meeting: Meeting; onChanged: () => void }) {
	const [title, setTitle] = useState(meeting.title)
	const [name, setName] = useState(meeting.name)
	const [theme, setTheme] = useState<string | null | undefined>(undefined)
	const [hasCustom, setHasCustom] = useState(false)
	const [backgroundRev, setBackgroundRev] = useState<string | null>(null)
	const [note, setNote] = useState<string | null>(null)
	const [saving, setSaving] = useState(false)

	useEffect(() => {
		getRoom(meeting.id)
			.then((room) => {
				setTheme(room.theme)
				setHasCustom(room.hasCustomBackground)
				setBackgroundRev(room.backgroundRev)
			})
			.catch(() => setTheme(null))
	}, [meeting.id])

	/** Save one change at a time; true if it saved. */
	async function save(changes: Changes, done: string) {
		setSaving(true)
		try {
			await updateRoom(meeting.id, changes)
			setNote(done)
			if (changes.title || changes.name) onChanged()
			return true
		} catch (error) {
			const code = error instanceof ApiError ? error.code : undefined
			setNote(
				code === 'name_taken'
					? 'Another room has that name. Pick another.'
					: code === 'invalid_name'
						? 'Use lowercase letters, numbers and hyphens, up to 32 characters.'
						: 'Could not save that. Try again.',
			)
			return false
		} finally {
			setSaving(false)
		}
	}

	function rename(event: FormEvent) {
		event.preventDefault()
		save({ title }, 'Title saved.')
	}

	function relink(event: FormEvent) {
		event.preventDefault()
		if (
			!confirm(
				`Change the link to ${location.host}/${name}? The old link stops working, so send everyone the new one.`,
			)
		)
			return
		save({ name }, 'Link changed. Copy the team link to send the new one.')
	}

	async function choose(id: string) {
		const previous = theme
		const next = id || null
		setTheme(next)
		const saved = await save({ theme: next }, 'Theme saved. Anyone joining now sees it.')
		if (!saved) setTheme(previous)
	}

	async function uploadCustom(event: ChangeEvent<HTMLInputElement>) {
		const file = event.target.files?.[0]
		event.target.value = ''
		if (!file) return
		if (file.size > MAX_BACKGROUND_BYTES) {
			setNote('Background images must be 5 MB or smaller.')
			return
		}
		setSaving(true)
		setNote(null)
		try {
			const saved = await uploadBackground(meeting.id, file)
			setHasCustom(true)
			setBackgroundRev(saved.rev)
			setTheme(saved.theme)
			setNote('Custom background saved. Anyone joining now sees it.')
		} catch (error) {
			const code = error instanceof ApiError ? error.code : undefined
			setNote(
				code === 'too_large'
					? 'Background images must be 5 MB or smaller.'
					: code === 'invalid_background'
						? 'Use an SVG, PNG, JPEG or WebP image.'
						: 'Could not upload the background. Try again.',
			)
		} finally {
			setSaving(false)
		}
	}

	async function deleteCustom() {
		setSaving(true)
		setNote(null)
		try {
			await removeBackground(meeting.id)
			setHasCustom(false)
			setBackgroundRev(null)
			if (theme === CUSTOM_THEME) setTheme(null)
			setNote('Custom background removed.')
		} catch {
			setNote('Could not remove the custom background. Try again.')
		} finally {
			setSaving(false)
		}
	}

	const preview = findTheme(theme)
	const previewSrc = preview
		? preview.card
		: theme === CUSTOM_THEME && hasCustom
			? backgroundSrc(meeting.id, CUSTOM_THEME, backgroundRev)
			: null

	return (
		<div className="space-y-3">
			<form onSubmit={rename} className="flex flex-wrap items-center gap-2">
				<label htmlFor={`title-${meeting.id}`} className="w-14 text-muted">
					Title
				</label>
				<input
					id={`title-${meeting.id}`}
					value={title}
					onChange={(event) => setTitle(event.target.value)}
					maxLength={80}
					required
					className={`${field} min-w-0 flex-1`}
				/>
				<button
					type="submit"
					disabled={saving || title.trim() === meeting.title}
					className={secondaryButton}
				>
					Save
				</button>
			</form>
			<form onSubmit={relink} className="flex flex-wrap items-center gap-2">
				<label htmlFor={`name-${meeting.id}`} className="w-14 text-muted">
					Link
				</label>
				<span className="flex min-w-0 flex-1 items-center gap-1">
					<span className="text-muted">{location.host}/</span>
					<input
						id={`name-${meeting.id}`}
						value={name}
						onChange={(event) =>
							setName(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))
						}
						maxLength={32}
						pattern="[a-z0-9](?:[a-z0-9\-]*[a-z0-9])?"
						required
						className={`${field} min-w-0 flex-1`}
					/>
				</span>
				<button
					type="submit"
					disabled={saving || name === meeting.name}
					className={secondaryButton}
				>
					Save
				</button>
			</form>
			<div className="flex flex-wrap items-center gap-2">
				<label htmlFor={`theme-${meeting.id}`} className="w-14 text-muted">
					Theme
				</label>
				<select
					id={`theme-${meeting.id}`}
					value={theme ?? ''}
					disabled={theme === undefined || saving}
					onChange={(event) => choose(event.target.value)}
					className={field}
				>
					<option value="">Plain</option>
					{ROOM_THEMES.map((option) => (
						<option key={option.id} value={option.id}>
							{option.label}
						</option>
					))}
					{hasCustom && <option value={CUSTOM_THEME}>Custom background</option>}
				</select>
				<label className={`${secondaryButton} cursor-pointer`}>
					Upload background
					<input
						type="file"
						accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp"
						disabled={saving}
						onChange={uploadCustom}
						className="sr-only"
					/>
				</label>
				{hasCustom && (
					<button type="button" onClick={deleteCustom} disabled={saving} className={quietButton}>
						Remove custom
					</button>
				)}
				{previewSrc && (
					<img
						src={previewSrc}
						alt={preview ? `${preview.label} background` : 'Custom room background'}
						className="h-12 w-20 rounded border border-line object-cover"
					/>
				)}
			</div>
			{note && <p className="text-muted">{note}</p>}
		</div>
	)
}
