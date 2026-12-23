// Node 24+，运行 node --test tests/relay.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRateLimiter, extractEndpoints, filterGoHomeBody, isBlockedUA, isPublishPage } from '../relay/guard.mjs'
import worker from '../relay/cloudflare-worker.js'
import { server } from '../relay/server.mjs'

test('拦截空 UA 和常见采集客户端', () => {
	assert.equal(isBlockedUA(''), true)
	assert.equal(isBlockedUA('curl/8.5.0'), true)
	assert.equal(isBlockedUA('python-requests/2.32.0'), true)
	assert.equal(isBlockedUA('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36'), false)
})

test('限流在窗口内超过上限后拒绝', () => {
	const allow = createRateLimiter()
	assert.equal(allow('1.1.1.1', 2), true)
	assert.equal(allow('1.1.1.1', 2), true)
	assert.equal(allow('1.1.1.1', 2), false)
	assert.equal(allow('2.2.2.2', 2), true)
})

test('线路名单和 go-home 都去掉发布页', () => {
	const raw = JSON.stringify({
		data: {
			routes: [{ domain: 'a.example' }],
			permanent: [
				{ domain: 'huangguoai.com' },
				{ domain: 'huangguoai.ai', label: '发布页' },
				{ domain: 'hgai60.com' },
				{ domain: 'huang-guo.pages.dev' }
			]
		}
	})
	assert.deepEqual(extractEndpoints(raw), ['https://a.example', 'https://huangguoai.com'])
	const filtered = JSON.parse(filterGoHomeBody(raw))
	assert.deepEqual(filtered.data.permanent.map((it) => it.domain), ['huangguoai.com'])
})

test('Worker 拒绝非 GET、采集 UA，健康检查不暴露上游', async () => {
	const post = await worker.fetch(new Request('https://relay.example/routes', { method: 'POST' }))
	assert.equal(post.status, 405)

	const bot = await worker.fetch(new Request('https://relay.example/routes', {
		headers: { 'User-Agent': 'curl/8.5.0', 'CF-Connecting-IP': '9.9.9.9' }
	}))
	assert.equal(bot.status, 403)

	const health = await worker.fetch(new Request('https://relay.example/health', {
		headers: { 'User-Agent': 'curl/8.5.0', 'CF-Connecting-IP': '8.8.8.8' }
	}))
	assert.equal(health.status, 200)
	const body = await health.json()
	assert.equal(body.service, 'hg-gohome-relay-cf')
	assert.equal(body.upstream, undefined)
	assert.equal(body.paths, undefined)
})

test('发布页识别覆盖中转域名、pages.dev 和 hgai 备用域', () => {
	assert.equal(isPublishPage({ label: '中转页' }, 'ok.example'), true)
	assert.equal(isPublishPage({}, 'foo.pages.dev'), true)
	assert.equal(isPublishPage({}, 'www.huangguoai.ai'), true)
	assert.equal(isPublishPage({}, 'hgai12.com'), true)
	assert.equal(isPublishPage({}, 'huangguoai.com'), false)
	assert.deepEqual(extractEndpoints('not-json'), [])
	assert.equal(filterGoHomeBody('not-json'), 'not-json')
})

test('Node 中转拒绝采集请求，健康检查不暴露上游，并按反代 IP 限流', async () => {
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
	const { port } = server.address()
	const base = `http://127.0.0.1:${port}`
	const browserUA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36'

	try {
		const health = await fetch(`${base}/health`, { headers: { 'User-Agent': 'curl/8.5.0' } })
		assert.equal(health.status, 200)
		const healthBody = await health.json()
		assert.equal(healthBody.service, 'hg-gohome-relay')
		assert.equal(healthBody.upstream, undefined)
		assert.equal(healthBody.paths, undefined)

		const post = await fetch(`${base}/routes`, { method: 'POST', headers: { 'User-Agent': browserUA } })
		assert.equal(post.status, 405)

		const bot = await fetch(`${base}/routes`, {
			headers: { 'User-Agent': 'curl/8.5.0', 'X-Real-IP': '9.9.9.9' }
		})
		assert.equal(bot.status, 403)

		const tooLong = await fetch(`${base}/${'a'.repeat(2100)}`, { headers: { 'User-Agent': browserUA } })
		assert.equal(tooLong.status, 414)

		// 名单接口上限 30 次/分钟；采集 UA 会在打上游前被拦下，适合测限流
		let last = 403
		for (let i = 0; i < 30; i++) {
			const resp = await fetch(`${base}/routes`, {
				headers: { 'User-Agent': 'curl/8.5.0', 'X-Real-IP': '3.3.3.3' }
			})
			last = resp.status
		}
		assert.equal(last, 403)

		const over = await fetch(`${base}/routes`, {
			headers: { 'User-Agent': 'curl/8.5.0', 'X-Real-IP': '3.3.3.3' }
		})
		assert.equal(over.status, 429)

		const otherIp = await fetch(`${base}/routes`, {
			headers: { 'User-Agent': 'curl/8.5.0', 'X-Real-IP': '4.4.4.4' }
		})
		assert.equal(otherIp.status, 403)

		let blocked = 200
		for (let i = 0; i < 61; i++) {
			const resp = await fetch(`${base}/health`, {
				headers: { 'User-Agent': browserUA, 'X-Real-IP': '5.5.5.5' }
			})
			blocked = resp.status
		}
		assert.equal(blocked, 429)
	} finally {
		await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
	}
})
