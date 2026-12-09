import { type ReactNode, useState } from 'react'
import type { SharedLink } from './api'
import { secondaryButton } from './ui'

/**
 * Copies a link the Worker makes on click, such as a meeting's team link or a
 * recording link.
 */
export function CopyLinkButton({
	label,
	ariaLabel,
	title,
	getLink,
	className = secondaryButton,
	icon,
}: {
	label: ReactNode
	ariaLabel?: string
	title: string
	getLink: () => Promise<SharedLink>
	/** The button's classes, in place of the usual secondary button's. */
	className?: string
	icon?: ReactNode
}) {
	const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

	async function copy() {
		const url = getLink().then((link) => link.url)
		try {
			// Start the clipboard write within the click: Safari refuses one that
			// begins after awaiting the request, so hand it the pending link.
			if (typeof ClipboardItem !== 'undefined') {
				const text = url.then((link) => new Blob([link], { type: 'text/plain' }))
				await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })])
			} else {
				await navigator.clipboard.writeText(await url)
			}
			setState('copied')
		} catch {
			// The clipboard refused; show the link so it can be copied by hand.
			const link = await url.catch(() => null)
			if (link) prompt('Copy this link:', link)
			setState(link ? 'idle' : 'failed')
		}
		setTimeout(() => setState('idle'), 2500)
	}

	return (
		<button
			type="button"
			aria-label={state === 'idle' ? ariaLabel : undefined}
			onClick={copy}
			title={title}
			className={className}
		>
			{icon}
			{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}
		</button>
	)
}
