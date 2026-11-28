import { useEffect, useState } from 'react'
import {
	deleteRecording,
	getRecordingLink,
	listRecordings,
	type Recording,
	recordingSrc,
	shareRecording,
} from '../api'
import { CopyLinkButton } from '../CopyLinkButton'
import { CopyIcon, PlayIcon, TrashIcon } from '../icons'
import { iconButton, quietButton, Section } from '../ui'

const when = new Intl.DateTimeFormat(undefined, {
	weekday: 'short',
	month: 'short',
	day: 'numeric',
	hour: 'numeric',
	minute: '2-digit',
})

/**
 * The room's recordings, newest first, played in place. The owner sees them
 * all and chooses which the team can watch; guests see only those.
 */
export function Recordings({
	meetingId,
	owner,
	recordingsEnabled,
}: {
	meetingId: string
	owner: boolean
	recordingsEnabled: boolean
}) {
	const [recordings, setRecordings] = useState<Recording[] | null>(null)
	const [failed, setFailed] = useState(false)
	const [playing, setPlaying] = useState<string | null>(null)

	const load = () =>
		listRecordings(meetingId)
			.then(setRecordings)
			.catch(() => setFailed(true))

	// biome-ignore lint/correctness/useExhaustiveDependencies: load once per meeting.
	useEffect(() => {
		load()
	}, [meetingId])

	// Previewing as a guest shows only what the team sees.
	const shown = owner ? recordings : recordings?.filter((recording) => recording.shared)
	if (!owner && !shown?.length) return null
	if (!recordingsEnabled && (!shown || shown.length === 0)) return null

	async function share(recording: Recording, shared: boolean) {
		setRecordings(
			(current) => current?.map((r) => (r.file === recording.file ? { ...r, shared } : r)) ?? null,
		)
		await shareRecording(meetingId, recording.file, shared).catch(() => {
			alert('Could not change who can watch it. Try again.')
		})
		load()
	}

	async function remove(recording: Recording) {
		if (!confirm('Delete this recording for good? Its links stop working.')) return
		await deleteRecording(meetingId, recording.file).catch(() => alert('Could not delete it.'))
		load()
	}

	return (
		<Section title="Recordings">
			{failed && <p className="text-sm text-muted">Could not load recordings.</p>}
			{!failed && !shown && <p className="text-sm text-muted">Loading recordings…</p>}
			{shown?.length === 0 && (
				<p className="text-sm text-muted">
					Recordings you make in a call land here. Switch one to “Team can watch” to show it on this
					page.
				</p>
			)}
			{shown && shown.length > 0 && (
				<ul className="divide-y divide-line border-y border-line">
					{shown.map((recording) => {
						const open = playing === recording.file
						return (
							<li key={recording.file} className="space-y-3 py-3">
								<div className="flex flex-wrap items-center gap-x-3 gap-y-2">
									<button
										type="button"
										onClick={() => setPlaying(open ? null : recording.file)}
										aria-expanded={open}
										aria-label={open ? 'Close the player' : 'Play'}
										className="grid size-10 shrink-0 place-content-center rounded-full bg-brand-500 text-white hover:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
									>
										{open ? (
											<span className="block size-3 rounded-[2px] bg-current" />
										) : (
											<PlayIcon className="size-4 translate-x-px" />
										)}
									</button>
									<div className="min-w-0 flex-1">
										<p className="font-medium tabular-nums">
											{when.format(new Date(recording.recordedAt))}
										</p>
										<p className="text-sm text-muted">{Math.round(recording.size / 1e6)} MB</p>
									</div>
									{owner && (
										<div className="flex items-center gap-1">
											<TeamSwitch
												on={recording.shared}
												onChange={(shared) => share(recording, shared)}
											/>
											<CopyLinkButton
												label="Link"
												title="Copy a link anyone can watch this recording with, for 30 days"
												getLink={() => getRecordingLink(meetingId, recording.file)}
												className={`${quietButton} text-sm`}
												icon={<CopyIcon />}
											/>
											<button
												type="button"
												onClick={() => remove(recording)}
												className={iconButton}
												aria-label="Delete recording"
												title="Delete recording"
											>
												<TrashIcon />
											</button>
										</div>
									)}
								</div>
								{open && (
									// biome-ignore lint/a11y/useMediaCaption: call recordings have no captions.
									<video
										src={recordingSrc(meetingId, recording.file)}
										controls
										autoPlay
										preload="metadata"
										className="aspect-video w-full rounded-xl bg-black"
									/>
								)}
							</li>
						)
					})}
				</ul>
			)}
		</Section>
	)
}

/** Whether the team can watch a recording. */
function TeamSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={on}
			onClick={() => onChange(!on)}
			className="inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
		>
			<span
				className={`relative h-5 w-9 rounded-full transition-colors ${on ? 'bg-brand-500' : 'bg-line'}`}
			>
				<span
					className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-4' : ''}`}
				/>
			</span>
			Team can watch
		</button>
	)
}
