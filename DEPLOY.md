# 部署自己的副本

本手册的构建产物是一个单文件静态 HTML。你可以把它放到自己的电脑、服务器或任何静态托管上。纯静态托管只能使用本地模式：进度和笔记留在当前浏览器，不能承诺跨设备同步。

如果要启用“输入同步码后直接保存整份学习记录”，还需要额外部署 `server/` 中的 API 和持久化 SQLite；不需要邮箱、SMTP 或 GitHub 登录。详见 [server/README.md](<server/README.md>)。GitHub Pages 这类纯静态托管无法提供该 API。

> **边界说明：** 本仓库不包含维护者发布 `https://watoud.cn/` 所用的 `deploy.sh`、Nginx 配置、服务器信息和 SSH 私钥；这些只存在于维护者的本地环境。其他人无法通过本仓库更新 `watoud.cn`。下面的步骤只用于**把这份手册部署到你自己的站点**。
>
> 如果只是学习或阅读，不需要部署：直接打开 [AI大模型30天理论学习手册.html](<AI大模型30天理论学习手册.html>) 即可。

## 先构建

需要 Node.js 18+，没有 npm 依赖。在仓库根目录运行：

```bash
node _src/build.mjs --quiet
```

校验通过后会重新生成 [AI大模型30天理论学习手册.html](<AI大模型30天理论学习手册.html>)。

## 上传到自己的静态站点

1. 把构建产物复制为站点入口文件：

   ```bash
   cp 'AI大模型30天理论学习手册.html' index.html
   ```

2. 只把你自己的 `index.html` 上传到静态站点的站点目录。如果只做静态托管，服务器不需要安装 Node，也不需要上传 `_src/`。若要启用云同步，再按 `server/README.md` 部署 API，并让站点把 `/api/` 反向代理到该服务。
3. 如果使用 Nginx，一个最小配置示例是：

   ```nginx
   server {
       listen 80;
       server_name handbook.example.com;
       root /var/www/handbook;
       index index.html;

       # 仅静态托管时可省略下面这段。启用云同步时，把 /api/ 转到本机 API。
       # client_max_body_size 2m;
       # location /api/ {
       #     proxy_pass http://127.0.0.1:8787;
       #     proxy_set_header Host $host;
       #     proxy_set_header X-Forwarded-For $remote_addr;
       #     proxy_set_header X-Forwarded-Proto $scheme;
       # }
   }
   ```

   把配置保存为自己的站点配置，运行 `sudo nginx -t` 检查后重载 Nginx。域名和目录换成你自己的。

也可以在电脑上预览：

```bash
python3 -m http.server 8000
```

然后访问 `http://localhost:8000/`。

## 部署到 GitHub Pages

1. 把本仓库 Fork 到自己的 GitHub 账号，或推送到自己的仓库。
2. 在仓库根目录执行：

   ```bash
   node _src/build.mjs --quiet
   cp 'AI大模型30天理论学习手册.html' index.html
   git add index.html
   git commit -m 'Add GitHub Pages entry'
   git push
   ```

3. 打开自己仓库的 **Settings → Pages**，把 Build and deployment 的 Source 设为 **Deploy from a branch**，分支选 `main`，目录选 `/ (root)`，然后保存。
4. 等待 Pages 部署完成，地址通常是 `https://<你的用户名>.github.io/<仓库名>/`。

以后修改学习内容后，重新运行构建和复制命令，再提交并推送即可。`index.html` 是 GitHub Pages 的入口文件，在每次构建后都需要重新复制。

## 维护者发布 `watoud.cn`

维护原站点的顺序固定为：**构建 → 推送 → 部署**。更新内容并构建后，先把改动提交并推送到本仓库的 `main` 分支，确认推送成功；然后再在拥有本地生产配置的维护环境中运行 `./deploy.sh`。该脚本和凭据不随仓库发布。详见 [README.md](<README.md#维护者发布流程>)。
