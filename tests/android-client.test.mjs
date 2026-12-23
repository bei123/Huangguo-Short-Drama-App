// Node 24+，运行 node --test tests/android-client.test.mjs。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'

function load(path, names, env = {}) {
  let source = readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  if (path.endsWith('.uvue')) source = source.split('<script setup lang="uts">')[1].split('</script>')[0]
  source = source.replace(/^\s*import\s+\{[^}]*\}\s+from\s+'[^']+'/gm, '').replace(/^export /gm, '')
  const code = stripTypeScriptTypes(source)
  return runInNewContext(code + '\n;({' + names + '})', {
    setTimeout, clearTimeout, Map, Promise, JSON, Date, ...env
  }, { filename: path })
}

function card(id, title = 't') {
  return { id, title, cover: 'c', score: 0, hot: 0, episode_count: 1, is_finished: false, tags: [] }
}

test('列表去重、相同封面列表判断和底栏状态互斥', () => {
  const listState = load('common/ui/list-state.uts', 'appendUniqueCards,sameCardList,listFooterText')
  const merged = listState.appendUniqueCards([card('1'), card('2')], [card('2'), card('3')])
  assert.deepEqual(Array.from(merged.map(item => item.id)), ['1', '2', '3'])
  assert.equal(listState.sameCardList([card('1')], [card('1')]), true)
  assert.equal(listState.sameCardList([card('1')], [card('2')]), false)
  assert.equal(listState.listFooterText(true, false, true, 4), '加载更多…')
  assert.equal(listState.listFooterText(false, true, true, 4), '加载失败，点击重试')
  assert.equal(listState.listFooterText(false, false, false, 4), '已经到底了')
  assert.equal(listState.listFooterText(false, false, true, 4), '')
})

test('启动调度等首页可交互后再跑第二阶段，后台不启动预取', async () => {
  const calls = []
  const runtime = load('common/app/startup-scheduler.uts',
    'startAppRuntime,markHomeInteractive,setAppBackground,stopAppRuntime', {
      selectFastestEndpoint: () => calls.push('probe'),
      refreshCoverHosts: () => calls.push('cover'),
      warmFeedRecommend: () => calls.push('prefetch'),
      pauseFeedPrefetch: on => calls.push(on ? 'pause' : 'resume'),
      checkAppUpdate: () => calls.push('update'),
      scanCoverCacheIdle: () => calls.push('scan')
    })
  runtime.startAppRuntime()
  runtime.startAppRuntime()
  assert.deepEqual(calls, [])
  runtime.setAppBackground(true)
  runtime.markHomeInteractive()
  assert.deepEqual(calls, ['pause'])
  runtime.setAppBackground(false)
  assert.deepEqual(calls, ['pause', 'resume', 'probe', 'cover', 'prefetch'])
  runtime.stopAppRuntime()
})

test('信息流切换分类后旧请求不得覆盖新列表，分页失败可重试', async () => {
  const pending = []
  const hooks = {}
  const listState = load('common/ui/list-state.uts', 'appendUniqueCards,listFooterText')
  const errors = load('common/http/error-message.uts', 'loadFailText')
  const page = load('pages/feed/feed.uvue',
    'mode,items,loading,loadError,moreError,page,pages,reload,loadMore,switchMode,retryMore', {
      ...listState, ...errors,
      ref: value => ({ value }),
      computed: get => ({ get value() { return get() } }),
      refreshLayout: () => {},
      gridCardSize: () => [100, 133, 2],
      isLoggedIn: () => true,
      fetchFeedRecommend: () => {
        const job = Promise.withResolvers()
        pending.push({ kind: 'recommend', job })
        return job.promise
      },
      fetchFeedToday: () => {
        const job = Promise.withResolvers()
        pending.push({ kind: 'today', job })
        return job.promise
      },
      fetchFollowingVideos: async () => ({ items: [], page: 1, pages: 1, total: 0 }),
      onLoad: fn => { hooks.load = fn },
      onShow: fn => { hooks.show = fn },
      onUnload: fn => { hooks.unload = fn }
    })
  hooks.load()
  assert.equal(pending[0].kind, 'recommend')
  page.switchMode('today')
  assert.equal(pending[1].kind, 'today')
  pending[1].job.resolve({ items: [card('today')], page: 1, pages: 2, total: 2 })
  await pending[1].job.promise
  pending[0].job.resolve({ items: [card('old')], page: 1, pages: 1, total: 1 })
  await pending[0].job.promise
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(page.mode.value, 'today')
  assert.deepEqual(Array.from(page.items.value.map(item => item.id)), ['today'])
  assert.equal(page.loading.value, false)

  const more = page.loadMore()
  pending[2].job.reject(new Error('offline'))
  await more
  assert.equal(page.moreError.value, true)
  assert.deepEqual(Array.from(page.items.value.map(item => item.id)), ['today'])
  page.retryMore()
  pending[3].job.resolve({ items: [card('today'), card('next')], page: 2, pages: 2, total: 2 })
  await pending[3].job.promise
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(page.moreError.value, false)
  assert.deepEqual(Array.from(page.items.value.map(item => item.id)), ['today', 'next'])
  hooks.unload()
})

test('弱网不启动推荐预取', async () => {
  let warmed = 0
  const prefetch = load('common/playback/feed-prefetch.uts', 'warmFeedRecommend,takeFeedRecommendPrefetch', {
    ensureEndpointReady: async () => {},
    fetchFeedRecommend: async () => {
      warmed++
      return { items: [card('1')], page: 1, pages: 1, total: 1 }
    },
    uni: {
      getNetworkType: opts => opts.success({ networkType: '2g' })
    }
  })
  prefetch.warmFeedRecommend()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(warmed, 0)
  assert.equal(await prefetch.takeFeedRecommendPrefetch(), null)
})
