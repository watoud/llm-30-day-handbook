# LLM 30 笔记同步服务

这是学习手册的可选后端。它只负责邮箱一次性登录和 `notes` 同步。完成状态、自测答案和任务勾选仍只保存在读者的浏览器里。

未登录、API 不可用，或直接用 `file://` 打开单文件 HTML 时，手册继续按本地模式工作。

## 环境要求

- Node.js `^22.13.0 || >=23.4.0`（内置 `node:sqlite` 免实验 flag 的最低版本；更早的 22.x/23.x 不支持）
- 可写的 SQLite 数据目录
- 生产环境需要 SMTP 发信；本地开发和测试可用内存邮件适配器

静态手册本身仍然零 npm 依赖。只有这个 `server/` 目录需要安装依赖。

## 环境变量

复制 `.env.example` 为本地 `.env`，不要把真实密码或生产路径提交到 Git。
`npm start` 使用 `node --env-file-if-exists=.env` 加载该文件；如果直接执行 `node src/index.js`，请自行加上 `--env-file-if-exists=.env` 或在 shell 中导出变量。配置会先做校验（端口、有效期、`APP_ORIGIN`、`MAIL_TRANSPORT` 等非法值会让进程启动失败并给出明确错误），不会带着坏配置启动。

| 变量 | 含义 |
| --- | --- |
| `PORT` | 监听端口，默认 `8787` |
| `HOST` | 监听地址，默认 `127.0.0.1` |
| `LLM30_DB_PATH` | SQLite 文件路径 |
| `APP_ORIGIN` | 站点 origin，用于登录链接和 Origin 校验 |
| `COOKIE_SECURE` | 可选。未显式设置时随 `APP_ORIGIN`：https 自动为 `true`，http 为 `false`；可显式覆盖 |
| `SESSION_DAYS` | 会话有效天数 |
| `MAGIC_LINK_TTL_MINUTES` | 登录链接有效分钟数，建议 `15` |
| `ALLOWED_EMAILS` | 可选。逗号分隔；留空表示不限制注册邮箱 |
| `MAIL_TRANSPORT` | `smtp` 或 `memory`。生产必须用 `smtp` |
| `SMTP_URL` | SMTP 连接串，例如 `smtp://USER:PASSWORD@smtp.example.com:587` |
| `MAIL_FROM` | 发件人 |
| `STATIC_HTML_PATH` | 可选。本地联调时让 API 进程同时提供手册 HTML |
| `BODY_LIMIT_BYTES` | 可选。请求体上限，默认 `65536`（64 KiB） |
| `NOTE_MAX_CHARS` | 可选。单条笔记最大字符数，默认 `16000` |

未配置 SMTP 时，服务会在启动日志里提示，`GET /api/health` 的 `mailConfigured` 为 `false`，发送登录链接返回 503，不会假装已经发信。

## 本地开发

```bash
cd server
npm install
cp .env.example .env   # 本地只调接口时把 MAIL_TRANSPORT 改为 memory
# 如需同端口预览手册：先构建，再取消 .env 中 STATIC_HTML_PATH 的注释
npm start
```

启用 `STATIC_HTML_PATH` 后即可打开 `http://127.0.0.1:8787/`。内存邮件不会真正发信；测试时从进程内的假邮件器读取登录链接。

先构建手册：

```bash
node _src/build.mjs
```

## 测试

```bash
cd server
npm test
```

测试使用临时数据库、随机端口和内存邮件器，不会发送真实邮件。

## 初始化与升级

服务启动时会幂等执行迁移：没有表就创建，已有数据不会被清空。重复启动或重复部署都不应删除笔记。

数据库请放在持久目录，例如 `/var/lib/llm30/notes.sqlite`，不要放在每次发布都会被覆盖的静态站点目录。

## Nginx 与 systemd

示例见：

- `examples/nginx-llm30.conf.example`
- `examples/llm30-notes.service.example`

要点：

- API 只监听 `127.0.0.1`
- Nginx 终结 TLS，并把 `/api/` 反向代理到 `http://127.0.0.1:8787`，保留 `/api/` 前缀
- 传递 `Host`、`X-Forwarded-For`、`X-Forwarded-Proto`；`X-Forwarded-For` **必须用 `$remote_addr` 覆盖**，不能用 `$proxy_add_x_forwarded_for` 追加，否则客户端可伪造最左跳绕过 IP 限流
- API 只在直连对端是回环地址（本机 Nginx）时采信 `X-Forwarded-For`，并取最右一跳且要求它是合法 IP
- 限制请求体大小
- `/api/auth/verify` 不要把查询串写入 access log
- 保留原有静态 `/healthz`；`/api/health` 只返回非敏感状态

运行用户只需读取程序目录，并写入数据库目录。

## 备份与恢复

SQLite 使用 WAL。运行中备份请使用 SQLite 的在线备份 API（读取一致的快照，含 WAL 中的已提交数据）：

```bash
sqlite3 /var/lib/llm30/notes.sqlite \
  ".backup '/var/backups/llm30/notes-$(date +%Y%m%d).sqlite'"
```

不要只 `cp` 主数据库文件：并发写入可能只落在一同存在的 `notes.sqlite-wal` 里，拷贝可能丢掉最近提交。若必须离线复制，先停服务，或先执行 `PRAGMA wal_checkpoint(TRUNCATE);` 并确认没有写者在运行。

恢复时先停止服务，把当前 `notes.sqlite`、`notes.sqlite-wal`、`notes.sqlite-shm` 一并移走（不要留下旧的 WAL/SHM 与新库混用），再用备份文件替换主库并确认属主/权限。启动后访问 `/api/health`，并用原账号登录确认笔记还在。

服务重启或重新部署后，只要 `LLM30_DB_PATH` 仍指向同一持久文件，笔记就会保留。

## 安全说明

- 登录链接和会话 token 只在服务端保存哈希
- 会话使用 HttpOnly Cookie，不放进 localStorage 或页面 URL
- 登录后笔记以纯文本保存在服务器上，第一版没有端到端加密
- 不要在日志中记录邮箱、登录 token 或笔记正文
