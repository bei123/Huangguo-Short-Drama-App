/**
 * 黄果线路中转：在有代理/出境网络的服务器上跑，
 * App 先打这里拿 go-home，再本地测速选线，避免直连被墙的主站。
 *
 * 环境变量（可选覆盖）：
 *   PORT / BIND / UPSTREAM / CACHE_TTL_MS / HTTPS_PROXY / HTTP_PROXY
 *   RATE_MAX / RATE_MAX_HEALTH
 */
import http from 'node:http'
import { pathToFileURL } from 'node:url'
import { fetch as undiciFetch, ProxyAgent } from 'undici'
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

/** 默认走局域网代理；可用环境变量覆盖 */
const DEFAULT_PROXY = 'http://192.168.0.51:7897'

const PORT = Number(process.env.PORT || 8787)
const BIND = process.env.BIND || '127.0.0.1'
const UPSTREAM = (process.env.UPSTREAM || 'https://huangguoai.com/api/site/go-home').trim()
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS || 5 * 60 * 1000)
const PROXY = (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || DEFAULT_PROXY).trim()
const LIMIT_DATA = Number(process.env.RATE_MAX || RATE_MAX)
const LIMIT_HEALTH = Number(process.env.RATE_MAX_HEALTH || RATE_MAX_HEALTH)

const dispatcher = PROXY.length > 0 ? new ProxyAgent(PROXY) : undefined
const allowRate = createRateLimiter()

let cacheBody = ''
let cacheAt = 0
let cacheStatus = 0
let inflight = null

function cors(res) {
	res.setHeader('Access-Control-Allow-Origin', '*')
	res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
	res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type')
}

function applySecurity(res) {
	const headers = securityHeaders()
	for (const key of Object.keys(headers)) {
		res.setHeader(key, headers[key])
	}
}

function send(res, status, body, contentType = 'application/json; charset=utf-8') {
	cors(res)
	applySecurity(res)
	res.writeHead(status, {
		'Content-Type': contentType
	})
	res.end(body)
}

function clientIp(req) {
	// 只在本机反代后信任转发头，避免客户端伪造 IP 绕过限流
	if (BIND === '127.0.0.1' || BIND === '::1' || BIND === 'localhost') {
		const real = String(req.headers['x-real-ip'] || '').trim()
		if (real.length > 0) return real
		const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
		if (xff.length > 0) return xff
	}
	return req.socket.remoteAddress || 'unknown'
}

async function pullUpstream() {
	const now = Date.now()
	if (cacheBody && now - cacheAt < CACHE_TTL_MS && cacheStatus >= 200 && cacheStatus < 300) {
		return { status: cacheStatus, body: cacheBody, cached: true }
	}
	if (inflight) return inflight
	inflight = (async () => {
		const headers = {
			Accept: 'application/json',
			Referer: 'https://huangguoai.com/',
			'User-Agent': 'HuangguoRelay/1.0'
		}
		const opts = { method: 'GET', headers, bodyTimeout: 12000, headersTimeout: 12000 }
		if (dispatcher) opts.dispatcher = dispatcher
		const resp = await undiciFetch(UPSTREAM, opts)
		const body = await resp.text()
		if (resp.status >= 200 && resp.status < 300) {
			cacheStatus = resp.status
			cacheBody = body
			cacheAt = Date.now()
		}
		return { status: resp.status, body, cached: false }
	})().finally(() => {
		inflight = null
	})
	return inflight
}

async function handleGoHome(res) {
	try {
		const { status, body, cached } = await pullUpstream()
		const out = status >= 200 && status < 300 ? filterGoHomeBody(body) : body
		cors(res)
		applySecurity(res)
		res.writeHead(status, {
			'Content-Type': 'application/json; charset=utf-8',
			'X-HG-Relay-Cache': cached ? 'HIT' : 'MISS'
		})
		res.end(out)
	} catch (e) {
		console.error('[hg-relay] go-home upstream fail', e instanceof Error ? e.message : e)
		send(res, 502, JSON.stringify({ status: 0, msg: 'upstream fail' }))
	}
}

async function handleRoutes(res) {
	try {
		const { status, body } = await pullUpstream()
		if (status < 200 || status >= 300) {
			send(res, status, JSON.stringify({ status: 0, msg: 'upstream fail' }))
			return
		}
		const endpoints = extractEndpoints(body)
		send(
			res,
			200,
			JSON.stringify({
				status: 1,
				updated_at: Date.now(),
				count: endpoints.length,
				endpoints
			})
		)
	} catch (e) {
		console.error('[hg-relay] routes upstream fail', e instanceof Error ? e.message : e)
		send(res, 502, JSON.stringify({ status: 0, msg: 'upstream fail' }))
	}
}

export const server = http.createServer(async (req, res) => {
	const rawUrl = req.url || '/'
	if (rawUrl.length > MAX_URL_LEN) {
		send(res, 414, JSON.stringify({ status: 0, msg: 'uri too long' }))
		return
	}

	const url = new URL(rawUrl, 'http://localhost')
	const path = url.pathname.replace(/\/+$/, '') || '/'
	const ip = clientIp(req)
	const healthPath = path === '/' || path === '/health'
	const dataPath = path === '/go-home' || path === '/api/site/go-home' || path === '/routes'

	if (req.method === 'OPTIONS') {
		cors(res)
		applySecurity(res)
		res.writeHead(204)
		res.end()
		return
	}

	if (req.method !== 'GET') {
		send(res, 405, JSON.stringify({ status: 0, msg: 'method not allowed' }))
		return
	}

	if (!allowRate(ip, healthPath ? LIMIT_HEALTH : LIMIT_DATA)) {
		send(res, 429, JSON.stringify({ status: 0, msg: 'too many requests' }))
		return
	}

	if (healthPath) {
		send(
			res,
			200,
			JSON.stringify({
				status: 1,
				service: 'hg-gohome-relay'
			})
		)
		return
	}

	if (dataPath && isBlockedUA(req.headers['user-agent'])) {
		send(res, 403, JSON.stringify({ status: 0, msg: 'forbidden' }))
		return
	}

	if (path === '/go-home' || path === '/api/site/go-home') {
		await handleGoHome(res)
		return
	}

	if (path === '/routes') {
		await handleRoutes(res)
		return
	}

	send(res, 404, JSON.stringify({ status: 0, msg: 'not found' }))
})

server.headersTimeout = 10000
server.requestTimeout = 15000

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : ''
if (entry === import.meta.url) {
	server.listen(PORT, BIND, () => {
		console.log(`[hg-relay] http://${BIND}:${PORT}`)
		console.log(`[hg-relay] upstream=${UPSTREAM}`)
		console.log(`[hg-relay] proxy=${PROXY || '(direct)'}`)
	})
}
