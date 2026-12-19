/* Course map, glossary, formula sheet, Java bridge and optional readings. */
const PHASES = [
  {
    id: 'p1', num: '01', week: '第 1 周 · DAYS 01–07', short: '基础机制',
    title: '语言，如何变成概率',
    desc: '从 token、embedding、交叉熵到注意力与 Transformer：先把一次前向传播和损失拆开看。',
    color: '#3458e6', tint: '#e9edff'
  },
  {
    id: 'p2', num: '02', week: '第 2 周 · DAYS 08–14', short: '训练与对齐',
    title: '参数，如何学会说话',
    desc: '预训练数据、优化器、Scaling laws、分布式显存、SFT/LoRA、RLHF/DPO，最后落到解码与 KV cache。',
    color: '#b03c18', tint: '#ffe9de'
  },
  {
    id: 'p3', num: '03', week: '第 3 周 · DAYS 15–21', short: '系统与评估',
    title: '模型，如何进入系统',
    desc: '提示与上下文、RAG、幻觉与校准、评测、Agent、工具调用；用一次设计工作坊把它们连起来。',
    color: '#0e7968', tint: '#def2ec'
  },
  {
    id: 'p4', num: '04', week: '第 4 周 · DAYS 22–28', short: '前沿与生产',
    title: '能力，如何被做得更高效',
    desc: 'MoE、GQA/MLA、长上下文、量化、多模态与扩散、可解释性、安全治理和推理服务容量。',
    color: '#6746d4', tint: '#ebe5ff'
  },
  {
    id: 'p5', num: '05', week: '收束 · DAYS 29–30', short: '结营与迁移',
    title: '知识，如何变成判断力',
    desc: '用一份 MR 风险审查助手 ADR 做综合设计评审，再用一张知识地图和 90 天路线收束全程。',
    color: '#5e7312', tint: '#eef4d9'
  }
];

const GLOSSARY = [
  // 01 · 表示与结构
  { group: '01 · 表示与结构', term: '自回归', en: 'Autoregressive', day: 1, def: '把整段序列的概率分解为逐步条件概率之积；生成时把新 token 接回输入，再预测下一个。' },
  { group: '01 · 表示与结构', term: 'Token', en: 'Token', day: 2, def: '分词器输出的文本片段的整数编号；片段可以是词、子词、字符或 UTF-8 字节片段。' },
  { group: '01 · 表示与结构', term: '分词器 / BPE', en: 'Tokenizer / Byte Pair Encoding', day: 2, def: '文本与 token 序列互转的固定规则；BPE 通过反复合并高频相邻片段来构造词表。' },
  { group: '01 · 表示与结构', term: '词表 V', en: 'Vocabulary size', day: 2, def: '分词器可表示的全部 token 的集合大小，决定 embedding 与输出层的一部分参数量。' },
  { group: '01 · 表示与结构', term: '上下文窗口', en: 'Context window', day: 2, def: '单次前向能处理的输入、模板与输出 token 的总预算；不等于模型的长期记忆。' },
  { group: '01 · 表示与结构', term: 'Embedding', en: 'Embedding', day: 3, def: '给 token id 查表得到的 d 维可学习向量；进入 Transformer 后，同一 token 的表示还会随上下文逐层变化。' },
  { group: '01 · 表示与结构', term: '余弦相似度', en: 'Cosine similarity', day: 3, def: '两向量点积除以长度乘积，衡量方向接近度；只在同一个模型/空间内可比，不是事实置信度。' },
  { group: '01 · 表示与结构', term: 'Logits', en: 'Logits', day: 4, def: '模型在 softmax 前给词表中每个 token 的未归一化实数分数。' },
  { group: '01 · 表示与结构', term: 'Softmax', en: 'Softmax', day: 4, def: '把任意实数分数变为和为 1 的概率：exp(z_i/T) / Σexp(z_j/T)。' },
  { group: '01 · 表示与结构', term: '温度', en: 'Temperature', day: 4, def: '推理时缩放 logits 的超参数；低温让分布更尖、更稳定，高温让分布更平、更随机。' },
  { group: '01 · 表示与结构', term: '交叉熵', en: 'Cross-entropy', day: 4, def: '本课程中通常指平均负对数似然；给真实 token 的概率越低，惩罚越大。' },
  { group: '01 · 表示与结构', term: '困惑度', en: 'Perplexity', day: 4, def: '平均交叉熵取指数，可粗略理解为模型平均在多少候选之间犹豫；跨 tokenizer 不可直接比较。' },
  { group: '01 · 表示与结构', term: '自注意力', en: 'Self-attention', day: 6, def: '每个位置用 Query 和可见位置的 Key 计算权重，再对 Value 加权求和，混合上下文信息。' },
  { group: '01 · 表示与结构', term: '缩放点积注意力', en: 'Scaled dot-product attention', day: 6, def: 'softmax(QKᵀ/√d_k + mask)·V 的注意力计算形式。' },
  { group: '01 · 表示与结构', term: '因果掩码', en: 'Causal mask', day: 6, def: '禁止位置 t 看见未来位置的掩码，使并行训练与逐 token 生成的可见范围一致。' },
  { group: '01 · 表示与结构', term: '多头注意力', en: 'Multi-head attention', day: 6, def: '多组 Q/K/V 投影并行计算再拼接投影，让模型在不同子空间匹配不同关系。' },
  { group: '01 · 表示与结构', term: '前馈网络 FFN', en: 'Feed-forward network', day: 7, def: '对每个位置独立应用的升维—非线性—降维网络，是稠密 Transformer 参数的重要来源。' },
  { group: '01 · 表示与结构', term: '残差连接', en: 'Residual connection', day: 7, def: '形如 x + F(x) 的恒等旁路，帮助深层网络传播梯度、稳定优化。' },
  { group: '01 · 表示与结构', term: '归一化', en: 'LayerNorm / RMSNorm', day: 7, def: '在单个 token 的特征维上稳定激活尺度的操作，是数值稳定器，不直接对应语义。' },
  { group: '01 · 表示与结构', term: '位置编码 / RoPE', en: 'Positional encoding / RoPE', day: 23, def: '给模型顺序信息的机制；RoPE 通过旋转把相对位置带入 Q/K 点积，外推到更长长度需要额外方法。' },
  { group: '01 · 表示与结构', term: 'Transformer', en: 'Transformer', day: 7, def: '由自注意力、FFN、残差、归一化与位置信息组成的模型家族；有 encoder-only、decoder-only、encoder-decoder 等结构。' },

  // 02 · 训练、优化与对齐
  { group: '02 · 训练、优化与对齐', term: '自监督学习', en: 'Self-supervised learning', day: 8, def: '用数据自身构造标签，例如以前文预测下一个 token，不需要人工逐条标注。' },
  { group: '02 · 训练、优化与对齐', term: '预训练', en: 'Pretraining', day: 8, def: '在大规模语料上做自监督学习，得到具备通用语言能力的基础模型。' },
  { group: '02 · 训练、优化与对齐', term: '数据污染', en: 'Data contamination', day: 8, def: '评测样本或答案进入了训练数据，使基准分数虚高；需要去污染、私有集和切片验证。' },
  { group: '02 · 训练、优化与对齐', term: 'AdamW', en: 'AdamW', day: 9, def: '大模型训练常用的自适应优化器：维护梯度的一阶/二阶矩，并把权重衰减与梯度更新解耦。' },
  { group: '02 · 训练、优化与对齐', term: '混合精度', en: 'Mixed precision', day: 9, def: '用 BF16/FP16 做大部分计算、FP32 保留敏感操作，以节省显存/带宽同时保持数值稳定。' },
  { group: '02 · 训练、优化与对齐', term: '梯度裁剪', en: 'Gradient clipping', day: 9, def: '当梯度范数超过阈值时按比例缩放，防止异常 batch 把参数推得过远。' },
  { group: '02 · 训练、优化与对齐', term: 'Scaling law', en: 'Scaling law', day: 10, def: '损失随参数量、数据量或算力增加而近似按幂律下降的经验规律，体现边际收益递减。' },
  { group: '02 · 训练、优化与对齐', term: 'Chinchilla 比例', en: 'Compute-optimal ratio', day: 10, def: '在给定训练算力下，参数与训练 token 应更均衡；该工作给出约 20 token/参数的计算最优经验。' },
  { group: '02 · 训练、优化与对齐', term: '涌现能力', en: 'Emergent abilities', day: 10, def: '指控模型在大规模后出现的新能力；部分“突变”可能是评测指标阈值效应，需要谨慎解读。' },
  { group: '02 · 训练、优化与对齐', term: '微调', en: 'Fine-tuning', day: 12, def: '在预训练权重上继续用任务数据训练；可以是全参微调、PEFT 或偏好优化，不等同于训练新模型。' },
  { group: '02 · 训练、优化与对齐', term: 'SFT', en: 'Supervised fine-tuning', day: 12, def: '监督微调：用指令—示范回答做 next-token 学习，主要塑造行为、格式与风格。' },
  { group: '02 · 训练、优化与对齐', term: 'PEFT', en: 'Parameter-efficient fine-tuning', day: 12, def: '冻结大部分基座参数，只训练少量新增/选定参数，以降低训练显存和存储成本。' },
  { group: '02 · 训练、优化与对齐', term: 'LoRA', en: 'Low-Rank Adaptation', day: 12, def: '冻结 W，学习低秩增量 ΔW=(α/r)BA；可训练参数约 r(d_in+d_out)，可合并回原权重。' },
  { group: '02 · 训练、优化与对齐', term: '灾难性遗忘', en: 'Catastrophic forgetting', day: 12, def: '在较窄的任务数据上继续训练后，模型丢失原有通用能力的现象。' },
  { group: '02 · 训练、优化与对齐', term: 'RLHF', en: 'Reinforcement Learning from Human Feedback', day: 13, def: '用人类偏好训练奖励模型，再以强化学习（常为 PPO）优化策略，并用 KL 约束防止偏离参考模型。' },
  { group: '02 · 训练、优化与对齐', term: '奖励模型', en: 'Reward model', day: 13, def: '学习对回答进行偏好打分的模型；它是人类偏好的代理目标，不是偏好本身。' },
  { group: '02 · 训练、优化与对齐', term: 'DPO', en: 'Direct Preference Optimization', day: 13, def: '用偏好对直接优化策略，不显式训练奖励模型和做 RL；损失比较策略相对参考模型的 log 概率提升。' },
  { group: '02 · 训练、优化与对齐', term: '奖励黑客', en: 'Reward hacking', day: 13, def: '策略利用奖励模型的漏洞刷高分（如冗长、讨好、伪造引用），而非真正满足意图。' },
  { group: '02 · 训练、优化与对齐', term: '知识蒸馏', en: 'Knowledge distillation', day: 24, def: '让小模型学习大模型的输出分布、过程或其他信号，以较低成本保留部分能力。' },

  // 03 · 推理、检索与应用
  { group: '03 · 推理、检索与应用', term: 'Prefill / Decode', en: 'Prefill / Decode', day: 14, def: 'Prefill 并行处理 prompt 并产生首 token 分布；Decode 逐步生成后续 token 并读取 KV cache。' },
  { group: '03 · 推理、检索与应用', term: 'TTFT / TPOT', en: 'Time to first token / Time per output token', day: 14, def: 'TTFT 是首 token 延迟；TPOT 或 ITL 是后续 token 的平均间隔，两者对应不同瓶颈。' },
  { group: '03 · 推理、检索与应用', term: 'KV cache', en: 'Key-Value cache', day: 14, def: '缓存历史的 Key/Value 避免 decode 重算；字节数随层数、KV 头数、头维、序列长度与 batch 增长。' },
  { group: '03 · 推理、检索与应用', term: 'Top-k / Top-p', en: 'Top-k / Nucleus sampling', day: 14, def: '分别保留概率最高的 k 个或累计概率达到 p 的最小候选集再采样；影响多样性与稳定性。' },
  { group: '03 · 推理、检索与应用', term: '束搜索', en: 'Beam search', day: 14, def: '每步保留若干高分候选序列的近似搜索；不保证全局最优，也未必符合人类偏好。' },
  { group: '03 · 推理、检索与应用', term: '连续批处理', en: 'Continuous batching', day: 14, def: '动态把不同请求的 prefill/decode 步拼成 batch，减少空闲等待、提高设备利用率。' },
  { group: '03 · 推理、检索与应用', term: 'MoE', en: 'Mixture-of-Experts', day: 22, def: '用路由器为每个 token 选择 top-k 个 FFN 专家；总参数大、激活计算小，但显存与负载均衡是挑战。' },
  { group: '03 · 推理、检索与应用', term: 'GQA / MQA / MLA', en: 'Grouped-Query / Multi-Query / Multi-head Latent Attention', day: 22, def: '通过分组共享 K/V（GQA/MQA）或低秩潜变量压缩（MLA）降低 KV cache 的注意力结构。' },
  { group: '03 · 推理、检索与应用', term: 'FlashAttention', en: 'FlashAttention', day: 22, def: '通过分块与在线 softmax 减少注意力内存读写瓶颈的精确内核方法，不是新的模型结构。' },
  { group: '03 · 推理、检索与应用', term: '量化', en: 'Quantization', day: 24, def: '用低比特整数/浮点加缩放因子近似权重或激活，降低显存和带宽，可能损失精度。' },
  { group: '03 · 推理、检索与应用', term: '长上下文', en: 'Long context', day: 23, def: '模型可处理的更长 token 长度；挑战包括二次注意力成本、位置外推与中间信息利用。' },
  { group: '03 · 推理、检索与应用', term: 'RAG', en: 'Retrieval-Augmented Generation', day: 16, def: '先检索外部证据再生成，不更新参数；成败取决于切块、检索、重排、引用、权限与版本。' },
  { group: '03 · 推理、检索与应用', term: 'Chunking', en: 'Chunking', day: 16, def: '把文档切成可检索的证据单元；切块长度、重叠与标题/版本元数据决定上下文质量。' },
  { group: '03 · 推理、检索与应用', term: 'Reranker', en: 'Reranker', day: 16, def: '对初步召回候选做更精细的相关性重排，常为交叉编码器；更准但更慢。' },
  { group: '03 · 推理、检索与应用', term: 'Agent', en: 'Agent', day: 19, def: '把 LLM 决策嵌入“观察—思考—行动—观察”闭环的系统，包含状态/记忆、工具、环境与停止条件。' },
  { group: '03 · 推理、检索与应用', term: 'ReAct', en: 'Reason + Act', day: 19, def: '交替进行推理与行动（调用工具）的模式，让模型根据真实观察调整下一步。' },
  { group: '03 · 推理、检索与应用', term: 'Function calling', en: 'Tool calling', day: 20, def: '模型输出结构化的工具名与参数提议；宿主负责校验、鉴权、执行并返回结果。' },
  { group: '03 · 推理、检索与应用', term: '约束解码', en: 'Constrained decoding', day: 20, def: '生成时限制可选 token 以满足 JSON Schema/语法；只保证结构，不保证语义正确或权限。' },
  { group: '03 · 推理、检索与应用', term: '提示词 / 上下文工程', en: 'Prompt / Context engineering', day: 15, def: '设计输入的角色、示例、约束、输出格式与证据位置，以改变模型的条件分布。' },
  { group: '03 · 推理、检索与应用', term: '上下文学习', en: 'In-context learning', day: 15, def: '仅凭上下文里的示例和说明让模型适应当前任务，不更新权重。' },
  { group: '03 · 推理、检索与应用', term: '思维链', en: 'Chain-of-Thought', day: 15, def: '让模型在最终答案前生成中间步骤；可增加测试时计算，但写出的理由未必忠实于内部计算。' },
  { group: '03 · 推理、检索与应用', term: '扩散模型', en: 'Diffusion model', day: 25, def: '学习对加噪数据逐步去噪的生成模型；训练预测噪声，生成从高斯噪声迭代去噪 T 步。' },
  { group: '03 · 推理、检索与应用', term: '多模态', en: 'Multimodal', day: 25, def: '同时处理文本、图像、音频等模态；常先由编码器转成 token/向量，再和语言模型对齐。' },
  { group: '03 · 推理、检索与应用', term: 'CLIP', en: 'Contrastive Language–Image Pretraining', day: 25, def: '用大规模图文对做对比学习，让匹配的图像与文本在共享向量空间中相近。' },

  // 04 · 评测、安全与运维
  { group: '04 · 评测、安全与运维', term: '幻觉', en: 'Hallucination', day: 17, def: '生成看似合理但无证据、与证据冲突或编造的内容；由似然目标、知识缺口与系统设计等多因素造成。' },
  { group: '04 · 评测、安全与运维', term: '校准', en: 'Calibration', day: 17, def: '模型表达的置信度是否与实际正确率匹配；需按任务与分布评估，不能把 token 概率直接当真。' },
  { group: '04 · 评测、安全与运维', term: '选择性预测', en: 'Selective prediction', day: 17, def: '不确定时弃权或澄清的策略；要同时看已作答错误率、覆盖率与误拒率。' },
  { group: '04 · 评测、安全与运维', term: 'LLM-as-a-judge', en: 'LLM-as-a-judge', day: 18, def: '用模型按 rubric 或两两比较评分；要防位置、长度、自我偏好并用人工标定校准。' },
  { group: '04 · 评测、安全与运维', term: 'Pass@k', en: 'pass@k', day: 18, def: 'k 个采样中至少一个通过测试的指标；必须说明采样、测试与验证协议。' },
  { group: '04 · 评测、安全与运维', term: '提示注入', en: 'Prompt injection', day: 27, def: '在模型可读内容中植入指令影响其行为；直接来自用户，间接来自网页、文档或工具返回。' },
  { group: '04 · 评测、安全与运维', term: '纵深防御', en: 'Defense in depth', day: 27, def: '多层独立控制（ACL、最小权限、输出校验、确认、审计、监控）共同降低风险。' },
  { group: '04 · 评测、安全与运维', term: '可解释性', en: 'Interpretability', day: 26, def: '用探针、归因、干预等方法理解模型行为；要区分相关线索、可解码性与因果证据。' },
  { group: '04 · 评测、安全与运维', term: '探针', en: 'Probe', day: 26, def: '在隐藏层激活上训练的小分类器，检测某属性是否可解码；可解码不等于模型在该任务中使用了它。' },
  { group: '04 · 评测、安全与运维', term: '稀疏自编码器 SAE', en: 'Sparse autoencoder', day: 26, def: '将激活分解为稀疏特征方向的无监督模型；用于特征发现，但解释与因果性仍需验证。' },
  { group: '04 · 评测、安全与运维', term: 'SLO', en: 'Service Level Objective', day: 28, def: '服务等级目标，例如 TTFT p95；LLM 容量需同时看 tokens/s、排队、KV 显存与成本。' },
  { group: '04 · 评测、安全与运维', term: '幂等键', en: 'Idempotency key', day: 28, def: '写操作携带的唯一标识，使重复请求不会产生重复副作用，是超时重试安全的基础。' }
];

const FORMULAS = [
  { title: '自回归分解', expr: 'P<sub>θ</sub>(x<sub>1</sub>, …, x<sub>T</sub>) = ∏<sub>t</sub> P<sub>θ</sub>(x<sub>t</sub> | x<sub>&lt;t</sub>)', note: '整句概率是每个位置“给真实下一个 token 分配概率”的连乘。' },
  { title: '交叉熵与困惑度', expr: 'L = −(1/T) ∑<sub>t</sub> log P<sub>θ</sub>(x<sub>t</sub> | x<sub>&lt;t</sub>)　；　PPL = exp(L)', note: 'PPL 只在相同 tokenizer、相同评测集与口径下可比。' },
  { title: 'Softmax 与温度', expr: 'P(i) = exp(z<sub>i</sub> / T) / ∑<sub>j</sub> exp(z<sub>j</sub> / T)', note: 'T 小 → 分布更尖；T 大 → 更平。计算时先减去最大 logit。' },
  { title: '缩放点积注意力', expr: 'Attention(Q, K, V) = softmax(QK<sup>T</sup> / √d<sub>k</sub> + M) · V', note: 'M 为因果或其他掩码；标准实现的分数矩阵为 n×n。' },
  { title: 'Transformer 参数量（稠密近似）', expr: 'N ≈ L · 12d² + V · d', note: '12d² 包含注意力 4d² 与 FFN 8d²；未计偏置、归一化与“不共享”的输出头。' },
  { title: 'LoRA 增量', expr: 'W′ = W + (α/r) · B A　；　可训练参数 = r(d<sub>in</sub> + d<sub>out</sub>)', note: 'A 为 r×d_in，B 为 d_out×r；B 零初始化使训练起点等于原模型。' },
  { title: '奖励模型损失', expr: 'L<sub>RM</sub> = −log σ( r(x, y<sub>+</sub>) − r(x, y<sub>−</sub>) )', note: '偏好回答的分数应高于较差回答；y+ / y− 来自成对偏好数据。' },
  { title: 'DPO 损失（简化）', expr: 'L<sub>DPO</sub> = −log σ( β [ log(π<sub>θ</sub>(y<sub>+</sub>|x)/π<sub>ref</sub>(y<sub>+</sub>|x)) − log(π<sub>θ</sub>(y<sub>−</sub>|x)/π<sub>ref</sub>(y<sub>−</sub>|x)) ] )', note: '比较策略相对参考模型对偏好/非偏好回答的概率提升，不显式训练奖励模型。' },
  { title: 'KV cache 大小', expr: 'bytes ≈ 2 · L · H<sub>kv</sub> · d<sub>head</sub> · T · B · b', note: '2 是 K 与 V；H_kv 是 KV 头数；b 是每元素字节数；未计分页碎片。' },
  { title: '训练算力与 Chinchilla 经验', expr: 'C ≈ 6 · N · D　；　Chinchilla 经验：D ≈ 20N', note: '同一算力下 N∝√C；20N 是特定设定下的近似，训练最优不等于服务最优。' },
  { title: '扩散前向过程（闭式）', expr: 'x<sub>t</sub> = √ᾱ<sub>t</sub> · x<sub>0</sub> + √(1 − ᾱ<sub>t</sub>) · ε　，　ε ~ N(0, I)', note: 'ᾱ_t 由噪声日程决定；训练网络预测 ε 或等价去噪量。' },
  { title: '容量起点估算', expr: 'QPS<sub>peak</sub> ≈ (日请求量 ÷ 峰值秒数) × 峰值系数　；　T<sub>out</sub> = QPS<sub>peak</sub> × 输出 token/请求', note: '再用 Little\'s Law L ≈ λW 估算在途并发；必须用真实混合流量压测验证。' }
];

const JAVA_MAP = [
  { concept: 'Tokenizer', java: '序列化协议 / Codec', caveat: '模型与分词器版本必须匹配；String.length() 不是 token 数。', day: 2 },
  { concept: 'Embedding', java: '按 id 查 float[] 表', caveat: '相似度是连续打分，不是 equals；同一模型空间内才可比。', day: 3 },
  { concept: 'Transformer 前向', java: '固定 shape 的流水线 Stage', caveat: '排查问题先核对 batch、序列、头数、头维；层数只是 for 循环。', day: 7 },
  { concept: '交叉熵损失', java: '可微罚分 + 日志累计', caveat: '−log p 在 p→0 时爆炸；在 log 空间相加，避免概率下溢。', day: 4 },
  { concept: '反向传播', java: '逆向依赖分析 / 自动微分', caveat: 'backward() 只算梯度；真正的更新由 optimizer 完成。', day: 5 },
  { concept: 'Adam 状态', java: '每个参数的长生命周期状态对象', caveat: 'checkpoint 漏了 m/v 或主权重，就不能无损续训。', day: 9 },
  { concept: 'KV cache', java: '请求级 Memoization', caveat: '用显存换重算；随 T 与 batch 线性增长，请求结束释放。', day: 14 },
  { concept: 'LoRA 适配器', java: '可合并的增量补丁 / 插件', caveat: '不是 inheritance；基座、适配器、模板必须成套版本化。', day: 12 },
  { concept: 'RAG', java: '读穿缓存 + 搜索索引', caveat: '最终一致；ACL 要在检索前生效；向量检索不是精确 WHERE。', day: 16 },
  { concept: 'Agent', java: '工作流状态机 + 外部调用', caveat: '幂等、超时、熔断、最小权限与确认；模型是不可信决策节点。', day: 19 },
  { concept: '工具调用', java: 'Controller 入参校验 + RPC', caveat: '模型提议不可信；Schema 保证形状，不保证语义与鉴权。', day: 20 },
  { concept: '评测', java: '单测 + 回归 + 灰度 + 护栏', caveat: '关注样本量、污染、盲评、切片；不能只报一个平均分。', day: 18 },
  { concept: '提示词', java: '序列化后的接口契约', caveat: '它是行为引导，不是权限边界；必须配合 schema 校验。', day: 15 },
  { concept: '上下文预算', java: '请求级内存预算', caveat: '输入、输出、模板、工具定义、检索文本共享同一份窗口。', day: 2 },
  { concept: '安全治理', java: 'SQL 注入 / 反序列化防线', caveat: '外部内容与模型输出都不可信；参数化、鉴权、白名单、审计。', day: 27 }
];

const READINGS = [
  {
    group: '先建立直觉（可选，不依赖）',
    items: [
      { title: 'The Illustrated Transformer', by: 'Jay Alammar', year: '', url: 'https://jalammar.github.io/illustrated-transformer/', why: '读完第 7 天后用图把 Q/K/V 与堆叠结构再过一遍；只看图也可以。' },
      { title: 'The Annotated Transformer', by: 'Harvard NLP', year: '', url: 'https://nlp.seas.harvard.edu/annotated-transformer/', why: '想动手复现代码时读；把第 6、7 天的 shape 与注意力维度对上。' },
      { title: 'Speech and Language Processing, 3rd ed.', by: 'Jurafsky & Martin', year: '', url: 'https://web.stanford.edu/~jurafsky/slp3/', why: '语言模型、注意力与迁移学习的系统教材，适合当作查阅型参考。' }
    ]
  },
  {
    group: '论文：按问题读，不按年份背',
    items: [
      { title: 'Attention Is All You Need', by: 'Vaswani et al.', year: '2017', url: 'https://arxiv.org/abs/1706.03762', why: '读第 6–7 天后看：多头注意力如何定义， encoder/decoder 如何拼接。' },
      { title: 'Language Models are Few-Shot Learners', by: 'Brown et al.', year: '2020', url: 'https://arxiv.org/abs/2005.14165', why: '上下文学习与 scaling 的经典样本；注意实验设置与今天模型的差异。' },
      { title: 'Training Compute-Optimal Large Language Models', by: 'Hoffmann et al.', year: '2022', url: 'https://arxiv.org/abs/2203.15556', why: 'Chinchilla 修正的数据与算力曲线；读第 10 天后看，不急背具体数字。' },
      { title: 'LoRA: Low-Rank Adaptation of Large Language Models', by: 'Hu et al.', year: '2021', url: 'https://arxiv.org/abs/2106.09685', why: '读第 12 天后看公式与消融；重点理解冻结基座 + 低秩增量。' },
      { title: 'Training language models to follow instructions with human feedback', by: 'Ouyang et al.', year: '2022', url: 'https://arxiv.org/abs/2203.02155', why: 'InstructGPT / RLHF 三阶段的原始叙述，对应第 13 天。' },
      { title: 'Direct Preference Optimization', by: 'Rafailov et al.', year: '2023', url: 'https://arxiv.org/abs/2305.18290', why: '理解 DPO 如何省掉显式奖励模型与 RL 循环。' },
      { title: 'Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks', by: 'Lewis et al.', year: '2020', url: 'https://arxiv.org/abs/2005.11401', why: 'RAG 的原始问题定义；和今天的工程流水线不完全相同，注意边界。' },
      { title: 'Chain-of-Thought Prompting Elicits Reasoning in Large Language Models', by: 'Wei et al.', year: '2022', url: 'https://arxiv.org/abs/2201.11903', why: '读第 15 天后看；问自己：哪些任务受益、有没有反例与不忠实解释？' },
      { title: 'ReAct: Synergizing Reasoning and Acting in Language Models', by: 'Yao et al.', year: '2022', url: 'https://arxiv.org/abs/2210.03629', why: 'Agent 的经典模式；与第 19 天的状态机视角对照。' },
      { title: 'FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness', by: 'Dao et al.', year: '2022', url: 'https://arxiv.org/abs/2205.14135', why: '第 22 天之后读，理解“精确注意力 + IO 优化”的含义与条件。' },
      { title: 'Denoising Diffusion Probabilistic Models', by: 'Ho et al.', year: '2020', url: 'https://arxiv.org/abs/2006.11239', why: '扩散的原始损失与采样推导，配合第 25 天。' },
      { title: 'DeepSeek-V3 Technical Report', by: 'DeepSeek-AI', year: '2024', url: 'https://arxiv.org/abs/2412.19437', why: '看 MLA、细粒度 MoE 等高效架构如何组合；把它当工程案例。' }
    ]
  },
  {
    group: '工程、安全与治理',
    items: [
      { title: 'OWASP Top 10 for LLM Applications', by: 'OWASP', year: '', url: 'https://genai.owasp.org/llm-top-10/', why: '用威胁目录检查第 27 天的设计：注入、越权、供应链、过度代理等。' },
      { title: 'NIST AI Risk Management Framework', by: 'NIST', year: '', url: 'https://www.nist.gov/itl/ai-risk-management-framework', why: '风险管理与治理流程的框架，适合把技术控制放到组织流程中。' }
    ]
  }
];
