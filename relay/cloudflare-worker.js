/**
 * Cloudflare Worker 版中转（边缘节点直连主站，一般无需自备代理）。
 * 部署：npx wrangler deploy
 *
 * /go-home          透传官方 JSON，但 permanent 去掉发布页/中转页
 * /api/site/go-home 同上
 * /routes           精简可用站点列表
 */
import {
	RATE_MAX,
	RATE_MAX_HEALTH,
	MAX_URL_LEN,
	createRateLimiter,
	extractEndpoints,
	filterGoHomeBody,
	isBlockedUA,
	securityHeaders
} from './guard.mjs'

const UPSTREAM = 'https://huangguoai.com/api/site/go-home'
const allowRate = createRateLimiter()

export default {
	async fetch(request) {
		const url = new URL(request.url)
		if ((request.url || '').length > MAX_URL_LEN) {
			return json({ status: 0, msg: 'uri too long' }, 414)
		}
		const path = url.pathname.replace(/\/+$/, '') || '/'
		const healthPath = path === '/' || path === '/health'
		const dataPath = path === '/go-home' || path === '/api/site/go-home' || path === '/routes'

		if (request.method === 'OPTIONS') {
			return new Response(null, {
				status: 204,
				headers: { ...corsHeaders(), ...securityHeaders() }
			})
		}

		if (request.method !== 'GET') {
			return json({ status: 0, msg: 'method not allowed' }, 405)
		}

		const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown'
		if (!allowRate(ip.split(',')[0].trim(), healthPath ? RATE_MAX_HEALTH : RATE_MAX)) {
			return json({ status: 0, msg: 'too many requests' }, 429)
		}

		if (healthPath) {
			return json({
				status: 1,
				service: 'hg-gohome-relay-cf'
			})
		}

		if (dataPath && isBlockedUA(request.headers.get('user-agent'))) {
			return json({ status: 0, msg: 'forbidden' }, 403)
		}

		if (dataPath) {
			try {
				const upstream = await fetch(UPSTREAM, {
					headers: {
						Accept: 'application/json',
						Referer: 'https://huangguoai.com/',
						'User-Agent': 'HuangguoRelayCF/1.0'
					}
				})
				const body = await upstream.text()
				if (upstream.status < 200 || upstream.status >= 300) {
					return json({ status: 0, msg: 'upstream fail' }, upstream.status)
				}

				if (path === '/routes') {
					const endpoints = extractEndpoints(body)
					return json({
						status: 1,
						updated_at: Date.now(),
						count: endpoints.length,
						endpoints
					})
				}

				const filtered = filterGoHomeBody(body)
				return new Response(filtered, {
					status: 200,
					headers: {
						'Content-Type': 'application/json; charset=utf-8',
						...corsHeaders(),
						...securityHeaders()
					}
				})
			} catch (_) {
				return json({ status: 0, msg: 'upstream fail' }, 502)
			}
		}

		return json({ status: 0, msg: 'not found' }, 404)
	}
}

function corsHeaders() {
	return {
		'Access-Control-Allow-Origin': '*',
		'Access-Control-Allow-Methods': 'GET, OPTIONS',
		'Access-Control-Allow-Headers': 'Accept, Content-Type'
	}
}

function json(obj, status = 200) {
	return new Response(JSON.stringify(obj), {
		status,
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			...corsHeaders(),
			...securityHeaders()
		}
	})
}
