/** Serving R2 objects to browsers: recordings and room files. */

/**
 * The object as a response, honouring a Range header so video can seek, and
 * If-None-Match so a cached copy can be checked; null if it is missing.
 * `headers` are added to the response; without a Cache-Control among them,
 * nothing is cached.
 */
export async function serveObject(
	bucket: R2Bucket,
	key: string,
	request: Request,
	headers: Headers,
) {
	const head = await bucket.head(key)
	if (!head) return null
	headers.set('Accept-Ranges', 'bytes')
	if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'private, no-store')
	headers.set('ETag', head.httpEtag)
	if (request.headers.get('If-None-Match') === head.httpEtag) {
		return new Response(null, { status: 304, headers })
	}
	const range = parseRange(request.headers.get('Range'), head.size)
	if (range === 'unsatisfiable') {
		headers.set('Content-Range', `bytes */${head.size}`)
		return new Response(null, { status: 416, headers })
	}
	const object = await bucket.get(key, range ? { range } : {})
	if (!object) return null
	if (!range) {
		headers.set('Content-Length', String(object.size))
		return new Response(object.body, { headers })
	}
	const end = range.offset + range.length - 1
	headers.set('Content-Range', `bytes ${range.offset}-${end}/${head.size}`)
	headers.set('Content-Length', String(range.length))
	return new Response(object.body, { status: 206, headers })
}

/**
 * One byte range from a Range header (`bytes=a-b`, `bytes=a-` or `bytes=-n`),
 * clamped to the file. Null means send the whole file: no header, or one this
 * doesn't handle (several ranges, other units). Unsatisfiable means it asks
 * only for bytes past the end.
 */
export function parseRange(
	header: string | null,
	size: number,
): { offset: number; length: number } | 'unsatisfiable' | null {
	const match = header?.trim().match(/^bytes=(\d*)-(\d*)$/)
	if (!match) return null
	const [, first, last] = match
	if (first === '' && last === '') return null
	if (first === '') {
		const suffix = Math.min(Number(last), size)
		return suffix > 0 ? { offset: size - suffix, length: suffix } : 'unsatisfiable'
	}
	const offset = Number(first)
	if (offset >= size) return 'unsatisfiable'
	const end = last === '' ? size - 1 : Math.min(Number(last), size - 1)
	if (end < offset) return null
	return { offset, length: end - offset + 1 }
}

/** Delete every object under the prefix. */
export async function deletePrefix(bucket: R2Bucket, prefix: string) {
	let cursor: string | undefined
	do {
		const listed = await bucket.list({ prefix, cursor })
		if (listed.objects.length) await bucket.delete(listed.objects.map((o) => o.key))
		cursor = listed.truncated ? listed.cursor : undefined
	} while (cursor)
}
