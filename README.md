# LLM 30 · AI 大模型 30 天理论学习手册

**在线手册：** [https://watoud.cn/](https://watoud.cn/)  
**GitHub 仓库：** [watoud/llm-30-day-handbook](https://github.com/watoud/llm-30-day-handbook)  
**离线阅读：** 打开 [AI大模型30天理论学习手册.html](<AI大模型30天理论学习手册.html>)

这是一套面向 Java 工程师的 30 天 AI 大模型理论学习手册。全册分为 5 个阶段、30 课，预计约 58.8 小时；从 next-token prediction、token 与 embedding 讲起，逐步走到注意力、训练与对齐、RAG、Agent、量化、推理服务与安全。

## 内容

- 30 天 / 30 课 / 5 个阶段，预计约 58.8 小时
- 每课固定结构：学习目标 → 3 节核心讲解 → 算例 → Java 工程师视角 → 动手题与参考思路 → 自测题 → 今日要点
- 211 道自测题、50 张内嵌 SVG 图解、8 个可操作的交互小实验
- 76 条术语、12 条公式速查、15 条 Java 映射、17 条可选延伸阅读
- 学习进度、今日任务勾选、逐日笔记保存在当前浏览器的 localStorage 中
- 支持全文搜索（快捷键 `/`）、导出学习记录 JSON、重置记录、打印当前讲义 / 保存为 PDF

交互实验包括：Softmax 温度、LoRA、KV cache、权重显存、容量估算、训练与推理、BPE 合并、余弦相似度。

## 直接使用

[单文件 HTML](<AI大模型30天理论学习手册.html>) 已内嵌全部讲义、题目、图与交互脚本，无外部依赖；用浏览器双击打开即可离线学习。也可以直接访问[在线手册](https://watoud.cn/)。想把副本部署到自己的站点，见 [DEPLOY.md](<DEPLOY.md>)。

### 小提示

- 进度与笔记只保存在“当前浏览器 + 当前文件位置”的本地存储中；换浏览器或移动 HTML 文件后不会自动带走。可先从侧栏导出学习记录备份。
- “打印本日”会使用打印样式，并自动展开当天的动手题参考思路；在打印对话框里选择“另存为 PDF”即可保存当天讲义。
- 侧栏里的延伸阅读是可选外链，需要联网；核心讲义、所有题目和答案全部内置在 HTML 中。
- 自测题选项已在构建时以固定随机种子打乱，正确答案不集中在同一选项，刷新后题序稳定。

## 仓库结构

```text
_src/
├─ content/day-01.md … day-30.md   ← 每天一课的 Markdown 正文
├─ figures/*.svg + captions.json   ← 每张图一个 SVG 文件及图注
├─ reference.js                    ← 阶段、术语、公式、Java 映射、延伸阅读
├─ widgets.js / app.js             ← 交互实验与页面逻辑
├─ styles.css / template.html      ← 样式与 HTML 外壳
└─ build.mjs                       ← 解析 Markdown、校验、打包单文件 HTML
AUTHORING.md                       ← 编辑格式与短码说明
DEPLOY.md                          ← 部署自己的副本
AI大模型30天理论学习手册.html       ← 构建产物
```

## 本地构建

没有 npm 依赖，Node.js 18+ 即可：

```bash
node _src/build.mjs --quiet   # 只输出一行构建结果
node _src/build.mjs           # 输出天数、题目数和校验摘要
```

构建会先校验内容完整性，再生成单文件 [AI大模型30天理论学习手册.html](<AI大模型30天理论学习手册.html>)。

## 继续修改内容

正文按天拆分在 `_src/content/day-01.md` … `day-30.md`，修改某一天只需编辑对应的 Markdown 文件，不需要手改编译后的 HTML。格式、图块、交互短码、题目与算例的写法见 [AUTHORING.md](<AUTHORING.md>)。

构建会自动发现 `content/day-*.md`，按文件名与 front matter 的 `id` 校验；图、首页统计、目录、搜索和题目计数会自动更新。

## 维护者发布流程

**每次更新学习内容后，必须先推送到 GitHub，再部署线上。固定顺序：构建 → 推送 → 部署。**

1. 修改 `_src/` 并运行 `node _src/build.mjs`，确认内容校验通过、生成新的单文件 HTML。
2. 提交并推送到本仓库的 `main` 分支，确认 GitHub 上的 `main` 已经包含本次提交。
3. 推送成功后，再在本地维护环境运行 `./deploy.sh` 更新线上手册，并核对部署脚本输出的哈希校验结果。

不要颠倒顺序。部署脚本、服务器配置和私钥只保存在本地维护环境，不随仓库发布。

> `./deploy.sh` 只存在于维护者的本地环境，公开仓库中没有这个文件。其他人拿到本仓库后，无法直接更新 `watoud.cn`；如果要部署自己的副本，请按 [DEPLOY.md](<DEPLOY.md>) 使用自己的静态托管。维护者的本地生产部署不以此公开指南代替。
