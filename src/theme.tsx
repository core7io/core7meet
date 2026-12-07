import { useEffect, useState } from 'react'
import { MonitorIcon, MoonIcon, SunIcon } from './icons'
import { iconButton } from './ui'

/**
 * Light and dark themes. The page follows the system until someone picks one
 * with the theme button; the choice is saved in this browser. MeetingPage
 * gives RealtimeKit's meeting screen the same theme.
 */

type Choice = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

const STORAGE_KEY = 'theme'
const systemDark = () => matchMedia('(prefers-color-scheme: dark)')

function readChoice(): Choice {
	try {
		const saved = localStorage.getItem(STORAGE_KEY)
		return saved === 'light' || saved === 'dark' ? saved : 'system'
	} catch {
		return 'system'
	}
}

function resolve(choice: Choice): Theme {
	if (choice !== 'system') return choice
	return systemDark().matches ? 'dark' : 'light'
}

function apply(theme: Theme) {
	document.documentElement.dataset.theme = theme
	const color = theme === 'dark' ? '#09090b' : '#fafafa'
	for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
		meta.content = color
	}
}

/** The current choice, kept applied to the page and the meeting screen. */
export function useTheme() {
	const [choice, setChoice] = useState<Choice>(readChoice)
	const [theme, setTheme] = useState<Theme>(() => resolve(readChoice()))

	useEffect(() => {
		const show = () => {
			const next = resolve(choice)
			apply(next)
			setTheme(next)
		}
		show()
		if (choice !== 'system') return
		const media = systemDark()
		const follow = show
		media.addEventListener('change', follow)
		return () => media.removeEventListener('change', follow)
	}, [choice])

	const choose = (next: Choice) => {
		try {
			if (next === 'system') localStorage.removeItem(STORAGE_KEY)
			else localStorage.setItem(STORAGE_KEY, next)
		} catch {
			// Storage is blocked; the choice lasts until the page reloads.
		}
		setChoice(next)
	}
	return { choice, choose, theme }
}

const NEXT: Record<Choice, Choice> = { system: 'light', light: 'dark', dark: 'system' }
const LABEL: Record<Choice, string> = { system: 'System', light: 'Light', dark: 'Dark' }
const ICON: Record<Choice, typeof SunIcon> = {
	system: MonitorIcon,
	light: SunIcon,
	dark: MoonIcon,
}

/** Cycles the theme: System, Light, Dark. */
export function ThemeButton({
	choice,
	onChoose,
}: {
	choice: Choice
	onChoose: (choice: Choice) => void
}) {
	const Glyph = ICON[choice]
	return (
		<button
			type="button"
			title={`Theme: ${LABEL[choice]} (change)`}
			aria-label={`Theme: ${LABEL[choice]}`}
			onClick={() => onChoose(NEXT[choice])}
			className={iconButton}
		>
			<Glyph />
		</button>
	)
}
