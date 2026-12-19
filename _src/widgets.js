/* Small interactive labs. No dependencies; all calculations are local. */
const _wf = new Intl.NumberFormat('zh-CN');

function _num(el, fallback) {
  if (!el) return fallback;
  const v = parseFloat(el.value);
  return Number.isFinite(v) ? v : fallback;
}
function _clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

function _widgetHead(title, sub) {
  return `<div class="widget-head"><div><h4 class="widget-title">${title}</h4><p class="widget-sub">${sub}</p></div><button class="widget-reset" type="button" data-widget-reset>重置</button></div>`;
}

function _fmtBytes(n) {
  if (!Number.isFinite(n)) return '—';
  const GiB = n / (1024 ** 3), MiB = n / (1024 ** 2), KiB = n / 1024;
  if (GiB >= 1) return `${GiB >= 10 ? GiB.toFixed(1) : GiB.toFixed(2)} GiB`;
  if (MiB >= 1) return `${MiB >= 100 ? MiB.toFixed(0) : MiB >= 10 ? MiB.toFixed(1) : MiB.toFixed(2)} MiB`;
  if (KiB >= 1) return `${KiB.toFixed(KiB >= 10 ? 0 : 1)} KiB`;
  return `${Math.round(n)} B`;
}

function initWidgets(root) {
  root.querySelectorAll('[data-widget]').forEach(el => {
    el.classList.add('widget');
    const kind = el.getAttribute('data-widget');
    if (kind === 'softmax') initSoftmaxWidget(el);
    else if (kind === 'lora') initLoraWidget(el);
    else if (kind === 'kv') initKvWidget(el);
    else if (kind === 'quant') initQuantWidget(el);
    else if (kind === 'capacity') initCapacityWidget(el);
    else if (kind === 'train-infer') initTrainInferWidget(el);
    else if (kind === 'bpe') initBpeWidget(el);
    else if (kind === 'cosine') initCosineWidget(el);
  });
}

/* ---------- Softmax & temperature ---------- */
function initSoftmaxWidget(root) {
  const names = ['好', '不错', '冷', '下雨'];
  const initial = [2.4, 1.3, 0.5, -0.7];
  root.innerHTML = `${_widgetHead('Softmax 小实验', '调节 logits 与温度，观察概率与熵的变化。数字只用于教学。')}
    <div class="widget-controls">
      ${names.map((name, i) => `<label class="field"><span>${name} logit</span><input type="number" data-k="logit" data-i="${i}" value="${initial[i]}" min="-6" max="6" step="0.1"></label>`).join('')}
      <label class="field grow"><span>温度 T = <output data-temp-out>1.00</output></span><input type="range" data-k="temp" min="0.2" max="2.5" step="0.1" value="1.0" aria-label="温度"></label>
    </div>
    <div class="widget-output">
      <div class="widget-readout"><span class="widget-big" data-entropy></span><span class="muted">分布熵（nats）；最大约 1.39</span></div>
      <div class="prob-bars" data-bars></div>
      <p class="widget-note">概率 = softmax(z/T)。这里只改概率形状，不会改变模型参数；实际解码还要看 top-k / top-p 再归一化。</p>
    </div>`;

  const logitEls = [...root.querySelectorAll('[data-k="logit"]')];
  const tempEl = root.querySelector('[data-k="temp"]');
  const tempOut = root.querySelector('[data-temp-out]');
  const barsEl = root.querySelector('[data-bars]');
  const entropyEl = root.querySelector('[data-entropy]');

  function update() {
    const z = logitEls.map((el, i) => {
      const v = _num(el, initial[i]);
      return _clamp(v, -6, 6);
    });
    const T = _clamp(_num(tempEl, 1), 0.2, 2.5);
    tempOut.textContent = T.toFixed(2);
    const max = Math.max(...z);
    const exps = z.map(v => Math.exp(v / T - max));
    const sum = exps.reduce((a, b) => a + b, 0);
    const probs = exps.map(v => v / sum);
    const H = -probs.reduce((acc, p) => acc + (p > 0 ? p * Math.log(p) : 0), 0);
    entropyEl.innerHTML = `H = ${H.toFixed(2)}<small>nats</small>`;
    barsEl.innerHTML = names.map((name, i) => `<div class="prob-row"><span class="prob-label">${name}</span><div class="prob-track"><div class="prob-fill" style="width:${(probs[i] * 100).toFixed(2)}%"></div></div><span class="prob-value">${(probs[i] * 100).toFixed(1)}%</span></div>`).join('');
  }
  function reset() {
    logitEls.forEach((el, i) => { el.value = initial[i]; });
    tempEl.value = 1;
    update();
  }
  root.addEventListener('input', update);
  root.querySelector('[data-widget-reset]').addEventListener('click', reset);
  update();
}

/* ---------- LoRA parameter calculator ---------- */
function initLoraWidget(root) {
  const initial = { d: 4096, r: 8 };
  root.innerHTML = `${_widgetHead('LoRA 账本', '以一个 d×d 的投影矩阵为例：冻结 W，只训练 A、B 两个小矩阵。')}
    <div class="widget-controls">
      <label class="field"><span>模型宽度 d（方阵）</span><input type="number" data-k="d" value="${initial.d}" min="1" max="65536" step="256" inputmode="numeric"></label>
      <label class="field"><span>秩 r</span><input type="number" data-k="r" value="${initial.r}" min="1" max="1024" step="1" inputmode="numeric"></label>
    </div>
    <div class="widget-output">
      <div class="widget-readout"><span class="widget-big" data-pct></span><span class="muted">可训练参数 / 全参矩阵</span></div>
      <div class="metric-grid">
        <div class="metric"><span>全参数矩阵 d²</span><strong data-full></strong></div>
        <div class="metric"><span>LoRA：A、B 合计 2dr</span><strong data-low></strong></div>
        <div class="metric"><span>相对全参节省</span><strong data-save></strong></div>
        <div class="metric"><span>单矩阵（示意）</span><strong data-rows></strong></div>
      </div>
      <p class="widget-note">W′ = W + (α/r)·B A。真实模型的注意力有 Q/K/V/O 等多个投影，FFN 也更大，但比例算法相同；可训练参数只算新增的 A、B。</p>
    </div>`;

  const dEl = root.querySelector('[data-k="d"]');
  const rEl = root.querySelector('[data-k="r"]');
  const out = {
    pct: root.querySelector('[data-pct]'), full: root.querySelector('[data-full]'),
    low: root.querySelector('[data-low]'), save: root.querySelector('[data-save]'), rows: root.querySelector('[data-rows]')
  };
  function update() {
    const d = Math.max(1, Math.round(_clamp(_num(dEl, initial.d), 1, 65536)));
    const r = Math.max(1, Math.round(_clamp(_num(rEl, initial.r), 1, 1024)));
    const rr = Math.min(r, d);
    const full = d * d, low = 2 * d * rr;
    const pct = (low / full) * 100;
    out.pct.innerHTML = `${pct < 0.01 ? pct.toFixed(3) : pct.toFixed(2)}<small>%</small>`;
    out.full.textContent = _wf.format(full);
    out.low.textContent = _wf.format(low);
    out.save.textContent = `${(100 - pct).toFixed(2)}%`;
    out.rows.innerHTML = `≈ ${pct < 0.01 ? pct.toFixed(3) : pct.toFixed(2)}%`;
  }
  function reset() { dEl.value = initial.d; rEl.value = initial.r; update(); }
  root.addEventListener('input', update);
  root.querySelector('[data-widget-reset]').addEventListener('click', reset);
  update();
}

/* ---------- KV cache calculator ---------- */
function initKvWidget(root) {
  const initial = { L: 32, H: 8, D: 128, T: 4096, B: 1, bytes: '2' };
  root.innerHTML = `${_widgetHead('KV cache 计算器', '改任意一项，观察它怎样线性放大显存。默认是 512 MiB。')}
    <div class="widget-controls">
      <label class="field"><span>层数 L</span><input type="number" data-k="L" value="${initial.L}" min="1" max="256" step="1"></label>
      <label class="field"><span>KV 头数 H<sub>kv</sub></span><input type="number" data-k="H" value="${initial.H}" min="1" max="256" step="1"></label>
      <label class="field"><span>每头维度 d<sub>head</sub></span><input type="number" data-k="D" value="${initial.D}" min="1" max="512" step="1"></label>
      <label class="field"><span>序列长度 T</span><input type="number" data-k="T" value="${initial.T}" min="1" max="1048576" step="256"></label>
      <label class="field"><span>Batch B</span><input type="number" data-k="B" value="${initial.B}" min="1" max="1024" step="1"></label>
      <label class="field"><span>每元素字节</span><select data-k="bytes"><option value="2" selected>BF16 · 2 B</option><option value="1">FP8 · 1 B</option><option value="0.5">INT4 · 0.5 B</option></select></label>
    </div>
    <div class="widget-output">
      <div class="widget-readout"><span class="widget-big" data-big></span><span class="muted">单请求 KV cache</span></div>
      <div class="metric-grid">
        <div class="metric"><span>总字节数</span><strong data-bytes></strong></div>
        <div class="metric"><span>每 token（全部层）</span><strong data-per-token></strong></div>
        <div class="metric"><span>公式代入</span><strong data-expr></strong></div>
        <div class="metric"><span>序列长度 ×2 后</span><strong data-double></strong></div>
      </div>
      <p class="widget-note">bytes ≈ 2 × L × H<sub>kv</sub> × d<sub>head</sub> × T × B × b；2 指 K 和 V。未计分页碎片、对齐与运行时；量化 KV 还要 scale 元数据和精度评估。</p>
    </div>`;

  const els = {};
  root.querySelectorAll('[data-k]').forEach(el => { els[el.getAttribute('data-k')] = el; });
  const out = {};
  ['big', 'bytes', 'per-token', 'expr', 'double'].forEach(k => { out[k] = root.querySelector(`[data-${k}]`); });
  function update() {
    const L = Math.max(1, Math.round(_clamp(_num(els.L, initial.L), 1, 256)));
    const H = Math.max(1, Math.round(_clamp(_num(els.H, initial.H), 1, 256)));
    const D = Math.max(1, Math.round(_clamp(_num(els.D, initial.D), 1, 512)));
    const T = Math.max(1, Math.round(_clamp(_num(els.T, initial.T), 1, 1048576)));
    const B = Math.max(1, Math.round(_clamp(_num(els.B, initial.B), 1, 1024)));
    const b = parseFloat(els.bytes.value) || 2;
    const bytes = 2 * L * H * D * T * B * b;
    out.big.innerHTML = `${_fmtBytes(bytes).replace(/ (GiB|MiB|KiB|B)$/, '<small>$1</small>')}`;
    out.bytes.textContent = `${_wf.format(Math.round(bytes))} B`;
    out['per-token'].textContent = _fmtBytes(2 * L * H * D * b);
    out.expr.textContent = `2×${L}×${H}×${D}×${T}×${B}×${b}`;
    out.double.textContent = _fmtBytes(bytes * 2);
  }
  function reset() {
    Object.keys(initial).forEach(k => { els[k].value = initial[k]; });
    update();
  }
  root.addEventListener('input', update);
  root.addEventListener('change', update);
  root.querySelector('[data-widget-reset]').addEventListener('click', reset);
  update();
}

/* ---------- Weight precision / memory calculator ---------- */
function initQuantWidget(root) {
  const initial = { params: 7, bytes: '2' };
  root.innerHTML = `${_widgetHead('权重显存估算', '按参数数量和存储精度估算原始权重；不含 KV cache、激活和运行时。')}
    <div class="widget-controls">
      <label class="field"><span>参数量（B = 十亿）</span><input type="number" data-k="params" value="${initial.params}" min="0.1" max="2000" step="0.1"></label>
      <label class="field"><span>存储精度</span><select data-k="bytes"><option value="4">FP32 · 4 B</option><option value="2" selected>FP16 / BF16 · 2 B</option><option value="1">FP8 / INT8 · 1 B</option><option value="0.5">INT4 · 0.5 B</option></select></label>
    </div>
    <div class="widget-output">
      <div class="widget-readout"><span class="widget-big" data-big></span><span class="muted">原始权重（十进制 GB）</span></div>
      <div class="metric-grid">
        <div class="metric"><span>二进制 GiB</span><strong data-gib></strong></div>
        <div class="metric"><span>相对 FP16 权重</span><strong data-rel></strong></div>
        <div class="metric"><span>每 1B 参数</span><strong data-per-b></strong></div>
        <div class="metric"><span>别忘了</span><strong>KV cache + 激活 + 运行时</strong></div>
      </div>
      <p class="widget-note">公式：GB ≈ 参数量 × 每参数字节数 ÷ 10⁹。低比特量化通常还要 scale / zero 等元数据；实际占用与速度取决于实现与硬件。</p>
    </div>`;

  const paramsEl = root.querySelector('[data-k="params"]');
  const bytesEl = root.querySelector('[data-k="bytes"]');
  const out = {};
  ['big', 'gib', 'rel', 'per-b'].forEach(k => { out[k] = root.querySelector(`[data-${k}]`); });
  function update() {
    const p = _clamp(_num(paramsEl, initial.params), 0.1, 2000);
    const b = parseFloat(bytesEl.value) || 2;
    const gb = p * b;
    out.big.innerHTML = `${gb.toFixed(gb < 10 ? 2 : 1)}<small>GB</small>`;
    out.gib.textContent = `${(gb * 1e9 / (1024 ** 3)).toFixed(2)} GiB`;
    out.rel.textContent = `${Math.round((b / 2) * 100)}%`;
    out['per-b'].textContent = `${b} GB / B params`;
  }
  function reset() { paramsEl.value = initial.params; bytesEl.value = initial.bytes; update(); }
  root.addEventListener('input', update);
  root.addEventListener('change', update);
  root.querySelector('[data-widget-reset]').addEventListener('click', reset);
  update();
}

/* ---------- Request-rate & token-throughput calculator ---------- */
function initCapacityWidget(root) {
  const initial = { daily: 20000, hours: 2, factor: 3, inTok: 1500, outTok: 500 };
  root.innerHTML = `${_widgetHead('容量起点估算', '用日请求量、峰值系数与 token 数，先算清峰值 QPS 与 tokens/s。')}
    <div class="widget-controls">
      <label class="field"><span>日请求量</span><input type="number" data-k="daily" value="${initial.daily}" min="1" max="100000000" step="100"></label>
      <label class="field"><span>峰值窗口（小时）</span><input type="number" data-k="hours" value="${initial.hours}" min="0.1" max="24" step="0.1"></label>
      <label class="field"><span>峰值系数</span><input type="number" data-k="factor" value="${initial.factor}" min="0.1" max="20" step="0.1"></label>
      <label class="field"><span>输入 token / 请求</span><input type="number" data-k="inTok" value="${initial.inTok}" min="1" max="1000000" step="50"></label>
      <label class="field"><span>输出 token / 请求</span><input type="number" data-k="outTok" value="${initial.outTok}" min="1" max="200000" step="50"></label>
    </div>
    <div class="widget-output">
      <div class="widget-readout"><span class="widget-big" data-big></span><span class="muted">峰值请求速率</span></div>
      <div class="metric-grid">
        <div class="metric"><span>平均 QPS</span><strong data-avg></strong></div>
        <div class="metric"><span>峰值输入 tokens/s</span><strong data-tin></strong></div>
        <div class="metric"><span>峰值输出 tokens/s</span><strong data-tout></strong></div>
        <div class="metric"><span>日 token 总量（输入+输出）</span><strong data-daytot></strong></div>
      </div>
      <p class="widget-note">按平均值估算，未计重试/缓存。GPU 副本数 ≈ 峰值输出吞吐 ÷ 单副本实测输出吞吐；但 prefill、KV 显存、并发占用与 P95 尾延迟必须另做压测。</p>
    </div>`;

  const els = {};
  root.querySelectorAll('[data-k]').forEach(el => { els[el.getAttribute('data-k')] = el; });
  const out = {};
  ['big', 'avg', 'tin', 'tout', 'daytot'].forEach(k => { out[k] = root.querySelector(`[data-${k}]`); });
  function update() {
    const daily = Math.max(1, _num(els.daily, initial.daily));
    const hours = _clamp(_num(els.hours, initial.hours), 0.1, 24);
    const factor = Math.max(0.1, _num(els.factor, initial.factor));
    const inTok = Math.max(1, _num(els.inTok, initial.inTok));
    const outTok = Math.max(1, _num(els.outTok, initial.outTok));
    const avg = daily / (hours * 3600);
    const peak = avg * factor;
    out.big.innerHTML = `${peak.toFixed(2)}<small>QPS</small>`;
    out.avg.textContent = `${avg.toFixed(2)} QPS`;
    out.tin.textContent = `${_wf.format(Math.round(peak * inTok))} tok/s`;
    out.tout.textContent = `${_wf.format(Math.round(peak * outTok))} tok/s`;
    out.daytot.textContent = `${_wf.format(Math.round(daily * (inTok + outTok)))} tokens`;
  }
  function reset() { Object.keys(initial).forEach(k => { els[k].value = initial[k]; }); update(); }
  root.addEventListener('input', update);
  root.querySelector('[data-widget-reset]').addEventListener('click', reset);
  update();
}

/* ---------- Training vs inference: same logits, two modes ---------- */
function initTrainInferWidget(root) {
  const labels = ['好', '冷', '不错', '还行'];
  const p0 = [0.55, 0.25, 0.15, 0.05];
  const z0 = p0.map(Math.log);
  const eta = 0.5;
  const maxSteps = 8;
  const firstDist = [
    { label: '很好', p: 0.55 }, { label: '很冷', p: 0.25 },
    { label: '不错', p: 0.15 }, { label: '还行', p: 0.05 }
  ];
  const secondDist = {
    '很好': [{ label: '出门', p: 0.45 }, { label: '在家', p: 0.30 }, { label: '学习', p: 0.20 }, { label: '休息', p: 0.05 }],
    '很冷': [{ label: '在家', p: 0.55 }, { label: '出门', p: 0.20 }, { label: '学习', p: 0.15 }, { label: '休息', p: 0.10 }],
    '不错': [{ label: '出门', p: 0.40 }, { label: '在家', p: 0.30 }, { label: '学习', p: 0.20 }, { label: '休息', p: 0.10 }],
    '还行': [{ label: '在家', p: 0.35 }, { label: '学习', p: 0.30 }, { label: '出门', p: 0.20 }, { label: '休息', p: 0.15 }]
  };

  let z = [...z0];
  let trainSteps = 0;
  let inferStage = 0;
  let inferPath = [];
  let inferCum = 1;

  const softmax = arr => {
    const max = Math.max(...arr);
    const exps = arr.map(v => Math.exp(v - max));
    const sum = exps.reduce((a, b) => a + b, 0);
    return exps.map(v => v / sum);
  };

  root.innerHTML = `${_widgetHead('同一组 logits：训练 vs 推理', '点标签切换。训练做的是“用标签改参数”，推理做的是“从分布里选 token 并拼回上下文”。数字为教学示意。')}
    <div class="demo-tabs" role="tablist" aria-label="训练或推理演示">
      <button class="demo-tab is-active" id="ti-tab-train" type="button" role="tab" aria-selected="true" aria-controls="ti-panel-train" data-demo-tab="train">训练 · 改参数</button>
      <button class="demo-tab" id="ti-tab-infer" type="button" role="tab" aria-selected="false" aria-controls="ti-panel-infer" data-demo-tab="infer">推理 · 不改参数</button>
    </div>
    <section class="demo-panel" id="ti-panel-train" role="tabpanel" aria-labelledby="ti-tab-train" data-demo-panel="train">
      <p class="widget-sub"><strong>监督信号：</strong>真实下一个 token 是“好”。把四个 logits 暂时当作参数 z；真实 LLM 的 z 由 θ 计算，梯度还会继续回传。</p>
      <div class="metric-grid">
        <div class="metric"><span>交叉熵损失 −ln p(好)</span><strong data-train-loss></strong></div>
        <div class="metric"><span>正确类概率 p(好)</span><strong data-train-py></strong></div>
        <div class="metric"><span>已更新步数</span><strong data-train-steps></strong></div>
        <div class="metric"><span>梯度 ∂L/∂z（好 / 冷 / 不错 / 还行）</span><strong data-train-grad></strong></div>
      </div>
      <div class="prob-bars" data-train-bars></div>
      <div class="demo-actions">
        <button class="demo-btn" type="button" data-train-step>走一步梯度下降（η = 0.5）</button>
        <button class="demo-btn ghost" type="button" data-train-reset>回到初始 z</button>
      </div>
      <p class="widget-note" data-train-note aria-live="polite"></p>
      <p class="widget-note">这里的 4 个 z 是独立参数，只为了把 softmax 的最后一步看得清楚；真实模型中 ∂L/∂z 还会乘上 ∂z/∂θ，继续更新 W、embedding 等上亿个参数。</p>
    </section>
    <section class="demo-panel" id="ti-panel-infer" role="tabpanel" aria-labelledby="ti-tab-infer" data-demo-panel="infer" hidden>
      <p class="widget-sub"><strong>没有标签可用。</strong>看当前上下文，从分布里挑一个 token，把它接到末尾再算下一次。θ 一直不变。</p>
      <div class="demo-path" data-infer-path aria-live="polite"></div>
      <div class="metric-grid">
        <div class="metric"><span>当前步骤</span><strong data-infer-step></strong></div>
        <div class="metric"><span>这条路径的累计概率（连乘）</span><strong data-infer-cum></strong></div>
      </div>
      <div class="prob-bars" data-infer-bars></div>
      <div class="demo-actions">
        <button class="demo-btn" type="button" data-infer-greedy>贪心选最高</button>
        <button class="demo-btn ghost" type="button" data-infer-sample>按概率采样一次</button>
        <button class="demo-btn ghost" type="button" data-infer-reset>重新开始</button>
      </div>
      <p class="widget-note">点任意候选也可以手动选择。这里只演示两步，并为两个时间步预置了教学用分布；真实模型继续预测 ⟨EOS⟩ 才停止。换一条路径，下一步条件分布也会变（例如第一步选“很冷”，第二步“在家”的概率是 0.55）。</p>
    </section>`;

  const tabs = [...root.querySelectorAll('[data-demo-tab]')];
  const panels = [...root.querySelectorAll('[data-demo-panel]')];
  function showTab(name) {
    tabs.forEach(tab => {
      const active = tab.getAttribute('data-demo-tab') === name;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    panels.forEach(panel => { panel.hidden = panel.getAttribute('data-demo-panel') !== name; });
  }
  tabs.forEach(tab => tab.addEventListener('click', () => showTab(tab.getAttribute('data-demo-tab'))));

  /* Training panel */
  const trainBars = root.querySelector('[data-train-bars]');
  const trainLoss = root.querySelector('[data-train-loss]');
  const trainPy = root.querySelector('[data-train-py]');
  const trainStepsEl = root.querySelector('[data-train-steps]');
  const trainGrad = root.querySelector('[data-train-grad]');
  const trainNote = root.querySelector('[data-train-note]');
  const trainStepBtn = root.querySelector('[data-train-step]');
  const trainResetBtn = root.querySelector('[data-train-reset]');

  function renderTrain(note) {
    const p = softmax(z);
    const grad = p.map((v, i) => v - (i === 0 ? 1 : 0));
    trainBars.innerHTML = labels.map((label, i) => `<div class="prob-row"><span class="prob-label">${esc(label)}</span><div class="prob-track"><div class="prob-fill" style="width:${(p[i] * 100).toFixed(1)}%"></div></div><span class="prob-value">${(p[i] * 100).toFixed(1)}%</span></div>`).join('');
    trainLoss.textContent = (-Math.log(p[0])).toFixed(3);
    trainPy.textContent = p[0].toFixed(3);
    trainStepsEl.textContent = `${trainSteps} / ${maxSteps}`;
    trainGrad.textContent = `[${grad.map(v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(3)).join(', ')}]`;
    trainStepBtn.disabled = trainSteps >= maxSteps;
    trainStepBtn.textContent = trainSteps >= maxSteps ? '已走 8 步（真实训练会继续）' : '走一步梯度下降（η = 0.5）';
    if (note) trainNote.textContent = note;
  }
  trainStepBtn.addEventListener('click', () => {
    if (trainSteps >= maxSteps) return;
    const before = -Math.log(softmax(z)[0]);
    const p = softmax(z);
    const grad = p.map((v, i) => v - (i === 0 ? 1 : 0));
    z = z.map((v, i) => v - eta * grad[i]);
    trainSteps += 1;
    const after = -Math.log(softmax(z)[0]);
    renderTrain(`走了一步：L 从 ${before.toFixed(3)} 降到 ${after.toFixed(3)}；正确类的负梯度把它的 logit 往上推。`);
  });
  trainResetBtn.addEventListener('click', () => {
    z = [...z0];
    trainSteps = 0;
    renderTrain(`已回到初始：p(好)=0.550，L=−ln(0.550)=0.598。`);
  });

  /* Inference panel */
  const inferPathEl = root.querySelector('[data-infer-path]');
  const inferStepEl = root.querySelector('[data-infer-step]');
  const inferCumEl = root.querySelector('[data-infer-cum]');
  const inferBars = root.querySelector('[data-infer-bars]');
  const inferGreedy = root.querySelector('[data-infer-greedy]');
  const inferSample = root.querySelector('[data-infer-sample]');
  const inferReset = root.querySelector('[data-infer-reset]');
  const cursor = '<span class="demo-cursor" aria-hidden="true"></span>';

  function currentInferDist() {
    if (inferStage === 0) return firstDist;
    if (inferStage === 1) return secondDist[inferPath[0]];
    return [];
  }
  function renderInfer() {
    const finished = inferStage >= 2;
    if (inferStage === 0) inferPathEl.innerHTML = `今天天气${cursor}`;
    else if (inferStage === 1) inferPathEl.innerHTML = `今天天气${esc(inferPath[0])}，最适合${cursor}`;
    else inferPathEl.innerHTML = `今天天气${esc(inferPath[0])}，最适合${esc(inferPath[1])}。`;
    inferStepEl.textContent = finished ? '已完成' : `第 ${inferStage + 1} / 2 步`;
    inferCumEl.textContent = inferCum.toFixed(4);
    inferGreedy.disabled = finished;
    inferSample.disabled = finished;
    if (finished) {
      inferBars.innerHTML = '<p class="widget-note">路径完成：真实模型会继续预测 ⟨EOS⟩，直到停止条件；没有标签，也不会更新 θ。</p>';
    } else {
      inferBars.innerHTML = currentInferDist().map(item => `<button class="demo-prob-btn" type="button" data-infer-token="${esc(item.label)}" aria-label="选择${esc(item.label)}，概率 ${(item.p * 100).toFixed(0)}%"><span class="prob-label">${esc(item.label)}</span><span class="prob-track"><span class="prob-fill" style="width:${(item.p * 100).toFixed(1)}%"></span></span><span class="prob-value">${(item.p * 100).toFixed(0)}%</span></button>`).join('');
    }
  }
  function chooseInfer(label) {
    if (inferStage >= 2) return;
    const item = currentInferDist().find(x => x.label === label);
    if (!item) return;
    if (inferStage === 0) { inferPath = [label]; inferStage = 1; }
    else { inferPath = [inferPath[0], label]; inferStage = 2; }
    inferCum *= item.p;
    renderInfer();
  }
  inferBars.addEventListener('click', event => {
    const btn = event.target.closest('[data-infer-token]');
    if (btn) chooseInfer(btn.getAttribute('data-infer-token'));
  });
  inferGreedy.addEventListener('click', () => {
    const dist = currentInferDist();
    if (dist.length) chooseInfer(dist.reduce((a, b) => (b.p > a.p ? b : a)).label);
  });
  inferSample.addEventListener('click', () => {
    const dist = currentInferDist();
    if (!dist.length) return;
    const r = Math.random();
    let acc = 0;
    let chosen = dist[dist.length - 1];
    for (const item of dist) { acc += item.p; if (r <= acc) { chosen = item; break; } }
    chooseInfer(chosen.label);
  });
  inferReset.addEventListener('click', () => {
    inferStage = 0; inferPath = []; inferCum = 1;
    renderInfer();
  });

  function resetAll() {
    z = [...z0]; trainSteps = 0;
    inferStage = 0; inferPath = []; inferCum = 1;
    renderTrain('初始：p(好)=0.550，L=−ln(0.550)=0.598。点按钮做一次梯度下降，观察 p 和 L。');
    renderInfer();
    showTab('train');
  }
  root.querySelector('[data-widget-reset]').addEventListener('click', resetAll);
  resetAll();
}

/* ---------- BPE training: count adjacent pairs, merge the most frequent ---------- */
function initBpeWidget(root) {
  const corpus = [
    { text: '模型', freq: 5 },
    { text: '大模型', freq: 4 },
    { text: '学习', freq: 4 },
    { text: '学生', freq: 3 },
    { text: '学习模型', freq: 2 }
  ];
  let words = [];
  let merges = [];
  let lastStep = null;

  function resetState() {
    words = corpus.map(w => ({ text: w.text, freq: w.freq, tokens: [...w.text] }));
    merges = [];
    lastStep = null;
  }

  function pairCounts() {
    const seen = new Map();
    for (const w of words) {
      for (let i = 0; i + 1 < w.tokens.length; i++) {
        const a = w.tokens[i], b = w.tokens[i + 1];
        const key = `${a}\u0001${b}`;
        if (!seen.has(key)) seen.set(key, { a, b, count: 0 });
        seen.get(key).count += w.freq;
      }
    }
    return [...seen.values()].sort((x, y) => y.count - x.count || x.a.localeCompare(y.a, 'zh') || x.b.localeCompare(y.b, 'zh'));
  }

  function applyRule(a, b) {
    const result = a + b;
    for (const w of words) {
      const out = [];
      for (let i = 0; i < w.tokens.length;) {
        if (w.tokens[i] === a && w.tokens[i + 1] === b) { out.push(result); i += 2; }
        else out.push(w.tokens[i++]);
      }
      w.tokens = out;
    }
  }

  function encodeText(text) {
    let tokens = [...text];
    for (const merge of merges) {
      const out = [];
      for (let i = 0; i < tokens.length;) {
        if (tokens[i] === merge.a && tokens[i + 1] === merge.b) { out.push(merge.a + merge.b); i += 2; }
        else out.push(tokens[i++]);
      }
      tokens = out;
    }
    return tokens;
  }

  root.innerHTML = `${_widgetHead('BPE 训练小实验：数相邻对，再合并', '为便于看中文，本实验从汉字开始（真实中文 BPE 常从 UTF-8 字节开始）。每一步只按语料中的相邻片段频次合并，不做梯度下降。')}
    <p class="card-label">训练语料（词 × 频次）</p>
    <div class="bpe-corpus" data-bpe-corpus></div>
    <div class="bpe-columns">
      <div><p class="card-label">本轮相邻对频次（前 5）</p><div class="bpe-pairs" data-bpe-pairs></div></div>
      <div><p class="card-label">已学到的合并规则（按顺序）</p><div class="bpe-rules" data-bpe-rules></div></div>
    </div>
    <div class="demo-actions">
      <button class="demo-btn" type="button" data-bpe-step>合并最高频的一对</button>
      <span class="bpe-status" data-bpe-status aria-live="polite"></span>
    </div>
    <div class="bpe-encode">
      <p class="card-label">用当前规则编码（按已学顺序套用）</p>
      <div class="bpe-encode-samples" data-bpe-encode></div>
    </div>
    <p class="widget-note">关键：编码新文本不重新统计频次，而是按上面学到的规则依次合并；训练结束后词表和合并表会被冻结。</p>`;

  const corpusEl = root.querySelector('[data-bpe-corpus]');
  const pairsEl = root.querySelector('[data-bpe-pairs]');
  const rulesEl = root.querySelector('[data-bpe-rules]');
  const statusEl = root.querySelector('[data-bpe-status]');
  const encodeEl = root.querySelector('[data-bpe-encode]');
  const stepBtn = root.querySelector('[data-bpe-step]');

  function render() {
    corpusEl.innerHTML = words.map(w => `<span class="bpe-word" title="出现 ${w.freq} 次"><span class="bpe-freq">×${w.freq}</span>${w.tokens.map(t => `<span class="bpe-token${t.length > 1 ? ' is-merged' : ''}">${esc(t)}</span>`).join('')}</span>`).join('');
    const pairs = pairCounts();
    pairsEl.innerHTML = pairs.length
      ? pairs.slice(0, 5).map(p => `<div class="bpe-pair"><span>${esc(p.a)} + ${esc(p.b)}</span><span class="bpe-count">× ${p.count}</span></div>`).join('')
      : '<p class="bpe-empty">没有相邻 token 对了——已无对可合并，BPE 训练停止。</p>';
    rulesEl.innerHTML = merges.length
      ? merges.map((m, i) => `<span class="bpe-rule"><b>${i + 1}</b>${esc(m.a)} + ${esc(m.b)} → ${esc(m.result)}</span>`).join('')
      : '<p class="bpe-empty">还没有合并规则。点击一次，从最高频的相邻对开始。</p>';
    const samples = ['大模型学习', '学生模型', '新模型'];
    encodeEl.innerHTML = samples.map(s => `<div><span>${s}</span> → ${encodeText(s).map(t => `[${esc(t)}]`).join(' ')}</div>`).join('');
    stepBtn.disabled = pairs.length === 0;
    stepBtn.textContent = pairs.length === 0 ? '训练结束（5 条规则已学到）' : '合并最高频的一对';
    if (!pairs.length) {
      statusEl.textContent = `训练结束：没有可合并的相邻对了，已学到 ${merges.length} 条规则。`;
    } else if (lastStep) {
      statusEl.textContent = `第 ${merges.length} 步：${lastStep.a} + ${lastStep.b} 出现 ${lastStep.count} 次 → 合并为 ${lastStep.result}。`;
    } else {
      const top = pairs[0];
      statusEl.textContent = `先看频次：${top.a} + ${top.b} 出现 ${top.count} 次，是最该合并的一对。`;
    }
  }

  stepBtn.addEventListener('click', () => {
    const top = pairCounts()[0];
    if (!top) return;
    applyRule(top.a, top.b);
    merges.push({ a: top.a, b: top.b, result: top.a + top.b, count: top.count });
    lastStep = { ...top, result: top.a + top.b };
    render();
  });
  root.querySelector('[data-widget-reset]').addEventListener('click', () => { resetState(); render(); });

  resetState();
  render();
}

/* ---------- Cosine similarity lab ---------- */
function initCosineWidget(root) {
  const initial = { angle: 37, length: 1 };
  root.innerHTML = `${_widgetHead('余弦小实验：只看方向，不看长度', '固定 a = (1, 0)，拖动 b 的夹角和长度。图中是 2D 示意；高维余弦用的是同一个公式。')}
    <div class="widget-controls">
      <label class="field grow"><span>夹角 θ = <output data-cos-angle-out>37.0°</output></span><input type="range" data-cos-angle min="0" max="180" step="0.5" value="37" aria-label="a 与 b 的夹角"></label>
      <label class="field grow"><span>长度 ‖b‖ = <output data-cos-length-out>1.00</output></span><input type="range" data-cos-length min="0.2" max="3" step="0.1" value="1" aria-label="向量 b 的长度"></label>
    </div>
    <div class="demo-actions cosine-presets" aria-label="预设">
      <button class="demo-btn ghost" type="button" data-cos-preset data-angle="0" data-length="1">同向</button>
      <button class="demo-btn ghost" type="button" data-cos-preset data-angle="37" data-length="2">37° · 长度 2</button>
      <button class="demo-btn ghost" type="button" data-cos-preset data-angle="90" data-length="1">垂直</button>
      <button class="demo-btn ghost" type="button" data-cos-preset data-angle="180" data-length="1">反向</button>
    </div>
    <div class="widget-output cosine-layout">
      <div class="cosine-plot" data-cos-plot></div>
      <div class="cosine-side">
        <div class="widget-readout"><span class="widget-big">cos θ = <output data-cos-value>0.799</output></span><span class="muted">只看方向</span></div>
        <p class="cosine-b" data-cos-b></p>
        <div class="metric-grid">
          <div class="metric"><span>‖a‖ · ‖b‖</span><strong data-cos-denom>1 × 1.00 = 1.00</strong></div>
          <div class="metric"><span>点积 a · b</span><strong data-cos-dot>0.799</strong></div>
        </div>
        <p class="widget-note">cos(a,b) = (a·b) / (‖a‖·‖b‖)。固定 a=(1,0) 时，a·b 正好是 b 在 x 轴上的投影；把 b 的长度从 1 变成 2，点积也翻倍，但 cos 不变。</p>
      </div>
    </div>`;

  const angleEl = root.querySelector('[data-cos-angle]');
  const lengthEl = root.querySelector('[data-cos-length]');
  const angleOut = root.querySelector('[data-cos-angle-out]');
  const lengthOut = root.querySelector('[data-cos-length-out]');
  const cosValue = root.querySelector('[data-cos-value]');
  const dotValue = root.querySelector('[data-cos-dot]');
  const denomValue = root.querySelector('[data-cos-denom]');
  const bValue = root.querySelector('[data-cos-b]');
  const plotEl = root.querySelector('[data-cos-plot]');
  const num3 = x => (Math.abs(x) < 0.0005 ? 0 : x).toFixed(3);

  function update() {
    const angle = _clamp(_num(angleEl, initial.angle), 0, 180);
    const length = _clamp(_num(lengthEl, initial.length), 0.2, 3);
    const rad = angle * Math.PI / 180;
    const c = Math.cos(rad), s = Math.sin(rad);
    const dot = length * c;
    const bxNum = dot, byNum = length * s;

    angleOut.textContent = `${angle.toFixed(1)}°`;
    lengthOut.textContent = length.toFixed(2);
    cosValue.textContent = num3(c);
    dotValue.textContent = num3(dot);
    denomValue.textContent = `1 × ${length.toFixed(2)} = ${length.toFixed(2)}`;
    bValue.textContent = `b = (${num3(bxNum)}, ${num3(byNum)})，‖b‖ = ${length.toFixed(2)}，夹角 θ = ${angle.toFixed(1)}°`;

    const ox = 210, oy = 165, scale = 44;
    const bx = ox + scale * bxNum;
    const by = oy - scale * byNum;
    const ax = ox + scale;
    const arcRadius = 38;
    const arcEndX = ox + arcRadius * c;
    const arcEndY = oy - arcRadius * s;
    const mid = rad / 2;
    const arcTextX = ox + (arcRadius + 16) * Math.cos(mid);
    const arcTextY = oy - (arcRadius + 16) * Math.sin(mid);

    let grid = '';
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      const x = ox + i * scale;
      const y = oy + i * scale;
      grid += `<line x1="${x}" y1="24" x2="${x}" y2="306" stroke="#e8e0d0" stroke-width="1"/>`;
      grid += `<line x1="18" y1="${y}" x2="402" y2="${y}" stroke="#e8e0d0" stroke-width="1"/>`;
    }
    const arc = angle > 0.5
      ? `<path d="M ${ox + arcRadius} ${oy} A ${arcRadius} ${arcRadius} 0 0 0 ${arcEndX} ${arcEndY}" fill="none" stroke="#b9471f" stroke-width="1.8" opacity=".8"/>
         <text x="${arcTextX}" y="${arcTextY}" font-size="11" fill="#a33c18" text-anchor="middle" dominant-baseline="central">θ=${angle.toFixed(1)}°</text>`
      : '';
    const bLabelX = bx + (c < -0.2 ? -26 : 12);
    const bLabelY = by - 11;

    plotEl.innerHTML = `<svg viewBox="0 0 420 330" role="img" aria-label="a 与 b 的夹角 ${angle.toFixed(1)} 度，余弦 ${num3(c)}；b 在 x 轴上的投影是 ${num3(dot)}">
      <defs>
        <marker id="cos-arrow-a" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#b9471f"/></marker>
        <marker id="cos-arrow-b" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#3f61e8"/></marker>
      </defs>
      ${grid}
      <line x1="18" y1="${oy}" x2="402" y2="${oy}" stroke="#9c9484" stroke-width="1.3"/>
      <line x1="${ox}" y1="22" x2="${ox}" y2="308" stroke="#9c9484" stroke-width="1.3"/>
      <text x="404" y="${oy + 15}" font-size="10" fill="#59645d" text-anchor="end">x</text>
      <text x="${ox + 7}" y="26" font-size="10" fill="#59645d">y</text>
      <circle cx="${ox}" cy="${oy}" r="${scale}" fill="none" stroke="#b9b09f" stroke-width="1" stroke-dasharray="4 4"/>
      <line x1="${ox}" y1="${oy}" x2="${bx}" y2="${oy}" stroke="#6e8e25" stroke-width="6" stroke-opacity=".4" stroke-linecap="round"/>
      <line x1="${bx}" y1="${by}" x2="${bx}" y2="${oy}" stroke="#6e8e25" stroke-width="1.3" stroke-dasharray="3 4"/>
      <line x1="${ox}" y1="${oy}" x2="${ax}" y2="${oy}" stroke="#b9471f" stroke-width="2.4" marker-end="url(#cos-arrow-a)"/>
      <line x1="${ox}" y1="${oy}" x2="${bx}" y2="${by}" stroke="#3f61e8" stroke-width="2.4" marker-end="url(#cos-arrow-b)"/>
      ${arc}
      <text x="260" y="${oy + 22}" font-size="11" fill="#a33c18">a=(1,0)</text>
      <text x="${bLabelX}" y="${bLabelY}" font-size="12" fill="#2f4fc9" font-weight="700">b</text>
    </svg>
    <div class="cosine-legend"><span><i class="cosine-key cosine-key-a"></i>a（单位向量）</span><span><i class="cosine-key cosine-key-b"></i>b</span><span><i class="cosine-key cosine-key-p"></i>b 在 a 方向的投影 = a·b</span><span>虚线圆：‖·‖ = 1</span></div>`;
  }

  root.addEventListener('input', update);
  root.querySelectorAll('[data-cos-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      angleEl.value = btn.dataset.angle;
      lengthEl.value = btn.dataset.length;
      update();
    });
  });
  root.querySelector('[data-widget-reset]').addEventListener('click', () => {
    angleEl.value = initial.angle;
    lengthEl.value = initial.length;
    update();
  });
  update();
}
