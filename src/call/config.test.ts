import type { UIConfig } from '@cloudflare/realtimekit-react-ui'
import { describe, expect, it } from 'vitest'
import { tabletFriendlyConfig } from './config'

describe('tabletFriendlyConfig', () => {
	it('keeps the full control bar on md viewports without mutating base or leaving designTokens', () => {
		const base: UIConfig = {
			designTokens: { theme: 'darkest' },
			styles: {
				'rtk-controlbar': { display: 'grid', padding: '8px' },
				'rtk-controlbar.md': { display: 'flex', position: 'relative' },
			},
			root: {
				'rtk-controlbar': {
					states: ['activeMoreMenu'],
					children: ['div#controlbar-left', 'div#controlbar-center', 'div#controlbar-right'],
				},
				'rtk-controlbar.sm': ['div#controlbar-mobile'],
				'rtk-controlbar.md': ['div#controlbar-mobile'],
				'rtk-more-toggle.activeMoreMenu.sm': ['rtk-chat-toggle'],
				'rtk-more-toggle.activeMoreMenu.md': ['rtk-chat-toggle'],
			},
		}

		const result = tabletFriendlyConfig(base)

		expect(result.designTokens).toBeUndefined()
		expect(result.root?.['rtk-controlbar.md']).toBeUndefined()
		expect(result.root?.['rtk-more-toggle.activeMoreMenu.md']).toBeUndefined()
		expect(result.root?.['rtk-controlbar.sm']).toEqual(['div#controlbar-mobile'])
		expect(result.root?.['rtk-more-toggle.activeMoreMenu.sm']).toEqual(['rtk-chat-toggle'])
		expect(result.styles?.['rtk-controlbar.md']).toEqual({
			display: 'grid',
			gridTemplateColumns: '1fr auto 1fr',
			gridTemplateRows: '1fr',
			alignItems: 'center',
			padding: '8px',
		})

		// Input remains untouched.
		expect(base.designTokens).toEqual({ theme: 'darkest' })
		expect(base.root?.['rtk-controlbar.md']).toEqual(['div#controlbar-mobile'])
	})
})
