import type RealtimeKitClient from '@cloudflare/realtimekit'
import { useEffect, useState } from 'react'
import { getTeamLink } from '../api'
import { CopyLinkButton } from '../CopyLinkButton'
import { CloseIcon, LinkIcon } from '../icons'
import { iconButton, secondaryButton } from '../ui'

/** How long someone is alone before the card shows, so it doesn't flash while the call fills in. */
const SETTLE_MS = 1500

/**
 * While nobody else is in the call: says so, so whoever is waiting knows
 * they're in the right place, and gives the owner the team link to send. It
 * goes when someone joins and can be closed until then.
 */
export function AloneCard({
	client,
	inCall,
	owner,
	meetingId,
	hidden,
}: {
	client: RealtimeKitClient | undefined
	inCall: boolean
	owner: boolean
	meetingId: string
	/** Keep it out of the way, such as while presenting. */
	hidden: boolean
}) {
	const alone = useAlone(client, inCall)
	const [closed, setClosed] = useState(false)
	// Closed for this wait only: once someone has come, it shows if they all leave.
	useEffect(() => {
		if (!alone) setClosed(false)
	}, [alone])

	if (!alone || closed || hidden) return null
	return (
		<div className="pointer-events-none absolute inset-x-0 top-16 z-20 flex justify-center px-4">
			<section
				aria-label="Waiting for others"
				className="call-hint pointer-events-auto relative w-full max-w-sm rounded-xl border border-line bg-panel/95 p-4 pr-12 text-ink shadow-lg backdrop-blur"
			>
				<p className="font-medium">You’re the only one here</p>
				<p className="mt-0.5 text-sm text-muted">
					{owner
						? 'Send the team link to invite people.'
						: 'Others will appear here when they join.'}
				</p>
				{owner && (
					<CopyLinkButton
						label="Copy team link"
						title="Copy the link guests open this room with."
						getLink={() => getTeamLink(meetingId)}
						className={`${secondaryButton} mt-3 text-sm`}
						icon={<LinkIcon />}
					/>
				)}
				<button
					type="button"
					aria-label="Close"
					onClick={() => setClosed(true)}
					className={`${iconButton} absolute top-2 right-2`}
				>
					<CloseIcon />
				</button>
			</section>
		</div>
	)
}

/** Whether nobody else has been in the call for a moment. */
function useAlone(client: RealtimeKitClient | undefined, inCall: boolean) {
	const [alone, setAlone] = useState(false)
	useEffect(() => {
		if (!client || !inCall) return
		const { joined } = client.participants
		let timer: ReturnType<typeof setTimeout> | undefined
		const update = () => {
			clearTimeout(timer)
			if (joined.size > 0) setAlone(false)
			else timer = setTimeout(() => setAlone(joined.size === 0), SETTLE_MS)
		}
		update()
		joined.on('participantJoined', update)
		joined.on('participantLeft', update)
		joined.on('participantsCleared', update)
		return () => {
			clearTimeout(timer)
			joined.off('participantJoined', update)
			joined.off('participantLeft', update)
			joined.off('participantsCleared', update)
			setAlone(false)
		}
	}, [client, inCall])
	return alone
}
