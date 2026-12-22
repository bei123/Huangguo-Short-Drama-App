// Node 24+，运行 node --test tests/security.test.mjs。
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
  return runInNewContext(code + '\n;({' + names + '})', {
    setTimeout, clearTimeout, Map, Promise, JSON, ...env
  }, { filename: path })
}

class UTSJSONObject {
  constructor(data) { this._data = data ?? {} }
  getString(key) {
    const v = this._data[key]
    return v == null ? null : String(v)
  }
  getNumber(key) {
    const v = this._data[key]
    if (typeof v === 'number') return v
    if (typeof v === 'string' && v.length > 0) {
      const n = Number(v)
      return Number.isNaN(n) ? null : n
    }
    return null
  }
  getBoolean(key) {
    const v = this._data[key]
    return typeof v === 'boolean' ? v : null
  }
  getArray(key) {
    const v = this._data[key]
    if (!Array.isArray(v)) return null
    return v.map(item => item && typeof item === 'object' && !(item instanceof UTSJSONObject)
      ? new UTSJSONObject(item)
      : item)
  }
  getJSON(key) {
    const v = this._data[key]
    return v && typeof v === 'object' && !Array.isArray(v) ? new UTSJSONObject(v) : null
  }
  getAny(key) { return this._data[key] ?? null }
}

function json(data) { return new UTSJSONObject(data) }
function list(value) { return Array.from(value) }

function card(id, title) {
  return { id, title, cover: '', score: 0, hot: 0, episode_count: 1, is_finished: false, tags: [] }
}

const parse = load('common/api/parse.uts', 'parseDetail,parseCardPage,parseRanks,parseVideoCard', {
  resolveCoverUrl: s => s, UTSJSONObject
})

test('详情分集只在 status 明确不是 1 时锁定，缺省按可播处理', () => {
  const detail = parse.parseDetail(json({
    id: 9, title: 't', description: '', cover: '', score: 1, episode_count: 4, is_finished: false, tags: [],
    episodes: [
      { ep_num: 1, title: 'a', duration: 10, status: 1 },
      { ep_num: 2, title: 'b', duration: 10, status: 0 },
      { ep_num: 3, title: 'c', duration: 10, status: 2 },
      { ep_num: 4, title: 'd', duration: 10 }
    ]
  }))
  assert.deepEqual(list(detail.episodes.map(ep => ep.locked)), [false, true, true, false])

  const empty = parse.parseDetail(json({
    id: 1, title: 'solo', description: '', cover: '', score: 0, episode_count: 0, is_finished: false, tags: []
  }))
  assert.equal(empty.episodes.length, 1)
  assert.equal(empty.episodes[0].locked, false)
})

test('详情选集只把明确的锁定标记当成锁定', async () => {
  const noop = () => {}
  const toasts = []
  const plays = []
  const storage = new Map()
  const page = load('pages/detail/detail.uvue', 'onEpisodeSelect,videoId', {
    UTSJSONObject,
    uni: {
      getStorageSync: key => storage.get(key) ?? '',
      setStorageSync: (key, value) => storage.set(key, value),
      removeStorageSync: key => storage.delete(key),
      createVideoContext: () => ({ pause: noop, play: noop, seek: noop }),
      showToast: t => toasts.push(t.title),
      vibrateShort: noop
    },
    saveSession: noop, clearSession: noop, getUser: () => null, getToken: () => '',
    isLoggedIn: () => false, getSessionRevision: () => 0,
    PlaybackTimers: function () { this.ids = []; this.clear = noop },
    formatTime: () => '', clampSeekRatio: x => x,
    ref: value => ({ value }), computed: get => ({ get value() { return get() } }),
    refreshLayout: noop, refreshTypeScale: noop, fontStyle: () => '',
    getWindowWidth: () => 390, getWindowHeight: () => 860,
    getSafeBottom: () => 0, getSafeTop: () => 20,
    colorMask: () => '#000', clearTimer: clearTimeout, afterFrame: fn => setTimeout(fn, 1),
    afterMs: (ms, fn) => setTimeout(fn, ms), DUR_HINT_IN: 1, DUR_PANEL: 1,
    enableAppImmersiveEdge: noop, uninstallLiquidTabBar: noop,
    onShow: noop, onHide: noop, onUnload: noop, onLoad: noop, onBackPress: noop,
    probeStreamPortrait: async () => false, syncHistory: noop, visitVideo: noop,
    fetchPlayback: async (_id, ep) => { plays.push(ep); return { url: 'u' } },
    fetchVideoDetail: async () => null, fetchRelated: async () => [],
    collectVideo: noop, likeVideo: noop, rateVideo: noop, fetchMe: async () => null,
    progressOwner: () => 'g', loadPlayProgress: () => 0, savePlayProgress: noop, clearPlayProgress: noop,
    HG_REFERER: '', probeVideoSize: noop,
    DetailPlayState: class { constructor() { this.playRequest = 0 } nextRequest() { this.playRequest++; return this.playRequest } isCurrent(request) { return request == this.playRequest } dispose() { this.playRequest++ } async playEpisode(host, videoId, ep, prefetch) { const request = this.nextRequest(); host.onPrepare(ep); try { let info = prefetch != null ? await prefetch : null; if (info == null) info = await host.fetchPlayback(videoId, ep); if (info == null) return; host.onReady(ep, info) } catch (_) { host.onFail() } finally { host.onFinally(request) } } },
    acceptsDetailPlayerEvent: () => true, inferOrientFromStream: noop, probeDetailOrient: noop,
    haptic: noop, requireLogin: () => false, touchPageX: () => 0, ratioFromPageX: () => 0, ratioFromTrack: () => 0,
    seekPreviewLeft: () => 0, previewLeftOf: () => 0, clearLiveSeekTimer: () => 0, clearSeekTimer: () => 0,
    SPEED_FAST: 2, SPEED_NORMAL: 1
  })
  page.videoId.value = '42'
  page.onEpisodeSelect('2,1')
  page.onEpisodeSelect('3,0')
  page.onEpisodeSelect('4,true')
  page.onEpisodeSelect('bad')
  page.onEpisodeSelect('5')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(toasts, ['该集暂不可播'])
  assert.deepEqual(plays, [3, 4])
})

test('旧版明文登录凭证迁到加密存储，已有密文优先', () => {
  const plain = new Map([
    ['hg_token', 'legacy-token'],
    ['hg_user_json', JSON.stringify({ id: 7, username: 'u' })]
  ])
  const secure = new Map()
  const session = load('common/auth/session.uts', 'getToken,getUser,isLoggedIn,saveSession,clearSession', {
    uni: {
      getStorageSync: key => plain.get(key) ?? '',
      setStorageSync: (key, value) => plain.set(key, value),
      removeStorageSync: key => plain.delete(key)
    },
    getSecureValue: key => secure.get(key) ?? '',
    setSecureValue: (key, value) => {
      if (value) secure.set(key, value)
      else secure.delete(key)
      plain.delete(key)
    },
    removeSecureValue: key => { secure.delete(key); plain.delete(key) }
  })
  assert.equal(session.getToken(), 'legacy-token')
  assert.equal(session.getUser().id, 7)
  assert.equal(session.isLoggedIn(), true)
  assert.deepEqual([...plain.keys()], [])
  assert.deepEqual([...secure.keys()].sort(), ['hg_token', 'hg_user_json'])

  session.clearSession()
  assert.equal(session.isLoggedIn(), false)
  assert.equal(session.getUser(), null)
  assert.equal(secure.size, 0)

  plain.set('hg_token', 'stale-plain')
  secure.set('hg_token', 'secure-token')
  const again = load('common/auth/session.uts', 'getToken', {
    uni: {
      getStorageSync: key => plain.get(key) ?? '',
      setStorageSync: (key, value) => plain.set(key, value),
      removeStorageSync: key => plain.delete(key)
    },
    getSecureValue: key => secure.get(key) ?? '',
    setSecureValue: (key, value) => { if (value) secure.set(key, value); else secure.delete(key) },
    removeSecureValue: key => secure.delete(key)
  })
  assert.equal(again.getToken(), 'secure-token')
})

function updateRuntime(abi = 'arm64-v8a') {
  const toasts = []
  const installs = []
  const modals = []
  let fileInfo = { size: 10, digest: 'abcd' }
  let fileInfoFail = false
  const update = load('common/app/update.uts',
    'pickApkAsset,digestHex,verifyApk,apkAssetName,handleRelease', {
      UTSJSONObject,
      uni: {
        getDeviceInfo: () => ({ deviceAbi: abi, abi: '' }),
        getAppBaseInfo: () => ({ appWgtVersion: '1.1.2', appVersion: '1.1.2', appVersionCode: '10' }),
        getFileSystemManager: () => ({
          getFileInfo: opts => {
            if (fileInfoFail) opts.fail({})
            else opts.success(fileInfo)
          }
        }),
        installApk: opts => installs.push(opts.filePath),
        showToast: t => toasts.push(t.title),
        showModal: m => modals.push(m.title),
        showLoading: () => {},
        hideLoading: () => {}
      }
    })
  return {
    update, toasts, installs, modals,
    setFileInfo: info => { fileInfo = info; fileInfoFail = false },
    failFileInfo: () => { fileInfoFail = true }
  }
}

test('安装包按 ABI 选取，摘要去掉 sha256 前缀，缺校验信息不提示更新', () => {
  const arm64 = updateRuntime('arm64-v8a')
  const arm32 = updateRuntime('armeabi-v7a')
  assert.equal(arm64.update.apkAssetName(), 'HGV8a.apk')
  assert.equal(arm32.update.apkAssetName(), 'HGV7a.apk')
  assert.equal(arm64.update.digestHex(' SHA256:AbC '), 'abc')

  const release = json({
    assets: [
      { name: 'notes.txt', browser_download_url: 'http://x', digest: 'sha256:zz', size: 1 },
      { name: 'HGV7a.apk', browser_download_url: 'http://v7', digest: 'sha256:AA', size: 2 },
      { name: 'HGV8a.apk', browser_download_url: 'http://v8', digest: 'SHA256:BB', size: 3 }
    ]
  })
  assert.equal(JSON.stringify(arm64.update.pickApkAsset(release, 'HGV8a.apk')),
    JSON.stringify({ url: 'http://v8', digest: 'bb', size: 3 }))
  assert.equal(arm64.update.pickApkAsset(json({ assets: [] }), 'HGV8a.apk').url, '')

  arm64.update.handleRelease(json({
    tag_name: 'v1.2.0',
    body: '版本号：（11）\n## 本版要点\n- 修复',
    assets: [{ name: 'HGV8a.apk', browser_download_url: 'http://apk', digest: '', size: 9 }]
  }), true)
  assert.deepEqual(arm64.toasts, ['安装包缺少校验信息'])
  assert.deepEqual(arm64.modals, [])

  arm64.update.handleRelease(json({
    tag_name: 'v1.2.0',
    body: '版本号：（11）\n## 本版要点\n- 修复',
    assets: [{ name: 'HGV8a.apk', browser_download_url: 'http://apk', digest: 'sha256:abcd', size: 9 }]
  }), true)
  assert.deepEqual(arm64.modals, ['更新公告 v1.2.0'])
})

test('下载后的安装包必须同时匹配大小和 SHA-256 才安装', () => {
  const ctx = updateRuntime()
  ctx.update.verifyApk('/tmp/a.apk', 'sha256:ABCD', 10)
  assert.deepEqual(ctx.installs, ['/tmp/a.apk'])
  assert.deepEqual(ctx.toasts, [])

  ctx.update.verifyApk('/tmp/a.apk', 'sha256:ABCD', 11)
  ctx.setFileInfo({ size: 10, digest: 'ffff' })
  ctx.update.verifyApk('/tmp/a.apk', 'sha256:ABCD', 10)
  ctx.update.verifyApk('/tmp/a.apk', '', 10)
  ctx.failFileInfo()
  ctx.update.verifyApk('/tmp/a.apk', 'sha256:ABCD', 10)
  assert.deepEqual(ctx.installs, ['/tmp/a.apk'])
  assert.deepEqual(ctx.toasts, [
    '安装包校验失败',
    '安装包校验失败',
    '安装包校验失败',
    '安装包校验失败'
  ])
})

function homeRuntime({ html, htmlFail = false, recommends = [card(11, 'feat')], originals = [card(33, 'orig')] } = {}) {
  return load('common/api/ssr-home.uts', 'fetchHomeSsrRows,parseHomeFeaturedIds,parseHomeHotIds', {
    UTSJSONObject,
    ...parse,
    getHgBaseUrl: () => 'https://example.test',
    resolveCoverUrl: s => s,
    plainGetText: async () => {
      if (htmlFail) throw new Error('offline')
      return html ?? ''
    },
    publicGet: async url => {
      if (url.includes('is_original')) {
        return json({ data: { items: originals, page: 1, pages: 1, total: originals.length } })
      }
      if (url.includes('ranks/hot')) {
        return json({
          data: {
            items: [{
              rank: 1, video_id: 22, title: 'hot', cover: '', cate_name: '',
              episode_count: 1, is_finished: false, score: 1, tags: [],
              metric_label: '', metric_value: 9
            }]
          }
        })
      }
      if (url.includes('recommends')) {
        return json({ data: { items: recommends, page: 1, pages: 1, total: recommends.length } })
      }
      throw new Error(url)
    },
    dynamicGet: async () => { throw new Error('no detail') }
  })
}

test('首页 HTML 解析成功时按官网顺序取精选和热播', async () => {
  const html = '<div class="hg-home-featured-grid"><a data-track-item-id="11"></a></div>最近上新<div>热播短剧</h2><a data-track-item-id="22"></a>专题推荐'
  const home = homeRuntime({ html })
  assert.deepEqual(list(home.parseHomeFeaturedIds(html)), ['11'])
  assert.deepEqual(list(home.parseHomeHotIds(html)), ['22'])
  const rows = await home.fetchHomeSsrRows()
  assert.deepEqual(list(rows.featured.map(item => item.id)), ['11'])
  assert.deepEqual(list(rows.hot.map(item => item.id)), ['22'])
})

test('首页 HTML 失败时用推荐和热播榜补上，推荐为空再退回原创', async () => {
  const failed = homeRuntime({ htmlFail: true })
  const rows = await failed.fetchHomeSsrRows()
  assert.deepEqual(list(rows.featured.map(item => item.id)), ['11'])
  assert.deepEqual(list(rows.hot.map(item => item.id)), ['22'])

  const noRecommend = homeRuntime({ htmlFail: true, recommends: [] })
  const fallback = await noRecommend.fetchHomeSsrRows()
  assert.deepEqual(list(fallback.featured.map(item => item.id)), ['33'])
  assert.deepEqual(list(fallback.hot.map(item => item.id)), ['22'])
})
