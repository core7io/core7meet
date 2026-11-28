import { type FormEvent, useState } from 'react'
import {
	type Room,
	type ScheduledMeeting,
	scheduleMeeting,
	unscheduleMeeting,
	updateScheduledMeeting,
} from '../api'
import { CalendarIcon, EditIcon, PlusIcon, TrashIcon } from '../icons'
import {
	card,
	field,
	iconButton,
	primaryButton,
	quietButton,
	Section,
	secondaryButton,
} from '../ui'
import {
	downloadCalendarFile,
	endOf,
	formatTimes,
	fromLocalInput,
	toLocalInput,
	zoneName,
} from './time'

export const LENGTHS = [30, 45, 60, 90, 120]

const shortWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const shortMonth = new Intl.DateTimeFormat(undefined, { month: 'short' })

/** The room's scheduled meetings: what's coming up, a month at a glance, and what's past. */
export function Schedule({
	room,
	owner,
	onChanged,
}: {
	room: Room
	owner: boolean
	onChanged: () => Promise<unknown>
}) {
	const [adding, setAdding] = useState(false)
	const [editing, setEditing] = useState<string | null>(null)
	const now = Date.now()
	const upcoming = room.meetings.filter((m) => endOf(m.start, m.minutes).getTime() > now)
	const past = room.meetings.filter((m) => endOf(m.start, m.minutes).getTime() <= now).reverse()

	if (!owner && room.meetings.length === 0) return null

	async function remove(meeting: ScheduledMeeting) {
		if (!confirm(`Take “${meeting.title}” off the schedule?`)) return
		await unscheduleMeeting(room.meeting.id, meeting.id).catch(() => alert('Could not remove it.'))
		await onChanged()
	}

	const done = async (saved: boolean) => {
		if (saved) await onChanged()
		setAdding(false)
		setEditing(null)
	}

	const list = (meetings: ScheduledMeeting[], highlightFirst: boolean) => (
		<ol className="space-y-1">
			{meetings.map((meeting, n) => {
				if (owner && editing === meeting.id) {
					return (
						<li key={meeting.id}>
							<ScheduleForm room={room} meeting={meeting} onDone={done} />
						</li>
					)
				}
				const start = new Date(meeting.start)
				const first = highlightFirst && n === 0
				return (
					<li
						key={meeting.id}
						className={`flex items-center gap-3 rounded-xl py-2 pr-1 pl-3 ${first ? 'bg-panel shadow-[inset_3px_0_0_var(--signal)] ring-1 ring-line' : ''}`}
					>
						<div className="w-11 shrink-0 text-center leading-none">
							<div className="text-xs text-muted">{shortWeekday.format(start)}</div>
							<div className="wide mt-1 text-2xl font-extrabold tabular-nums">
								{start.getDate()}
							</div>
							<div className="mt-0.5 text-xs text-muted">{shortMonth.format(start)}</div>
						</div>
						<div className="min-w-0 flex-1">
							<p className="truncate font-semibold">{meeting.title}</p>
							<p className="text-sm text-muted tabular-nums">
								{formatTimes(meeting.start, meeting.minutes)} {zoneName(start)}
							</p>
						</div>
						<div className="flex items-center">
							<button
								type="button"
								onClick={() =>
									downloadCalendarFile({
										...meeting,
										url: room.link ?? `${location.origin}/${room.meeting.name}`,
									})
								}
								className={iconButton}
								aria-label={`Add “${meeting.title}” to your calendar`}
								title="Add to calendar"
							>
								<CalendarIcon />
							</button>
							{owner && (
								<>
									<button
										type="button"
										onClick={() => setEditing(meeting.id)}
										className={iconButton}
										aria-label={`Change “${meeting.title}”`}
										title="Change"
									>
										<EditIcon />
									</button>
									<button
										type="button"
										onClick={() => remove(meeting)}
										className={iconButton}
										aria-label={`Take “${meeting.title}” off the schedule`}
										title="Remove"
									>
										<TrashIcon />
									</button>
								</>
							)}
						</div>
					</li>
				)
			})}
		</ol>
	)

	return (
		<Section
			title="Schedule"
			actions={
				owner &&
				!adding && (
					<button
						type="button"
						onClick={() => setAdding(true)}
						className={`${quietButton} text-sm`}
					>
						<PlusIcon />
						Meeting
					</button>
				)
			}
		>
			{owner && adding && <ScheduleForm room={room} onDone={done} />}
			{upcoming.length ? (
				list(upcoming, true)
			) : (
				<p className="text-sm text-muted">
					{owner
						? 'Nothing scheduled. Add a meeting so the team knows when to join.'
						: 'Nothing scheduled yet.'}
				</p>
			)}
			<MonthCalendar meetings={room.meetings} />
			{past.length > 0 && (
				<details className="text-sm">
					<summary className="cursor-pointer text-muted hover:text-ink">
						Past meetings ({past.length})
					</summary>
					<div className="mt-2 opacity-80">{list(past.slice(0, 20), false)}</div>
				</details>
			)}
		</Section>
	)
}

/** Schedule a meeting, or change one (`meeting`). */
function ScheduleForm({
	room,
	meeting,
	onDone,
}: {
	room: Room
	meeting?: ScheduledMeeting
	onDone: (saved: boolean) => void
}) {
	const [title, setTitle] = useState(meeting?.title ?? room.meeting.title)
	const [start, setStart] = useState(meeting ? toLocalInput(meeting.start) : '')
	const [minutes, setMinutes] = useState(meeting?.minutes ?? 60)
	const [busy, setBusy] = useState(false)
	const lengths = LENGTHS.includes(minutes) ? LENGTHS : [...LENGTHS, minutes].sort((a, b) => a - b)

	async function submit(event: FormEvent) {
		event.preventDefault()
		const at = fromLocalInput(start)
		if (!at) return
		setBusy(true)
		try {
			const changes = { title, start: at, minutes }
			if (meeting) await updateScheduledMeeting(room.meeting.id, meeting.id, changes)
			else await scheduleMeeting(room.meeting.id, changes)
			onDone(true)
		} catch {
			alert('Could not save it. Try again.')
			setBusy(false)
		}
	}

	return (
		<form onSubmit={submit} className={`${card} space-y-3 text-sm`}>
			<label className="flex flex-col gap-1">
				<span className="text-muted">Title</span>
				<input
					value={title}
					onChange={(event) => setTitle(event.target.value)}
					required
					maxLength={80}
					className={field}
				/>
			</label>
			<div className="flex flex-wrap gap-3">
				<label className="flex min-w-0 flex-1 flex-col gap-1">
					<span className="text-muted">Starts</span>
					<input
						type="datetime-local"
						value={start}
						onChange={(event) => setStart(event.target.value)}
						required
						className={field}
					/>
				</label>
				<label className="flex flex-col gap-1">
					<span className="text-muted">Length</span>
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
			<div className="flex gap-2">
				<button type="submit" disabled={busy} className={primaryButton}>
					{meeting ? 'Save' : 'Add to schedule'}
				</button>
				<button type="button" onClick={() => onDone(false)} className={secondaryButton}>
					Cancel
				</button>
			</div>
		</form>
	)
}

export const formatLength = (minutes: number) =>
	minutes < 60 ? `${minutes} min` : `${Math.round((minutes / 60) * 100) / 100} hr`

/** One month, with the days that have meetings marked; arrows move between months. */
function MonthCalendar({ meetings }: { meetings: ScheduledMeeting[] }) {
	const today = new Date()
	const [month, setMonth] = useState(() => {
		const next = meetings.find((m) => endOf(m.start, m.minutes) > today)
		const shown = next ? new Date(next.start) : today
		return new Date(shown.getFullYear(), shown.getMonth(), 1)
	})
	const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
	const lead = month.getDay()
	const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
	const busy = new Set(meetings.map((m) => dayKey(new Date(m.start))))
	const weekdays = Array.from({ length: 7 }, (_, n) =>
		new Date(2026, 10, 1 + n).toLocaleDateString(undefined, { weekday: 'narrow' }),
	)
	const move = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1))

	return (
		<div className="rounded-xl border border-line p-3 text-sm">
			<div className="mb-2 flex items-center justify-between">
				<button
					type="button"
					onClick={() => move(-1)}
					className={iconButton}
					aria-label="Previous month"
				>
					‹
				</button>
				<span className="font-semibold">
					{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
				</span>
				<button
					type="button"
					onClick={() => move(1)}
					className={iconButton}
					aria-label="Next month"
				>
					›
				</button>
			</div>
			<div className="grid grid-cols-7 gap-1 text-center tabular-nums">
				{weekdays.map((weekday, n) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: weekday letters repeat.
					<span key={n} className="text-xs text-muted">
						{weekday}
					</span>
				))}
				{Array.from({ length: lead }, (_, n) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: blank cells before the 1st.
					<span key={`blank-${n}`} />
				))}
				{Array.from({ length: days }, (_, n) => {
					const date = new Date(month.getFullYear(), month.getMonth(), n + 1)
					const isToday = dayKey(date) === dayKey(today)
					const hasMeeting = busy.has(dayKey(date))
					return (
						<span
							key={date.getDate()}
							className={`grid aspect-square place-content-center rounded-lg ${
								hasMeeting
									? 'bg-board font-bold text-signal dark:bg-signal/15'
									: isToday
										? 'font-semibold text-brand-ink ring-1 ring-brand-500/60'
										: 'text-ink/80'
							}`}
						>
							{date.getDate()}
						</span>
					)
				})}
			</div>
		</div>
	)
}
