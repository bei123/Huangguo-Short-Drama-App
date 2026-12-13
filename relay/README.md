# 黄果线路中转（go-home relay）

主站 `huangguoai.com` 在国内常被墙。正确链路是：

```text
手机 App ──HTTPS──▶ 你的公网域名（解析到服务器 / Worker）
                      │
                      ├── 经代理或境外出口访问黄果 /api/site/go-home
                      └── 把线路名单 JSON 返回给手机
手机再对名单里各域名直连测速，选最快的当 API
```

不是让手机访问 `192.168.x.x`，而是访问你绑好域名的中转。

## 接口

| 路径 | 说明 |
| --- | --- |
| `GET /health` | 探活 |
| `GET /go-home` | 透传上游 `/api/site/go-home` JSON |
| `GET /api/site/go-home` | 同上（兼容 App 拼路径） |
| `GET /routes` | 精简版：`{endpoints:["https://…"]}`（**App 实际用这个**） |

## 当前线上

App `common/http/config.uts` 里已写：

```uts
export const HG_ROUTE_RELAYS: string[] = [
  'https://relay.2000gallery.art/routes',
  'https://hg-gohome-relay.zhibei66.workers.dev/routes'
]
```

换域名时改这里并重新打包；中转本身只负责名单，不参与测速。

## 方案 A：自有服务器 + 域名 + 代理

在**能访问代理**的那台服务器上部署（代理默认在 `server.mjs`：`http://192.168.0.51:7897`）：

```bash
cd relay
npm i
npm start
```

代理地址改 `server.mjs` 里的 `DEFAULT_PROXY`；也可用环境变量 `HTTPS_PROXY` 临时覆盖。

用 Nginx / Caddy 把域名反代到本机 `8787`，并上 HTTPS：

- 域名：`relay.example.com` → `http://127.0.0.1:8787`
- App 填：`https://relay.example.com/routes`

Caddy：

```caddyfile
relay.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

Nginx：

```nginx
server {
  listen 443 ssl;
  server_name relay.example.com;
  # ssl_certificate ...;
  location / {
    proxy_pass http://127.0.0.1:8787;
  }
}
```

## 方案 B：Cloudflare Worker（推荐，免费）

### 1. 注册 / 登录

1. 打开 https://dash.cloudflare.com 注册并登录  
2. 左侧进入 **Workers & Pages**（首次可能要点 Enable）

### 2. 本机部署

```bash
cd relay
npx wrangler login
npx wrangler deploy
```

成功后终端会打印类似：

```text
Published hg-gohome-relay
  https://hg-gohome-relay.<你的子域>.workers.dev
```

本地 `wrangler` 状态与账号信息在 `relay/.wrangler/`，已加入 `.gitignore`，不要提交。

### 3. 验证

- `…/health` → JSON  
- `…/routes` → `{endpoints:[…]}`  
- `…/go-home` → 官方完整线路 JSON  

### 4. 写入 App

```uts
export const HG_ROUTE_RELAYS: string[] = [
  'https://hg-gohome-relay.<子域>.workers.dev/routes'
]
```

重新打包后生效。

### 网页控制台创建（不想用命令行时）

1. Cloudflare 控制台 → **Workers & Pages** → **Create** → **Create Worker**  
2. 名称填 `hg-gohome-relay` → Deploy  
3. **Edit code**，粘贴本目录 `cloudflare-worker.js` → **Deploy**  
4. 访问 `…/routes` 验证  

（控制台方式可忽略 `wrangler.toml`。）

## App 行为

1. 请求 `HG_ROUTE_RELAYS`（优先 `/routes`）拉可用站点名单  
2. 对这些地址 `/api/site/config` **直连测速**，选最快  
3. 中转都失败时，才用内置 CloudFront / 主站兜底  
4. 封面图床另走站点 `data.webp`，与线路中转无关
