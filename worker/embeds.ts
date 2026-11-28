/**
 * Which links can be shown on a room page rather than only linked to: videos
 * and Google files, rewritten to each service's own embeddable address. Other
 * sites mostly refuse to be framed, so they stay links.
 */

/** Services that embed, for telling the owner. */
export const EMBEDDABLE = 'YouTube, Vimeo, Loom, and Google Docs, Slides, Sheets, Forms and Drive'

const ID = /^[\w-]+$/

/** The address to frame for this link, or null if it can't be shown on the page. */
export function embedUrl(link: string): string | null {
	let url: URL
	try {
		url = new URL(link)
	} catch {
		return null
	}
	if (url.protocol !== 'https:') return null
	const host = url.hostname.replace(/^(www|m)\./, '')
	const path = url.pathname.split('/').filter(Boolean)
	const id = (value: string | null | undefined) => (value && ID.test(value) ? value : null)

	if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
		const video = id(
			url.searchParams.get('v') ??
				(['embed', 'shorts', 'live'].includes(path[0] ?? '') ? path[1] : null),
		)
		return video && `https://www.youtube-nocookie.com/embed/${video}`
	}
	if (host === 'youtu.be') {
		const video = id(path[0])
		return video && `https://www.youtube-nocookie.com/embed/${video}`
	}
	if (host === 'vimeo.com' || host === 'player.vimeo.com') {
		const parts = path[0] === 'video' ? path.slice(1) : path
		if (!/^\d+$/.test(parts[0] ?? '')) return null
		// Unlisted videos carry a hash, in the path or as `h`.
		const hash = id(url.searchParams.get('h') ?? parts[1])
		return `https://player.vimeo.com/video/${parts[0]}${hash ? `?h=${hash}` : ''}`
	}
	if (host === 'loom.com' && ['share', 'embed'].includes(path[0] ?? '')) {
		const video = id(path[1])
		return video && `https://www.loom.com/embed/${video}`
	}
	if (host === 'docs.google.com') return googleDocsEmbed(path)
	if (host === 'drive.google.com' && path[0] === 'file' && path[1] === 'd') {
		const file = id(path[2])
		return file && `https://drive.google.com/file/d/${file}/preview`
	}
	return null
}

/**
 * docs.google.com/<kind>/d/<id>/… for files shared by link, and
 * docs.google.com/<kind>/d/e/<id>/… for files published to the web.
 */
function googleDocsEmbed(path: string[]) {
	const [kind, d, first, second] = path
	if (d !== 'd' || !kind) return null
	const published = first === 'e'
	const file = published ? second : first
	if (!file || !ID.test(file)) return null
	const base = `https://docs.google.com/${kind}/d/${published ? 'e/' : ''}${file}`
	if (kind === 'forms') return `${base}/viewform?embedded=true`
	if (!['document', 'presentation', 'spreadsheets', 'drawings'].includes(kind)) return null
	if (!published) return `${base}/preview`
	if (kind === 'presentation') return `${base}/embed`
	if (kind === 'spreadsheets') return `${base}/pubhtml?widget=true&headers=false`
	return `${base}/pub?embedded=true`
}
