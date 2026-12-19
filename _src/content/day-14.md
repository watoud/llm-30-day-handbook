---
id: 14
phase: p2
title: 生成策略与推理系统：从 logits 到可服务的 token
lead: 有了概率分布，还要选下一个 token。贪心、束搜索、top-p、温度改变输出；Prefill 与 decode 的差异则决定服务延迟。KV cache 把两者接在一起。
minutes: 90
tags: ["解码", "KV cache", "Prefill / Decode"]
objectives:
  - 区分解码策略并说明何时用哪种采样
  - 计算 KV cache 的显式大小并解释其线性增长
  - 解释 prefill、decode、TTFT 与 TPOT 的差别
---

## 从分布里怎么选

模型给每个候选 token 一个概率。**贪心解码**每步取最大概率，稳定、快，但容易重复、缺少多样性，也不保证整句概率最大。**束搜索（beam search）**保留 k 条部分序列，在每一步扩展再剪枝，近似寻找高整句概率；它适合翻译等有标准答案的任务，不适合开放聊天（容易变成安全但平庸的“最大似然腔”）。

**Temperature** 缩放 logits，**top-k** 只保留概率最高的 k 个候选，**top-p（nucleus）**保留累计概率达到 p 的最小候选集合，再把概率重新归一化。**重复惩罚**会降低已出现 token 的 logits，缓解复读，但太强会伤及必要的重复（如代码括号）。

因此“同一个模型”的质量会随解码参数明显变化。评估生成质量时，必须把模型版本、提示模板、温度、top-p、最大输出长度和停止条件一起记录。理论上贪心/温度趋近 0 最确定，但分布式浮点运算、批处理与硬件差异仍可能让结果不完全可复现。

## Prefill、decode 与延迟的两个数字

一次推理分两段：**Prefill**把输入 prompt 的所有位置并行处理，算出每层的 KV 并生成第一个 token 的分布；它通常受算力与输入长度影响。**Decode**则每次只处理新生成的一个 token，但仍要读历史 KV，是串行循环；它往往受显存带宽与每步读取量影响。

::figure d14-prefill-decode

两个最常用的延迟指标：**TTFT（Time To First Token）**从请求到首 token，包含排队、prefill 和调度；**TPOT / ITL**是后续 token 的平均间隔，感知为“打字速度”。用户抱怨“慢”，要先分清是首字等太久（长 prompt / 排队），还是后面吐字太慢（decode 吞吐 / 显存压力）。

生产系统会用**连续批处理**：不同请求的 prefill 和 decode 步动态拼成 batch，而不是等一个 batch 整个结束；用 **PagedAttention** 类似分页管理 KV，减少碎片；还会用投机解码（小模型草稿、大模型验证）加速。这些优化的共同目标，是在显存与延迟 SLO 下提高设备利用率。

## KV cache：用显存换重算

自回归生成时，前面的 K、V 不会变。如果每生成一个 token 都把整个前缀重算一遍，就会重复做大量矩阵乘法。KV cache 把每层每个头的历史 K、V 存下来，decode 时只算新 token 的 Q、K、V，再把新 K/V 追加进去。

:::formula
KV 缓存字节数 ≈ 2 × L × H<sub>kv</sub> × d<sub>head</sub> × T × B × bytes<span class="where">2 表示 K 和 V；L 层数；H<sub>kv</sub> 是 KV 头数；d<sub>head</sub> 每头维度；T 包括 prompt 与已生成 token 的总长度；B 是 batch；bytes 是每元素字节数。</span>
:::

它把 decode 的计算从“重算整个历史”降成“读历史缓存”，但显存随 T、B 线性增长，并且长上下文与高并发会同时放大它。这也是为什么 GQA/MQA（第 22 天）通过减少 KV 头数、MLA 通过压缩潜在表示来优化。

::widget kv

:::callout teal 第二周回顾
预训练数据 → 优化与稳定性 → 规模化 → 分布式显存 → SFT/LoRA → 对齐 → 解码与推理。你已经能解释“训练时怎么学”和“推理时怎么算”，下一步看它如何进入系统。
:::

:::example 算一遍：默认配置的 KV cache
取 L=32 层、H<sub>kv</sub>=8（GQA 风格）、d<sub>head</sub>=128、T=4,096、B=1、BF16（2 字节）。

`2×32×8×128×4096×1×2 = 536,870,912 字节 = 512 MiB`。

若 batch 变成 8，就是 4 GiB，仅缓存；如果换回未分组的 32 个 KV 头，则是 2 GiB / 条。注意还要加权重、激活与碎片开销。KV cache 不是免费的：它把“节省的计算”变成了“持续的显存占用”。
:::

:::java KV cache 是带版本约束的 Memoization
它像给已计算的结果做缓存：`cache[layer][head][pos] = (K, V)`。好处是避免重算，代价是内存随序列长度增长，且只对同一个请求有效。请求结束，缓存一般就释放；并发高时，缓存容量直接限制你能同时服务多少条长对话。

prefill 像批量编译 prompt，decode 像事件循环一小步一小步产出；优化时要把 TTFT 与 TPOT 分开看，别用“平均延迟”掩盖用户感受。
:::

:::practice 动手：把序列长度翻倍
仍用示例配置（L=32、H<sub>kv</sub>=8、d<sub>head</sub>=128、B=1、BF16），把序列长度从 4,096 增加到 8,192。KV cache 变为多少？如果 GPU 只剩 1 GiB 给 KV cache，还能不能放下 B=2、T=8,192 的请求？
::answer
T 翻倍，缓存也翻倍：**1 GiB**。B=2、T=8,192 是原来的 4 倍，需要约 4 GiB，仅 KV 就不够，更不用说权重与激活。因此长上下文和高并发会直接撞显存上限；实际系统会限制最大并发序列、分页管理 KV，或使用 GQA/MQA 等更省 KV 的结构。
:::

:::quiz
Q: 关于束搜索（beam search），哪种说法更准确？
- 它保证找到全局概率最高的整句
- [x] 它保留多个候选做近似搜索，在开放聊天中可能过于保守/重复
- 它只对推理模型有效
- 它不需要模型给出概率
> 束搜索是启发式近似，目标是序列概率，不等于人类偏好或事实正确。
Q: KV cache 的核心权衡是？
- [x] 用更多显存保存历史 K、V，换取 decode 时不用重算历史
- 用更少显存提升模型参数量
- 让 prefill 不再需要模型
- 把词表变成 1 个 token
> 它减少计算，但显存随层数、KV 头数、头维、序列和 batch 增长。
Q: 用户说“回答太慢”，TTFT 与 TPOT 各说明什么？
- [x] TTFT 是首字等待，TPOT 是后续吐字间隔；两者对应不同瓶颈
- TTFT 是模型参数量，TPOT 是词表大小
- 两者一定相等
- TPOT 只与 tokenizer 有关
> 长 prompt、排队主要拖 TTFT；decode 的显存带宽/批调度主要影响 TPOT。
:::

:::tasks
- 把今天 KV cache 的数字代回公式，从单位上验证 512 MiB
- 用 TTFT / TPOT 两个词描述一次你体验过的“AI 很慢”，猜它卡在哪一段
:::

:::takeaway
解码策略决定怎么从分布里选；prefill 并行读 prompt、decode 串行出 token；KV cache 用显存换重算，也是 TTFT、TPOT 与并发容量的核心约束。
:::
