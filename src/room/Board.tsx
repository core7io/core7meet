import { useEffect, useState } from 'react'
import { backgroundSrc, DEFAULT_ROOM_SETTINGS, getTeamLink, type Room } from '../api'
import { CopyLinkButton } from '../CopyLinkButton'
import { CalendarIcon, CopyIcon } from '../icons'
import { PointCloud } from '../PointCloud'
import { findTheme, themeColors } from '../themes'
import {
	downloadCalendarFile,
	endOf,
	formatMonthDay,
	formatTime,
	formatTimes,
	formatWeekday,
	fromNow,
	zoneName,
} from './time'

/** The time now, updated every half minute so countdowns move. */
function useNow() {
	const [now, setNow] = useState(Date.now)
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000)
		return () => clearInterval(timer)
	}, [])
	return now
}

const boardButton =
	'inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/[0.06] px-4 py-2.5 font-medium text-white backdrop-blur-md transition-colors hover:bg-white/[0.12] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white'

/**
 * The top of a room page: the room's name and its next meeting, set large, and
 * the way into the call. Graphite in light and dark alike, with the room's
 * theme art behind it, or a field grid lit by the accent when it has none.
 */
export function Board({
	room,
	owner,
	onJoinCall,
}: {
	room: Room
	owner: boolean
	onJoinCall?: () => void
}) {
	const now = useNow()
	const settings = room.settings ?? DEFAULT_ROOM_SETTINGS
	const themeInfo = findTheme(room.theme)
	const animated = Boolean(themeInfo?.animated)
	const hasBackground = room.theme !== null && themeColors(room.theme) !== null
	const next = room.meetings.find((m) => endOf(m.start, m.minutes).getTime() > now)
	const start = next ? new Date(next.start) : null
	const live = start !== null && start.getTime() <= now
	const centered = hasBackground
	const align = centered ? 'items-center text-center' : 'items-start'

	return (
		<section
			aria-label="Next meeting"
			className={`relative isolate overflow-hidden rounded-2xl bg-board text-white shadow-[0_1px_0_rgb(255_255_255/0.07)_inset,0_24px_48px_-24px_rgb(0_0_0/0.45)] ring-1 ring-black/5 dark:ring-white/[0.06] ${
				hasBackground && !animated ? 'bg-cover bg-center' : animated ? '' : 'board-grid'
			}`}
			style={
				hasBackground && !animated && room.theme
					? {
							backgroundImage: `radial-gradient(ellipse 50% 60% at center, rgb(9 9 11 / 0.78), rgb(9 9 11 / 0.25)), url(${backgroundSrc(room.meeting.id, room.theme, room.backgroundRev)})`,
						}
					: undefined
			}
		>
			{animated && (
				<div className="pointer-events-none absolute inset-0 -z-10">
					<PointCloud variant="constellation" accent={settings.accent} />
					<div
						aria-hidden="true"
						className="absolute inset-0 bg-[radial-gradient(ellipse_55%_60%_at_center,rgb(9_9_11/0.55),rgb(9_9_11/0.1))]"
					/>
				</div>
			)}
			<div
				className={`flex min-h-80 flex-col justify-between gap-10 px-6 py-8 sm:min-h-96 sm:px-10 sm:py-10 ${align} ${centered ? '[text-shadow:0_1px_3px_rgb(0_0_0/0.6)]' : ''}`}
			>
				<div>
					<h1 className="display max-w-3xl text-balance text-3xl leading-[1.05] font-semibold sm:text-5xl">
						{room.meeting.title}
					</h1>
					{settings.subtitle && (
						<p
							className={`mt-3 max-w-2xl text-sm text-white/70 sm:text-base ${
								centered ? 'mx-auto' : ''
							}`}
						>
							{settings.subtitle}
						</p>
					)}
				</div>

				<div className={`flex flex-col gap-3 ${align}`}>
					{next && start ? (
						<>
							<p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white/65">
								{live ? (
									<span className="inline-flex items-center gap-2 rounded-full border border-signal/40 bg-signal/15 px-2.5 py-0.5 font-medium text-signal">
										<span className="live-dot size-1.5 rounded-full bg-current" />
										Live now
									</span>
								) : (
									<span>Next meeting</span>
								)}
								<span className="font-medium text-white">
									{live ? `Started ${fromNow(start, now)}` : fromNow(start, now)}
								</span>
								{next.title !== room.meeting.title && <span>{next.title}</span>}
							</p>
							<p className="display text-4xl leading-none font-medium tabular-nums sm:text-6xl">
								{live ? (
									<>Until {formatTime(endOf(next.start, next.minutes))}</>
								) : (
									<>
										{formatWeekday(start)}
										<span className="block text-white/55 sm:inline sm:pl-4">
											{formatTime(start)}
										</span>
									</>
								)}
							</p>
							<p className="text-sm text-white/60 tabular-nums sm:text-base">
								{formatMonthDay(start)}, {formatTimes(next.start, next.minutes)} {zoneName(start)}
							</p>
						</>
					) : (
						<p className="heading text-2xl font-medium text-white/80 sm:text-3xl">
							No meeting scheduled yet
						</p>
					)}

					<div className={`mt-3 flex flex-wrap gap-2 ${centered ? 'justify-center' : ''}`}>
						<a
							href={`/m/${room.meeting.id}`}
							onClick={(event) => {
								if (
									!onJoinCall ||
									event.defaultPrevented ||
									event.button !== 0 ||
									event.metaKey ||
									event.ctrlKey ||
									event.shiftKey ||
									event.altKey
								) {
									return
								}
								event.preventDefault()
								onJoinCall()
							}}
							className="inline-flex items-center gap-2 rounded-lg bg-white px-6 py-2.5 font-semibold text-zinc-950 [text-shadow:none] shadow-[0_8px_24px_-8px_rgb(0_0_0/0.6)] transition-colors hover:bg-white/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
						>
							<span className="size-2 rounded-full bg-brand-500" aria-hidden="true" />
							Join call
						</a>
						{next && (
							<button
								type="button"
								onClick={() =>
									downloadCalendarFile({
										...next,
										url: room.link ?? `${location.origin}/${room.meeting.name}`,
									})
								}
								className={boardButton}
							>
								<CalendarIcon />
								Add to calendar
							</button>
						)}
						{owner && (
							<CopyLinkButton
								label="Copy team link"
								title="Copy the link guests open this room with. It stays the same until you reset it."
								getLink={() => getTeamLink(room.meeting.id)}
								className={boardButton}
								icon={<CopyIcon />}
							/>
						)}
					</div>
				</div>
			</div>
		</section>
	)
}
