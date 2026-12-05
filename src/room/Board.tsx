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
	'inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white/5 px-4 py-2.5 font-semibold text-white backdrop-blur-sm hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal'

/**
 * The top of a room page: the room's name and its next meeting, set large, and
 * the way into the call. Navy in light and dark alike, with the room's theme
 * art behind it, or a field grid when it has none.
 */
export function Board({ room, owner }: { room: Room; owner: boolean }) {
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
			className={`relative isolate overflow-hidden rounded-2xl bg-board text-white shadow-[0_1px_0_rgb(255_255_255/0.06)_inset] ${
				hasBackground && !animated ? 'bg-cover bg-center' : animated ? '' : 'board-grid'
			}`}
			style={
				hasBackground && !animated && room.theme
					? {
							backgroundImage: `radial-gradient(ellipse 50% 60% at center, rgb(5 10 24 / 0.8), rgb(5 10 24 / 0.25)), url(${backgroundSrc(room.meeting.id, room.theme, room.backgroundRev)})`,
						}
					: undefined
			}
		>
			{animated && (
				<div className="pointer-events-none absolute inset-0 -z-10">
					<PointCloud variant="constellation" accent={settings.accent} />
					<div
						aria-hidden="true"
						className="absolute inset-0 bg-[radial-gradient(ellipse_55%_60%_at_center,rgb(5_10_24/0.42),rgb(5_10_24/0.08))]"
					/>
				</div>
			)}
			<div
				className={`flex min-h-80 flex-col justify-between gap-10 px-6 py-8 sm:min-h-96 sm:px-10 sm:py-10 ${align} ${centered ? '[text-shadow:0_1px_3px_rgb(0_0_0/0.6)]' : ''}`}
			>
				<div>
					<h1 className="widest max-w-3xl text-balance text-3xl leading-[1.05] font-extrabold tracking-tight sm:text-5xl">
						{room.meeting.title}
					</h1>
					{settings.subtitle && (
						<p
							className={`mt-2.5 max-w-2xl text-sm font-medium text-white/80 sm:text-base ${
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
							<p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-white/80">
								{live ? (
									<span className="inline-flex items-center gap-2 rounded-full bg-signal px-3 py-1 font-bold text-board">
										<span className="live-dot size-2 rounded-full bg-board" />
										Live now
									</span>
								) : (
									<span>Next meeting</span>
								)}
								<span className="text-signal">
									{live ? `Started ${fromNow(start, now)}` : fromNow(start, now)}
								</span>
								{next.title !== room.meeting.title && <span>{next.title}</span>}
							</p>
							<p className="wide text-4xl leading-none font-extrabold tracking-tight tabular-nums sm:text-6xl">
								{live ? (
									<>Until {formatTime(endOf(next.start, next.minutes))}</>
								) : (
									<>
										{formatWeekday(start)}
										<span className="block text-white/85 sm:inline sm:pl-4">
											{formatTime(start)}
										</span>
									</>
								)}
							</p>
							<p className="text-base text-white/75 tabular-nums">
								{formatMonthDay(start)}, {formatTimes(next.start, next.minutes)} {zoneName(start)}
							</p>
						</>
					) : (
						<p className="wide text-2xl font-bold text-white/85 sm:text-3xl">
							No meeting scheduled yet
						</p>
					)}

					<div className={`mt-3 flex flex-wrap gap-2 ${centered ? 'justify-center' : ''}`}>
						<a
							href={`/m/${room.meeting.id}`}
							className="inline-flex items-center gap-2 rounded-lg bg-signal px-6 py-2.5 text-lg font-bold text-board shadow-[0_6px_20px_-6px_rgb(255_194_26/0.6)] hover:bg-[#ffd04d] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
						>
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
