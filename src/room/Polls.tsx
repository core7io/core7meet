import { type FormEvent, useState } from 'react'
import {
	answerPoll,
	createPoll,
	deletePoll,
	type Poll,
	type PollOption,
	type Room,
	scheduleMeeting,
	setPollClosed,
	updatePoll,
} from '../api'
import { loadName, saveName } from '../displayName'
import { CalendarIcon, PlusIcon } from '../icons'
import { card, field, primaryButton, quietButton, Section, secondaryButton } from '../ui'
import { formatLength, LENGTHS } from './Schedule'
import { formatSlot, fromLocalInput } from './time'

/**
 * Polls the owner sends the room, usually to find a time that suits everyone:
 * each person ticks the options that work, and everyone sees who picked what.
 */
export function Polls({
	room,
	owner,
	preview = false,
	onChanged,
}: {
	room: Room
	owner: boolean
	/** The owner is previewing the page as a guest: nothing is saved. */
	preview?: boolean
	onChanged: () => Promise<unknown>
}) {
	const [creating, setCreating] = useState(false)
	if (!owner && room.polls.length === 0) return null
	const ordered = [...room.polls].sort((a, b) => Number(a.closed) - Number(b.closed))

	return (
		<Section
			title="Polls"
			actions={
				owner &&
				!creating && (
					<button
						type="button"
						onClick={() => setCreating(true)}
						className={`${quietButton} text-sm`}
					>
						<PlusIcon />
						Poll
					</button>
				)
			}
		>
			{owner && creating && (
				<PollForm
					meetingId={room.meeting.id}
					onDone={async (saved) => {
						if (saved) await onChanged()
						setCreating(false)
					}}
				/>
			)}
			{ordered.length === 0 && !creating && (
				<p className="text-sm text-muted">
					Ask when people can meet: offer a few times and everyone ticks the ones that work.
				</p>
			)}
			<div className="space-y-4">
				{ordered.map((poll) => (
					<PollCard
						key={poll.id}
						poll={poll}
						room={room}
						owner={owner}
						preview={preview}
						onChanged={onChanged}
					/>
				))}
			</div>
		</Section>
	)
}

const optionText = (poll: Poll, option: PollOption) =>
	option.start ? formatSlot(option.start, poll.minutes) : (option.label ?? '')

function PollCard({
	poll,
	room,
	owner,
	preview,
	onChanged,
}: {
	poll: Poll
	room: Room
	owner: boolean
	preview: boolean
	onChanged: () => Promise<unknown>
}) {
	const mine = poll.answers.find((answer) => answer.mine)
	const [choices, setChoices] = useState<string[]>(mine?.choices ?? [])
	const [name, setName] = useState(mine?.name ?? loadName())
	const [note, setNote] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)
	const [editing, setEditing] = useState(false)
	const counts = poll.options.map(
		(o) => poll.answers.filter((a) => a.choices.includes(o.id)).length,
	)
	const most = Math.max(1, ...counts)

	if (owner && editing) {
		return (
			<PollForm
				meetingId={room.meeting.id}
				poll={poll}
				onDone={async (saved) => {
					if (saved) await onChanged()
					setEditing(false)
				}}
			/>
		)
	}

	function toggle(id: string) {
		setChoices((current) =>
			current.includes(id) ? current.filter((c) => c !== id) : [...current, id],
		)
		setNote(null)
	}

	async function submit(event: FormEvent) {
		event.preventDefault()
		if (preview) return
		setBusy(true)
		try {
			// Options the owner has removed since these were picked drop out.
			const current = choices.filter((c) => poll.options.some((o) => o.id === c))
			setChoices(current)
			await answerPoll(room.meeting.id, poll.id, name, current)
			saveName(name.trim())
			await onChanged()
			setNote('Saved. You can change your answer until the poll closes.')
		} catch {
			setNote('Could not save your answer. Try again.')
		} finally {
			setBusy(false)
		}
	}

	async function act(action: () => Promise<unknown>, failed: string) {
		try {
			await action()
		} catch {
			alert(failed)
		}
		await onChanged()
	}

	async function schedule(option: PollOption) {
		if (!option.start) return
		if (!confirm(`Schedule ${formatSlot(option.start, poll.minutes)} and close this poll?`)) return
		await act(async () => {
			await scheduleMeeting(room.meeting.id, {
				title: room.meeting.title,
				start: option.start as string,
				minutes: poll.minutes,
			})
			await setPollClosed(room.meeting.id, poll.id, true)
		}, 'Could not schedule it. Try again.')
	}

	return (
		<form onSubmit={submit} className={`${card} space-y-4 ${poll.closed ? 'opacity-80' : ''}`}>
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h3 className="heading text-lg font-semibold">{poll.question}</h3>
				<span className="text-sm text-muted">
					{poll.closed
						? 'Closed'
						: poll.answers.length === 1
							? '1 answer'
							: `${poll.answers.length} answers`}
				</span>
			</div>
			<ul className="space-y-2">
				{poll.options.map((option, n) => {
					const who = poll.answers.filter((a) => a.choices.includes(option.id))
					const count = counts[n] ?? 0
					const top = count > 0 && count === most
					const picked = choices.includes(option.id)
					const row = (
						<>
							<span
								aria-hidden
								className={`absolute inset-y-0 left-0 rounded-lg ${top ? 'bg-brand-500/25' : 'bg-brand-500/10'}`}
								style={{ width: `${(count / most) * 100}%` }}
							/>
							<span className="relative flex min-w-0 flex-1 items-center gap-3">
								<span className="min-w-0">
									<span className="block font-medium">{optionText(poll, option)}</span>
									{who.length > 0 && (
										<span className="block truncate text-xs text-muted">
											{who.map((a) => a.name).join(', ')}
										</span>
									)}
								</span>
							</span>
							<span
								className={`heading relative grid h-7 min-w-7 place-content-center rounded-full px-2 text-base font-semibold tabular-nums ${top ? 'bg-ink text-paper' : ''}`}
								title={top ? 'Most picked' : undefined}
							>
								{count}
							</span>
						</>
					)
					return (
						<li key={option.id} className="flex items-center gap-2">
							{poll.closed ? (
								<div className="relative flex min-h-12 flex-1 items-center gap-3 rounded-lg border border-line px-3 py-2">
									{row}
								</div>
							) : (
								<label
									className={`relative flex min-h-12 flex-1 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 ${picked ? 'border-brand-500' : 'border-line hover:border-muted'}`}
								>
									<input
										type="checkbox"
										checked={picked}
										onChange={() => toggle(option.id)}
										className="relative z-10 size-4 shrink-0 accent-brand-500"
									/>
									{row}
								</label>
							)}
							{owner && option.start && (
								<button
									type="button"
									onClick={() => schedule(option)}
									className={`${quietButton} text-sm`}
									title="Put this time on the schedule and close the poll"
									aria-label={`Schedule ${optionText(poll, option)}`}
								>
									<CalendarIcon />
									<span className="hidden sm:inline">Schedule</span>
								</button>
							)}
						</li>
					)
				})}
			</ul>
			{!poll.closed && (
				<div className="flex flex-wrap items-center gap-2 text-sm">
					<input
						value={name}
						onChange={(event) => setName(event.target.value)}
						placeholder="Your name"
						aria-label="Your name"
						required
						maxLength={40}
						className={`${field} min-w-0 flex-1 sm:max-w-56`}
					/>
					<button type="submit" disabled={busy || preview} className={primaryButton}>
						{mine ? 'Update my answer' : 'Send my answer'}
					</button>
					{preview && <span className="text-muted">Answers are off in the preview.</span>}
				</div>
			)}
			{note && <p className="text-sm text-muted">{note}</p>}
			{owner && (
				<div className="-mb-1 flex flex-wrap gap-1 border-t border-line pt-3 text-sm">
					<button type="button" onClick={() => setEditing(true)} className={quietButton}>
						Edit
					</button>
					<button
						type="button"
						onClick={() =>
							act(
								() => setPollClosed(room.meeting.id, poll.id, !poll.closed),
								'Could not change the poll.',
							)
						}
						className={quietButton}
					>
						{poll.closed ? 'Reopen' : 'Close poll'}
					</button>
					<button
						type="button"
						onClick={() =>
							confirm('Delete this poll and its answers?') &&
							act(() => deletePoll(room.meeting.id, poll.id), 'Could not delete the poll.')
						}
						className={quietButton}
					>
						Delete
					</button>
				</div>
			)}
		</form>
	)
}

/** An option being written: `id` when it's one the poll already has. */
type Draft = { id?: string; start?: string; label?: string }

/** Write a new poll, or change one (`poll`). */
function PollForm({
	meetingId,
	poll,
	onDone,
}: {
	meetingId: string
	poll?: Poll
	onDone: (saved: boolean) => void
}) {
	const [question, setQuestion] = useState(poll?.question ?? 'When can you meet?')
	const [minutes, setMinutes] = useState(poll?.minutes ?? 60)
	const [options, setOptions] = useState<Draft[]>(poll?.options ?? [])
	const [time, setTime] = useState('')
	const [label, setLabel] = useState('')
	const [busy, setBusy] = useState(false)
	const lengths = LENGTHS.includes(minutes) ? LENGTHS : [...LENGTHS, minutes].sort((a, b) => a - b)

	function addTime() {
		const start = fromLocalInput(time)
		if (start && !options.some((o) => o.start === start)) setOptions([...options, { start }])
	}

	function addLabel() {
		const text = label.trim()
		if (text) setOptions([...options, { label: text }])
		setLabel('')
	}

	// Times in order, then text answers as they were added.
	const sorted = [
		...options
			.filter((o) => o.start)
			.sort((a, b) => Date.parse(a.start ?? '') - Date.parse(b.start ?? '')),
		...options.filter((o) => !o.start),
	]

	async function submit(event: FormEvent) {
		event.preventDefault()
		if (options.length === 0) return alert('Add at least one time or answer.')
		if (poll) {
			const kept = new Set(options.map((o) => o.id))
			const dropped = poll.answers.filter((a) => a.choices.some((c) => !kept.has(c))).length
			if (
				dropped > 0 &&
				!confirm(
					`${dropped === 1 ? '1 person picked' : `${dropped} people picked`} an option you removed. Their picks for it will be lost. Save anyway?`,
				)
			)
				return
		}
		setBusy(true)
		try {
			const changes = { question, minutes, options: sorted }
			if (poll) await updatePoll(meetingId, poll.id, changes)
			else await createPoll(meetingId, changes)
			onDone(true)
		} catch {
			alert('Could not save the poll. Try again.')
			setBusy(false)
		}
	}

	return (
		<form onSubmit={submit} className={`${card} space-y-3 text-sm`}>
			<div className="flex flex-wrap gap-3">
				<label className="flex min-w-48 flex-1 flex-col gap-1">
					<span className="text-muted">Question</span>
					<input
						value={question}
						onChange={(event) => setQuestion(event.target.value)}
						required
						maxLength={120}
						className={field}
					/>
				</label>
				<label className="flex flex-col gap-1">
					<span className="text-muted">Each time lasts</span>
					<select
						value={minutes}
						onChange={(event) => setMinutes(Number(event.target.value))}
						className={field}
					>
						{lengths.map((length) => (
							<option key={length} value={length}>
								{formatLength(length)}
							</option>
						))}
					</select>
				</label>
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<input
					type="datetime-local"
					value={time}
					onChange={(event) => setTime(event.target.value)}
					aria-label="A time to offer"
					className={field}
				/>
				<button type="button" onClick={addTime} className={secondaryButton}>
					Add time
				</button>
				<span className="text-muted">or</span>
				<input
					value={label}
					onChange={(event) => setLabel(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === 'Enter') {
							event.preventDefault()
							addLabel()
						}
					}}
					placeholder="Another answer"
					maxLength={80}
					className={`${field} min-w-0 flex-1`}
				/>
				<button type="button" onClick={addLabel} className={secondaryButton}>
					Add
				</button>
			</div>
			{sorted.length > 0 && (
				<ul className="flex flex-wrap gap-2">
					{sorted.map((option) => (
						<li
							key={option.id ?? option.start ?? option.label}
							className="flex items-center gap-1 rounded-full border border-line bg-sunken py-1 pr-1 pl-3"
						>
							{option.start ? formatSlot(option.start, minutes) : option.label}
							<button
								type="button"
								onClick={() => setOptions(options.filter((o) => o !== option))}
								className="rounded-full px-2 text-muted hover:bg-line hover:text-ink"
								aria-label={`Remove ${option.start ? formatSlot(option.start, minutes) : option.label}`}
							>
								×
							</button>
						</li>
					))}
				</ul>
			)}
			<div className="flex gap-2">
				<button type="submit" disabled={busy} className={primaryButton}>
					{poll ? 'Save' : 'Send poll'}
				</button>
				<button type="button" onClick={() => onDone(false)} className={secondaryButton}>
					Cancel
				</button>
			</div>
		</form>
	)
}
