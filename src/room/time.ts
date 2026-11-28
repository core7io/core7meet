import { getAppConfig } from '../brand'

/**
 * Times on a room page. The Worker stores UTC; everyone sees their own time
 * zone, and the owner enters times in theirs.
 */

const day = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' })
const monthDay = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric' })
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

export const endOf = (start: string, minutes: number) =>
	new Date(Date.parse(start) + minutes * 60_000)

/** This browser's short name for its time zone at `date`, such as "EST". */
export const zoneName = (date: Date) =>
	zone.formatToParts(date).find((part) => part.type === 'timeZoneName')?.value ?? ''

/** "5:00 – 6:30 PM", or "11:00 PM – 12:30 AM" past midnight, without the dates. */
export function formatTimes(start: string, minutes: number) {
	const from = new Date(start)
	const to = endOf(start, minutes)
	return from.toDateString() === to.toDateString()
		? time.formatRange(from, to)
		: `${time.format(from)} – ${time.format(to)}`
}

/** "Tue, Nov 18, 5:00 – 6:30 PM EST" */
export function formatSlot(start: string, minutes: number) {
	const from = new Date(start)
	return `${day.format(from)}, ${formatTimes(start, minutes)} ${zoneName(from)}`.trim()
}

export const formatDay = (date: Date) => day.format(date)
export const formatWeekday = (date: Date) => weekday.format(date)
export const formatMonthDay = (date: Date) => monthDay.format(date)
export const formatTime = (date: Date) => time.format(date)

/** "in 3 hours", "tomorrow", "12 minutes ago": how far `date` is from `now`. */
export function fromNow(date: Date, now: number) {
	const minutes = Math.round((date.getTime() - now) / 60_000)
	if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute')
	const hours = Math.round(minutes / 60)
	if (Math.abs(hours) < 24) return relative.format(hours, 'hour')
	const today = new Date(now)
	const days = Math.round(
		(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() -
			new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) /
			86_400_000,
	)
	return relative.format(days, 'day')
}

/** A `<input type="datetime-local">` value, read in this browser's time zone, as ISO. */
export function fromLocalInput(value: string) {
	const date = new Date(value)
	return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** An ISO time as a `<input type="datetime-local">` value in this browser's time zone. */
export function toLocalInput(iso: string) {
	const date = new Date(iso)
	const pad = (n: number) => String(n).padStart(2, '0')
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Download an .ics file that adds the meeting to the viewer's calendar. */
export function downloadCalendarFile(meeting: {
	id: string
	title: string
	start: string
	minutes: number
	url: string
}) {
	const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
	const text = (value: string) => value.replace(/[;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n')
	const prodId =
		getAppConfig()
			.brand.name.replace(/[\r\n;]+/g, ' ')
			.trim() || 'Meet'
	const lines = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		`PRODID:-//${prodId}//EN`,
		'BEGIN:VEVENT',
		`UID:${meeting.id}@${location.host}`,
		`DTSTAMP:${stamp(new Date())}`,
		`DTSTART:${stamp(new Date(meeting.start))}`,
		`DTEND:${stamp(endOf(meeting.start, meeting.minutes))}`,
		`SUMMARY:${text(meeting.title)}`,
		`DESCRIPTION:${text(`Join: ${meeting.url}`)}`,
		`URL:${meeting.url}`,
		'END:VEVENT',
		'END:VCALENDAR',
	]
	const blob = new Blob([`${lines.join('\r\n')}\r\n`], { type: 'text/calendar' })
	const link = document.createElement('a')
	link.href = URL.createObjectURL(blob)
	link.download = `${meeting.title.replace(/[^\w -]+/g, '').trim() || 'meeting'}.ics`
	link.click()
	setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}
