import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react'
import {
	type ArchivedMeeting,
	createMeeting,
	deleteArchivedMeeting,
	getMe,
	getTeamLink,
	listArchivedMeetings,
	listMeetings,
	type Meeting,
	restoreMeeting,
} from './api'
import { parentLabel, useAppConfig } from './brand'
import { CopyLinkButton } from './CopyLinkButton'
import { LandingPage } from './LandingPage'
import { Logo } from './Logo'
import { RoomSettings } from './RoomSettings'
import { SignInSettings } from './SignInSettings'
import { ROOM_PRESETS } from './themes'
import { field, Notice, primaryButton, quietButton, Section } from './ui'

/** The owner's meetings: start, join, share, manage and remove them. */
export function HomePage({ themeButton }: { themeButton: ReactNode }) {
	const { brand } = useAppConfig()
	const parent = parentLabel(brand)
	const [meetings, setMeetings] = useState<Meeting[] | null>(null)
	const [archived, setArchived] = useState<ArchivedMeeting[]>([])
	const [signedOut, setSignedOut] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const [email, setEmail] = useState<string | null>(null)

	const load = useCallback(async () => {
		try {
			setMeetings(await listMeetings())
			setArchived(await listArchivedMeetings().catch(() => []))
		} catch {
			setError('Could not load your meetings. Reload to try again.')
		}
	}, [])

	useEffect(() => {
		document.title = brand.name
		getMe()
			.then((me) => {
				if (!me) {
					setSignedOut(true)
					return
				}
				if (me.role === 'guest') {
					if (me.name) return location.replace(`/${me.name}`)
					setSignedOut(true)
					return
				}
				setEmail(me.email)
				return load()
			})
			.catch(() => setError(`Could not reach ${brand.name}. Reload to try again.`))
	}, [brand.name, load])

	if (signedOut) return <LandingPage themeButton={themeButton} signedIn={false} />

	return (
		<div className="flex min-h-full flex-col">
			<header className="flex items-center justify-between gap-2 p-3 text-sm">
				{brand.parentUrl && parent ? (
					<a href={brand.parentUrl} className={`${quietButton} whitespace-nowrap`}>
						← {parent}
					</a>
				) : (
					<span />
				)}
				<div className="flex items-center gap-1">
					<a href="/welcome" className={`${quietButton} whitespace-nowrap`}>
						Landing
					</a>
					{themeButton}
				</div>
			</header>
			<main className="mx-auto w-full max-w-xl flex-1 space-y-8 px-4 pb-12">
				<Logo mode={meetings === null && !error ? 'loading' : 'settled'} />
				{error && <Notice>{error}</Notice>}
				{meetings === null && !error && <p className="text-sm text-muted">Loading…</p>}
				{meetings && (
					<>
						<NewMeetingForm />
						<section className="space-y-3">
							<h2 className="heading text-lg font-semibold">Your meetings</h2>
							{meetings.length === 0 ? (
								<p className="text-sm text-muted">No meetings yet.</p>
							) : (
								<ul className="divide-y divide-line rounded-xl border border-line bg-panel shadow-xs">
									{meetings.map((meeting) => (
										<MeetingRow key={meeting.id} meeting={meeting} onChanged={load} />
									))}
								</ul>
							)}
						</section>
						{archived.length > 0 && <Archived meetings={archived} onChanged={load} />}
						{email && <SignInSettings email={email} />}
					</>
				)}
			</main>
		</div>
	)
}

function NewMeetingForm() {
	const [title, setTitle] = useState('')
	const [presetId, setPresetId] = useState('team')
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState(false)
	const chosen = ROOM_PRESETS.find((preset) => preset.id === presetId) ?? ROOM_PRESETS[0]

	async function submit(event: FormEvent) {
		event.preventDefault()
		setBusy(true)
		setError(false)
		try {
			const init = presetId === 'team' || !chosen ? undefined : { settings: chosen.settings }
			const meeting = await createMeeting(title, init)
			location.assign(`/${meeting.name}`)
		} catch {
			setError(true)
			setBusy(false)
		}
	}

	return (
		<form onSubmit={submit} className="space-y-2.5">
			<label htmlFor="title" className="block text-sm font-semibold">
				New meeting
			</label>
			<div className="flex gap-2">
				<input
					id="title"
					value={title}
					onChange={(event) => setTitle(event.target.value)}
					placeholder="Weekly team sync"
					maxLength={80}
					className={`${field} min-w-0 flex-1 py-2`}
				/>
				<button type="submit" disabled={busy} className={primaryButton}>
					Start
				</button>
			</div>
			<div className="flex flex-wrap items-center gap-1.5 text-xs">
				<span className="text-muted">Setup:</span>
				{ROOM_PRESETS.map((preset) => (
					<button
						key={preset.id}
						type="button"
						aria-pressed={presetId === preset.id}
						title={preset.summary}
						onClick={() => setPresetId(preset.id)}
						className={`rounded-full border px-2.5 py-0.5 font-medium transition-colors ${
							presetId === preset.id
								? 'border-brand-500 bg-brand-500/15 text-ink'
								: 'border-line bg-panel text-muted hover:text-ink'
						}`}
					>
						{preset.label}
					</button>
				))}
			</div>
			{error && <Notice>Could not start the meeting. Try again.</Notice>}
		</form>
	)
}

function MeetingRow({ meeting, onChanged }: { meeting: Meeting; onChanged: () => void }) {
	const [settingsOpen, setSettingsOpen] = useState(false)

	return (
		<li className="space-y-2 p-3">
			<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
				<a href={`/${meeting.name}`} className="min-w-0 flex-1 font-medium hover:underline">
					{meeting.title}
					<span className="block text-xs font-normal text-muted">
						{location.host}/{meeting.name}
					</span>
				</a>
				<div className="flex items-center gap-2 text-sm">
					<a href={`/m/${meeting.id}`} className={`${primaryButton} px-3 py-1.5`}>
						Join
					</a>
					<CopyLinkButton
						label="Copy team link"
						title="Copy the link guests open this room with. It stays the same until you reset it."
						getLink={() => getTeamLink(meeting.id)}
					/>
				</div>
			</div>
			<details
				className="text-sm"
				open={settingsOpen}
				onToggle={(event) => setSettingsOpen(event.currentTarget.open)}
			>
				<summary className="cursor-pointer text-muted">Room settings</summary>
				{settingsOpen && (
					<div className="pt-3">
						<RoomSettings meeting={meeting} onChanged={onChanged} onArchived={onChanged} />
					</div>
				)}
			</details>
		</li>
	)
}

/** Removed meetings the owner can still restore, until each one's deleteAt. */
function Archived({ meetings, onChanged }: { meetings: ArchivedMeeting[]; onChanged: () => void }) {
	async function restore(meeting: ArchivedMeeting) {
		await restoreMeeting(meeting.id).catch(() => alert('Could not restore it. Try again.'))
		onChanged()
	}

	async function deleteNow(meeting: ArchivedMeeting) {
		if (
			!confirm(
				`Delete “${meeting.title}” for good now? Its room, files and recordings can't be brought back.`,
			)
		)
			return
		await deleteArchivedMeeting(meeting.id).catch(() => alert('Could not delete it. Try again.'))
		onChanged()
	}

	return (
		<Section title="Removed meetings">
			<ul className="divide-y divide-line rounded-xl border border-line bg-panel text-sm">
				{meetings.map((meeting) => (
					<li key={meeting.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
						<span className="min-w-0 flex-1">
							<span className="block font-medium">{meeting.title}</span>
							<span className="block text-xs text-muted">
								{meeting.deleteAt
									? `Deleted for good on ${new Date(meeting.deleteAt).toLocaleDateString()}`
									: 'Removal didn’t finish. Restore it, then remove it again if you want.'}
							</span>
						</span>
						<button type="button" onClick={() => restore(meeting)} className={quietButton}>
							Restore
						</button>
						<button type="button" onClick={() => deleteNow(meeting)} className={quietButton}>
							Delete now
						</button>
					</li>
				))}
			</ul>
		</Section>
	)
}
