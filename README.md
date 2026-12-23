<p align="center">
  <img src="./static/app-icons/192x192.png" width="88" alt="黄果短剧图标">
</p>
<h1 align="center">黄果短剧</h1>
<p align="center">在 Android 上竖滑找剧，选集连看，下次打开接着播。</p>

<p align="center">
  <a href="https://github.com/bei123/Huangguo-Short-Drama-App/releases/latest"><img alt="最新版本" src="https://img.shields.io/github/v/release/bei123/Huangguo-Short-Drama-App?style=flat-square&amp;label=Release&amp;color=e99b22"></a>
  <a href="https://github.com/bei123/Huangguo-Short-Drama-App/releases"><img alt="累计下载量" src="https://img.shields.io/github/downloads/bei123/Huangguo-Short-Drama-App/total?style=flat-square&amp;label=Downloads&amp;color=475569"></a>
  <a href="./LICENSE"><img alt="MIT 许可证" src="https://img.shields.io/badge/License-MIT-475569?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://github.com/bei123/Huangguo-Short-Drama-App/releases/latest/download/HGV8a.apk"><img alt="下载 Android 64 位安装包" src="https://img.shields.io/badge/下载安卓版-64%20位%20APK-ffb531?style=for-the-badge&amp;logo=android&amp;logoColor=ffb531"></a>
</p>
<p align="center">
  <a href="#下载安装">其他安装包</a> ·
  <a href="https://github.com/bei123/HuangguoNative">iOS 客户端</a> ·
  <a href="https://github.com/bei123/Huangguo-Short-Drama-App/releases">更新日志</a> ·
  <a href="https://github.com/bei123/Huangguo-Short-Drama-App/issues">反馈问题</a> ·
  <a href="#本地开发">本地开发</a>
</p>

[![首页、竖滑刷剧和选集播放界面](./docs/screenshots/showcase.png)](./docs/screenshots/showcase.png)

<details>
<summary>查看更多界面 · 发现、搜索与个人中心</summary>

[![发现、搜索和个人中心界面](./docs/screenshots/showcase-more.png)](./docs/screenshots/showcase-more.png)

</details>

## 主要功能

| 功能 | 使用体验 |
| --- | --- |
| 发现新剧 | 从热播榜、新剧和专题里挑剧，也可以按分类筛选或搜索剧名。 |
| 竖滑刷剧 | 上下滑动切换推荐，遇到喜欢的剧可以直接连看全集。 |
| 播放控制 | 长按倍速播放，拖动进度条预览画面，全屏时适配横竖版片源。 |
| 继续追剧 | 支持断点续播，登录后可查看观看历史、收藏短剧、点赞和评论。 |
| 外观设置 | 默认跟随系统，也可手动切换浅色或深色模式。 |

## 下载安装

多数 Android 手机选 **64 位版**。两个安装包功能相同，只需下载其中一个。

| 适用设备 | CPU 架构 | 最新版下载 |
| --- | --- | --- |
| **大多数手机** | `arm64-v8a` | [HGV8a.apk](https://github.com/bei123/Huangguo-Short-Drama-App/releases/latest/download/HGV8a.apk) |
| 仅支持 32 位应用的旧款设备 | `armeabi-v7a` | [HGV7a.apk](https://github.com/bei123/Huangguo-Short-Drama-App/releases/latest/download/HGV7a.apk) |

<details>
<summary>安装时提示签名冲突怎么办？</summary>

先确认旧版的安装来源，优先使用同一签名的安装包更新。如果必须卸载旧版再安装，请先备份需要保留的数据。卸载会清除应用的本地数据。

</details>

<details>
<summary>已经安装，如何更新？</summary>

可以在应用内下载更新。安装前会校验文件大小和 SHA-256，校验失败时会停止安装。也可以从 [GitHub Releases](https://github.com/bei123/Huangguo-Short-Drama-App/releases/latest) 手动下载对应架构的安装包。

</details>

## 本地开发

本仓库使用 **uni-app x + UTS** 开发 Android 客户端。iOS 版本由 [HuangguoNative](https://github.com/bei123/HuangguoNative) 独立维护。

1. 用支持 uni-app x 的 HBuilderX 打开项目根目录。
2. 连接 Android 真机或启动模拟器，在 HBuilderX 中选择对应设备运行。
3. 验证液态底部导航栏、沉浸式布局等原生效果时，请使用**自定义调试基座**。

版本号和构建号见 [manifest.json](./manifest.json)。正式发布可参考 [Android 打包流程](./.github/workflows/android-release.yml)。

<details>
<summary>播放、缓存与列表性能</summary>

- **视频预加载**：推荐页只渲染当前视频和前后相邻的视频。弱网或播放卡顿时暂停预取，优先保障当前播放。
- **封面缓存**：按可见范围加载封面，小卡片优先使用缩略图，解码失败时回退到原图。
- **首页与长列表**：首页优先展示缓存内容，首屏之后再加载下方栏目。榜单、专题和消息使用虚拟列表。

相关文档 · [接口与协议说明](./huangguo-api-and-crypto.md) · [线路中转服务](./relay/README.md)

</details>

<details>
<summary>运行回归测试</summary>

在项目根目录使用 Node.js 运行 Android 客户端、播放、安全和线路中转测试。

```sh
node --test tests/android-client.test.mjs tests/playback.test.mjs tests/security.test.mjs tests/relay.test.mjs
```

</details>

## 开源许可

项目代码采用 [MIT 许可证](./LICENSE)。
