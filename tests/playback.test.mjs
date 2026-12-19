// Node 24+，运行 node --test tests/playback.test.mjs。
// 直接执行项目的 UTS 和页面 setup 逻辑，只替换原生环境和网络依赖。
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
  return runInNewContext(code + '\n;({' + names + '})', { setTimeout, clearTimeout, ...env }, { filename: path })
}

const controls = load('common/playback/controls.uts', 'PlaybackTimers,formatTime,clampSeekRatio')
const feed = load('common/playback/swipe-feed.uts', 'cardToItem,pendingIndex')
const noop = () => {}
function runtime() {
  const storage = new Map()
  const uni = {
    getStorageSync: key => storage.get(key) ?? '',
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    createVideoContext: () => ({ pause: noop, play: noop, seek: noop }),
    showToast: noop, vibrateShort: noop
  }
  const secure = {
    getSecureValue: key => storage.get(key) ?? '',
    setSecureValue: (key, value) => { if (value) storage.set(key, value); else storage.delete(key) },
    removeSecureValue: key => storage.delete(key)
  }
  const session = load('common/auth/session.uts', 'saveSession,clearSession,getUser,getToken,isLoggedIn,getSessionRevision', { uni, ...secure })
  const progress = load('common/playback/progress.uts', 'progressOwner,loadPlayProgress,savePlayProgress,clearPlayProgress', { uni, ...session })
  const hooks = {}
  const pending = []
  const visits = []
  const env = {
    uni, ...session, ...progress, ...controls, ...feed,
    ref: value => ({ value }), computed: get => ({ get value() { return get() } }),
    refreshLayout: noop, refreshTypeScale: noop, fontStyle: () => '',
    getWindowWidth: () => 390, getWindowHeight: () => 860,
    getSafeBottom: () => 0, getSafeTop: () => 20, getTabBottomGap: () => 60,
    colorMask: () => '#000', clearTimer: clearTimeout, afterFrame: fn => setTimeout(fn, 1),
    afterMs: (ms, fn) => setTimeout(fn, ms), DUR_HINT_IN: 1,
    enableAppImmersiveEdge: noop, syncLiquidTabIndex: noop, uninstallLiquidTabBar: noop,
    onShow: fn => { hooks.show = fn }, onHide: fn => { hooks.hide = fn },
    onUnload: fn => { hooks.unload = fn }, onLoad: noop, onBackPress: noop,
    probeStreamPortrait: async () => false, syncHistory: noop, visitVideo: id => visits.push(id),
    fetchPlayback: () => {
      const job = Promise.withResolvers()
      pending.push(job)
      return job.promise
    }
  }
  return { env, hooks, pending, visits, storage }
}

function detail() {
  const ctx = runtime()
  const page = load('pages/detail/detail.uvue',
    'playEpisode,videoId,playUrl,playLoading,playerId,userPaused,onTimeUpdate,onPlayError,videoPlaying,togglePlayPause,resumeInitialTime', ctx.env)
  page.videoId.value = '42'
  return { ...ctx, page }
}

test('连续 1→2→1 切集，晚到的成功、失败和旧播放器事件不得覆盖新集', async () => {
  const { page, pending, hooks } = detail()
  const a = page.playEpisode(1, null)
  const oldId = page.playerId.value
  const b = page.playEpisode(2, null)
  const c = page.playEpisode(1, null)
  pending[0].resolve({ url: 'old' })
  await a
  assert.equal(page.playLoading.value, true)
  pending[2].resolve({ url: 'new' })
  await c
  pending[1].reject(new Error('late'))
  await b
  page.onPlayError({ currentTarget: { id: oldId } })
  assert.equal(page.playUrl.value, 'new')
  assert.equal(page.playLoading.value, false)
  hooks.unload()
})

test('手动暂停后离页返回保留位置，换账号时重新读取', async () => {
  const { page, pending, hooks, env } = detail()
  const job = page.playEpisode(3, null)
  pending[0].resolve({ url: 'video' })
  await job
  page.onTimeUpdate({ detail: { currentTime: 23, duration: 90 } })
  page.videoPlaying.value = true
  page.togglePlayPause()
  hooks.hide()
  hooks.show()
  assert.equal(page.userPaused.value, true)
  assert.equal(page.resumeInitialTime.value, 23)
  hooks.hide()
  env.saveSession('new', { id: 2 })
  hooks.show()
  assert.equal(page.resumeInitialTime.value, 0)
  hooks.unload()
})

test('预取失败回退普通请求，卸载后丢弃结果', async () => {
  const { page, pending, hooks } = detail()
  const job = page.playEpisode(3, Promise.resolve(null))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(pending.length, 1)
  hooks.unload()
  pending[0].resolve({ url: 'late' })
  await job
  assert.equal(page.playUrl.value, '')
})

test('本地进度按用户和集号隔离，旧版键不迁移，片尾清除', () => {
  const { env, storage } = runtime()
  storage.set('hg_play_pos_7_1', 62)
  assert.equal(env.loadPlayProgress(env.progressOwner(), '7', 1), 0)
  env.saveSession('a', { id: 9 })
  const user = env.progressOwner()
  env.savePlayProgress(user, '7', 1, 31.9, 100)
  env.saveSession('b', { id: 10 })
  assert.equal(env.loadPlayProgress(env.progressOwner(), '7', 1), 0)
  assert.equal(env.loadPlayProgress(user, '7', 2), 0)
  assert.equal(env.loadPlayProgress(user, '7', 1), 31)
  env.savePlayProgress(user, '7', 1, 92, 100)
  assert.equal(env.loadPlayProgress(user, '7', 1), 0)
})

test('滑动裁剪、预取命中、切后台和晚到的播放地址', async () => {
  const { env, pending, hooks, visits } = runtime()
  const p = load('pages/swipe/swipe.uvue',
    'items,current,ensurePlay,trimSwipeWindow,onPlay,onPlayError,releaseFarVideos', env)
  p.items.value = Array.from({ length: 40 }, (_, i) => feed.cardToItem({ id: String(i) }))
  p.current.value = 21
  const job = p.ensurePlay(21)
  p.trimSwipeWindow()
  pending[0].resolve({ url: '21' })
  await job
  assert.equal(p.items.value[8].playUrl, '21')
  assert.equal(visits.length, 0)
  p.onPlay(8, {})
  p.onPlay(8, {})
  assert.deepEqual(visits, ['21'])
  p.onPlayError(8, { currentTarget: { id: 'swipeVideo999' } })
  assert.equal(p.items.value[8].playUrl, '21')
  const late = p.ensurePlay(9)
  hooks.hide()
  pending[1].resolve({ url: 'stale' })
  await late
  assert.equal(p.items.value[9].playLoading, false)
  assert.equal(p.items.value[9].playUrl, '')
  hooks.unload()
})

test('失效登录响应不能注销后来登录的用户', async () => {
  const { env } = runtime()
  const job = Promise.withResolvers()
  const client = load('common/http/client.uts', 'userGet', { ...env, edgeRequest: () => job.promise })
  env.saveSession('first', { id: 1 })
  const request = client.userGet('/me')
  env.saveSession('second', { id: 2 })
  job.reject(new Error('inner http 401'))
  await assert.rejects(request, { status: 401 })
  assert.equal(env.getUser().id, 2)
  await assert.rejects(client.userGet('/me'), { status: 401 })
  assert.equal(env.isLoggedIn(), false)
})

test('取消更新监听后不再通知，版本号按数字比较', () => {
  const u = load('common/app/update.uts', 'onAppUpdateFlagChange,setUpdateAvailable,cmpVer')
  let count = 0
  const off = u.onAppUpdateFlagChange(() => count++)
  u.setUpdateAvailable(true)
  off()
  off()
  u.setUpdateAvailable(false)
  assert.equal(count, 1)
  assert.equal(u.cmpVer('1.9.9', 'v1.10.0'), 1)
  assert.equal(u.cmpVer('1.1.0', 'v1.1'), 0)
})

test('解析播放地址与秒级时间戳', () => {
  const { parsePlayback } = load('common/api/parse.uts', 'parsePlayback')
  const info = parsePlayback({ getJSON: () => ({ getString: () => ' stream ' }), getNumber: () => 123 })
  assert.equal(info.url, 'stream')
  assert.equal(info.expiresAt, 123000)
})

test('连续滑动 300 次，逆序处理返回值后只保留当前窗口', async () => {
  const { env, pending, hooks } = runtime()
  const p = load('pages/swipe/swipe.uvue', 'items,current,onSwiperChange,seriesMode,playbackTimers', env)
  p.seriesMode.value = true
  p.items.value = Array.from({ length: 305 }, (_, i) => feed.cardToItem({ id: String(i) }))
  for (let i = 1; i <= 300; i++) p.onSwiperChange({ detail: { current: i } })
  for (const job of pending.reverse()) job.resolve({ url: 'video' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(p.current.value, 300)
  assert.equal(p.items.value.filter(it => it.playLoading).length, 0)
  assert.deepEqual(p.items.value.filter(it => it.playUrl).map(it => it.id), ['299', '300', '301', '302'])
  hooks.unload()
  assert.equal(p.playbackTimers.ids.length, 0)
})

test('预热请求失败后，首屏重新请求推荐列表', async () => {
  let calls = 0
  const fetchFeedRecommend = async () => {
    if (++calls === 1) throw new Error('offline')
    return { items: [{ id: 'ready' }], pages: 1 }
  }
  const prefetch = load('common/playback/feed-prefetch.uts', 'warmFeedRecommend,takeFeedRecommendPrefetch',
    { ensureEndpointReady: async () => {}, fetchFeedRecommend })
  const source = load('common/playback/swipe-feed.uts', 'fetchRandomFeed', { ...prefetch, fetchFeedRecommend })
  prefetch.warmFeedRecommend()
  const result = await source.fetchRandomFeed(1)
  assert.equal(calls, 2)
  assert.equal(result.list[0].id, 'ready')
})

test('切换账号后历史页首屏缓存失效', () => {
  const { env } = runtime()
  const history = load('common/api/interact.uts', 'rememberHistoryPage1,peekMyHistoryCache', env)
  env.saveSession('a', { id: 1 })
  history.rememberHistoryPage1({ items: ['A'], page: 1, pages: 1, total: 1 })
  assert.equal(history.peekMyHistoryCache().items[0], 'A')
  env.saveSession('b', { id: 2 })
  assert.equal(history.peekMyHistoryCache(), null)
})

test('封面组件卸载后取消重试并忽略迟到的加载结果', async () => {
  const { env } = runtime()
  const late = Promise.withResolvers()
  let unmount
  const timers = new Set()
  const cover = load('components/hg-cover/hg-cover.uvue', 'loadCover,localSrc', {
    ...env, defineProps: () => ({ src: 'poster' }), watch: noop,
    onUnmounted: fn => { unmount = fn },
    peekCachedCover: () => '',
    loadDecryptedCover: async src => {
      if (src === 'offline') throw new Error('offline')
      return late.promise
    },
    setTimeout: fn => { timers.add(fn); return fn },
    clearTimer: id => timers.delete(id)
  })
  await cover.loadCover('offline', false)
  assert.equal(timers.size, 1)
  const next = cover.loadCover('poster', false)
  assert.equal(timers.size, 0)
  unmount()
  late.resolve('stale.jpg')
  await next
  assert.equal(cover.localSrc.value, '')
})

test('推荐分页晚于切换连看模式时，不能覆盖剧集列表', async () => {
  const { env, hooks } = runtime()
  const delayed = Promise.withResolvers()
  const p = load('pages/swipe/swipe.uvue', 'loadMore,items,resetListTasks,seriesMode,loadingMore',
    { ...env, fetchFeedRecommend: () => delayed.promise })
  const request = p.loadMore()
  p.resetListTasks()
  p.seriesMode.value = true
  p.items.value = [feed.cardToItem({ id: 'series' })]
  delayed.resolve({ pages: 3, items: [{ id: 'other' }] })
  await request
  assert.equal(p.items.value.length, 1)
  assert.equal(p.items.value[0].id, 'series')
  assert.equal(p.loadingMore.value, false)
  hooks.unload()
})
