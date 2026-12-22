/**
 * 中转共用防护：限流、拦截常见采集 UA、收敛对外信息。
 * App 的 /routes 请求带 WebView UA 和 Referer，不受采集规则影响。
 */

export const RATE_WINDOW_MS = 60 * 1000
export const RATE_MAX = 30
export const RATE_MAX_HEALTH = 60
export const MAX_URL_LEN = 2048

const BOT_UA = /(^curl\/|^wget\/|python-requests|python-urllib|scrapy|aiohttp|httpx\/|go-http-client|libwww-perl|bytespider|petalbot|semrush|ahrefsbot|mj12bot|dotbot)/i

export function isBlockedUA(ua) {
	const s = String(ua || '').trim()
	if (s.length == 0) return true
	return BOT_UA.test(s)
}

export function createRateLimiter() {
	const hits = new Map()

	function prune(now) {
		if (hits.size < 4000) return
		for (const [ip, arr] of hits) {
			const keep = arr.filter((t) => now - t < RATE_WINDOW_MS)
			if (keep.length == 0) hits.delete(ip)
			else hits.set(ip, keep)
		}
	}

	return function allow(ip, max) {
		const now = Date.now()
		prune(now)
		const key = ip || 'unknown'
		const arr = (hits.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS)
		if (arr.length >= max) {
			hits.set(key, arr)
			return false
		}
		arr.push(now)
		hits.set(key, arr)
		return true
	}
}

export function securityHeaders() {
	return {
		'X-Content-Type-Options': 'nosniff',
		'X-Frame-Options': 'DENY',
		'Referrer-Policy': 'no-referrer',
		'Cache-Control': 'public, max-age=60'
	}
}

export function isPublishPage(it, host) {
	const label = String(it?.label || '')
	const note = String(it?.note || '')
	const text = label + note
	if (/发布页|中转页/.test(text)) return true
	if (host.endsWith('.pages.dev')) return true
	if (host === 'huangguoai.ai' || host === 'www.huangguoai.ai') return true
	if (/^hgai\d+\.com$/i.test(host)) return true
	return false
}

export function pushEndpoint(out, seen, it) {
	let d = (it?.domain || it?.url || '').trim()
	if (!d) return
	if (!/^https?:\/\//i.test(d)) d = 'https://' + d
	d = d.replace(/\/+$/, '')
	const host = d.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase()
	if (!host || seen.has(host)) return
	if (isPublishPage(it, host)) return
	seen.add(host)
	out.push(d)
}

export function extractEndpoints(raw) {
	const out = []
	const seen = new Set()
	try {
		const obj = JSON.parse(raw)
		const data = obj?.data
		if (!data) return out
		if (Array.isArray(data.routes)) {
			for (const it of data.routes) pushEndpoint(out, seen, it)
		}
		if (Array.isArray(data.permanent)) {
			for (const it of data.permanent) pushEndpoint(out, seen, it)
		}
	} catch (_) {}
	return out
}

/** 透传结构，但 permanent 去掉发布页 */
export function filterGoHomeBody(raw) {
	try {
		const obj = JSON.parse(raw)
		const data = obj?.data
		if (!data || !Array.isArray(data.permanent)) {
			return raw
		}
		data.permanent = data.permanent.filter((it) => {
			let d = (it?.domain || it?.url || '').trim()
			if (!d) return false
			if (!/^https?:\/\//i.test(d)) d = 'https://' + d
			const host = d.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase()
			return !isPublishPage(it, host)
		})
		return JSON.stringify(obj)
	} catch (_) {
		return raw
	}
}
