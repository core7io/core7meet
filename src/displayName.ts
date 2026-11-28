/** The name this browser last used in a call or a poll, kept between visits. */

const KEY = 'displayName'

export function loadName() {
	try {
		return localStorage.getItem(KEY) ?? ''
	} catch {
		// Storage is blocked; they'll type it.
		return ''
	}
}

export function saveName(name: string) {
	try {
		localStorage.setItem(KEY, name)
	} catch {
		// Storage is blocked; they'll type it again next time.
	}
}
