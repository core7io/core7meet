import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react'
import {
	ApiError,
	archiveMeeting,
	backgroundSrc,
	DEFAULT_ROOM_SETTINGS,
	getRoom,
	type Meeting,
	type Room,
	type RoomSections,
	type RoomSettingsPatch,
	type RoomSettings as RoomSettingsValue,
	removeBackground,
	resetTeamLink,
	updateRoom,
	uploadBackground,
} from './api'
import { useAppConfig } from './brand'
import {
	CUSTOM_THEME,
	matchingPresetId,
	ROOM_ACCENT_SWATCHES,
	ROOM_PRESETS,
	ROOM_THEMES,
} from './themes'
import { field, quietButton, secondaryButton } from './ui'

type Changes = {
	title?: string
	name?: string
	theme?: string | null
	settings?: RoomSettingsPatch
}

const MAX_BACKGROUND_BYTES = 5 * 1024 * 1024

const SECTION_TOGGLES: Array<{ key: keyof RoomSections; label: string }> = [
	{ key: 'description', label: 'Agenda' },
	{ key: 'schedule', label: 'Schedule' },
	{ key: 'polls', label: 'Polls' },
	{ key: 'resources', label: 'Resources' },
	{ key: 'recordings', label: 'Recordings' },
]

/**
 * A room's identity (title, subtitle, link name), visual theme & accent,
 * enabled sections (or quick purpose preset), and call join defaults.
 */
export function RoomSettings({
	meeting,
	initialRoom,
	onChanged,
	onArchived,
}: {
	meeting: Meeting
	initialRoom?: Room
	onChanged: () => void
	onArchived?: () => void
}) {
	const { brand } = useAppConfig()
	const [title, setTitle] = useState(meeting.title)
	const [name, setName] = useState(meeting.name)
	const [theme, setTheme] = useState<string | null | undefined>(
		initialRoom ? initialRoom.theme : undefined,
	)
	const [hasCustom, setHasCustom] = useState(initialRoom?.hasCustomBackground ?? false)
	const [backgroundRev, setBackgroundRev] = useState<string | null>(
		initialRoom?.backgroundRev ?? null,
	)
	const [settings, setSettings] = useState<RoomSettingsValue>(
		initialRoom?.settings ?? DEFAULT_ROOM_SETTINGS,
	)
	const [subtitle, setSubtitle] = useState(initialRoom?.settings.subtitle ?? '')
	const [customColor, setCustomColor] = useState(initialRoom?.settings.accent ?? brand.accent)
	const [note, setNote] = useState<string | null>(null)
	const [linkNote, setLinkNote] = useState<string | null>(null)
	const [saving, setSaving] = useState(false)
	const colorTimer = useRef<number | null>(null)

	useEffect(() => {
		setTitle(meeting.title)
		setName(meeting.name)
	}, [meeting.title, meeting.name])

	useEffect(() => {
		if (initialRoom) {
			setTheme(initialRoom.theme)
			setHasCustom(initialRoom.hasCustomBackground)
			setBackgroundRev(initialRoom.backgroundRev)
			setSettings(initialRoom.settings)
			setSubtitle(initialRoom.settings.subtitle ?? '')
			setCustomColor(initialRoom.settings.accent ?? brand.accent)
			return
		}
		getRoom(meeting.id)
			.then((room) => {
				setTheme(room.theme)
				setHasCustom(room.hasCustomBackground)
				setBackgroundRev(room.backgroundRev)
				const loaded = room.settings ?? DEFAULT_ROOM_SETTINGS
				setSettings(loaded)
				setSubtitle(loaded.subtitle ?? '')
				setCustomColor(loaded.accent ?? brand.accent)
			})
			.catch(() => setTheme(null))
	}, [meeting.id, initialRoom, brand.accent])

	useEffect(() => {
		return () => {
			if (colorTimer.current !== null) clearTimeout(colorTimer.current)
		}
	}, [])

	async function save(changes: Changes, done: string) {
		setSaving(true)
		try {
			await updateRoom(meeting.id, changes)
			setNote(done)
			onChanged()
			return true
		} catch (error) {
			const code = error instanceof ApiError ? error.code : undefined
			setNote(
				code === 'name_taken'
					? 'Another room has that name. Pick another.'
					: code === 'invalid_name'
						? 'Use lowercase letters, numbers and hyphens, up to 32 characters.'
						: code === 'invalid_settings'
							? 'One of those settings was not valid.'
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

	function saveSubtitle(event: FormEvent) {
		event.preventDefault()
		const cleaned = subtitle.replace(/\s+/g, ' ').trim()
		setSubtitle(cleaned)
		setSettings((prev) => ({ ...prev, subtitle: cleaned || null }))
		save(
			{ settings: { subtitle: cleaned || null } },
			cleaned ? 'Subtitle saved.' : 'Subtitle cleared.',
		)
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

	async function chooseTheme(next: string | null) {
		const previous = theme
		setTheme(next)
		const saved = await save({ theme: next }, 'Theme saved. Anyone joining now sees it.')
		if (!saved) setTheme(previous)
	}

	async function chooseAccent(next: string | null) {
		const previous = settings.accent
		setSettings((prev) => ({ ...prev, accent: next }))
		setCustomColor(next ?? brand.accent)
		const saved = await save(
			{ settings: { accent: next } },
			next ? 'Room accent saved.' : 'Using site default accent.',
		)
		if (!saved) setSettings((prev) => ({ ...prev, accent: previous }))
	}

	function pickCustomAccent(hex: string) {
		setCustomColor(hex)
		setSettings((prev) => ({ ...prev, accent: hex }))
		if (colorTimer.current !== null) clearTimeout(colorTimer.current)
		colorTimer.current = window.setTimeout(() => {
			save({ settings: { accent: hex } }, 'Room accent saved.')
		}, 240)
	}

	async function applyPreset(presetId: string) {
		const preset = ROOM_PRESETS.find((p) => p.id === presetId)
		if (!preset) return
		const previous = settings
		setSettings((prev) => ({ ...prev, ...preset.settings }))
		const saved = await save({ settings: preset.settings }, `Applied “${preset.label}” preset.`)
		if (!saved) setSettings(previous)
	}

	async function toggleSection(key: keyof RoomSections) {
		const nextVal = !settings.sections[key]
		const previous = settings
		setSettings((prev) => ({ ...prev, sections: { ...prev.sections, [key]: nextVal } }))
		const saved = await save(
			{ settings: { sections: { [key]: nextVal } } },
			'Room sections updated.',
		)
		if (!saved) setSettings(previous)
	}

	async function toggleCallDefault(fieldKey: 'muteOnJoin' | 'cameraOffOnJoin') {
		const nextVal = !settings[fieldKey]
		const previous = settings
		setSettings((prev) => ({ ...prev, [fieldKey]: nextVal }))
		const saved = await save({ settings: { [fieldKey]: nextVal } }, 'Call join default updated.')
		if (!saved) setSettings(previous)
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
			onChanged()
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
			onChanged()
		} catch {
			setNote('Could not remove the custom background. Try again.')
		} finally {
			setSaving(false)
		}
	}

	async function resetLink() {
		if (
			!confirm('Reset the team link? The old one stops working, and you send everyone the new one.')
		)
			return
		setSaving(true)
		try {
			const link = await resetTeamLink(meeting.id)
			setLinkNote(
				`New link made, good until ${new Date(link.expiresAt).toLocaleDateString()}. Copy it to send it.`,
			)
			onChanged()
		} catch {
			setLinkNote('Could not reset the link. Try again.')
		} finally {
			setSaving(false)
		}
	}

	async function remove() {
		if (
			!confirm(
				`Remove “${meeting.title}”? Its team link stops working. You can restore it, as it was, for 30 days; then it's deleted for good with its files and recordings.`,
			)
		)
			return
		setSaving(true)
		try {
			await archiveMeeting(meeting.id)
			if (onArchived) onArchived()
			else onChanged()
		} catch (error) {
			alert(
				error instanceof ApiError && error.status === 409
					? 'A recording of this meeting is still running or saving. Stop it, wait a minute or two, then try again.'
					: 'Could not remove it. Try again.',
			)
		} finally {
			setSaving(false)
		}
	}

	const activePreset = matchingPresetId(settings)
	const subtitleChanged = subtitle.replace(/\s+/g, ' ').trim() !== (settings.subtitle ?? '')
	const isCustomAccent =
		Boolean(settings.accent) &&
		!ROOM_ACCENT_SWATCHES.some((s) => s.color.toLowerCase() === settings.accent?.toLowerCase())

	return (
		<div className="space-y-6 text-sm">
			<div className="space-y-2.5">
				<form onSubmit={rename} className="flex flex-wrap items-center gap-2">
					<label htmlFor={`title-${meeting.id}`} className="w-16 text-muted">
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

				<form onSubmit={saveSubtitle} className="flex flex-wrap items-center gap-2">
					<label htmlFor={`subtitle-${meeting.id}`} className="w-16 text-muted">
						Subtitle
					</label>
					<input
						id={`subtitle-${meeting.id}`}
						value={subtitle}
						onChange={(event) => setSubtitle(event.target.value)}
						placeholder="Short welcome line for this room"
						maxLength={120}
						className={`${field} min-w-0 flex-1`}
					/>
					<button type="submit" disabled={saving || !subtitleChanged} className={secondaryButton}>
						Save
					</button>
				</form>

				<form onSubmit={relink} className="flex flex-wrap items-center gap-2">
					<label htmlFor={`name-${meeting.id}`} className="w-16 text-muted">
						Link
					</label>
					<span className="flex min-w-0 flex-1 items-center gap-1">
						<span className="truncate text-muted">{location.host}/</span>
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
			</div>

			<div className="space-y-2.5">
				<div className="flex items-center justify-between gap-2">
					<span className="font-medium text-ink">Room theme</span>
					<div className="flex items-center gap-2">
						<label className={`${secondaryButton} cursor-pointer px-2.5 py-1 text-xs`}>
							Upload image
							<input
								type="file"
								accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp"
								disabled={saving}
								onChange={uploadCustom}
								className="sr-only"
							/>
						</label>
						{hasCustom && (
							<button
								type="button"
								onClick={deleteCustom}
								disabled={saving}
								className={`${quietButton} px-2 py-1 text-xs`}
							>
								Remove custom
							</button>
						)}
					</div>
				</div>

				<div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
					<ThemeCard
						label="Plain"
						selected={theme === null}
						disabled={theme === undefined || saving}
						onClick={() => chooseTheme(null)}
					>
						<div className="board-grid h-full w-full bg-board" />
					</ThemeCard>

					{ROOM_THEMES.map((option) => (
						<ThemeCard
							key={option.id}
							label={option.label}
							badge={option.animated ? 'Live' : undefined}
							selected={theme === option.id}
							disabled={theme === undefined || saving}
							onClick={() => chooseTheme(option.id)}
						>
							<img src={option.card} alt="" className="h-full w-full object-cover" />
						</ThemeCard>
					))}

					{hasCustom && (
						<ThemeCard
							label="Custom"
							selected={theme === CUSTOM_THEME}
							disabled={theme === undefined || saving}
							onClick={() => chooseTheme(CUSTOM_THEME)}
						>
							<img
								src={backgroundSrc(meeting.id, CUSTOM_THEME, backgroundRev)}
								alt=""
								className="h-full w-full object-cover"
							/>
						</ThemeCard>
					)}
				</div>
			</div>

			<div className="space-y-2">
				<span className="block font-medium text-ink">Room accent</span>
				<div className="flex flex-wrap items-center gap-2">
					<button
						type="button"
						disabled={saving}
						aria-pressed={settings.accent === null}
						onClick={() => chooseAccent(null)}
						className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
							settings.accent === null
								? 'border-brand-500 bg-brand-500/15 text-ink'
								: 'border-line bg-paper text-muted hover:text-ink'
						}`}
					>
						<span
							className="size-2.5 rounded-full"
							style={{ backgroundColor: brand.accent }}
							aria-hidden="true"
						/>
						Default
					</button>
					{ROOM_ACCENT_SWATCHES.map((swatch) => {
						const active = settings.accent?.toLowerCase() === swatch.color.toLowerCase()
						return (
							<button
								key={swatch.id}
								type="button"
								disabled={saving}
								aria-label={swatch.label}
								title={swatch.label}
								aria-pressed={active}
								onClick={() => chooseAccent(swatch.color)}
								className={`size-6 rounded-full border transition-transform hover:scale-110 ${
									active
										? 'border-ink ring-2 ring-brand-500 ring-offset-2 ring-offset-panel'
										: 'border-black/15 dark:border-white/20'
								}`}
								style={{ backgroundColor: swatch.color }}
							/>
						)
					})}
					<label
						title="Custom accent color"
						className={`relative inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
							isCustomAccent
								? 'border-brand-500 bg-brand-500/15 text-ink'
								: 'border-line bg-paper text-muted hover:text-ink'
						}`}
					>
						<span
							className="size-2.5 rounded-full border border-black/15"
							style={{ backgroundColor: customColor }}
							aria-hidden="true"
						/>
						Custom
						<input
							type="color"
							aria-label="Custom room accent color"
							value={customColor}
							disabled={saving}
							onChange={(event) => pickCustomAccent(event.target.value)}
							className="sr-only"
						/>
					</label>
				</div>
			</div>

			<div className="space-y-2.5">
				<span className="block font-medium text-ink">Room purpose & sections</span>
				<div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
					{ROOM_PRESETS.map((preset) => {
						const active = activePreset === preset.id
						return (
							<button
								key={preset.id}
								type="button"
								disabled={saving}
								aria-pressed={active}
								title={preset.summary}
								onClick={() => applyPreset(preset.id)}
								className={`rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
									active
										? 'border-brand-500 bg-brand-500/15 text-ink'
										: 'border-line bg-paper text-muted hover:text-ink'
								}`}
							>
								{preset.label}
							</button>
						)
					})}
				</div>

				<div className="flex flex-wrap gap-2 pt-0.5">
					{SECTION_TOGGLES.map((item) => {
						const enabled = settings.sections[item.key]
						return (
							<button
								key={item.key}
								type="button"
								disabled={saving}
								aria-pressed={enabled}
								onClick={() => toggleSection(item.key)}
								className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
									enabled
										? 'border-brand-500/70 bg-brand-500/15 text-ink'
										: 'border-line bg-paper text-muted line-through hover:text-ink'
								}`}
							>
								{item.label}
							</button>
						)
					})}
				</div>
			</div>

			<div className="space-y-2">
				<span className="block font-medium text-ink">Call join defaults</span>
				<div className="flex flex-wrap gap-4">
					<label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink">
						<input
							type="checkbox"
							checked={settings.muteOnJoin}
							disabled={saving}
							onChange={() => toggleCallDefault('muteOnJoin')}
							className="size-4 accent-brand-500"
						/>
						<span>Join muted by default</span>
					</label>
					<label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink">
						<input
							type="checkbox"
							checked={settings.cameraOffOnJoin}
							disabled={saving}
							onChange={() => toggleCallDefault('cameraOffOnJoin')}
							className="size-4 accent-brand-500"
						/>
						<span>Join with camera off</span>
					</label>
				</div>
			</div>

			{note && <p className="text-xs text-muted">{note}</p>}

			<div className="space-y-2 border-t border-line pt-4">
				<div className="flex flex-wrap gap-2">
					<button type="button" disabled={saving} onClick={resetLink} className={quietButton}>
						Reset team link
					</button>
					<button type="button" disabled={saving} onClick={remove} className={quietButton}>
						Remove meeting
					</button>
				</div>
				{linkNote && <p className="text-xs text-muted">{linkNote}</p>}
			</div>
		</div>
	)
}

function ThemeCard({
	label,
	badge,
	selected,
	disabled,
	onClick,
	children,
}: {
	label: string
	badge?: string
	selected: boolean
	disabled: boolean
	onClick: () => void
	children: React.ReactNode
}) {
	return (
		<button
			type="button"
			disabled={disabled}
			aria-pressed={selected}
			onClick={onClick}
			className={`group overflow-hidden rounded-lg border text-left transition-all disabled:opacity-60 ${
				selected
					? 'border-brand-500 ring-2 ring-brand-500/50'
					: 'border-line hover:border-brand-400/70'
			}`}
		>
			<div className="relative h-14 w-full overflow-hidden bg-board">
				{children}
				{badge && (
					<span className="absolute top-1.5 right-1.5 rounded-full bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-white uppercase ring-1 ring-white/20 backdrop-blur-sm">
						{badge}
					</span>
				)}
			</div>
			<div className="flex items-center justify-between bg-panel px-2 py-1 text-xs font-medium text-ink">
				<span className="truncate">{label}</span>
				{selected && <span className="size-1.5 rounded-full bg-brand-500" aria-hidden="true" />}
			</div>
		</button>
	)
}
