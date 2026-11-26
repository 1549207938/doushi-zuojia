# 都是作家 · 长篇小说续写工作台

> 先搭骨架，再填肉，最后统一修皮。

面向写到一半的长篇作者：同人续写、原创连载、长篇初稿。
把「续写圣经 → 幕与细纲 → 逐章生产 → 统稿」四阶段做成一步步的引导。

## 技术栈

- 前端：React 18 + TypeScript，Rollup 打包（无 Vite、无运行时依赖）
- 后端：Node 零依赖 HTTP 服务（`server/index.mjs`），JSON 文件库（原子写、写串行化）
- 认证：scrypt 密码哈希 + HMAC-SHA256 token
- 数据：`data/db.json` + `data/secret`（首次启动自动生成）

## 本地运行

```bash
npm install
npm run dev          # 构建 + 启动，http://127.0.0.1:4173
```

或分开执行：

```bash
npm run build
npm start
```

演示账号：`demo@april.studio` / `demo1234`（首次启动自动创建）。
AI 生成需要自备 API Key（设置 → AI 生成），平台不内置任何 Key。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址，容器内部署用 `0.0.0.0` |
| `PORT` | `4173` | 监听端口 |
| `DATA_DIR` | `<项目>/data` | 数据目录（`db.json`、`secret`） |

## Docker

```bash
docker build -t doushi-zuojia .
docker run -d -p 4173:4173 -v "$(pwd)/data:/data" doushi-zuojia
```

## 部署

见 [DEPLOY.md](DEPLOY.md)：Railway / Render / Koyeb / Fly 的配置均已就绪。

## 目录

```
server/   认证、JSON 文件库、API、LLM 代理、静态服务
src/      前端源码（views/api/store/lib/...）
web/      构建产物（app.js、app.css、index.html）
scripts/  构建与测试脚本
```

## 已知限制

- 单机服务：没有邮箱验证、找回密码、限流与审计，公网部署请自行加访问控制。
- API Key 以明文存于 `data/db.json`（本地原型），生产环境应加密存储。
