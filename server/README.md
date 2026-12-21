# LLM 30 笔记同步服务

这是学习手册的可选后端。它只负责邮箱一次性登录和 `notes` 同步。完成状态、自测答案和任务勾选仍只保存在读者的浏览器里。

未登录、API 不可用，或直接用 `file://` 打开单文件 HTML 时，手册继续按本地模式工作。

## 环境要求

- Node.js 22+
- 可写的 SQLite 数据目录
- 生产环境需要 SMTP 发信；本地开发和测试可用内存邮件适配器

静态手册本身仍然零 npm 依赖。只有这个 `server/` 目录需要安装依赖。

## 环境变量

复制 `.env.example` 为本地 `.env`，不要把真实密码或生产路径提交到 Git。

| 变量 | 含义 |
| --- | --- |
| `PORT` | 监听端口，默认 `8787` |
| `HOST` | 监听地址，默认 `127.0.0.1` |
| `LLM30_DB_PATH` | SQLite 文件路径 |
| `APP_ORIGIN` | 站点 origin，用于登录链接和 Origin 校验 |
| `COOKIE_SECURE` | 生产 HTTPS 下设为 `true` |
| `SESSION_DAYS` | 会话有效天数 |
| `MAGIC_LINK_TTL_MINUTES` | 登录链接有效分钟数，建议 `15` |
| `ALLOWED_EMAILS` | 可选。逗号分隔；留空表示不限制注册邮箱 |
| `MAIL_TRANSPORT` | `smtp` 或 `memory`。生产必须用 `smtp` |
| `SMTP_URL` | SMTP 连接串，例如 `smtp://USER:PASSWORD@smtp.example.com:587` |
| `MAIL_FROM` | 发件人 |
| `STATIC_HTML_PATH` | 可选。本地联调时让 API 进程同时提供手册 HTML |

未配置 SMTP 时，服务会在启动日志里提示，`GET /api/health` 的 `mailConfigured` 为 `false`，发送登录链接返回 503，不会假装已经发信。

## 本地开发

```bash
cd server
npm install
MAIL_TRANSPORT=memory APP_ORIGIN=http://127.0.0.1:8787 COOKIE_SECURE=false \
  LLM30_DB_PATH=./data/notes.sqlite STATIC_HTML_PATH=../AI大模型30天理论学习手册.html \
  node src/index.js
```

然后打开 `http://127.0.0.1:8787/`。内存邮件不会真正发信；测试时从进程内的假邮件器读取登录链接。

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
- 传递 `Host`、`X-Forwarded-For`、`X-Forwarded-Proto`
- 限制请求体大小
- `/api/auth/verify` 不要把查询串写入 access log
- 保留原有静态 `/healthz`；`/api/health` 只返回非敏感状态

运行用户只需读取程序目录，并写入数据库目录。

## 备份与恢复

SQLite 使用 WAL。备份前先做 checkpoint，再复制数据库文件：

```bash
sqlite3 /var/lib/llm30/notes.sqlite "PRAGMA wal_checkpoint(TRUNCATE);"
cp /var/lib/llm30/notes.sqlite /var/backups/llm30/notes-$(date +%Y%m%d).sqlite
```

恢复时先停止服务，替换数据库文件，再启动服务。启动后访问 `/api/health`，并用原账号登录确认笔记还在。

服务重启或重新部署后，只要 `LLM30_DB_PATH` 仍指向同一持久文件，笔记就会保留。

## 安全说明

- 登录链接和会话 token 只在服务端保存哈希
- 会话使用 HttpOnly Cookie，不放进 localStorage 或页面 URL
- 登录后笔记以纯文本保存在服务器上，第一版没有端到端加密
- 不要在日志中记录邮箱、登录 token 或笔记正文
