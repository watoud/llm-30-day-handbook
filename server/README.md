# LLM 30 云端同步服务

这是学习手册的可选后端：使用**一个同步码**保护一个共享学习空间，并用 SQLite 保存整份学习状态（笔记、完成状态、任务勾选、自测答案）。不需要邮箱、SMTP、GitHub 登录或第三方账号。

不同设备输入同一个同步码后，都会读取和更新同一份记录。未连接云端、API 不可用或直接打开本地 HTML 时，页面继续按本机模式工作。

## 环境要求

- Node.js `^22.13.0 || >=23.4.0`（内置 `node:sqlite` 免实验 flag 的最低版本）
- 可写的 SQLite 数据目录
- 不需要 SMTP 或邮件服务

静态手册本身仍然零 npm 依赖。只有这个 `server/` 目录需要安装依赖。

## 环境变量

复制 `.env.example` 为本地 `.env`，不要把真实同步码、生产数据库或路径提交到 Git。`npm start` 使用 `node --env-file-if-exists=.env` 加载该文件；如果直接执行 `node src/index.js`，请自行加 `--env-file-if-exists=.env` 或在 shell 中导出变量。配置会在启动前校验，非法值会让进程报错退出。

| 变量 | 含义 |
| --- | --- |
| `PORT` | 监听端口，默认 `8787` |
| `HOST` | 监听地址，默认 `127.0.0.1` |
| `LLM30_DB_PATH` | SQLite 文件路径 |
| `APP_ORIGIN` | 站点 origin，用于 Origin 校验（生产为 `https://watoud.cn`） |
| `COOKIE_SECURE` | 可选。未显式设置时随 `APP_ORIGIN`：https 自动为 `true`，http 为 `false` |
| `SESSION_DAYS` | 会话有效天数，默认 30 |
| `SYNC_CODE_HASH` | 必填才能使用云同步：同步码规范化后的 SHA-256，64 位小写十六进制 |
| `STATE_MAX_BYTES` | 可选。整份状态 JSON 的上限，默认 `1048576`（1 MiB） |
| `BODY_LIMIT_BYTES` | 可选。HTTP 请求体上限，默认 `2097152`（2 MiB），必须不小于 `STATE_MAX_BYTES` |
| `NOTE_MAX_CHARS` | 可选。单篇笔记最大字符数，默认 `16000` |
| `STATIC_HTML_PATH` | 可选。本地联调时让 API 进程同时提供手册 HTML |

### 生成并配置同步码

同步码是一个共享密码。建议用高熵随机值，只发给信任的人：

```bash
openssl rand -hex 24
```

把输出作为同步码保存到密码管理器，不需要写进 `.env`；只把它的哈希写进 `SYNC_CODE_HASH`。服务端会先把输入做 trim、转小写、去掉空白和连字符，再计算 SHA-256：

```bash
node -e 'const c=require("node:crypto");const s=process.argv[1].trim().toLowerCase().replace(/[\s-]+/g,"");console.log(c.createHash("sha256").update(s).digest("hex"))' '你的同步码'
```

把输出的 64 位十六进制值填到 `.env` 的 `SYNC_CODE_HASH`。同步码本身不要提交。更换同步码只需更新哈希并重启服务；变更后旧同步码不能再登录，但已签发的会话仍会在到期前有效，如需强制下线可清理 `sessions` 表。

## 本地开发

```bash
node _src/build.mjs
cd server
npm install
cp .env.example .env   # 填写 SYNC_CODE_HASH；STATIC_HTML_PATH 可取消注释
npm start
```

打开 `http://127.0.0.1:8787/`，点击侧栏“云同步 / 同步码”，输入与哈希对应的同步码即可。API 与页面同源，不需要额外配置 CORS。

## 接口

- `GET /api/health`：返回 `{ok, db, syncConfigured, ...}`；`syncConfigured` 表示是否设置了同步码。
- `POST /api/auth/sync-code`：body `{code}`；成功设置 HttpOnly 会话 Cookie 并返回 `{ok:true}`。
- `GET /api/auth/me`：返回 `{user:{id}}` 或 `{user:null}`。
- `POST /api/auth/logout`：清除会话与 Cookie。
- `GET /api/state`（需登录）：返回 `{state, revision, updatedAt}`；第一次返回 `state:null, revision:0`。
- `PUT /api/state`（需登录、同源）：body `{state, baseRevision}`；版本匹配才写入并递增 `revision`，不匹配返回 409 和云端当前状态。`state` 固定为 `{completed, notes, answers, checks}` 四个对象。

旧版邮箱 magic-link 接口仍留在代码中作兼容，但本部署不需要配置 SMTP；不设置同步码时 `/api/auth/sync-code` 返回 503。

## 测试

```bash
cd server
npm test
```

测试使用临时数据库和随机端口，不连接真实服务，也不会向任何邮箱发信。

## 初始化与升级

服务启动时会幂等执行迁移：没有表就创建，已有数据不会被清空。重复启动或重复部署都不应删除记录。

数据库请放在持久目录，例如 `/var/lib/llm30/notes.sqlite`，不要放在每次发布都会被覆盖的静态站点目录。

## Nginx 与 systemd

示例见 `examples/nginx-llm30.conf.example` 和 `examples/llm30-notes.service.example`。要点：

- API 只监听 `127.0.0.1`
- Nginx 终结 TLS，把 `/api/` 反向代理到 `http://127.0.0.1:8787`，保留 `/api/` 前缀
- `X-Forwarded-For` 必须用 `$remote_addr` 覆盖，不能追加；应用只在直连对端是回环地址时采信最右一跳
- 整份状态可能大于 64 KiB，`client_max_body_size` 要与 `BODY_LIMIT_BYTES` 匹配（示例用 `2m`）
- 保留原有静态 `/healthz`；`/api/health` 只返回非敏感状态
- 运行用户只需读取程序目录并写入数据库所在目录；生产 `.env` 权限设为 600

## 备份与恢复

SQLite 使用 WAL。运行中备份请使用 SQLite 的在线备份 API：

```bash
sqlite3 /var/lib/llm30/notes.sqlite \
  ".backup '/var/backups/llm30/notes-$(date +%Y%m%d).sqlite'"
```

不要只 `cp` 主数据库文件：并发写入可能只落在一同存在的 `notes.sqlite-wal` 里。恢复时先停止服务，把当前 `notes.sqlite`、`notes.sqlite-wal`、`notes.sqlite-shm` 一并移走，再用备份文件替换主库并确认属主/权限。启动后访问 `/api/health`，并用同步码登录确认记录还在。

## 安全说明

- 服务端只保存同步码的 SHA-256，不保存同步码本身；登录和写入都要求同源请求
- 会话使用 HttpOnly Cookie，不放进 localStorage 或页面 URL
- 已连接云端后，笔记和学习状态以纯文本 JSON 保存在服务器上，没有端到端加密
- 不要在日志中记录同步码、会话 token 或笔记正文
