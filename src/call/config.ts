import type { UIConfig } from '@cloudflare/realtimekit-react-ui'

/**
 * Adjusts RealtimeKit's UI config so medium viewports (`md`, 768–1079 px:
 * tablets and half-screen laptops) keep the full three-section control bar and
 * More menu instead of collapsing screen share, chat and participants into
 * the phone layout. Strips `designTokens` so passing `config` to `RtkMeeting`
 * does not overwrite `MeetingPage`'s own design system tokens.
 */
export function tabletFriendlyConfig(base: UIConfig): UIConfig {
	const next: UIConfig = { ...base }
	delete next.designTokens
	if (base.root) {
		const root = { ...base.root }
		delete root['rtk-controlbar.md']
		delete root['rtk-more-toggle.activeMoreMenu.md']
		next.root = root
	}
	next.styles = {
		...base.styles,
		'rtk-controlbar.md': {
			display: 'grid',
			gridTemplateColumns: '1fr auto 1fr',
			gridTemplateRows: '1fr',
			alignItems: 'center',
			padding: '8px',
		},
	}
	return next
}
