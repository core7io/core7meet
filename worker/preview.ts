import { publicConfig } from './config'
import { isBuiltinThemeId } from './themes'

/**
 * Serves HTML pages with runtime brand/feature configuration (`window.__MEET_CONFIG__`)
 * and brand metadata. Room links (`/<name>`) also get their title and a generic card
 * for link previews; custom room backgrounds are never exposed publicly.
 */

export function webManifest(env: Env): Response {
	const { brand } = publicConfig(env)
	const icons = brand.logo
		? [{ src: brand.logo, sizes: 'any' }]
		: [
				{ src: '/android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
				{ src: '/android-chrome-512x512.png', sizes: '512x512', type: 'image/png' },
			]
	return Response.json(
		{
			name: brand.name,
			short_name: brand.name,
			icons,
			theme_color: '#09090b',
			background_color: '#09090b',
			display: 'standalone',
		},
		{
			headers: {
				'Content-Type': 'application/manifest+json; charset=utf-8',
				'Cache-Control': 'no-cache',
			},
		},
	)
}

export function appPage(env: Env, response: Response, requestUrl?: string) {
	if (!requestUrl) return transformHtml(env, response)
	const url = new URL(requestUrl)
	const origin = url.origin
	const config = publicConfig(env)
	const tags = openGraphTags([
		['og:type', 'website'],
		['og:site_name', config.brand.name],
		['og:title', config.brand.name],
		['og:description', 'Simple video meeting rooms with agendas, schedules, polls, and files.'],
		['og:url', `${origin}${url.pathname}`],
		['og:image', `${origin}/cards/default.png`],
		['og:image:width', '1200'],
		['og:image:height', '630'],
	])
	return transformHtml(env, response, undefined, tags)
}

export async function roomPage(
	env: Env,
	request: Request,
	room: { title: string; theme: string | null },
) {
	const origin = new URL(request.url).origin
	const app = await env.ASSETS.fetch(new Request(new URL('/', origin)))
	const config = publicConfig(env)
	const card = `${origin}/cards/${room.theme && isBuiltinThemeId(room.theme) ? room.theme : 'default'}.png`
	const tags = openGraphTags([
		['og:type', 'website'],
		['og:site_name', config.brand.name],
		['og:title', room.title],
		['og:description', `Join ${room.title} on ${config.brand.name}.`],
		['og:url', `${origin}${new URL(request.url).pathname}`],
		['og:image', card],
		['og:image:width', '1200'],
		['og:image:height', '630'],
	])
	return transformHtml(env, app, room.title, tags)
}

function openGraphTags(entries: Array<[string, string]>) {
	return entries
		.map(([property, content]) => `<meta property="${property}" content="${escapeHtml(content)}">`)
		.concat('<meta name="twitter:card" content="summary_large_image">')
		.join('')
}

function transformHtml(env: Env, response: Response, title?: string, extraHead = '') {
	const config = publicConfig(env)
	const rewriter = new HTMLRewriter()
		.on('title', { element: (el) => void el.setInnerContent(title ?? config.brand.name) })
		.on('meta[name="application-name"], meta[name="apple-mobile-web-app-title"]', {
			element: (el) => void el.setAttribute('content', config.brand.name),
		})
		.on('head', {
			element: (el) =>
				void el.append(`<script>window.__MEET_CONFIG__=${safeJson(config)}</script>${extraHead}`, {
					html: true,
				}),
		})
	if (config.brand.logo) {
		const logo = config.brand.logo
		rewriter.on('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]', {
			element: (el) => {
				el.setAttribute('href', logo)
				el.removeAttribute('type')
			},
		})
	}
	const page = rewriter.transform(response)
	const headers = new Headers(page.headers)
	headers.delete('ETag')
	headers.set('Cache-Control', 'no-cache')
	return new Response(page.body, { status: response.status, headers })
}

function safeJson(value: unknown) {
	return JSON.stringify(value)
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/&/g, '\\u0026')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029')
}

function escapeHtml(text: string | undefined = '') {
	return text.replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
	)
}
