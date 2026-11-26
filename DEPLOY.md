# 部署到托管平台（临时公网网址）

这个包是「都是作家」的可部署版本：Node 服务 + 已构建前端 + Dockerfile，**不含真实稿件和账号**，
数据目录为空，首次启动会自动创建演示账号（`demo@april.studio` / `demo1234`）。

> 为什么不能用 Vercel / Netlify / Cloudflare Pages：
> 它们是静态站点/无状态函数平台，而本项目需要常驻 Node 进程 + 可写数据目录（`data/db.json`）。
> Vercel 的函数文件系统只读、实例随时销毁，写稿和登录态都会丢，所以需要能跑 Docker/长进程的平台。

## 推荐：Railway（命令行直接部署，无需 GitHub）

1. 注册 <https://railway.com>（新账号有 $5 试用额度，够跑很久）。
2. 打开 <https://railway.com/account/tokens> → **Create Token** → 复制。
3. 在本目录执行：

```bash
npx @railway/cli login --token <你的TOKEN>
npx @railway/cli init --name doushi-zuojia
npx @railway/cli up
npx @railway/cli domain          # 生成并查看临时域名
```

要在重启后保留数据（`data/db.json`），在 Railway 面板给服务挂一个 Volume，挂载到 `/data`。
`DATA_DIR` 环境变量已默认指向 `/data`（Dockerfile 内置）。

## Render（需要 GitHub 仓库）

1. 把本目录推到 GitHub 仓库。
2. Render → **New → Blueprint** → 选该仓库（`render.yaml` 已就绪）。
3. 免费计划没有持久磁盘，重启后数据会重置；升级 Starter 后可挂 1GB 磁盘（`render.yaml` 里已留注释）。

## Koyeb

```bash
# 需要先登录 koyeb.com 并拿到 API Token
npx @koyeb/cli login --token <TOKEN>
npx @koyeb/cli deploy . --name doushi-zuojia --instance-type free --port 4173:http
```

## Fly.io

```bash
fly auth login
fly launch --copy-config --no-deploy   # 使用仓库里的 fly.toml
fly volumes create april_data --size 1 -r nrt
fly deploy
```

## 本地验证（部署前）

```bash
npm ci --omit=dev
DATA_DIR=$(mktemp -d) PORT=4173 node server/index.mjs
curl -s http://127.0.0.1:4173/api/health   # {"ok":true}
```

## 部署后

- 临时网址形如 `https://doushi-zuojia-production.up.railway.app`
- 用 `demo@april.studio` / `demo1234` 体验；真实使用请注册新账号并填自己的 API Key
- 公网环境建议：限制访问（平台私有域名/密码保护）、定期备份 `db.json`、不要把真实稿件放进公开实例
