# 作者指南 · 以后怎样往手册里加内容

这份手册不用改编译后的 HTML。每天一个 Markdown 文件：**读一天、改一天、构建一次**，就是最省 token 的维护方式。

直接按本指南改对应的一天即可。

```text
_src/
├─ content/day-01.md … day-30.md   ← 正文（每日一个文件）
├─ figures/*.svg + captions.json   ← 每张图一个文件
├─ reference.js                    ← 阶段、术语、公式、Java 映射、延伸阅读
├─ widgets.js / app.js             ← 交互与页面逻辑（通常不用动）
├─ styles.css / template.html      ← 样式与 HTML 外壳（通常不用动）
└─ build.mjs                       ← 解析 Markdown、校验、打包单文件 HTML
```

```bash
node _src/build.mjs --quiet   # 日常：只输出一行结果
node _src/build.mjs           # 排错：输出天数、题目数和校验摘要
```

改完内容并确认构建通过后，先提交并推送 `_src/` 的改动和重新生成的单文件 HTML 到 GitHub 仓库的 `main` 分支，确认推送成功；然后在本地维护环境运行 `./deploy.sh` 更新线上站点。顺序固定为 **构建 → 推送 → 部署**；该脚本和凭据不随仓库发布。其他人要部署自己的副本，请按 [DEPLOY.md](<DEPLOY.md>) 操作。

构建会自动发现 `content/day-NN.md`，排序并解析；文件名数字必须与 front matter 里的 `id` 一致。不要在 `build.mjs`、`app.js` 或 HTML 里手写目录、首页统计和搜索索引。

## 一天的文件长什么样

```md
---
id: 8
phase: p2
title: 预训练：从原始文本到可学习信号
lead: 一句话说明这一天解决什么问题。
minutes: 80
tags: ["预训练", "数据管线", "数据污染"]
objectives:
  - 第一个可验收的学习目标
  - 第二个学习目标
  - 第三个学习目标
---

## 第一节标题

正文第一段。支持 **粗体**、`inline code`、简单列表和管道表格。

:::formula
P<sub>θ</sub>(x) = …<span class="where">符号说明写在 where 里。</span>
:::

## 第二节标题

普通段落。

::figure d1-loop

## 第三节标题

普通段落。

::widget softmax

:::example 可选：算一笔小账
算例正文。
:::

:::java Java 工程师视角的标题
用 Java 概念类比。
:::

:::practice 动手：题目标题
动手题的 prompt。

::answer
参考思路。这里写答案；构建后会自动放进“展开参考思路”。
:::

:::quiz
Q: 题目一？
- 错误选项 A
- [x] 正确选项 B
- 错误选项 C
- 错误选项 D
> 为什么 B 对；其余选项错在哪。
Q: 题目二？
- 错误选项 A
- [x] 正确选项 B
> 解释。
:::

:::tasks
- 今天要做的第一件事
- 今天要做的第二件事
:::

:::takeaway
今天带走的一句话。
:::
```

规则：

- front matter 用 `key: value`。`id`、`minutes` 是数字；`tags` 用 JSON 数组或逗号分隔；`objectives` 用缩进两个空格的 `-` 列表。`title`、`lead` 保持一行。
- 正文必须至少有两个 `##` 小节。`###` 是节内小标题。
- 普通段落支持 `**粗体**`、反引号行内代码、`<sub>` / `<sup>` / `<br>` 这些内联 HTML。普通文本里的 `<` 请写成 `&lt;` 或放进反引号。
- 列表目前只支持单层 `- ` 或 `1. ` 连续行；表格用标准管道表格，单元格里的 `|` 写成 `&#124;`。
- 围栏代码块用三个反引号包起来；当前不额外生成标签，若需要“代码标签 + pre”的旧样式，用 `:::raw`。
- `:::formula`、`:::callout`、`:::raw`、`::figure`、`::widget` 可以写在 `##` 小节里。
  - `:::callout orange 标题`：颜色可选 `blue` / `orange` / `teal` / `red`；内部继续写 Markdown。
  - `:::formula`：内部支持 HTML 上下标和 `<span class="where">…</span>`。
  - `::figure d1-loop`：对应 `_src/figures/d1-loop.svg` 与 `figures/captions.json`。
  - `::widget train-infer`：对应 `widgets.js` 中已实现的交互实验。
  - `:::raw`：最后手段，原样输出 HTML。
- `:::example`（可选）、`:::java`、`:::practice`、`:::quiz`、`:::tasks`、`:::takeaway` 都放在所有 `##` 小节之后，各出现一次。`practice` 内部要用单独一行 `::answer` 把 prompt 与答案分开。
- 自测题里把 `- [x]` 放在正确选项前；选项和解释按纯文本保存。选项顺序不用操心：运行时会用固定种子打乱，正确答案不会总在同一位置，刷新后题序也稳定。题目数、总题数会自动统计。
- `tasks`、`takeaway`、题目/选项/解释按纯文本保存；`:::java` / `:::example` / `practice` 的正文继续走 Markdown 解析。`:::takeaway` 不要写 HTML。

## 各块之间怎么选

| 需求 | 写法 |
| --- | --- |
| 普通段落 | 空行分隔的自然段 |
| 小标题 | `### 小标题` |
| 公式 / 推导 | `:::formula` |
| 提示、误区 | `:::callout` |
| 表格 | 管道表格 |
| 代码 | 三个反引号围栏 |
| 图 | `::figure <key>` |
| 交互实验 | `::widget <key>` |
| 算例 / Java 视角 | `:::example` / `:::java` |
| 动手题与答案 | `:::practice` + 单独的 `::answer` 行 |
| 自测 | `:::quiz`，正确选项写 `- [x]` |
| 今日交付 | `:::tasks` |
| 今日一句 | `:::takeaway` |

## 现有图与交互实验

- 图 key：`d1-loop`, `d1-train`, `d1-forward-backward`, `d1-gradient`, `d2-token`, `d2-tokenizer-flow`, `d2-chinese`, `d2-embedding`, `d2-context`, `d2-prompt`, `d3-onehot-embedding`, `d3-contextual`, `d3-vector-search`, `d6-attention`, `d7-transformer`, `d13-alignment`, `d14-prefill-decode`, `d16-rag`, `d19-agent`, `d22-moe`, `d24-bits`, `d25-diffusion`, `d28-serving`
- 交互 key：`softmax`, `lora`, `kv`, `quant`, `capacity`, `train-infer`, `bpe`, `cosine`

新增图：把 SVG 文件放进 `_src/figures/`，在 `figures/captions.json` 添加同名 key 的图注，然后在正文写 `::figure 新key`。

新增交互：在 `widgets.js` 里写初始化函数，并像现有实验一样在 `initWidgets()` 的 `kind === '…'` 分支里注册。构建会校验正文引用的 widget 是否已注册。

## 加一天 / 加一个新阶段

- **给现有阶段加一天**：新建 `_src/content/day-NN.md`，`id` 接着编号，`phase` 写已有阶段（如 `p5`）。天数、首页统计、侧栏、进度、搜索、题目总数会自动更新；已有浏览器记录按天的编号保存，不会被清掉。阶段的天数范围文字会自动从所属于它的天数推出。
- **新阶段**：在 `reference.js` 的 `PHASES` 里加一项（`id`、`num`、`week`、`short`、`title`、`desc`、`color`、`tint`），然后在 day 文件里使用新时代号。主色 `color` / `tint` 会用于该阶段所有当天页面的强调色。
- 新增术语、公式、Java 映射、阅读条目：编辑 `reference.js` 中对应数组即可。
- 新增图注或修改图：只改 `_src/figures/`，不必动正文或 `app.js`。

## 改界面或交互（较少见）

页面逻辑在 `app.js`，交互实验在 `widgets.js`，样式在 `styles.css`，HTML 外壳与弹窗在 `template.html`。只有增加新组件、改布局或新增交互类型时才需要读这些文件。普通加课不要再改它们。

## 每次改内容时怎样少花 token

1. **开新会话**，只给目标文件路径和一个明确任务；不要把旧的长对话或完整的 HTML 粘进来。
2. 让助手只读取 **目标 `day-NN.md`**；需要样式时先看本指南，不要每次重读全部 30 天。
3. 用“只改第 X 节”的精确范围；改完跑 `node _src/build.mjs --quiet`，把输出压到一行。
4. 不要整篇重写；使用小范围补丁。改完的验证（内容检查、摘要数字）自动完成，只有遇到视觉问题才截图。
5. 需要新图就把 SVG 单独放一个文件；不要图代码和正文一起重写。

可直接复制的指令模板：

```text
只修改 _src/content/day-08.md 的第 2 节，在“打包”段落后新增约 300 字，
用现有 Markdown + 短码，不新增样式/交互，不读编译后的 HTML。
完成后运行 node _src/build.mjs --quiet，只汇报改动位置与结果。
```
