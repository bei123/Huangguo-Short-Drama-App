// Node 24+，运行 node --test tests/playback.test.mjs。
// 直接执行项目的 UTS 和页面 setup 逻辑，只替换原生环境和网络依赖。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'

function matchDefine(expr, defs) {
  return expr.split('||').map(item => item.trim()).some(name => defs.has(name))
}

function applyConditional(source, platform) {
  const defs = platform === 'android'
    ? new Set(['APP', 'APP-PLUS', 'APP-ANDROID'])
    : new Set(['H5', 'WEB'])
  const stack = [true]
  const out = []
  for (const line of source.split(/\r?\n/)) {
    const ifdef = line.match(/^\s*\/\/\s*#ifdef\s+(.+?)\s*$/)
    const ifndef = line.match(/^\s*\/\/\s*#ifndef\s+(.+?)\s*$/)
    if (ifdef) {
      stack.push(stack[stack.length - 1] && matchDefine(ifdef[1], defs))
      continue
    }
    if (ifndef) {
      stack.push(stack[stack.length - 1] && !matchDefine(ifndef[1], defs))
      continue
    }
    if (/^\s*\/\/\s*#endif\s*$/.test(line)) {
      if (stack.length > 1) stack.pop()
      continue
    }
    if (stack[stack.length - 1]) out.push(line)
  }
  return out.join('\n')
}

function load(path, names, env = {}) {
  let source = readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  if (path === 'common/crypto/image.uts' || path === 'common/crypto/cover-load.uts') {
    source = source.replace(/\/\/ #ifndef APP-ANDROID(?: \|\| APP-IOS)?\s[\s\S]*?\/\/ #endif/g, '')
  }
  if (path.endsWith('.uvue')) source = source.split('<script setup lang="uts">')[1].split('</script>')[0]
  if (path === 'common/auth/session.uts' || path === 'common/auth/secure-store.uts') {
    source = applyConditional(source, 'android')
  }
  source = source.replace(/^\s*import\s+\{[^}]*\}\s+from\s+'[^']+'/gm, '').replace(/^export /gm, '')
  const code = stripTypeScriptTypes(source)
  if (env.setSecureValue && env.setSecurePair == null) {
    env = {
      ...env,
      setSecurePair: (key1, value1, key2, value2) => {
        env.setSecureValue(key1, value1)
        env.setSecureValue(key2, value2)
      }
    }
  }
  // 抽出模块要和页面共用同一套 uni / Date，否则补播和卡顿计时会对不上。
  if (path === 'pages/swipe/swipe.uvue') {
    const player = load('common/playback/swipe-player.uts', 'SwipePlayState,cloneSwipeItem,swipePlayerId', {
      ...env, pendingIndex: env.pendingIndex ?? feed.pendingIndex
    })
    env = { ...env, ...player, swipeIdOf: player.swipePlayerId }
  }
  if (path === 'pages/detail/detail.uvue') {
    const player = load('common/playback/detail-player.uts', 'DetailPlayState,acceptsDetailPlayerEvent,inferOrientFromStream', {
      ...env, probeStreamPortrait: env.probeStreamPortrait ?? (async () => false)
    })
    env = { ...env, ...player, probeDetailOrient: player.inferOrientFromStream }
  }
  return runInNewContext(code + '\n;({' + names + '})', { setTimeout, clearTimeout, ...env }, { filename: path })
}

const controls = load('common/playback/controls.uts', 'PlaybackTimers,formatTime,clampSeekRatio')
const feed = load('common/playback/swipe-feed.uts', 'cardToItem,pendingIndex')
const noop = () => {}
function runtime() {
  const storage = new Map()
  const uni = {
    getAppBaseInfo: () => ({ appVersionCode: '1102' }),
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
  const session = load('common/auth/session.uts', 'saveSession,clearSession,getUser,getToken,isLoggedIn,requireLogin,getSessionRevision', { uni, ...secure })
  const progress = load('common/playback/progress.uts', 'progressOwner,loadPlayProgress,savePlayProgress,clearPlayProgress', { uni, ...session })
  const seek = load('common/playback/seek.uts',
    'haptic,touchPageX,touchPageY,ratioFromPageX,seekPreviewLeft,clearLiveSeekTimer,SPEED_FAST,SPEED_NORMAL',
    { uni, clampSeekRatio: controls.clampSeekRatio })
  const swipePlayer = load('common/playback/swipe-player.uts',
    'SwipePlayState,cloneSwipeItem,swipePlayerId', { pendingIndex: feed.pendingIndex })
  const detailPlayer = load('common/playback/detail-player.uts',
    'DetailPlayState,acceptsDetailPlayerEvent,inferOrientFromStream',
    { probeStreamPortrait: async () => false })
  const homeCache = load('common/home/home-cache.uts',
    'restoreHomeCache,saveHomeCacheSoon,clearHomeCacheTimer', { uni })
  const hooks = {}
  const pending = []
  const visits = []
  const env = {
    uni, ...session, ...progress, ...controls, ...feed, ...seek, ...swipePlayer, ...detailPlayer, ...homeCache,
    ratioFromTrack: seek.ratioFromPageX, previewLeftOf: seek.seekPreviewLeft, clearSeekTimer: seek.clearLiveSeekTimer,
    swipeIdOf: swipePlayer.swipePlayerId, probeDetailOrient: detailPlayer.inferOrientFromStream,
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
  const info = parsePlayback({ getJSON: () => ({ getString: () => ' https://cdn.example/v.m3u8 ' }), getNumber: () => 123 })
  assert.equal(info.url, 'https://cdn.example/v.m3u8')
  assert.equal(info.expiresAt, 123000)
  const bad = parsePlayback({ getJSON: () => ({ getString: () => 'javascript:alert(1)' }), getNumber: () => 1 })
  assert.equal(bad.url, '')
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

test('播放地址提前续签，正常播放不换源，过期错误使用备用地址', async () => {
  const { env, pending, hooks } = runtime()
  const p = load('pages/swipe/swipe.uvue', 'items,renewCurrent,onPlayError,playCurrent,videoInitialTime', env)
  p.items.value = [{ ...feed.cardToItem({ id: '7' }), requestId: 9, playUrl: 'old', expiresAt: Date.now() + 5000 }]
  p.playCurrent.value = 24
  const job = p.renewCurrent()
  await p.renewCurrent()
  assert.equal(pending.length, 1)
  pending[0].resolve({ url: 'fresh', expiresAt: Date.now() + 120000 })
  await job
  assert.equal(p.items.value[0].playUrl, 'old')
  p.onPlayError(0, {})
  assert.equal(p.items.value[0].playUrl, 'fresh')
  assert.equal(p.videoInitialTime.value, 24)
  hooks.unload()
})

test('网络降级与卡顿暂停预取，稳定播放后恢复，隐藏页解绑', () => {
  const { env, hooks } = runtime()
  let now = 1000, change, removed
  env.uni.onNetworkStatusChange = fn => { change = fn; return 7 }
  env.uni.offNetworkStatusChange = id => { removed = id }
  env.uni.getNetworkType = noop
  const p = load('pages/swipe/swipe.uvue', 'items,updateNetworkBudget,preloadNext,onWaiting,onTimeUpdate',
    { ...env, Date: { now: () => now }, setInterval: () => 1, clearInterval: noop })
  p.items.value = [{ ...feed.cardToItem({ id: '7' }), requestId: 2, playUrl: 'x' }]
  p.updateNetworkBudget()
  change({ isConnected: true, networkType: '2g' })
  assert.equal(p.preloadNext.value, false)
  change({ isConnected: true, networkType: 'wifi' })
  assert.equal(p.preloadNext.value, true)
  p.onWaiting(0, {})
  assert.equal(p.preloadNext.value, false)
  for (let i = 1; i <= 6; i++) {
    now += 1000
    p.onTimeUpdate(0, { detail: { currentTime: i, duration: 100 } })
  }
  assert.equal(p.preloadNext.value, true)
  hooks.hide()
  assert.equal(removed, 7)
  hooks.unload()
})

test('首页缓存首屏先到，不同版本的第二批数据不得混入', () => {
  const { env, hooks } = runtime()
  const requests = []
  env.uni.getStorage = options => requests.push(options)
  const p = load('pages/home/home.uvue', 'featured,latest', {
    ...env, gridColumnCount: () => 3, onResize: noop, onPullDownRefresh: noop, onReady: noop
  })
  const at = Date.now()
  requests[0].success({ data: JSON.stringify({ at, banners: [], featured: [1], originals: [] }) })
  assert.equal(p.featured.value[0], 1)
  requests[1].success({ data: JSON.stringify({ at: at - 1, latest: [2], topics: [], hot: [] }) })
  assert.equal(p.latest.value.length, 0)
  hooks.unload()
})

test('封面索引拒绝目录穿越，命中后不扫描目录，缩略图请求合并', async () => {
  const { env } = runtime()
  let compressed = 0
  env.uni.env = { USER_DATA_PATH: '/app' }
  env.uni.getStorage = opt => opt.success({ data: 'hg_a12.jpg,../hg_abc.jpg,broken' })
  env.uni.compressImage = opt => {
    compressed++
    assert.equal(opt.compressedWidth, 396)
    opt.success({ tempFilePath: '/temp/card.jpg' })
  }
  const cache = load('common/crypto/cover-cache.uts', 'restoreIndex,diskIndex', { ...env, setTimeout: noop, resolveCoverUrl: s => s })
  const previewer = load('common/crypto/cover-load.uts', 'posterPreview', env)
  await cache.restoreIndex()
  assert.equal(cache.diskIndex.size, 1)
  assert.equal(cache.diskIndex.get('a12'), '/app/hg_covers/hg_a12.jpg')
  const preview = () => previewer.posterPreview('/app/hg_covers/hg_a12.jpg', 120, () => true)
  assert.deepEqual(await Promise.all([preview(), preview()]), ['/temp/card.jpg', '/temp/card.jpg'])
  assert.equal(compressed, 1)
})

function swipeClock() {
  const { env, hooks, pending } = runtime()
  const calls = []
  const timers = new Map()
  let now = 100
  let serial = 0
  env.Date = { now: () => now }
  env.afterMs = (ms, fn) => { timers.set(++serial, fn); return serial }
  env.clearTimer = id => timers.delete(id)
  env.uni.createVideoContext = id => ({ play: () => calls.push(id), pause: noop, seek: noop })
  const p = load('pages/swipe/swipe.uvue',
    'items,current,onSwiperChange,onTimeUpdate,shouldMountVideo,starting,onWaiting,retryPlay,togglePause', env)
  p.items.value = Array.from({ length: 9 }, (_, i) => ({
    ...feed.cardToItem({ id: String(i) }), requestId: 100 + i, playUrl: 'stream' + i
  }))
  const slide = i => p.onSwiperChange({ detail: { current: i } })
  const progress = t => {
    now += 1600
    p.onTimeUpdate(p.current.value, { detail: { currentTime: t, duration: 30 } })
  }
  const tick = () => {
    const [id, fn] = timers.entries().next().value
    timers.delete(id)
    fn()
  }
  return { p, slide, progress, calls, timers, tick, hooks, pending }
}

test('快速切换取消旧补播，仅稳定播放后挂载下一条，切换复用预载标识', () => {
  const { p, slide, progress, calls, timers, tick, hooks } = swipeClock()
  slide(1)
  const stale = [...timers.values()][0]
  slide(2)
  stale()
  assert.deepEqual(calls, [])
  assert.equal(p.shouldMountVideo(3), false)
  assert.equal(p.shouldMountVideo(2), false)
  tick()
  assert.equal(p.shouldMountVideo(2), true)
  tick()
  assert.deepEqual(calls, ['swipeVideo102'])
  progress(0)
  assert.equal(p.starting.value, true)
  progress(1)
  assert.equal(timers.size, 0)
  assert.equal(p.shouldMountVideo(3), false)
  progress(3)
  assert.equal(p.shouldMountVideo(3), true)
  slide(3)
  assert.equal(p.shouldMountVideo(3), true)
  assert.equal(p.shouldMountVideo(4), false)
  tick()
  assert.equal(calls.at(-1), 'swipeVideo103')
  hooks.hide()
  assert.equal(timers.size, 0)
})

test('起播无进度时有限补播，超时可重试，用户暂停取消补播', async () => {
  const { p, slide, calls, timers, tick, hooks, pending } = swipeClock()
  slide(1)
  tick()
  tick()
  tick()
  assert.equal(calls.length, 2)
  assert.equal(p.items.value[1].playError, '播放超时')
  assert.equal(timers.size, 0)
  p.retryPlay(1)
  pending[0].resolve({ url: 'fresh' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(p.items.value[1].playUrl, 'fresh')
  assert.equal(p.starting.value, true)
  p.togglePause(1)
  assert.equal(timers.size, 0)
  hooks.hide()
})

test('推荐页只渲染相邻三项，首帧后移除封面，隐藏后释放邻集并保留当前进度', () => {
  const { env, hooks } = runtime()
  const p = load('pages/swipe/swipe.uvue',
    'items,current,shouldRenderSlide,shouldShowCover,onTimeUpdate,playCurrent,videoInitialTime,pageVisible,resumeCurrentIfNeeded', env)
  p.items.value = Array.from({ length: 8 }, (_, i) => ({
    ...feed.cardToItem({ id: String(i) }), requestId: 10 + i, playUrl: 'url' + i
  }))
  p.current.value = 3
  const rendered = () => p.items.value.filter((_, i) => p.shouldRenderSlide(i)).map(x => x.id)
  assert.deepEqual(rendered(), ['2', '3', '4'])
  assert.equal(p.shouldShowCover(3), true)
  p.onTimeUpdate(3, { detail: { currentTime: 17, duration: 90 } })
  assert.equal(p.shouldShowCover(3), false)
  hooks.hide()
  assert.deepEqual(rendered(), [])
  assert.deepEqual(p.items.value.filter(x => x.playUrl).map(x => x.id), ['3'])
  p.pageVisible.value = true
  p.resumeCurrentIfNeeded()
  assert.equal(p.videoInitialTime.value, 17)
  assert.equal(p.current.value, 3)
  assert.equal(p.shouldShowCover(3), true)
  hooks.unload()
})

test('刷剧封面使用 540px WebP 预览，队列内失效请求不再解码', async () => {
  const { env } = runtime()
  const sizes = []
  env.uni.compressImage = opt => {
    sizes.push(opt.compressedWidth)
    opt.success({ tempFilePath: '/temp/a.jpg' })
  }
  const p = load('common/crypto/cover-load.uts', 'posterPreview', env)
  assert.equal(await p.posterPreview('/a.webp', 180, () => true), '/temp/a.jpg')
  assert.equal(await p.posterPreview('/b.webp', 180, () => false), '/b.webp')
  assert.deepEqual(sizes, [540])
})

test('推荐页不向已卸载的视频写入静音或自动播放，预载、过期和隐藏事件不抢播', () => {
  const source = readFileSync(new URL('../pages/swipe/swipe.uvue', import.meta.url), 'utf8')
  const video = source.match(/<video\s[\s\S]*?<\/video>/)[0]
  assert.match(video, /@loadedmetadata="onVideoReady/)
  assert.doesNotMatch(video, /(?:muted|autoplay)\s*=/)
  const { env, hooks } = runtime()
  const calls = []
  env.uni.createVideoContext = id => ({
    play: () => calls.push('play ' + id),
    pause: () => calls.push('pause ' + id), seek: noop
  })
  const p = load('pages/swipe/swipe.uvue', 'items,current,onVideoReady,onPlay,paused', env)
  p.items.value = [1, 2].map(id => ({
    ...feed.cardToItem({ id: String(id) }), playUrl: 'stream', requestId: id
  }))
  const event = id => ({ currentTarget: { id: 'swipeVideo' + id } })
  p.onVideoReady(1, event(2))
  p.onVideoReady(0, event(599))
  assert.deepEqual(calls, [])
  p.onPlay(1, event(2))
  p.onVideoReady(0, event(1))
  assert.deepEqual(calls, ['pause swipeVideo2', 'play swipeVideo1'])
  p.current.value = 1
  p.onVideoReady(0, event(1))
  p.paused.value = true
  p.onVideoReady(1, event(2))
  assert.equal(calls.length, 2)
  hooks.hide()
  calls.length = 0
  p.onVideoReady(1, event(2))
  assert.deepEqual(calls, [])
})

test('续签替换播放器而不改写旧节点地址，隐藏后不再挂载', async () => {
  const { env, hooks, pending } = runtime()
  const p = load('pages/swipe/swipe.uvue', 'items,ensurePlay,mountedPlayers', env)
  p.items.value = [feed.cardToItem({ id: '7' })]
  const first = p.ensurePlay(0)
  assert.equal(p.mountedPlayers(0).length, 0)
  pending[0].resolve({ url: 'old', expiresAt: Date.now() + 10000 })
  await first
  const old = p.mountedPlayers(0)[0]
  p.items.value[0].freshUrl = 'new'
  p.items.value[0].freshUntil = Date.now() + 120000
  await p.ensurePlay(0)
  const next = p.mountedPlayers(0)[0]
  assert.equal(old.url, 'old')
  assert.equal(next.url, 'new')
  assert.notEqual(next.id, old.id)
  hooks.hide()
  assert.equal(p.mountedPlayers(0).length, 0)
  hooks.unload()
})

test('滑走后只短暂保留一个正在初始化的旧实例，倒计时结束释放', () => {
  const { env, hooks } = runtime()
  const jobs = new Map()
  let serial = 0
  const timers = load('common/playback/controls.uts', 'PlaybackTimers', {
    setTimeout(fn, ms) { jobs.set(++serial, { fn, ms }); return serial },
    clearTimeout(id) { jobs.delete(id) }
  })
  let now = 100
  const p = load('pages/swipe/swipe.uvue', 'items,onSwiperChange,mountedPlayers', { ...env, ...timers, Date: { now: () => now } })
  p.items.value = Array.from({ length: 8 }, (_, i) => ({
    ...feed.cardToItem({ id: String(i) }), requestId: 30 + i, playUrl: 'stream' + i
  }))
  const slide = current => p.onSwiperChange({ detail: { current } })
  slide(1)
  now += 2000
  slide(2)
  assert.equal(p.mountedPlayers(1).length, 1)
  now += 2000
  slide(3)
  assert.equal(p.mountedPlayers(1).length, 0)
  assert.equal(p.mountedPlayers(2).length, 1)
  const release = [...jobs.values()].filter(job => job.ms === 450)
  assert.equal(release.length, 1)
  release[0].fn()
  assert.equal(p.mountedPlayers(2).length, 0)
  assert.equal(p.mountedPlayers(3).length, 1)
  hooks.unload()
})

test('快刷停留时点击立即起播，切后台取消尚未执行的挂载', () => {
  const { env, hooks } = runtime()
  const tasks = new Map()
  let id = 0
  const p = load('pages/swipe/swipe.uvue', 'items,onSwiperChange,mountedPlayers,togglePause,starting', {
    ...env, Date: { now: () => 1000 },
    afterMs: (ms, fn) => { tasks.set(++id, { ms, fn }); return id },
    clearTimer: key => tasks.delete(key)
  })
  p.items.value = Array.from({ length: 9 }, (_, i) => ({
    ...feed.cardToItem({ id: String(i) }), requestId: 70 + i, playUrl: 'stream' + i
  }))
  const slide = current => p.onSwiperChange({ detail: { current } })
  slide(1)
  slide(2)
  assert.equal(p.mountedPlayers(2).length, 0)
  p.togglePause(2)
  assert.equal(p.mountedPlayers(2).length, 1)
  assert.equal(p.starting.value, true)
  slide(3)
  assert.equal(p.mountedPlayers(3).length, 0)
  hooks.hide()
  assert.equal(tasks.size, 0)
  assert.equal(p.mountedPlayers(3).length, 0)
  hooks.unload()
})

test('封面无效时清理临时文件并切换图源，不重复同步解密', async () => {
  const { env } = runtime()
  const requests = [], removed = []
  let fallback = 0
  env.uni.env = { USER_DATA_PATH: '/app' }
  env.uni.getFileSystemManager = () => ({
    accessSync: noop, copyFileSync: noop, unlinkSync: path => removed.push(path),
    readFileSync: () => { fallback++; return '' }
  })
  env.uni.downloadFile = o => {
    requests.push(o.url)
    o.success({ statusCode: 200, tempFilePath: '/tmp/' + requests.length })
  }
  env.uni.request = o => { fallback++; o.fail({ errMsg: 'unexpected' }) }
  const cache = load('common/crypto/cover-cache.uts',
    'cacheIdentity,peekMemCover,ensureDiskReady,diskPathOf,rememberDiskPath,rememberCover,coverDir,urlKey',
    { ...env, resolveCoverUrl: s => s })
  const hosts = load('common/crypto/cover-hosts.uts', 'refreshCoverHosts,coverCandidates', {
    ...env, publicGet: async () => { throw new Error('offline') },
    setCoverCdnBase: noop, getCoverCdnBase: () => 'https://bad.example'
  })
  const p = load('common/crypto/cover-load.uts', 'tryCoverUrls', {
    ...env, ...cache, ...hosts, HG_REFERER: '', resolveCoverUrl: s => s,
    getCoverCdnBase: () => 'https://bad.example',
    decryptCoverFileAsync: async () => {
      if (requests.length === 1) throw new Error('java.lang.IllegalStateException: decrypt not image')
      return '/app/hg_covers/ok.jpg'
    }
  })
  assert.equal(await p.tryCoverUrls('https://good.example/a.jpg', 'a'), '/app/hg_covers/ok.jpg')
  assert.deepEqual(requests, ['https://bad.example/a.jpg', 'https://good.example/a.jpg'])
  assert.equal(fallback, 0)
  assert.equal(removed.length, 4)
})
