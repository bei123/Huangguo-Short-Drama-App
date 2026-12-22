// Node 24+，运行 node --test tests/relay.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRateLimiter, extractEndpoints, filterGoHomeBody, isBlockedUA } from '../relay/guard.mjs'
import worker from '../relay/cloudflare-worker.js'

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
