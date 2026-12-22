# 黄果短剧

Android 上的黄果短剧客户端。浏览、搜索、刷剧、播放，登录后可点赞 / 收藏 / 评论。

[![Release](https://img.shields.io/github/v/release/bei123/Huangguo-Short-Drama-App?style=flat-square&label=release)](https://github.com/bei123/Huangguo-Short-Drama-App/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/bei123/Huangguo-Short-Drama-App/total?style=flat-square&logo=github)](https://github.com/bei123/Huangguo-Short-Drama-App/releases)
[![License](https://img.shields.io/github/license/bei123/Huangguo-Short-Drama-App?style=flat-square)](LICENSE)

[下载](#下载) · [截图](#截图) · [功能](#功能) · [从源码运行](#从源码运行) · [相关](#相关)

## 下载

从 [Releases](https://github.com/bei123/Huangguo-Short-Drama-App/releases/latest) 装最新版。多数手机选 **arm64-v8a**。

| 文件 | 架构 | 说明 |
| --- | --- | --- |
| `HGV8a.apk` | arm64-v8a | 近些年手机，优先装这个 |
| `HGV7a.apk` | armeabi-v7a | 较老的 32 位机型 |

两个包功能一样。若提示签名冲突，先卸掉旧包再装。

## 截图

模拟器实机运行画面。

<p align="center">
  <img src="docs/screenshots/showcase.png" alt="首页、刷短剧、详情" />
</p>
<p align="center">
  <img src="docs/screenshots/showcase-more.png" alt="发现、搜索、我的" />
</p>

## 功能

- 首页：Banner（固定 3:1）、原创、精选、上新、热播、专题；有缓存时先显示上次内容；首屏后再挂下方栏目；封面按可见范围加载；官网内容解析失败时用榜单和推荐补上
- 首页下拉刷新的图标落在挖孔和刘海下方
- 发现：分类浏览，上拉加载；榜单、专题、消息等长列表用虚拟列表
- 刷短剧：竖滑推荐；只渲染相邻三项，出画后再去掉封面；弱网或卡顿时暂停预取；播放地址到期前续签；启动预取首屏；长按倍速；进度预览；可连看全集
- 详情：选集、评论、评分；按片源横竖自适应全屏；单集补相关推荐；断点续播
- 封面图床跟站点配置动态更新；本地封面索引加快二次打开；小卡片用缩略预览，解码失败回退原图；临时文件不可读时回退内存解密
- 搜索（最近记录）、榜单、专题、图文
- 外观：浅色 / 深色 / **跟随系统**（默认）；播放器叠层控件保持高对比
- 沉浸式：透明系统栏 + 手势小白条；液态 Tab 贴底，浅色下加深未选中图标对比度
- 推荐页底栏为深色；离开后按当前主题恢复颜色，多次切换仍可点击
- 登录后：历史 / 收藏 / 点赞 / 关注 / 消息；线路延迟着色；登录凭证在 Android 上加密保存
- 线路中转：名单接口拦截采集客户端并按 IP 限流；健康检查只返回服务名
- 应用内更新：下载后核对安装包大小和 SHA-256，对不上不安装；进度 + 红点

## 从源码运行

工程是 **uni-app x**（蒸汽模式 / UTS）。用支持 uni-app x 的 IDE（如 HBuilderX）打开本目录，连 Android 真机或模拟器运行；正式包走云打包 / 本地打包。

液态玻璃 Tab、edge-to-edge 等原生能力需打 **自定义基座** 后生效。

播放、安全与中转回归：`node --test tests/playback.test.mjs tests/security.test.mjs tests/relay.test.mjs`

当前版本见 `manifest.json`（`1.1.4` / `1104`）。

协议与加解密说明：[huangguo-api-and-crypto.md](./huangguo-api-and-crypto.md)  
自建线路中转：[relay/README.md](./relay/README.md)

## 相关

- iOS 原生客户端：[HuangguoNative](https://github.com/bei123/HuangguoNative)（本仓库不以 iOS 为目标）

## License

[MIT](./LICENSE)
