'use strict';
/* FigureRepro workbench — no framework, no network, file:// friendly. */
(function () {
  const E = window.FigureRepro;
  if (!E) {
    document.body.innerHTML = '<p style="padding:2rem;font-family:monospace">核心脚本未加载：core/engine.js</p>';
    return;
  }

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const NS = 'http://www.w3.org/2000/svg';
  const RECORD_KEY = 'figure-repro.records.v1';
  const DRAFT_KEY = 'figure-repro.draft.v1';
  const DRAFT_FIELDS = [
    'figureNo', 'figureTitle', 'sourceFile', 'unitX', 'unitY', 'tolerance', 'parameters',
    'interpretation', 'digitizedText', 'simulatedText', 'interpolation', 'duplicateX', 'xMin', 'xMax'
  ];
  const MAX_RECORDS = 20;
  const MAX_FILE_BYTES = 5 * 1024 * 1024;
  const MINUS = '\u2212';
  const MONO = '"Arial", "Helvetica Neue", Helvetica, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif';

  const state = {
    demo: null,
    sourceKind: 'none', // none | demo | file | manual | record
    fileName: { digitized: null, simulated: null },
    hash: { digitized: null, simulated: null },
    parsed: null,
    result: null,
    record: null,
    dataDirty: true,
    metaDirty: false,
    saved: false,
    hoverIndex: -1,
    hoverSource: null,
    resultIsPrevious: false,
    charts: null,
    lastRunAt: null,
    history: [],
    fileSize: { digitized: 0, simulated: 0 },
    regions: [],
    selectedRegion: null,
    view: null,
    drawerTab: 'region',
    pointsScope: 'all',
    ask: { regionId: null, thread: [], full: '', region: '', prompt: '', busy: false },
    autoRun: true,
    autoTimer: 0,
    viewAnim: 0,
    drag: null,
    suppressClick: false,
    annot: { mode: 'hand', items: [], draft: null, chart: 'overlay' },
    query: { items: [], active: 0 },
    hintShown: false,
  };

  const els = {};
  let draftActive = false;
  let draftTimer;

  function guardExit(event) {
    event.preventDefault();
    event.returnValue = '';
  }

  function persistDraft() {
    if (!draftActive) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        fields: Object.fromEntries(DRAFT_FIELDS.map(id => [id, els[id].value])),
        files: state.fileName,
        annotations: state.annot.items,
        automaticUnits: state.automaticUnits || {}
      }));
    } catch (err) { /* 浏览器存储容量不足时仍保留退出提示 */ }
  }

  function markDraft() {
    if (!draftActive) window.addEventListener('beforeunload', guardExit);
    draftActive = true;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(persistDraft, 240);
  }

  function clearDraft() {
    draftActive = false;
    clearTimeout(draftTimer);
    window.removeEventListener('beforeunload', guardExit);
    try { localStorage.removeItem(DRAFT_KEY); } catch (err) { /* storage blocked */ }
  }

  async function restoreDraft() {
    let draft;
    try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch (err) { return false; }
    if (!draft?.fields) return false;
    for (const id of DRAFT_FIELDS) {
      if (typeof draft.fields[id] === 'string') els[id].value = draft.fields[id];
    }
    state.fileName = { digitized: draft.files?.digitized || null, simulated: draft.files?.simulated || null };
    state.automaticUnits = draft.automaticUnits || {};
    state.annot.items = Array.isArray(draft.annotations) ? draft.annotations : [];
    setSource('manual', '已恢复上次的本机草稿');
    autoGrowMeta();
    markDraft();
    els.restoreNotice.hidden = false;
    if (els.digitizedText.value && els.simulatedText.value) await runComparison();
    else openMaterials();
    return true;
  }

  window.addEventListener('pagehide', persistDraft);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistDraft();
  });

  /* ------------------------------------------------------------------ */
  /* small utilities                                                     */
  /* ------------------------------------------------------------------ */

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmt(v, digits) {
    if (v == null || !Number.isFinite(Number(v))) return '—';
    return E.formatNumber(Number(v), digits || 5);
  }

  function fmtSigned(v, digits) {
    if (v == null || !Number.isFinite(Number(v))) return '—';
    const n = Number(v);
    const s = E.formatNumber(Math.abs(n), digits || 5);
    return (n < 0 ? MINUS : '') + s;
  }

  function pct(v, digits) {
    if (v == null || !Number.isFinite(Number(v))) return '—';
    return (Number(v) * 100).toFixed(digits == null ? 2 : digits) + '%';
  }

  function unitLabel(unit, fallback) {
    return unit && unit.trim() ? unit.trim() : fallback;
  }

  function debounce(fn, ms) {
    let t = null;
    return function () {
      clearTimeout(t);
      t = setTimeout(fn, ms);
    };
  }

  function autoGrow(el, maxPx) {
    if (!el) return;
    el.style.height = 'auto';
    const next = Math.min(el.scrollHeight + 2, maxPx || 220);
    el.style.height = next + 'px';
  }

  function autoGrowMeta() {
    autoGrow(els.parameters, 220);
    autoGrow(els.interpretation, 220);
  }

  function toast(message, isError) {
    els.toast.textContent = message;
    els.toast.classList.toggle('is-error', !!isError);
    els.toast.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { els.toast.hidden = true; }, 3600);
  }

  const HELP = {
    interval: { title: '共同区间', text: '只取两套数据 x 范围的交集；可再收窄，但不会向区间外插值。比较栅格使用数字化点的 x。' },
    interpolation: { title: '插值方式', text: '在数字化点的 x 上取仿真值。线性在相邻两点间连线；最近邻取最近网格点，适合检查网格敏感性。' },
    residual: { title: '残差', text: 'residual = 仿真 − 数字化。正值表示仿真偏高，负值表示仿真偏低；每点都保留来源行号。' },
    tolerance: { title: '容差', text: '你给定的 |Δ| 阈值，只用于“通过 / 未通过”标记，不改变 RMSE、最大偏差等指标。' },
    digitized: { title: '原图数字化点', text: '从论文图或截图读出的参考点。读点本身的不确定度由研究者负责；工具不替你判断原图是否可靠。' },
    simulated: { title: '仿真 / 拟合', text: '你的模型输出。仿真网格比数字化网格更粗时，残差会混入插值误差，页面会显式警告。' },
    sha256: { title: 'CSV 指纹', text: '对消费到的 CSV 文本做 SHA-256（UTF-8，CRLF→LF，去 BOM），避免 Windows / Unix 行尾造成假差异；不是原始字节哈希。' },
    n: { title: '对照点 N', text: '共同区间内实际参与比较的数字化点数，以及它占全部数字化点的比例。' },
    rmse: { title: 'RMSE', text: '均方根误差：残差平方的平均再开方。对大偏差更敏感，单位与 y 相同。' },
    max: { title: '最大 |Δ|', text: '所有对照点中绝对值最大的残差，以及它出现的 x。单个误读点往往会主导这个指标。' },
    bias: { title: 'bias', text: '残差均值。负值表示总体上仿真偏低，正值表示总体上仿真偏高。' },
    nrmse: { title: 'NRMSE', text: 'RMSE 除以数字化 y 的跨度，便于跨不同量级的数据集做粗略比较；没有物理含义。' },
    r2: { title: 'R²', text: '1 − SSE/SST，只描述这组点上的拟合优度，不构成模型正确性或物理结论的证据。' },
  };
  let helpAnchor = null;

  function closeInlineHelp() {
    if (!els.inlineHelp) return;
    els.inlineHelp.hidden = true;
    if (helpAnchor) helpAnchor.setAttribute('aria-expanded', 'false');
    helpAnchor = null;
  }

  function openInlineHelp(button) {
    const item = HELP[button.dataset.help];
    if (!item || !els.inlineHelp) return;
    if (helpAnchor === button) { closeInlineHelp(); return; }
    if (helpAnchor) helpAnchor.setAttribute('aria-expanded', 'false');
    helpAnchor = button;
    button.setAttribute('aria-expanded', 'true');
    els.inlineHelpTitle.textContent = item.title;
    els.inlineHelpText.textContent = item.text;
    els.inlineHelp.hidden = false;
    const rect = button.getBoundingClientRect();
    const pop = els.inlineHelp;
    const width = pop.offsetWidth;
    const height = pop.offsetHeight;
    let left = rect.left + rect.width / 2 - width / 2;
    left = Math.max(10, Math.min(left, window.innerWidth - width - 10));
    let top = rect.bottom + 8;
    if (top + height > window.innerHeight - 10) top = rect.top - height - 8;
    top = Math.max(10, top);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }

  async function hashText(text) {
    // Fingerprint of the CSV text as consumed, stable across CRLF/LF and BOM.
    const normalized = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const bytes = new TextEncoder().encode(normalized);
    if (window.crypto && window.crypto.subtle && window.isSecureContext !== false) {
      try {
        const digest = await window.crypto.subtle.digest('SHA-256', bytes);
        return {
          algo: 'sha256',
          value: Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join(''),
        };
      } catch (err) { /* fall through */ }
    }
    // Honest fallback: 32-bit fingerprint, never labelled SHA-256.
    let h = 0x811c9dc5;
    for (let i = 0; i < normalized.length; i += 1) {
      h ^= normalized.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return { algo: 'fnv1a32', value: h.toString(16).padStart(8, '0') };
  }

  function hashLabel(h, compact) {
    if (!h) return '—';
    const full = h.algo + ':' + h.value;
    if (!compact) return full;
    return h.algo + ':' + h.value.slice(0, 12) + '…';
  }

  function meta() {
    return {
      number: els.figureNo.value.trim(),
      title: els.figureTitle.value.trim(),
      sourceFile: els.sourceFile.value.trim(),
      sourceNote: els.sourceNote ? els.sourceNote.value.trim() : '',
      unitX: els.unitX.value.trim(),
      unitY: els.unitY.value.trim(),
      parameters: els.parameters.value.trim(),
      interpretation: els.interpretation.value.trim(),
    };
  }

  function optionsFromForm() {
    return {
      interpolation: els.interpolation.value,
      duplicateX: els.duplicateX.value,
      xMin: els.xMin.value.trim() === '' ? null : Number(els.xMin.value),
      xMax: els.xMax.value.trim() === '' ? null : Number(els.xMax.value),
      tolerance: els.tolerance.value.trim() === '' ? null : Number(els.tolerance.value),
    };
  }

  /* ------------------------------------------------------------------ */
  /* demo loading / source badges                                        */
  /* ------------------------------------------------------------------ */

  function setDemoPressed(key) {
    $$('[data-demo]').forEach((btn) => {
      const on = btn.dataset.demo === key;
      btn.setAttribute('aria-pressed', String(on));
      btn.classList.toggle('is-active', on);
    });
  }

  function setSource(kind, hint, demoKey) {
    state.sourceKind = kind;
    state.demo = demoKey || null;
    els.startGuide.hidden = kind !== 'demo' && kind !== 'none';
    els.startGuideText.textContent = kind === 'demo' ? '正在看演示。换成自己的两份 CSV' : '选择两份 CSV 开始对照';
    els.sourceBadge.className = 'badge';
    if (kind === 'demo') {
      els.sourceBadge.textContent = '演示 ' + (demoKey || '') + ' · 合成数据';
      els.sourceBadge.classList.add('badge--demo');
      els.demoHint.textContent = hint || '非真实论文；可修改 CSV 或载入 B';
    } else if (kind === 'file') {
      els.sourceBadge.textContent = '自备文件';
      els.sourceBadge.classList.add('badge--own');
      els.demoHint.textContent = hint || '数据只在本页处理，不上传';
    } else if (kind === 'manual') {
      els.sourceBadge.textContent = '手工输入';
      els.demoHint.textContent = hint || '请确认表头、单位与来源后再保存';
    } else if (kind === 'record') {
      els.sourceBadge.textContent = '历史记录';
      els.demoHint.textContent = hint || '这是已保存记录的只读视图';
    } else {
      els.sourceBadge.textContent = '尚未载入数据';
      els.demoHint.textContent = '';
    }
    setDemoPressed(kind === 'demo' ? demoKey : null);
  }

  async function loadDemo(key, opts) {
    const demo = window.FIGREPRO_DEMOS && window.FIGREPRO_DEMOS.demos && window.FIGREPRO_DEMOS.demos[key];
    if (!demo) { toast('找不到演示 ' + key, true); return; }
    const run = !opts || opts.run !== false;
    els.figureNo.value = demo.figure.number;
    els.figureTitle.value = demo.figure.title;
    els.sourceFile.value = demo.figure.sourceFile;
    els.unitX.value = demo.figure.unitX;
    els.unitY.value = demo.figure.unitY;
    state.automaticUnits = { unitX: els.unitX.value, unitY: els.unitY.value };
    els.parameters.value = demo.figure.parameters;
    els.interpretation.value = demo.figure.interpretation;
    els.digitizedText.value = demo.digitized.text;
    els.simulatedText.value = demo.simulated.text;
    autoGrowMeta();
    els.digitizedFile.value = '';
    els.simulatedFile.value = '';
    state.fileName.digitized = demo.digitized.fileName;
    state.fileName.simulated = demo.simulated.fileName;
    state.fileSize.digitized = demo.digitized.text.length;
    state.fileSize.simulated = demo.simulated.text.length;
    state.hash.digitized = null;
    state.hash.simulated = null;
    state.parsed = null;
    state.result = null;
    state.record = null;
    state.dataDirty = true;
    state.metaDirty = false;
    state.saved = false;
    state.demo = key;
    state.resultIsPrevious = false;
    els.staleBanner.hidden = true;
    setSource('demo', demo.note, key);
    updateDataNotes();
    clearError();
    clearResultView();
    els.formStatus.textContent = '已载入演示 ' + key + '（合成数据）。';
    els.formStatus.className = 'form-status';
    await refreshHashes();
    if (run) await runComparison({ fromDemo: true });
  }

  function updateDataNotes() {
    const d = state.fileName.digitized;
    const s = state.fileName.simulated;
    els.digitizedNote.textContent = d
      ? d + (state.parsed ? ' · ' + state.parsed.digitized.points.length + ' 点' : '')
      : '未选择文件 · 表头可选，支持 # 注释';
    els.simulatedNote.textContent = s
      ? s + (state.parsed ? ' · ' + state.parsed.simulated.points.length + ' 点' : '')
      : '未选择文件 · 两列分别为 x、y';
    els.digitizedStat.textContent = state.parsed ? state.parsed.digitized.points.length + ' 点' : '—';
    els.simulatedStat.textContent = state.parsed ? state.parsed.simulated.points.length + ' 点' : '—';
  }

  /* ------------------------------------------------------------------ */
  /* run / errors                                                        */
  /* ------------------------------------------------------------------ */

  function clearAutomaticUnits() {
    for (const [key, value] of Object.entries(state.automaticUnits || {})) {
      if (els[key].value === value) els[key].value = '';
    }
    state.automaticUnits = {};
  }

  const ERROR_COPY = {
    EMPTY_INPUT: '这份 CSV 没有可用的数据行',
    BAD_CSV: 'CSV 格式有问题',
    MISSING_COLUMN: '找不到 x / y 列',
    UNIT_MISMATCH: '对照的坐标单位不一致',
    BAD_NUMBER: '有行不是有限的 x / y 数字',
    DUPLICATE_X: 'x 有重复，插值会有歧义',
    TOO_FEW_POINTS: '可比点太少',
    NO_OVERLAP: '两套数据的 x 区间不相交',
    EMPTY_INTERVAL: '指定区间里没有可比数据',
    BAD_OPTION: '对照设置不合法',
    BAD_INPUT: '输入不是可用的点列',
    INTERPOLATION_OUT_OF_RANGE: '插值越过了仿真范围（内部一致性错误）',
  };

  const ERROR_MESSAGES = {
    EMPTY_INPUT: '没有可用的数据行。请确认文件不是只有表头或注释。',
    BAD_CSV: 'CSV 的引号或分隔符不完整；请检查文件格式。',
    MISSING_COLUMN: '表头里找不到 x / y 列。请把两列命名为 x 和 y，或去掉表头只留两列数字。',
    UNIT_MISMATCH: '请先换算数据，统一两份 CSV 的坐标单位，再确认材料里的单位设置。',
    BAD_NUMBER: '有行的 x 或 y 不是有限的十进制数。下方列出具体行号；支持点号小数，不支持 NaN / inf。',
    DUPLICATE_X: '同一个 x 出现多次，插值会有歧义。请修正源文件，或在「对照设置」里选择“重复 x 取 y 均值”。',
    TOO_FEW_POINTS: '共同区间内的数字化点不足 3 个，无法给出有意义的误差指标。',
    NO_OVERLAP: '两套数据的 x 范围没有交集。工作台不会外推；请检查单位、坐标轴方向，或换一段数据。',
    EMPTY_INTERVAL: '按当前设置收窄后，共同区间为空。请放宽 x 上下限。',
    BAD_OPTION: '对照设置有误：插值方式、重复 x 策略、区间或容差必须合法。',
    BAD_INPUT: '点列格式不可用。',
    INTERPOLATION_OUT_OF_RANGE: '插值越过了仿真数据范围；这不应发生，请把输入与设置发给开发者。',
  };

  function formatErrorDetail(code, details) {
    const d = details || {};
    const lines = [];
    if (code === 'BAD_NUMBER') {
      if (d.role) lines.push('数据角色：' + (d.role === 'digitized' ? '原图数字化点' : '仿真 / 拟合'));
      if (d.rows) d.rows.forEach((r) => lines.push('第 ' + r.line + ' 行：' + r.value + '（' + r.reason + '）'));
      if (d.count > (d.rows ? d.rows.length : 0)) lines.push('另有 ' + (d.count - d.rows.length) + ' 行同类问题未列出。');
    } else if (code === 'DUPLICATE_X') {
      if (d.role) lines.push('数据角色：' + (d.role === 'digitized' ? '原图数字化点' : '仿真 / 拟合'));
      if (d.duplicates) d.duplicates.forEach((dup) => lines.push('x = ' + fmt(dup.x, 8) + '，出现于第 ' + dup.lines.join('、') + ' 行'));
      if (d.count > (d.duplicates ? d.duplicates.length : 0)) lines.push('共 ' + d.count + ' 处重复。');
      lines.push('可在「对照设置」里改为“重复 x 取 y 均值”，或修正源文件。');
    } else if (code === 'NO_OVERLAP' || code === 'EMPTY_INTERVAL') {
      if (d.digitizedRange) lines.push('数字化 x 范围：' + fmt(d.digitizedRange[0], 8) + ' – ' + fmt(d.digitizedRange[1], 8));
      if (d.simulatedRange) lines.push('仿真 x 范围：' + fmt(d.simulatedRange[0], 8) + ' – ' + fmt(d.simulatedRange[1], 8));
      if (d.requestedWindow && (d.requestedWindow.xMin != null || d.requestedWindow.xMax != null)) {
        lines.push('请求窗口：' + (d.requestedWindow.xMin == null ? '−∞' : fmt(d.requestedWindow.xMin, 8)) + ' – ' + (d.requestedWindow.xMax == null ? '+∞' : fmt(d.requestedWindow.xMax, 8)));
      }
      lines.push('工作台不会向区间外插值；请检查单位、坐标轴方向，或载入另一段数据。');
    } else if (code === 'TOO_FEW_POINTS') {
      if (d.role) lines.push('数据角色：' + (d.role === 'digitized' ? '原图数字化点' : '仿真 / 拟合'));
      if (d.interval) lines.push('共同区间：' + fmt(d.interval[0], 8) + ' – ' + fmt(d.interval[1], 8));
      if (d.used != null) lines.push('区间内只有 ' + d.used + ' 个数字化点，至少需要 ' + (d.minPoints || 3) + ' 个。');
      else lines.push('当前只有 ' + (d.count == null ? '?' : d.count) + ' 个不同 x 的点。');
    } else if (code === 'UNIT_MISMATCH') {
      lines.push('需要核对的坐标轴：' + d.axis);
      lines.push('参考数据：' + (d.reference || '未声明'));
      lines.push('对照数据：' + (d.comparison || '未声明'));
      if (d.declared) lines.push('材料设置：' + d.declared);
    } else if (code === 'MISSING_COLUMN') {
      if (d.found) lines.push('表头：' + d.found.join(' | '));
      lines.push('请把两列命名为 x 和 y（可带单位，如 x (eV), y (a.u.)），或去掉表头只留两列数字。');
    } else if (d && Object.keys(d).length) {
      lines.push(JSON.stringify(d, null, 2));
    }
    return lines.join('\n');
  }

  function markInvalid(role) {
    const ta = role === 'digitized' ? els.digitizedText : els.simulatedText;
    ta.classList.add('input-invalid');
    ta.focus();
    ta.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function clearInvalid() {
    els.digitizedText.classList.remove('input-invalid');
    els.simulatedText.classList.remove('input-invalid');
    els.xMin.classList.remove('input-invalid');
    els.xMax.classList.remove('input-invalid');
    els.figureNo.classList.remove('input-invalid');
  }

  function showError(err) {
    const code = err && err.code ? err.code : 'BAD_INPUT';
    const details = err?.details || {};
    const title = code === 'UNIT_MISMATCH' && details.axis
      ? '两份数据的 ' + details.axis + ' 轴单位有冲突'
      : ERROR_COPY[code] || '检查输入与设置';
    const isPercent = unit => /^%$|^percent$/i.test(unit || '');
    const isFraction = unit => /^fraction$|^ratio$/i.test(unit || '');
    const percentSide = isPercent(details.comparison) && isFraction(details.reference) ? 'simulated'
      : isPercent(details.reference) && isFraction(details.comparison) ? 'digitized' : null;
    state.errorSource = percentSide || details.role || (code === 'UNIT_MISMATCH' ? 'simulated' : 'digitized');
    const sourceName = state.errorSource === 'digitized' ? '参考数据' : '你的结果';
    const filename = state.fileName[state.errorSource];
    const source = filename ? '「' + filename + '」' : '「' + sourceName + '」';
    let message = ERROR_MESSAGES[code] || (err && err.message ? err.message : String(err));
    if (code === 'UNIT_MISMATCH') {
      message = percentSide
        ? '把' + source + '的 ' + details.axis + ' 列数值除以 100，并把表头改成与另一份相同的单位。改完后重新对照。'
        : '先核对下面列出的单位。需要换算时，请同时修改该份 CSV 的数值和表头，再重新对照。';
    }
    if (code === 'DUPLICATE_X') message = source + '里有重复的横坐标。若是同一点的平行测量，可以取平均继续。录错的行可以回去修改。';
    els.errorAverage.hidden = code !== 'DUPLICATE_X';
    els.errorFocus.textContent = '去检查' + sourceName;
    const hadResult = !!(state.result && state.result.ok);
    state.resultIsPrevious = hadResult;
    state.dataDirty = true;

    els.errorCode.textContent = code;
    els.errorTitle.textContent = title;
    els.errorMessage.textContent = message;
    const detail = formatErrorDetail(code, err && err.details);
    els.errorDetail.textContent = detail;
    els.errorDetail.hidden = !detail;
    els.errorCard.hidden = false;
    els.formStatus.textContent = '未能对照：' + title + '。' + (hadResult ? ' 下方保留上一份有效结果。' : '');
    els.formStatus.className = 'form-status is-error';

    if (hadResult) {
      els.staleBanner.hidden = false;
      els.resultHead.hidden = false;
      els.resultBody.hidden = false;
      els.emptyState.hidden = true;
      els.focusMaxBtn.disabled = false;
      els.tableBtn.disabled = false;
      renderResultChips();
      els.provStamp.className = 'prov-stamp prov-stamp--dirty';
      els.provStamp.textContent = '上一份结果';
      els.provNote.textContent = '当前输入未能对照；上一份结果的保存与导出已暂停。';
      els.provNote.className = 'prov-note';
      ['saveBtn', 'exportJsonBtn', 'exportCsvBtn', 'exportMdBtn', 'exportSvgBtn'].forEach((k) => { els[k].disabled = true; });
    } else {
      els.staleBanner.hidden = true;
      clearResultView();
      els.emptyState.hidden = true;
      els.errorCard.hidden = false;
      updateProvPlaceholder();
    }
    if (code === 'BAD_NUMBER' || code === 'DUPLICATE_X' || code === 'TOO_FEW_POINTS' || code === 'EMPTY_INPUT') {
      const role = err && err.details && err.details.role;
      if (role) markInvalid(role);
    }
  }

  function clearError() {
    els.errorCard.hidden = true;
    els.errorDetail.hidden = true;
    els.errorDetail.textContent = '';
    els.formStatus.className = 'form-status';
    clearInvalid();
  }

  async function refreshHashes() {
    const tasks = [
      ['digitized', els.digitizedText.value],
      ['simulated', els.simulatedText.value],
    ];
    await Promise.all(tasks.map(async ([role, text]) => {
      state.hash[role] = await hashText(text);
    }));
    if (state.result) renderProvenance();
  }

  async function runComparison(opts) {
    clearError();
    els.figureNo.classList.remove('input-invalid');
    const dText = els.digitizedText.value;
    const sText = els.simulatedText.value;
    let parsed;
    let result;
    let units;
    try {
      const opt = optionsFromForm();
      const duplicated = opt.duplicateX;
      parsed = {
        digitized: E.parseCsv(dText, 'digitized', { duplicateX: duplicated }),
        simulated: E.parseCsv(sText, 'simulated', { duplicateX: duplicated }),
      };
      units = E.checkCsvUnits(parsed, { unitX: els.unitX.value, unitY: els.unitY.value });
      result = E.compare({
        digitized: parsed.digitized.points,
        simulated: parsed.simulated.points,
        options: {
          interpolation: opt.interpolation,
          duplicateX: duplicated,
          xMin: opt.xMin,
          xMax: opt.xMax,
          tolerance: opt.tolerance,
        },
      });
    } catch (err) {
      if (!(err && err.name === 'FigureReproError')) console.error(err);
      showError(err);
      return;
    }

    state.parsed = parsed;
    state.result = result;
    state.resultIsPrevious = false;
    state.record = null;
    state.saved = false;
    state.dataDirty = false;
    state.metaDirty = false;
    state.hoverIndex = -1;
    state.hoverSource = null;
    state.lastRunAt = new Date();
    for (const [axis, unit] of Object.entries(units)) {
      if (!els[axis].value.trim() && unit) {
        els[axis].value = unit;
        (state.automaticUnits ||= {})[axis] = unit;
      }
    }
    state.plotUnits = units;
    updateDataNotes();
    await refreshHashes();
    renderResult();
    els.formStatus.textContent = '对照完成：N = ' + result.metrics.n + '，共同区间 [' + fmt(result.interval.xMin, 5) + ', ' + fmt(result.interval.xMax, 5) + ']。';
    els.formStatus.className = 'form-status is-ok';
    if (opts && opts.fromDemo) {
      els.formStatus.textContent += '（演示数据，非论文原文）';
    }
    if (window.innerWidth <= 960 && !(opts && opts.fromDemo)) {
      const charts = document.getElementById('charts');
      if (charts) charts.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    els.saveBtn.disabled = false;
    els.exportJsonBtn.disabled = false;
    els.exportCsvBtn.disabled = false;
    els.exportMdBtn.disabled = false;
    els.exportSvgBtn.disabled = false;
  }

  /* ------------------------------------------------------------------ */
  /* result rendering                                                    */
  /* ------------------------------------------------------------------ */

  const WARNING_COPY = {
    UNSORTED_INPUT: '输入未按 x 排序，已排序后比较',
    DUPLICATE_X_MERGED: '重复 x 已按 y 均值合并',
    COARSE_SIM_GRID: '仿真网格比数字化网格粗，残差含插值误差',
    SPARSE_DIGITIZED: '数字化点较少，指标较粗',
    LOW_COVERAGE: '共同区间只覆盖不到一半数字化点',
    WINDOW_CLIPPED: '请求窗口被裁到数据交集',
    PERFECT_MATCH: '所有残差恰好为零',
  };

  function renderResult() {
    const result = state.result;
    if (!result) return;
    els.emptyState.hidden = true;
    els.resultHead.hidden = false;
    els.resultBody.hidden = false;
    els.errorCard.hidden = true;
    els.staleBanner.hidden = true;
    state.resultIsPrevious = false;

    const f = meta();
    els.resultFigure.textContent = f.number || '未命名对照';
    const subParts = [];
    if (f.title) subParts.push(f.title);
    subParts.push(result.metrics.n + ' 个可比点 · 横坐标重合范围 ' + fmt(result.interval.xMin, 6) + '–' + fmt(result.interval.xMax, 6));
    els.resultSub.textContent = subParts.join(' · ');

    const chips = [];
    if (state.resultIsPrevious) chips.push('<span class="chip chip--warn">上一份有效结果</span>');
    if (state.sourceKind === 'demo') chips.push('<span class="chip chip--demo">演示 · 合成数据</span>');
    else if (state.record && state.record.demo) chips.push('<span class="chip chip--demo">演示 · 合成数据</span>');
    if (state.sourceKind === 'file') chips.push('<span class="chip">自备文件</span>');
    if (state.sourceKind === 'record') chips.push('<span class="chip">历史记录</span>');
    chips.push('<span class="chip">' + esc(result.interpolation === 'linear' ? '线性插值' : '最近邻插值') + '</span>');
    chips.push('<span class="chip">区间 [' + esc(fmt(result.interval.xMin, 5)) + ', ' + esc(fmt(result.interval.xMax, 5)) + ']</span>');
    if (result.metrics.tolerance != null) {
      chips.push('<span class="chip ' + (result.metrics.withinTolerance ? 'chip--ok' : 'chip--warn') + '">'
        + (result.metrics.withinTolerance ? '容差通过' : '容差未通过') + ' |Δ| ≤ ' + esc(fmt(result.metrics.tolerance, 4)) + '</span>');
    }
    if (state.saved) chips.push('<span class="chip chip--ok">已保存</span>');
    els.resultChips.innerHTML = chips.join('');

    result.rows.forEach((row, i) => { row.__pos = i; });
    state.regions = computeRegions(result);
    if (state.selectedRegion && !pickRegion(state.selectedRegion)) {
      state.selectedRegion = null;
      state.view = null;
    }
    renderRegionTabs();
    renderRegionPanel();
    updateTableScope();

    renderMetrics();
    renderNotes();
    renderTable();
    renderCharts();
    renderProvenance();
    els.focusMaxBtn.disabled = false;
    els.tableBtn.disabled = false;
    showHintOnce();
  }

  function renderMetrics() {
    const m = state.result.metrics;
    const u = unitLabel(els.unitY.value, 'y');
    const coverage = state.result.coverage;
    const biasDirection = m.bias < 0 ? '平均：仿真偏低' : (m.bias > 0 ? '平均：仿真偏高' : '平均重合');
    const cards = [
      { key: 'n', label: '对照点 N', value: String(m.n), foot: pct(coverage.usedFraction, 0) + ' 数字化点' },
      { key: 'rmse', label: 'RMSE', value: fmt(m.rmse, 4), foot: u },
      { key: 'max', label: '最大 |Δ|', value: fmt(m.maxAbs, 4), foot: 'x = ' + fmt(m.maxAt.x, 4), accent: true },
      { key: 'bias', label: 'bias', value: fmtSigned(m.bias, 4), foot: biasDirection },
      { key: 'nrmse', label: 'NRMSE', value: m.nrmse == null ? '—' : pct(m.nrmse, 2), foot: '÷ y 跨度' },
      { key: 'r2', label: 'R²', value: m.r2 == null ? '—' : fmt(m.r2, 4), foot: '仅作描述' },
    ];
    els.metrics.innerHTML = cards.map((c) => (
      '<div class="metric' + (c.accent ? ' metric--accent' : '') + '">'
        + '<span class="metric__label">' + esc(c.label)
          + ' <button type="button" class="help-dot" data-help="' + esc(c.key) + '" aria-label="' + esc(c.label) + ' 说明">?</button>'
        + '</span>'
        + '<span class="metric__value">' + esc(c.value) + '</span>'
        + '<span class="metric__foot" title="' + esc(c.foot) + '">' + esc(c.foot) + '</span>'
      + '</div>'
    )).join('');
  }

  function renderNotes() {
    const r = state.result;
    const ux = unitLabel(els.unitX.value, 'x');
    const uy = unitLabel(els.unitY.value, 'y');
    const used = r.interpolationUsed;
    const notes = [
      '<span><b>共同区间</b> [' + esc(fmt(r.interval.xMin, 5)) + ', ' + esc(fmt(r.interval.xMax, 5)) + '] ' + esc(ux) + '</span>',
      '<span><b>覆盖</b> ' + r.coverage.digitizedUsed + ' / ' + r.coverage.digitizedTotal + ' 点 · 仿真 ' + r.coverage.simulatedTotal + ' 点</span>',
      '<span><b>插值</b> 精确 ' + used.exact + ' · 线性 ' + used.linear + ' · 最近邻 ' + used.nearest + '</span>',
      '<span><b>y 跨度</b> ' + esc(fmt(r.metrics.yRange, 4)) + ' ' + esc(uy) + '</span>',
    ];
    els.resultNotes.innerHTML = notes.join('');
    const warnings = r.warnings || [];
    els.warnings.innerHTML = warnings.length
      ? warnings.map((w) => {
        const text = WARNING_COPY[w.code] || w.message || w.code;
        const extra = w.code === 'COARSE_SIM_GRID'
          ? '（' + fmt(w.refSpacing, 3) + ' → ' + fmt(w.simSpacing, 3) + '）'
          : '';
        return '<span class="warn-chip" title="' + esc(w.message || '') + '">' + esc(text + extra) + '</span>';
      }).join('')
      : '<span class="warn-chip warn-chip--info">无额外警告</span>';
  }

  function renderTable() {
    const r = state.result;
    if (!r) return;
    const rg = pickRegion(state.selectedRegion);
    const scoped = state.pointsScope === 'region' && rg;
    const list = scoped
      ? r.rows.filter((row) => row.x >= rg.xMin - 1e-12 && row.x <= rg.xMax + 1e-12)
      : r.rows;
    const maxIndex = r.rows.reduce((best, row) => (row.absResidual > best.absResidual ? row : best), r.rows[0]).index;
    const ux = unitLabel(els.unitX.value, 'x');
    const uy = unitLabel(els.unitY.value, 'y');
    const head = els.residualTable.tHead.rows[0];
    head.cells[1].textContent = 'x';
    head.cells[2].textContent = '数字化 y';
    head.cells[3].textContent = '仿真 y';
    head.cells[4].textContent = '残差';
    head.cells[5].textContent = '|Δ|';
    const body = els.residualTable.tBodies[0];
    body.innerHTML = list.map((row) => (
      '<tr' + (row.index === maxIndex ? ' class="is-max"' : '') + ' data-index="' + row.index + '">'
        + '<td>' + row.index + '</td>'
        + '<td>' + esc(fmt(row.x, 6)) + '</td>'
        + '<td>' + esc(fmt(row.yRef, 6)) + '</td>'
        + '<td>' + esc(fmt(row.ySim, 6)) + '</td>'
        + '<td>' + esc(fmtSigned(row.residual, 5)) + '</td>'
        + '<td>' + esc(fmt(row.absResidual, 5)) + '</td>'
        + '<td>' + esc(row.interpolation === 'exact' ? '精确' : row.interpolation === 'linear' ? '线性' : '最近邻') + '</td>'
      + '</tr>'
    )).join('');
    updateTableScope();
    $$('tr[data-index]', body).forEach((tr) => {
      tr.addEventListener('mouseenter', () => setHover(Number(tr.dataset.index), null, false));
      tr.addEventListener('mouseleave', () => setHover(-1, null, false));
    });
  }

  function renderProvenance() {
    const r = state.result;
    if (!r) { updateProvPlaceholder(); return; }
    const f = meta();
    els.provStamp.className = 'prov-stamp';
    if (state.resultIsPrevious) {
      els.provStamp.textContent = '上一份结果';
      els.provStamp.classList.add('prov-stamp--dirty');
    } else if (state.saved) {
      els.provStamp.textContent = '已保存';
      els.provStamp.classList.add('prov-stamp--saved');
    } else if (state.metaDirty) {
      els.provStamp.textContent = '有未保存改动';
      els.provStamp.classList.add('prov-stamp--dirty');
    } else {
      els.provStamp.textContent = '未保存';
    }
    els.provTime.textContent = state.record ? formatTime(state.record.createdAt) : '尚未保存';
    els.provInterval.textContent = '[' + fmt(r.interval.xMin, 5) + ', ' + fmt(r.interval.xMax, 5) + '] ' + unitLabel(f.unitX, 'x');
    els.provInterp.textContent = (r.interpolation === 'linear' ? '线性' : '最近邻') + ' · 不外推';
    const hd = state.hash.digitized;
    const hs = state.hash.simulated;
    els.provHashD.textContent = hd ? hashLabel(hd, false) : (state.dataDirty ? '待重新计算' : '计算中…');
    els.provHashS.textContent = hs ? hashLabel(hs, false) : (state.dataDirty ? '待重新计算' : '计算中…');
    els.provHashD.title = hd ? hashLabel(hd, false) : '';
    els.provHashS.title = hs ? hashLabel(hs, false) : '';
    els.provCoverage.textContent = r.coverage.digitizedUsed + ' / ' + r.coverage.digitizedTotal + ' 点（' + pct(r.coverage.usedFraction, 0) + '）';
    const stale = state.dataDirty;
    els.saveBtn.disabled = stale;
    els.exportJsonBtn.disabled = stale;
    els.exportCsvBtn.disabled = stale;
    els.exportMdBtn.disabled = stale;
    els.exportSvgBtn.disabled = stale;
    els.provNote.textContent = state.saved
      ? '已写入本机浏览器 localStorage；JSON / 报告可以带走。'
      : '导出在本地完成；保存后记录只留在这台电脑的浏览器里。';
    els.provNote.className = 'prov-note' + (state.saved ? ' is-ok' : '');
  }

  function updateProvPlaceholder() {
    els.provStamp.className = 'prov-stamp';
    els.provStamp.textContent = '未保存';
    els.provTime.textContent = '—';
    els.provInterval.textContent = '—';
    els.provInterp.textContent = '—';
    els.provHashD.textContent = '—';
    els.provHashS.textContent = '—';
    els.provCoverage.textContent = '—';
    ['saveBtn', 'exportJsonBtn', 'exportCsvBtn', 'exportMdBtn', 'exportSvgBtn'].forEach((k) => { els[k].disabled = true; });
    els.provNote.textContent = '先完成一次对照，再保存或导出。';
    els.provNote.className = 'prov-note';
  }

  function clearResultView() {
    els.resultHead.hidden = true;
    els.resultBody.hidden = true;
    els.emptyState.hidden = false;
    els.focusMaxBtn.disabled = true;
    els.tableBtn.disabled = true;
    els.tableWrap.open = false;
    state.charts = null;
    state.hoverIndex = -1;
    state.result = null;
    state.regions = [];
    state.selectedRegion = null;
    state.view = null;
    state.pointsScope = 'all';
    if (els.zoomResetBtn) els.zoomResetBtn.hidden = true;
    if (els.annotBar) els.annotBar.hidden = true;
    if (els.hintBar) els.hintBar.hidden = true;
    if (els.regionTabs) els.regionTabs.innerHTML = '';
    renderRegionPanel();
    updateTableScope();
    updateProvPlaceholder();
  }

  function invalidateForDataChange() {
    if (!state.result) return;
    state.dataDirty = true;
    els.provStamp.className = 'prov-stamp prov-stamp--dirty';
    els.provStamp.textContent = '材料已改';
    els.provNote.textContent = '材料已改；重新计算后才能保存或导出新的结果。';
    els.provNote.className = 'prov-note';
    els.saveBtn.disabled = true;
    els.exportJsonBtn.disabled = true;
    els.exportCsvBtn.disabled = true;
    els.exportMdBtn.disabled = true;
    els.exportSvgBtn.disabled = true;
    els.formStatus.textContent = '材料已修改，请重新计算。';
    els.formStatus.className = 'form-status';
  }

  function markMetaDirty() {
    if (!state.result) return;
    state.metaDirty = true;
    if (state.saved) {
      els.provStamp.className = 'prov-stamp prov-stamp--dirty';
      els.provStamp.textContent = '有未保存改动';
    }
  }

  /* ------------------------------------------------------------------ */
  /* charts                                                              */
  /* ------------------------------------------------------------------ */

  function svgEl(tag, attrs, text) {
    const node = document.createElementNS(NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach((k) => {
        if (attrs[k] != null) node.setAttribute(k, String(attrs[k]));
      });
    }
    if (text != null) node.textContent = String(text);
    return node;
  }

  function niceTicks(min, max, count) {
    count = count || 5;
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, step: 1, ticks: [0, 1] };
    if (min === max) {
      const pad = Math.abs(min) > 0 ? Math.abs(min) * 0.1 : 1;
      min -= pad;
      max += pad;
    }
    const span = max - min;
    const raw = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) {
      const clean = E.signif(v, 12);
      ticks.push(Object.is(clean, -0) ? 0 : clean);
    }
    return { min: lo, max: hi, step: step, ticks: ticks };
  }

  function tickText(v, step) {
    if (v === 0) return '0';
    const abs = Math.abs(v);
    if (abs >= 1e4 || abs < 1e-4) return v.toExponential(1).replace('e+', 'e');
    const digits = Math.max(0, Math.min(6, -Math.floor(Math.log10(step || abs)) + 1));
    return E.formatNumber(v, Math.max(3, Math.min(6, digits + 2)));
  }

  function chartSize(holder) {
    const rect = holder.getBoundingClientRect();
    return { w: Math.max(300, Math.round(rect.width)), h: Math.max(160, Math.round(rect.height)) };
  }

  function makeScale(domain, range) {
    const d0 = domain[0];
    const d1 = domain[1];
    const r0 = range[0];
    const r1 = range[1];
    const span = d1 - d0 || 1;
    return (v) => r0 + ((v - d0) / span) * (r1 - r0);
  }


  function smoothPath(points, scales) {
    const n = points.length;
    if (n < 2) return '';
    if (n === 2) {
      return 'M' + scales.sx(points[0].x).toFixed(2) + ' ' + scales.sy(points[0].y).toFixed(2)
        + 'L' + scales.sx(points[1].x).toFixed(2) + ' ' + scales.sy(points[1].y).toFixed(2);
    }
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const delta = [];
    for (let i = 0; i < n - 1; i += 1) {
      const dx = xs[i + 1] - xs[i];
      delta.push(dx === 0 ? 0 : (ys[i + 1] - ys[i]) / dx);
    }
    const m = new Array(n);
    m[0] = delta[0];
    for (let i = 1; i < n - 1; i += 1) {
      m[i] = (delta[i - 1] * delta[i] <= 0) ? 0 : (delta[i - 1] + delta[i]) / 2;
    }
    m[n - 1] = delta[n - 2];
    for (let i = 0; i < n - 1; i += 1) {
      if (delta[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / delta[i];
      const b = m[i + 1] / delta[i];
      const s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        m[i] = t * a * delta[i];
        m[i + 1] = t * b * delta[i];
      }
    }
    let d = 'M' + scales.sx(xs[0]).toFixed(2) + ' ' + scales.sy(ys[0]).toFixed(2);
    for (let i = 0; i < n - 1; i += 1) {
      const dx = xs[i + 1] - xs[i];
      const c1x = xs[i] + dx / 3;
      const c1y = ys[i] + (m[i] * dx) / 3;
      const c2x = xs[i + 1] - dx / 3;
      const c2y = ys[i + 1] - (m[i + 1] * dx) / 3;
      d += 'C' + scales.sx(c1x).toFixed(2) + ' ' + scales.sy(c1y).toFixed(2)
        + ' ' + scales.sx(c2x).toFixed(2) + ' ' + scales.sy(c2y).toFixed(2)
        + ' ' + scales.sx(xs[i + 1]).toFixed(2) + ' ' + scales.sy(ys[i + 1]).toFixed(2);
    }
    return d;
  }

  function axisFrame(svg, box, xTicks, yTicks, xLabel, yLabel, opts) {
    opts = opts || {};
    const tickSize = opts.readable ? 17 : 15;
    const titleSize = opts.readable ? 18 : 16;
    const x = makeScale([xTicks.min, xTicks.max], [box.left, box.right]);
    const y = makeScale([yTicks.min, yTicks.max], [box.bottom, box.top]);
    const g = svgEl('g', { 'aria-hidden': 'true' });
    // grid
    xTicks.ticks.forEach((v) => {
      const px = x(v);
      g.appendChild(svgEl('line', { x1: px, x2: px, y1: box.top, y2: box.bottom, stroke: '#d9d7cf', 'stroke-width': 0.7, opacity: 0.68 }));
    });
    yTicks.ticks.forEach((v) => {
      const py = y(v);
      g.appendChild(svgEl('line', { x1: box.left, x2: box.right, y1: py, y2: py, stroke: '#d9d7cf', 'stroke-width': 0.7, opacity: 0.68 }));
    });
    // axes
    g.appendChild(svgEl('line', { x1: box.left, x2: box.right, y1: box.bottom, y2: box.bottom, stroke: '#202b3f', 'stroke-width': 1 }));
    g.appendChild(svgEl('line', { x1: box.left, x2: box.left, y1: box.top, y2: box.bottom, stroke: '#202b3f', 'stroke-width': 1 }));
    // x tick labels
    xTicks.ticks.forEach((v) => {
      const px = x(v);
      g.appendChild(svgEl('line', { x1: px, x2: px, y1: box.bottom, y2: box.bottom + 4, stroke: '#202b3f', 'stroke-width': 1 }));
      g.appendChild(svgEl('text', {
        x: px, y: box.bottom + 24, 'text-anchor': 'middle', 'font-size': tickSize, fill: '#3f4650', 'font-family': MONO,
      }, tickText(v, xTicks.step)));
    });
    // y tick labels
    yTicks.ticks.forEach((v) => {
      const py = y(v);
      g.appendChild(svgEl('line', { x1: box.left - 4, x2: box.left, y1: py, y2: py, stroke: '#202b3f', 'stroke-width': 1 }));
      g.appendChild(svgEl('text', {
        x: box.left - 11, y: py + 5, 'text-anchor': 'end', 'font-size': tickSize, fill: '#3f4650', 'font-family': MONO,
      }, tickText(v, yTicks.step)));
    });
    // axis titles
    g.appendChild(svgEl('text', {
      x: (box.left + box.right) / 2, y: box.bottom + 52, 'text-anchor': 'middle', 'font-size': titleSize, fill: '#3f4650',
    }, xLabel));
    const yTitle = svgEl('text', opts.readable ? {
      x: box.left, y: box.top - 7, 'text-anchor': 'start', 'font-size': titleSize, fill: '#3f4650',
    } : {
      x: 0, y: 0, 'text-anchor': 'middle', 'font-size': titleSize, fill: '#3f4650',
      transform: 'translate(25 ' + ((box.top + box.bottom) / 2) + ') rotate(-90)',
    }, yLabel);
    g.appendChild(yTitle);
    if (opts.annotation) {
      g.appendChild(svgEl('text', {
        x: box.left + 8, y: box.top + 18, 'font-size': 13.5, fill: '#85898f', 'font-family': MONO,
      }, opts.annotation));
    }
    svg.appendChild(g);
    return { sx: x, sy: y };
  }

  function chartBox(w, h) {
    return { left: w < 380 ? 68 : 82, right: w - 20, top: 24, bottom: h - 66 };
  }

  function drawOverlay(opts) {
    opts = opts || {};
    const main = !opts.offscreen;
    const holder = opts.holder || els.overlayHolder;
    const svg = opts.svg || els.overlayChart;
    const size = opts.size || chartSize(holder);
    const w = size.w;
    const h = size.h;
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const r = state.result;
    const box = chartBox(w, h);
    const ux = unitLabel(state.plotUnits?.unitX, 'x');
    const uy = unitLabel(state.plotUnits?.unitY, 'y');
    const domain = opts.domain || state.view || { xMin: r.interval.xMin, xMax: r.interval.xMax };
    const rows = r.rows.filter((row) => row.x >= domain.xMin - 1e-12 && row.x <= domain.xMax + 1e-12);
    const simPoints = (state.parsed ? state.parsed.simulated.points : [])
      .filter((p) => p.x >= domain.xMin - 1e-12 && p.x <= domain.xMax + 1e-12);
    if (!rows.length) return;
    const yVals = [];
    rows.forEach((row) => { yVals.push(row.yRef, row.ySim); });
    simPoints.forEach((p) => { yVals.push(p.y); });
    let yMin = Math.min.apply(null, yVals);
    let yMax = Math.max.apply(null, yVals);
    if (yMin === yMax) { yMin -= 0.5; yMax += 0.5; }
    const span = (yMax - yMin) || 1;
    const yLo = yMin - span * 0.06;
    const yHi = yMax + span * 0.22;
    const yTicks = niceTicks(yLo, yHi, 4);
    yTicks.ticks = yTicks.ticks.filter((v) => v >= yLo - 1e-9 && v <= yHi + 1e-9);
    yTicks.min = yLo;
    yTicks.max = yHi;
    const readable = main && w <= 520;
    const xTicks = niceTicks(domain.xMin, domain.xMax, readable ? 3 : 5);
    xTicks.ticks = xTicks.ticks.filter((v) => v >= domain.xMin - 1e-9 && v <= domain.xMax + 1e-9);
    xTicks.min = domain.xMin;
    xTicks.max = domain.xMax;

    const scales = axisFrame(svg, box, xTicks, yTicks, 'x / ' + ux, 'y / ' + uy, { readable });

    const clipId = 'overlay-clip';
    const defs = svgEl('defs');
    const clip = svgEl('clipPath', { id: clipId });
    clip.appendChild(svgEl('rect', { x: box.left, y: box.top, width: Math.max(0, box.right - box.left), height: Math.max(0, box.bottom - box.top) }));
    defs.appendChild(clip);
    svg.appendChild(defs);

    const plot = svgEl('g', { 'clip-path': 'url(#' + clipId + ')' });
    if (main && opts.regions !== false && state.regions && state.regions.length) {
      state.regions.forEach((rg) => {
        const x0 = scales.sx(Math.max(rg.xMin, domain.xMin));
        const x1 = scales.sx(Math.min(rg.xMax, domain.xMax));
        if (x1 - x0 < 1.5) return;
        const active = state.selectedRegion === rg.id;
        const band = svgEl('g', { 'data-region': rg.id, style: 'cursor:pointer' });
        band.appendChild(svgEl('rect', {
          x: x0, y: box.top, width: x1 - x0, height: Math.max(0, box.bottom - box.top),
          fill: active ? 'rgba(138,59,46,.17)' : regionFill(rg),
          stroke: regionColor(rg),
          'stroke-width': active ? 1.3 : 0.8,
          'stroke-opacity': active ? 1 : 0.5,
          'stroke-dasharray': active ? '0' : '3 3',
        }));
        band.appendChild(svgEl('path', {
          d: 'M' + x0.toFixed(1) + ' ' + box.top + ' L' + (x0 + 8).toFixed(1) + ' ' + box.top + ' L' + (x0 + 8).toFixed(1) + ' ' + (box.top + 8) + ' Z',
          fill: regionColor(rg), opacity: 0.95,
        }));
        band.appendChild(svgEl('text', {
          x: x0 + 13, y: box.top + 19, 'font-size': 14, fill: regionColor(rg), 'font-family': MONO,
        }, rg.id + ' · ' + severityText(rg).slice(0, 1)));
        plot.appendChild(band);
      });
    }
    // simulation line
    if (simPoints.length > 1) {
      const d = smoothPath(simPoints, scales);
      plot.appendChild(svgEl('path', {
        d: d, fill: 'none', stroke: '#202b3f', 'stroke-width': 2.1, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: 0.94,
      }));
      // small grid ticks on the simulation line, so the reader sees its sampling grid
      if (simPoints.length <= 220) {
        simPoints.forEach((p) => {
          plot.appendChild(svgEl('circle', { cx: scales.sx(p.x), cy: scales.sy(p.y), r: 1.5, fill: '#202b3f', opacity: 0.5 }));
        });
      }
    }
    // reference points
    rows.forEach((row) => {
      plot.appendChild(svgEl('circle', {
        cx: scales.sx(row.x), cy: scales.sy(row.yRef), r: 4.1, fill: '#8a3b2e', stroke: '#ffffff', 'stroke-width': 1.5,
      }));
    });
    svg.appendChild(plot);

    // max-deviation marker: ring + dashed connector; the label sits in the
    // reserved top-left headroom so it never covers the data.
    const maxRow = rows.reduce((a, b) => (b.absResidual > a.absResidual ? b : a), rows[0]);
    const mx = scales.sx(maxRow.x);
    const myRef = scales.sy(maxRow.yRef);
    const mySim = scales.sy(maxRow.ySim);
    const maxRegion = (state.regions || []).find((rg) => rg.startIndex <= maxRow.index && rg.endIndex >= maxRow.index);
    const maxLayer = svgEl('g', { 'data-region': maxRegion ? maxRegion.id : null, style: maxRegion ? 'cursor:pointer' : null });
    maxLayer.appendChild(svgEl('line', {
      x1: mx, x2: mx, y1: myRef, y2: mySim, stroke: '#6f2c22', 'stroke-width': 1.3, 'stroke-dasharray': '3 3',
    }));
    maxLayer.appendChild(svgEl('circle', { cx: mx, cy: myRef, r: 7.2, fill: 'none', stroke: '#8a3b2e', 'stroke-width': 1.2, opacity: 0.86 }));
    maxLayer.appendChild(svgEl('circle', { cx: mx, cy: mySim, r: 3.1, fill: '#202b3f', stroke: '#ffffff', 'stroke-width': 1.2 }));
    const labelText = '最大 |Δ| ' + fmt(maxRow.absResidual, 4) + '  @ x = ' + fmt(maxRow.x, 4);
    const labelW = Math.min(box.right - box.left - 8, Math.max(170, labelText.length * 8.2 + 22));
    const lx = box.left + 7;
    const ly = box.top + 15;
    maxLayer.appendChild(svgEl('rect', {
      x: lx, y: ly - 16, width: labelW, height: 23, fill: '#ffffff', opacity: 0.9, stroke: '#d8c6bf', 'stroke-width': 0.8,
    }));
    maxLayer.appendChild(svgEl('text', {
      x: lx + 8, y: ly + 1, 'font-size': 14, fill: '#6f2c22', 'font-family': MONO,
    }, labelText));
    svg.appendChild(maxLayer);
    renderAnnotationLayer(svg, 'overlay', scales, box);

    if (main) {
      const hover = svgEl('g', { 'data-hover': '1', visibility: 'hidden', 'pointer-events': 'none' });
      const vline = svgEl('line', { y1: box.top, y2: box.bottom, stroke: '#202b3f', 'stroke-width': 0.9, 'stroke-dasharray': '2 3', opacity: 0.55 });
      const refDot = svgEl('circle', { r: 5.4, fill: 'none', stroke: '#8a3b2e', 'stroke-width': 1.6 });
      const simDot = svgEl('circle', { r: 3.4, fill: '#202b3f', stroke: '#ffffff', 'stroke-width': 1.2 });
      hover.appendChild(vline); hover.appendChild(refDot); hover.appendChild(simDot);
      svg.appendChild(hover);

      state.charts = state.charts || {};
      state.charts.overlay = {
        holder: holder, svg: svg, box: box, scales: scales, rows: rows,
        hover: { group: hover, line: vline, refDot: refDot, simDot: simDot },
        w: w, h: h, domain: domain, yLo: yLo, yHi: yHi,
      };
      if (state.hoverIndex >= 0) updateHoverVisuals();
    }
  }

  function drawResidual(opts) {
    opts = opts || {};
    const main = !opts.offscreen;
    const holder = opts.holder || els.residualHolder;
    const svg = opts.svg || els.residualChart;
    const size = opts.size || chartSize(holder);
    const w = size.w;
    const h = size.h;
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const r = state.result;
    const box = chartBox(w, h);
    const ux = unitLabel(state.plotUnits?.unitX, 'x');
    const uy = unitLabel(state.plotUnits?.unitY, 'y');
    const maxAbs = Math.max(r.metrics.maxAbs, r.metrics.rmse, 1e-12);
    const prelim = niceTicks(-maxAbs * 1.35, maxAbs * 1.35, 4);
    const limit = Math.max(Math.abs(prelim.min), Math.abs(prelim.max));
    const yTicks = { min: -limit, max: limit, step: prelim.step, ticks: [] };
    for (let v = -limit; v <= limit + prelim.step / 2; v += prelim.step) yTicks.ticks.push(E.signif(v, 12));
    const domain = opts.domain || state.view || { xMin: r.interval.xMin, xMax: r.interval.xMax };
    const rows = r.rows.filter((row) => row.x >= domain.xMin - 1e-12 && row.x <= domain.xMax + 1e-12);
    if (!rows.length) return;
    const readable = main && w <= 520;
    const xTicks = niceTicks(domain.xMin, domain.xMax, readable ? 3 : 5);
    xTicks.ticks = xTicks.ticks.filter((v) => v >= domain.xMin - 1e-9 && v <= domain.xMax + 1e-9);
    xTicks.min = domain.xMin;
    xTicks.max = domain.xMax;

    const scales = axisFrame(svg, box, xTicks, yTicks, 'x / ' + ux, 'Δ / ' + uy, { readable });
    const y0 = scales.sy(0);
    // ±RMSE band
    if (r.metrics.rmse > 0) {
      const yTop = scales.sy(Math.min(r.metrics.rmse, limit));
      const yBottom = scales.sy(Math.max(-r.metrics.rmse, -limit));
      svg.insertBefore(svgEl('rect', {
        x: box.left, y: yTop, width: box.right - box.left, height: Math.max(1, yBottom - yTop), fill: '#202b3f', opacity: 0.075,
      }), svg.firstChild && svg.firstChild.nextSibling);
    }
    // zero line
    svg.appendChild(svgEl('line', { x1: box.left, x2: box.right, y1: y0, y2: y0, stroke: '#202b3f', 'stroke-width': 1.1, opacity: 0.8 }));

    const bars = svgEl('g');
    const maxRow = rows.reduce((a, b) => (b.absResidual > a.absResidual ? b : a), rows[0]);
    rows.forEach((row) => {
      const x = scales.sx(row.x);
      const y = scales.sy(row.residual);
      const isMax = row.index === maxRow.index;
      const color = row.residual >= 0 ? '#8a3b2e' : '#202b3f';
      bars.appendChild(svgEl('line', {
        x1: x, x2: x, y1: y0, y2: y,
        stroke: isMax ? '#6f2c22' : color,
        'stroke-width': isMax ? 2.6 : (r.rows.length > 120 ? 1 : 1.5),
        opacity: isMax ? 1 : (row.residual >= 0 ? 0.82 : 0.62),
        'stroke-linecap': 'round',
      }));
      if (rows.length <= 650) {
        bars.appendChild(svgEl('circle', {
          cx: x, cy: y, r: isMax ? 3.9 : 2.1, fill: isMax ? '#6f2c22' : color, opacity: isMax ? 1 : 0.82,
        }));
      }
    });
    svg.appendChild(bars);

    const maxX = scales.sx(maxRow.x);
    const maxY = scales.sy(maxRow.residual);
    const above = maxRow.residual >= 0;
    const label = '|Δ| ' + fmt(maxRow.absResidual, 4);
    const labelW = Math.max(100, label.length * 8.6 + 16);
    let lx = maxX + 7;
    if (lx + labelW > box.right) lx = maxX - 7 - labelW;
    const ly = above ? Math.max(box.top + 12, maxY - 10) : Math.min(box.bottom - 6, maxY + 16);
    svg.appendChild(svgEl('rect', {
      x: lx, y: ly - 15, width: labelW, height: 23, fill: '#ffffff', opacity: 0.92, stroke: '#d8c6bf', 'stroke-width': 0.8,
    }));
    svg.appendChild(svgEl('text', {
      x: lx + 7, y: ly + 1, 'font-size': 13.5, fill: '#6f2c22', 'font-family': MONO,
    }, label));

    // ±RMSE legend text inside the plot (small)
    if (r.metrics.rmse > 0) {
      svg.appendChild(svgEl('text', {
        x: box.right - 6, y: scales.sy(r.metrics.rmse) - 6, 'text-anchor': 'end', 'font-size': 13, fill: '#6b6f75', 'font-family': MONO,
      }, '±RMSE ' + fmt(r.metrics.rmse, 4)));
    }

    renderAnnotationLayer(svg, 'residual', scales, box);

    if (main) {
      const hover = svgEl('g', { 'data-hover': '1', visibility: 'hidden', 'pointer-events': 'none' });
      const vline = svgEl('line', { y1: box.top, y2: box.bottom, stroke: '#202b3f', 'stroke-width': 0.9, 'stroke-dasharray': '2 3', opacity: 0.55 });
      const dot = svgEl('circle', { r: 4.6, fill: 'none', stroke: '#8a3b2e', 'stroke-width': 1.6 });
      hover.appendChild(vline); hover.appendChild(dot);
      svg.appendChild(hover);

      state.charts.residual = {
        holder: holder, svg: svg, box: box, scales: scales, rows: rows,
        hover: { group: hover, line: vline, dot: dot },
        w: w, h: h, domain: domain, yLo: -limit, yHi: limit,
      };
      if (state.hoverIndex >= 0) updateHoverVisuals();
    }
  }

  function renderCharts() {
    if (!state.result) return;
    drawOverlay({});
    drawResidual({});
    state.hoverIndex = -1;
    hideTooltips();
  }

  function updateHoverVisuals() {
    if (!state.charts || state.hoverIndex < 0) return;
    const idx = Math.max(0, Math.min(state.hoverIndex, state.result.rows.length - 1));
    const row = state.result.rows[idx];
    const o = state.charts.overlay;
    const rr = state.charts.residual;
    if (o) {
      const x = o.scales.sx(row.x);
      o.hover.line.setAttribute('x1', x);
      o.hover.line.setAttribute('x2', x);
      o.hover.refDot.setAttribute('cx', x);
      o.hover.refDot.setAttribute('cy', o.scales.sy(row.yRef));
      o.hover.simDot.setAttribute('cx', x);
      o.hover.simDot.setAttribute('cy', o.scales.sy(row.ySim));
      o.hover.group.setAttribute('visibility', 'visible');
    }
    if (rr) {
      const x = rr.scales.sx(row.x);
      rr.hover.line.setAttribute('x1', x);
      rr.hover.line.setAttribute('x2', x);
      rr.hover.dot.setAttribute('cx', x);
      rr.hover.dot.setAttribute('cy', rr.scales.sy(row.residual));
      rr.hover.group.setAttribute('visibility', 'visible');
    }
  }

  function hideHoverVisuals() {
    if (!state.charts) return;
    if (state.charts.overlay) state.charts.overlay.hover.group.setAttribute('visibility', 'hidden');
    if (state.charts.residual) state.charts.residual.hover.group.setAttribute('visibility', 'hidden');
  }

  function hideTooltips() {
    els.overlayTip.hidden = true;
    els.residualTip.hidden = true;
  }

  function tooltipHtml(row, which) {
    const ux = unitLabel(els.unitX.value, 'x');
    const uy = unitLabel(els.unitY.value, 'y');
    let html = '<div class="tt-x">x = ' + esc(fmt(row.x, 6)) + ' ' + esc(ux) + '</div>';
    if (which === 'overlay') {
      html += '<div class="tt-row"><span>数字化</span><b>' + esc(fmt(row.yRef, 6)) + '</b></div>';
      html += '<div class="tt-row"><span>仿真</span><b>' + esc(fmt(row.ySim, 6)) + '</b></div>';
      html += '<div class="tt-row"><span>插值</span><b>' + esc(row.interpolation === 'exact' ? '精确' : row.interpolation === 'linear' ? '线性' : '最近邻') + '</b></div>';
      html += '<div class="tt-row tt-res"><span>残差</span><b>' + esc(fmtSigned(row.residual, 5)) + ' ' + esc(uy) + '</b></div>';
    } else {
      html += '<div class="tt-row"><span>残差</span><b>' + esc(fmtSigned(row.residual, 5)) + ' ' + esc(uy) + '</b></div>';
      html += '<div class="tt-row"><span>|Δ|</span><b>' + esc(fmt(row.absResidual, 5)) + '</b></div>';
      html += '<div class="tt-row"><span>仿真 −</span><b>' + esc(fmt(row.ySim, 6)) + '</b></div>';
      html += '<div class="tt-row"><span>数字化</span><b>' + esc(fmt(row.yRef, 6)) + '</b></div>';
    }
    return html;
  }

  function positionTooltip(tip, chart, row, evt) {
    const holderRect = chart.holder.getBoundingClientRect();
    let xPx;
    let yPx;
    if (evt) {
      xPx = evt.clientX - holderRect.left;
      yPx = evt.clientY - holderRect.top;
    } else {
      xPx = chart.scales.sx(row.x);
      yPx = chart.scales.sy(row.residual != null && chart === state.charts.residual ? row.residual : row.yRef);
    }
    tip.hidden = false;
    tip.style.left = '0px';
    tip.style.top = '0px';
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let left = xPx + 14;
    if (left + tw > chart.w - 6) left = xPx - tw - 14;
    left = Math.max(6, Math.min(left, chart.w - tw - 6));
    let top = yPx - th - 14;
    if (top < 6) top = yPx + 18;
    top = Math.max(6, Math.min(top, chart.h - th - 6));
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  function setHover(index, source, showTip) {
    if (!state.result || !state.charts) return;
    if (index < 0 || index >= state.result.rows.length) {
      state.hoverIndex = -1;
      hideHoverVisuals();
      hideTooltips();
      return;
    }
    state.hoverIndex = index;
    state.hoverSource = source;
    updateHoverVisuals();
    hideTooltips();
    if (showTip === false) return;
    const row = state.result.rows[index];
    if (source === 'overlay' && state.charts.overlay) {
      els.overlayTip.innerHTML = tooltipHtml(row, 'overlay');
      positionTooltip(els.overlayTip, state.charts.overlay, row, null);
    } else if (source === 'residual' && state.charts.residual) {
      els.residualTip.innerHTML = tooltipHtml(row, 'residual');
      positionTooltip(els.residualTip, state.charts.residual, row, null);
    }
  }

  function nearestIndex(chart, clientX) {
    const rect = chart.holder.getBoundingClientRect();
    const xPx = clientX - rect.left;
    const rows = chart.rows;
    if (!rows.length) return -1;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < rows.length; i += 1) {
      const d = Math.abs(chart.scales.sx(rows[i].x) - xPx);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function bindChartPointer(holder, tip, source) {
    holder.addEventListener('pointermove', (evt) => {
      const chart = state.charts && state.charts[source];
      if (!chart) return;
      const local = nearestIndex(chart, evt.clientX);
      if (local < 0) return;
      const row = chart.rows[local];
      const idx = row.__pos != null ? row.__pos : state.result.rows.indexOf(row);
      if (idx < 0) return;
      state.hoverIndex = idx;
      state.hoverSource = source;
      updateHoverVisuals();
      hideTooltips();
      tip.innerHTML = tooltipHtml(row, source);
      positionTooltip(tip, chart, row, evt);
    });
    holder.addEventListener('pointerleave', () => {
      if (state.hoverSource === source) {
        state.hoverIndex = -1;
        hideHoverVisuals();
        hideTooltips();
      }
    });
    holder.addEventListener('keydown', (evt) => {
      if (!state.result) return;
      const last = state.result.rows.length - 1;
      let idx = state.hoverIndex >= 0 ? state.hoverIndex : 0;
      if (evt.key === 'ArrowRight') { idx = Math.min(last, idx + 1); }
      else if (evt.key === 'ArrowLeft') { idx = Math.max(0, idx - 1); }
      else if (evt.key === 'Home') { idx = 0; }
      else if (evt.key === 'End') { idx = last; }
      else if (evt.key === 'Escape') {
        state.hoverIndex = -1;
        hideHoverVisuals();
        hideTooltips();
        return;
      } else return;
      evt.preventDefault();
      setHover(idx, source, true);
    });
    holder.addEventListener('focus', () => {
      if (state.hoverIndex < 0 && state.result) setHover(0, source, true);
    });
    holder.addEventListener('blur', () => {
      hideTooltips();
    });
  }


  /* ------------------------------------------------------------------ */
  /* difference regions                                                  */
  /* ------------------------------------------------------------------ */

  function pearson(xs, ys) {
    const n = Math.min(xs.length, ys.length);
    if (n < 2) return 0;
    let mx = 0;
    let my = 0;
    for (let i = 0; i < n; i += 1) { mx += xs[i]; my += ys[i]; }
    mx /= n; my /= n;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (let i = 0; i < n; i += 1) {
      const dx = xs[i] - mx;
      const dy = ys[i] - my;
      sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
    }
    if (sxx <= 0 || syy <= 0) return 0;
    return sxy / Math.sqrt(sxx * syy);
  }

  function pickRegion(id) {
    return (state.regions || []).find((rg) => rg.id === id) || null;
  }

  function regionColor(rg) {
    if (!rg) return '#8a3b2e';
    if (rg.severity === 'severe') return '#8a3b2e';
    if (rg.severity === 'moderate') return '#a97a2a';
    return '#3f6248';
  }

  function regionFill(rg) {
    if (!rg) return 'rgba(32,43,63,.07)';
    if (rg.severity === 'severe') return 'rgba(138,59,46,.10)';
    if (rg.severity === 'moderate') return 'rgba(169,122,42,.10)';
    return 'rgba(63,98,72,.09)';
  }

  function severityText(rg) {
    if (!rg) return '—';
    return rg.severity === 'severe' ? '严重' : rg.severity === 'moderate' ? '中等' : '轻微';
  }

  function makeRegion(result, rows, start, end, span) {
    const slice = rows.slice(start, end + 1);
    const residuals = slice.map((row) => row.residual);
    const absList = slice.map((row) => row.absResidual);
    const maxAbs = Math.max.apply(null, absList);
    const maxRow = slice[absList.indexOf(maxAbs)];
    const meanSigned = residuals.reduce((a, b) => a + b, 0) / slice.length;
    const meanAbs = absList.reduce((a, b) => a + b, 0) / slice.length;
    const rmse = Math.sqrt(residuals.reduce((a, b) => a + b * b, 0) / slice.length);
    const sortedAbs = absList.slice().sort((a, b) => a - b);
    const p95 = sortedAbs[Math.min(sortedAbs.length - 1, Math.floor(sortedAbs.length * 0.95))];
    const refAbs = slice.map((row) => Math.abs(row.yRef)).sort((a, b) => a - b);
    const refMed = Math.max(refAbs[Math.floor(refAbs.length / 2)] || 0, 1e-12);
    const relMax = maxAbs / refMed;
    const relMean = meanAbs / refMed;
    const maxFrac = maxAbs / span;
    const meanFrac = meanAbs / span;
    let severity = 'minor';
    if (maxFrac >= 0.1 || relMax >= 0.25) severity = 'severe';
    else if (maxFrac >= 0.045 || relMax >= 0.1) severity = 'moderate';
    const rX = pearson(slice.map((row) => row.x), residuals);
    const rY = pearson(slice.map((row) => row.yRef), residuals);
    let pattern;
    if (slice.length <= 2 || (maxAbs > 3 * meanAbs && slice.length <= 4)) pattern = '单点离群（疑似误读）';
    else if (Math.abs(rY) >= 0.65) pattern = '比例 / 幅度相关（疑似指数型）';
    else if (Math.abs(rX) >= 0.65) pattern = '随 x 的趋势差异';
    else if (Math.abs(meanSigned) >= 0.55 * rmse) pattern = '系统性偏移';
    else if ((result.warnings || []).some((w) => w.code === 'COARSE_SIM_GRID')) pattern = '插值 / 采样差异';
    else pattern = '随机散布';
    return {
      id: '', startIndex: start, endIndex: end, n: slice.length,
      xMin: slice[0].x, xMax: slice[slice.length - 1].x,
      maxAbs, maxAt: { x: maxRow.x, residual: maxRow.residual },
      meanSigned, meanAbs, rmse, p95,
      minRes: Math.min.apply(null, residuals), maxRes: Math.max.apply(null, residuals),
      relMax, relMean, spanFrac: maxFrac, meanFrac, severity, pattern, trendX: rX, trendY: rY,
    };
  }

  function computeRegions(result) {
    const rows = (result && result.rows) || [];
    if (!rows.length) return [];
    const span = Math.max(result.metrics.yRange || 0, 1e-12);
    const sorted = rows.map((row) => row.absResidual).sort((a, b) => a - b);
    const q = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.7))];
    const cut = Math.max(result.metrics.rmse * 1.05, q, span * 0.008, 1e-12);
    const groups = [];
    let cur = null;
    rows.forEach((row, i) => {
      if (row.absResidual >= cut) {
        if (!cur) { cur = { start: i, end: i }; groups.push(cur); }
        else if (i - cur.end <= 1) cur.end = i;
        else { cur = { start: i, end: i }; groups.push(cur); }
      }
    });
    let maxIdx = 0;
    rows.forEach((row, i) => { if (row.absResidual > rows[maxIdx].absResidual) maxIdx = i; });
    if (!groups.length) groups.push({ start: maxIdx, end: maxIdx });
    const merged = [];
    groups.forEach((g) => {
      const last = merged[merged.length - 1];
      if (last && g.start <= last.end + 1) last.end = g.end;
      else merged.push({ start: g.start, end: g.end });
    });
    let regions = merged.map((g) => makeRegion(result, rows, g.start, g.end, span))
      .sort((a, b) => b.maxAbs - a.maxAbs)
      .slice(0, 5);
    if (!regions.some((rg) => rg.startIndex <= maxIdx && rg.endIndex >= maxIdx)) {
      const single = makeRegion(result, rows, maxIdx, maxIdx, span);
      if (regions.length >= 5) regions[regions.length - 1] = single;
      else regions.push(single);
    }
    regions.sort((a, b) => a.xMin - b.xMin);
    regions.forEach((rg, i) => { rg.id = 'R' + (i + 1); });
    return regions;
  }

  function regionDomain(rg) {
    if (!rg || !state.result) return null;
    const full = state.result.interval;
    const span = Math.max(rg.xMax - rg.xMin, 1e-12);
    const pad = Math.max(span * 0.18, (full.xMax - full.xMin) * 0.015, 1e-9);
    return {
      xMin: Math.max(full.xMin, rg.xMin - pad),
      xMax: Math.min(full.xMax, rg.xMax + pad),
    };
  }

  function fullDomain() {
    const r = state.result;
    return r ? { xMin: r.interval.xMin, xMax: r.interval.xMax } : { xMin: 0, xMax: 1 };
  }

  function currentDomain() {
    return state.view || fullDomain();
  }

  function clampDomain(domain) {
    const full = fullDomain();
    const span = Math.max(domain.xMax - domain.xMin, 1e-9);
    let xMin = domain.xMin;
    let xMax = domain.xMax;
    if (xMin < full.xMin) { xMin = full.xMin; xMax = xMin + span; }
    if (xMax > full.xMax) { xMax = full.xMax; xMin = xMax - span; }
    if (xMax - xMin < 1e-9) return full;
    return { xMin, xMax };
  }

  function animateView(target, duration) {
    if (!state.result || !target) return;
    const from = currentDomain();
    const to = clampDomain(target);
    const ms = duration == null ? 210 : duration;
    if (ms <= 0) { state.view = to; renderCharts(); return; }
    cancelAnimationFrame(state.viewAnim);
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      state.view = { xMin: from.xMin + (to.xMin - from.xMin) * e, xMax: from.xMax + (to.xMax - from.xMax) * e };
      renderCharts();
      if (k < 1) state.viewAnim = requestAnimationFrame(step);
      else { state.view = to; renderCharts(); }
    };
    state.viewAnim = requestAnimationFrame(step);
  }

  function inverseX(chart, px) {
    const box = chart.box;
    const d = chart.domain || currentDomain();
    const ratio = (px - box.left) / Math.max(1, box.right - box.left);
    return d.xMin + ratio * (d.xMax - d.xMin);
  }

  function renderRegionTabs() {
    const host = els.regionTabs;
    if (!host) return;
    const regs = state.regions || [];
    if (!state.result || !regs.length) { host.innerHTML = ''; return; }
    const active = state.selectedRegion;
    let html = '<button type="button" class="gap' + (active ? '' : ' is-active') + '" data-region="" role="tab" aria-selected="' + (!active) + '">全图</button>';
    html += regs.map((rg) => {
      const cls = 'gap gap--' + rg.severity + (active === rg.id ? ' is-active' : '');
      const title = rg.id + ' · ' + severityText(rg) + ' · ' + rg.pattern + ' · x∈[' + fmt(rg.xMin, 4) + ', ' + fmt(rg.xMax, 4) + ']';
      return '<button type="button" class="' + cls + '" data-region="' + esc(rg.id) + '" role="tab" aria-selected="' + (active === rg.id) + '" title="' + esc(title) + '"><b>' + esc(rg.id) + '</b> ' + esc(severityText(rg).slice(0, 1)) + '</button>';
    }).join('');
    host.innerHTML = html;
  }

  function selectRegion(id, opts) {
    const rg = pickRegion(id);
    state.selectedRegion = rg ? rg.id : null;
    if (els.zoomResetBtn) els.zoomResetBtn.hidden = !rg;
    renderRegionTabs();
    animateView(rg ? regionDomain(rg) : fullDomain());
    renderRegionPanel();
    updateTableScope();
    if (rg && (!opts || opts.drawer !== false)) openDrawer('region');
  }

  function regionRowHtml(rg, active) {
    return '<button type="button" class="region-row' + (active ? ' is-active' : '') + '" data-pick="' + esc(rg.id) + '">'
      + '<span class="region-sev region-sev--' + rg.severity + '">' + esc(severityText(rg)) + '</span>'
      + '<b>' + esc(rg.id) + '</b>'
      + '<span>x∈[' + esc(fmt(rg.xMin, 4)) + ', ' + esc(fmt(rg.xMax, 4)) + ']</span>'
      + '<span>max |Δ| ' + esc(fmt(rg.maxAbs, 4)) + '</span>'
      + '<span>' + esc(rg.pattern) + '</span>'
      + '</button>';
  }

  function renderRegionPanel() {
    const host = els.regionSummary;
    if (!host) return;
    const regs = state.regions || [];
    if (!state.result || !regs.length) {
      host.innerHTML = '<p class="region-note">完成对照后，这里列出差异区、严重程度与误差范围。</p>';
      return;
    }
    const sel = pickRegion(state.selectedRegion);
    if (!sel) {
      const worst = regs.reduce((a, b) => (b.maxAbs > a.maxAbs ? b : a), regs[0]);
      host.innerHTML = '<p class="region-note">点击图上的缺口或下面的编号，查看单个差异区的放大、严重程度与 AI 询问。</p>'
        + '<div class="region-grid">'
        + '<div><span>差异区</span><b>' + regs.length + ' 处</b></div>'
        + '<div><span>最重</span><b>' + esc(worst.id + ' · ' + severityText(worst)) + '</b></div>'
        + '<div><span>阈值</span><b>≥ max(RMSE×1.05, P70)</b></div>'
        + '<div><span>粗估</span><b>启发式</b></div>'
        + '</div>'
        + '<div class="region-list">' + regs.map((rg) => regionRowHtml(rg, false)).join('') + '</div>';
      return;
    }
    const uy = unitLabel(els.unitY.value, 'y');
    const relTxt = (sel.relMax * 100).toFixed(1) + '%（相对中位幅度）';
    host.innerHTML = '<div class="region-head">'
        + '<b>' + esc(sel.id) + '</b>'
        + '<span class="region-sev region-sev--' + sel.severity + '">' + esc(severityText(sel)) + '</span>'
        + '<span class="region-pattern">' + esc(sel.pattern) + '</span>'
      + '</div>'
      + '<div class="region-grid">'
      + '<div><span>x 区间</span><b>[' + esc(fmt(sel.xMin, 5)) + ', ' + esc(fmt(sel.xMax, 5)) + ']</b></div>'
      + '<div><span>点数</span><b>' + sel.n + '</b></div>'
      + '<div><span>max |Δ|</span><b>' + esc(fmt(sel.maxAbs, 5)) + ' ' + esc(uy) + '</b></div>'
      + '<div><span>位置</span><b>x = ' + esc(fmt(sel.maxAt.x, 5)) + '</b></div>'
      + '<div><span>bias</span><b>' + esc(fmtSigned(sel.meanSigned, 5)) + '</b></div>'
      + '<div><span>RMSE</span><b>' + esc(fmt(sel.rmse, 5)) + '</b></div>'
      + '<div><span>误差范围</span><b>' + esc(fmtSigned(sel.minRes, 4)) + ' … ' + esc(fmtSigned(sel.maxRes, 4)) + '</b></div>'
      + '<div><span>相对幅度</span><b>' + esc(relTxt) + '</b></div>'
      + '</div>'
      + '<p class="region-note">严重程度与模式为离线启发式粗估（max|Δ|/y跨度、相对幅度、残差与 x/y 的相关性），不是模型结论；接入 AI 后可进一步判断是否为指数型差异、系统偏移或单点误读。</p>'
      + '<div class="region-list">' + regs.map((rg) => regionRowHtml(rg, rg.id === sel.id)).join('') + '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* drawers                                                             */
  /* ------------------------------------------------------------------ */

  function setDrawerTab(tab) {
    const next = tab || 'region';
    state.drawerTab = next;
    if (els.drawer) {
      els.drawer.querySelectorAll('.dtab').forEach((btn) => {
        const on = btn.dataset.tab === next;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', String(on));
      });
      els.drawer.querySelectorAll('.dpanel').forEach((panel) => {
        panel.hidden = panel.dataset.panel !== next;
      });
    }
    if (next === 'region') renderRegionPanel();
    if (next === 'metrics') renderMetrics();
    if (next === 'points') { if (els.tableWrap) els.tableWrap.open = true; renderTable(); }
    if (next === 'record') renderProvenance();
  }

  function scheduleAutoRun() {
    if (!state.autoRun) return;
    clearTimeout(state.autoTimer);
    state.autoTimer = setTimeout(() => {
      if (!els.digitizedText.value.trim() || !els.simulatedText.value.trim()) return;
      runComparison({ auto: true });
    }, 420);
  }

  function toggleAutoRun() {
    state.autoRun = !state.autoRun;
    if (els.autoRunBtn) {
      els.autoRunBtn.classList.toggle('is-active', state.autoRun);
      els.autoRunBtn.setAttribute('aria-pressed', String(state.autoRun));
    }
    if (state.autoRun) scheduleAutoRun();
  }

  function showHintOnce() {
    if (state.hintShown || !els.hintBar) return;
    state.hintShown = true;
    els.hintBar.hidden = false;
    setTimeout(() => { if (els.hintBar) els.hintBar.hidden = true; }, 7500);
  }

  function hideHint() {
    if (els.hintBar) els.hintBar.hidden = true;
  }

  function openDrawer(tab) {
    if (!els.drawer) return;
    closeMaterials();
    els.drawer.hidden = false;
    setDrawerTab(tab || state.drawerTab);
  }

  function closeDrawer() {
    if (els.drawer) els.drawer.hidden = true;
  }

  function openMaterials() {
    if (!els.materialsDrawer) return;
    closeDrawer();
    els.materialsDrawer.hidden = false;
    const first = els.figureNo && !els.figureNo.value ? els.figureNo : els.digitizedText;
    if (first && typeof first.focus === 'function') first.focus();
  }

  function closeMaterials() {
    if (els.materialsDrawer) els.materialsDrawer.hidden = true;
  }

  function updateTableScope() {
    if (els.pointsScope) {
      const rg = pickRegion(state.selectedRegion);
      const base = (state.pointsScope === 'region' && rg) ? ('仅 ' + rg.id + ' · ' + rg.n + ' 点') : '全部对照点';
      const ux = unitLabel(els.unitX.value, 'x');
      const uy = unitLabel(els.unitY.value, 'y');
      els.pointsScope.textContent = base + ' · x / ' + ux + ' · y / ' + uy;
    }
    if (els.pointsScopeBtn) els.pointsScopeBtn.textContent = state.pointsScope === 'region' ? '显示全部' : '仅本区';
  }

  /* ------------------------------------------------------------------ */
  /* AI ask package                                                      */
  /* ------------------------------------------------------------------ */

  function askRegion() {
    return pickRegion(state.ask.regionId) || pickRegion(state.selectedRegion) || (state.regions || [])[0] || null;
  }

  function renderAskFacts() {
    const host = els.askRegionFacts;
    if (!host) return;
    const rg = askRegion();
    if (!rg) { host.innerHTML = '<span>没有差异区。</span>'; return; }
    const uy = unitLabel(els.unitY.value, 'y');
    host.innerHTML = '<span><b>' + esc(rg.id) + '</b> · ' + esc(severityText(rg)) + '</span>'
      + '<span>模式：<b>' + esc(rg.pattern) + '</b></span>'
      + '<span>x∈[' + esc(fmt(rg.xMin, 4)) + ', ' + esc(fmt(rg.xMax, 4)) + ']</span>'
      + '<span>max |Δ| ' + esc(fmt(rg.maxAbs, 5)) + ' ' + esc(uy) + '</span>'
      + '<span>范围 ' + esc(fmtSigned(rg.minRes, 4)) + ' … ' + esc(fmtSigned(rg.maxRes, 4)) + '</span>'
      + '<span>相对幅度 ' + esc((rg.relMax * 100).toFixed(1)) + '%</span>';
  }

  function renderAskThread() {
    const host = els.askThread;
    if (!host) return;
    const thread = state.ask.thread || [];
    host.innerHTML = thread.map((item) => (
      '<li><q>' + esc(item.q) + '</q>' + (item.a ? '<div class="ai">AI：' + esc(item.a) + '</div>' : '<div class="ai">待回复。</div>') + '</li>'
    )).join('');
  }

  function serializeSvg(svg, w, h, label) {
    const inner = svg.innerHTML;
    const vb = svg.getAttribute('viewBox') || ('0 0 ' + w + ' ' + h);
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">'
      + '<rect width="100%" height="100%" fill="#ffffff"/>'
      + (label ? '<text x="10" y="16" font-size="13" fill="#3a3d42" font-family="Times New Roman, serif">' + esc(label) + '</text>' : '')
      + '<svg x="0" y="' + (label ? 22 : 0) + '" width="' + w + '" height="' + (h - (label ? 22 : 0)) + '" viewBox="' + vb + '" preserveAspectRatio="xMidYMid meet">' + inner + '</svg>'
      + '</svg>';
  }

  function renderAskParts(domain, w, h, kind) {
    const holder = els.askRenderHolder;
    if (!holder) return null;
    holder.innerHTML = '';
    const svg = document.createElementNS(NS, 'svg');
    holder.appendChild(svg);
    if (kind === 'residual') drawResidual({ holder: holder, svg: svg, offscreen: true, size: { w: w, h: h }, domain: domain });
    else drawOverlay({ holder: holder, svg: svg, offscreen: true, size: { w: w, h: h }, domain: domain, regions: true });
    if (!svg.childNodes.length) return null;
    return { inner: svg.innerHTML, vb: svg.getAttribute('viewBox') || ('0 0 ' + w + ' ' + h) };
  }

  function wrapAskParts(parts, w, h, label) {
    const offset = label ? 20 : 0;
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">'
      + '<rect width="100%" height="100%" fill="#ffffff"/>'
      + (label ? '<text x="8" y="14" font-size="12" fill="#3a3d42" font-family="Times New Roman, serif">' + esc(label) + '</text>' : '')
      + '<svg x="0" y="' + offset + '" width="' + w + '" height="' + (h - offset) + '" viewBox="' + parts.vb + '" preserveAspectRatio="xMidYMid meet">' + parts.inner + '</svg>'
      + '</svg>';
  }

  function composeAskFull(w, h) {
    const gap = 22;
    const overH = Math.round((h - gap) * 0.62);
    const resH = h - gap - overH;
    const overlay = renderAskParts({ xMin: state.result.interval.xMin, xMax: state.result.interval.xMax }, w, overH, 'overlay');
    const residual = renderAskParts({ xMin: state.result.interval.xMin, xMax: state.result.interval.xMax }, w, resH, 'residual');
    if (!overlay || !residual) return null;
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">'
      + '<rect width="100%" height="100%" fill="#ffffff"/>'
      + '<svg x="0" y="0" width="' + w + '" height="' + overH + '" viewBox="' + overlay.vb + '" preserveAspectRatio="xMidYMid meet">' + overlay.inner + '</svg>'
      + '<text x="8" y="' + (overH + 15) + '" font-size="12" fill="#3a3d42" font-family="Times New Roman, serif">残差（仿真 − 数字化）</text>'
      + '<svg x="0" y="' + (overH + gap) + '" width="' + w + '" height="' + resH + '" viewBox="' + residual.vb + '" preserveAspectRatio="xMidYMid meet">' + residual.inner + '</svg>'
      + '</svg>';
  }

  function svgStringToPng(svgString, w, h) {
    return new Promise((resolve, reject) => {
      const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL('image/png'));
        } catch (err) { URL.revokeObjectURL(url); reject(err); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('SVG 渲染失败')); };
      img.src = url;
    });
  }

  async function refreshAskImages() {
    if (!state.result) return;
    const rg = askRegion();
    if (els.askStatus) els.askStatus.textContent = '正在生成总图与局部图…';
    try {
      const fullDomain = { xMin: state.result.interval.xMin, xMax: state.result.interval.xMax };
      const fullSvg = composeAskFull(1800, 1170);
      const regionParts = renderAskParts(rg ? regionDomain(rg) : fullDomain, 1400, 900, 'overlay');
      const regionSvg = regionParts ? wrapAskParts(regionParts, 1400, 900, '') : null;
      state.ask.full = fullSvg ? await svgStringToPng(fullSvg, 1800, 1170) : '';
      state.ask.region = regionSvg ? await svgStringToPng(regionSvg, 1400, 900) : '';
      if (els.askFullImg) els.askFullImg.src = state.ask.full || (fullSvg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(fullSvg) : '');
      if (els.askRegionImg) els.askRegionImg.src = state.ask.region || (regionSvg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(regionSvg) : '');
      if (els.askStatus) els.askStatus.textContent = '图片已附在请求包里；离线时请复制提问或下载请求包。';
    } catch (err) {
      if (els.askStatus) els.askStatus.textContent = '图片生成失败：' + (err && err.message ? err.message : err);
    }
  }

  function buildAskPrompt() {
    const r = state.result;
    const rg = askRegion();
    const f = meta();
    const ux = unitLabel(els.unitX.value, 'x');
    const uy = unitLabel(els.unitY.value, 'y');
    const lines = [];
    lines.push('请作为科研图表复核助手，判断下面的差异类型与严重程度。');
    lines.push('附件 1：总图（数字化点 vs 仿真线，含差异区带）。附件 2：局部放大图。');
    lines.push('图号：' + (f.number || '未编号') + (f.title ? '（' + f.title + '）' : ''));
    lines.push('单位：x / ' + ux + '，y / ' + uy + '；插值：' + r.interpolation + '；共同区间：[' + fmt(r.interval.xMin, 6) + ', ' + fmt(r.interval.xMax, 6) + ']。');
    lines.push('全局：N=' + r.metrics.n + '，RMSE=' + fmt(r.metrics.rmse, 5) + '，max|Δ|=' + fmt(r.metrics.maxAbs, 5) + ' @ x=' + fmt(r.metrics.maxAt.x, 5) + '，bias=' + fmtSigned(r.metrics.bias, 5) + '。');
    if (rg) {
      lines.push('差异区 ' + rg.id + '：点数=' + rg.n + '，x∈[' + fmt(rg.xMin, 6) + ', ' + fmt(rg.xMax, 6) + ']，max|Δ|=' + fmt(rg.maxAbs, 5) + ' @ x=' + fmt(rg.maxAt.x, 5) + '，bias=' + fmtSigned(rg.meanSigned, 5) + '，RMSE=' + fmt(rg.rmse, 5) + '，残差范围 ' + fmtSigned(rg.minRes, 5) + ' … ' + fmtSigned(rg.maxRes, 5) + '，相对幅度 ' + (rg.relMax * 100).toFixed(1) + '%。');
      lines.push('启发式粗估：严重程度=' + severityText(rg) + '，模式=' + rg.pattern + '（基于 max|Δ|/y跨度、相对幅度、残差与 x/y 的相关性；不是模型结论）。');
    } else {
      lines.push('差异区：无（所有点都在阈值内）。');
    }
    const notes = (state.annot.items || []).filter((item) => item.text).map((item) => item.type + '：' + item.text);
    if (notes.length) lines.push('人工批注：' + notes.join('；') + '。');
    lines.push('请回答：1) 这更像指数/比例型差异、系统偏移、随机噪声还是单点误读？2) 误差范围与严重程度是否合理？3) 下一步应该检查哪些点、参数或数据？');
    const thread = state.ask.thread || [];
    if (thread.length) {
      lines.push('追问记录：');
      thread.forEach((item, i) => {
        lines.push('Q' + (i + 1) + '：' + item.q);
        if (item.a) lines.push('A' + (i + 1) + '：' + item.a);
      });
    }
    return lines.join('\n');
  }

  function askPack() {
    return {
      schema: 'figure-repro/ask@1',
      createdAt: new Date().toISOString(),
      figure: meta(),
      demo: state.sourceKind === 'demo',
      annotations: (state.annot.items || []).map((item) => ({
        id: item.id, chart: item.chart, type: item.type, text: item.text || '', n: item.n || null,
        pts: item.pts, createdAt: item.createdAt,
      })),
      prompt: buildAskPrompt(),
      region: askRegion(),
      global: state.result ? state.result.metrics : null,
      images: { full: state.ask.full, region: state.ask.region },
      thread: state.ask.thread,
    };
  }

  function downloadDataUrl(name, dataUrl) {
    if (!dataUrl) { toast('图片还没生成', true); return; }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function copyAskPrompt() {
    const text = buildAskPrompt();
    state.ask.prompt = text;
    try {
      await navigator.clipboard.writeText(text);
      if (els.askStatus) els.askStatus.textContent = '提问已复制；图片请用「下载图片」或「下载请求包」。';
    } catch (err) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e2) { /* ignore */ }
      ta.remove();
      if (els.askStatus) els.askStatus.textContent = '提问已选中复制（浏览器限制）。';
    }
  }

  async function sendAsk() {
    const payload = askPack();
    const bridge = window.FIGREPRO_AI_BRIDGE;
    if (typeof bridge === 'function') {
      if (els.askStatus) els.askStatus.textContent = '正在发送给 AI…';
      try {
        const reply = await bridge(payload);
        const text = typeof reply === 'string' ? reply : (reply && (reply.text || reply.content)) || '（无文本回复）';
        const last = state.ask.thread[state.ask.thread.length - 1];
        if (last && !last.a) last.a = text; else state.ask.thread.push({ q: '（无追问，直接发送）', a: text });
        renderAskThread();
        if (els.askStatus) els.askStatus.textContent = '已收到 AI 回复。';
      } catch (err) {
        if (els.askStatus) els.askStatus.textContent = '发送失败：' + (err && err.message ? err.message : err);
      }
      return;
    }
    await copyAskPrompt();
    if (els.askStatus) els.askStatus.textContent = '当前是离线页面：提问已复制，请连同两张图片一起粘贴给 AI；或下载请求包。';
  }

  function bindAskEvents() {
    if (els.askRegionSelect) {
      els.askRegionSelect.addEventListener('change', () => {
        state.ask.regionId = els.askRegionSelect.value;
        renderAskFacts();
        refreshAskImages();
      });
    }
    if (els.askClose) els.askClose.addEventListener('click', () => { if (els.askDialog.close) els.askDialog.close(); });
    if (els.askCopyBtn) els.askCopyBtn.addEventListener('click', copyAskPrompt);
    if (els.askSendBtn) els.askSendBtn.addEventListener('click', sendAsk);
    if (els.askImagesBtn) els.askImagesBtn.addEventListener('click', () => {
      const rg = askRegion();
      downloadDataUrl('figurerepro-full.png', state.ask.full);
      downloadDataUrl('figurerepro-' + (rg ? rg.id : 'region') + '.png', state.ask.region);
    });
    if (els.askPackBtn) els.askPackBtn.addEventListener('click', () => {
      download('figurerepro-ask-pack.json', JSON.stringify(askPack(), null, 2), 'application/json');
      if (els.askStatus) els.askStatus.textContent = '请求包已下载（含提问与两张图片的 data URL）。';
    });
    if (els.askThreadBtn) els.askThreadBtn.addEventListener('click', async () => {
      const q = (els.askQuestion.value || '').trim();
      if (!q) { if (els.askStatus) els.askStatus.textContent = '先写一句追问。'; return; }
      state.ask.thread.push({ q, a: '' });
      els.askQuestion.value = '';
      renderAskThread();
      await refreshAskImages();
      if (typeof window.FIGREPRO_AI_BRIDGE === 'function') sendAsk();
      else { await copyAskPrompt(); if (els.askStatus) els.askStatus.textContent = '已加入追问并复制；离线时请粘贴给 AI。'; }
    });
  }

  function openAskDialog() {
    if (!state.result || state.dataDirty) { toast('请先用当前数据完成对照', true); return; }
    const connected = typeof window.FIGREPRO_AI_BRIDGE === 'function';
    els.askSendBtn.hidden = !connected;
    const sel = els.askRegionSelect;
    if (sel) {
      sel.innerHTML = (state.regions || []).map((rg) => '<option value="' + esc(rg.id) + '">' + esc(rg.id + ' · ' + severityText(rg) + ' · ' + rg.pattern) + '</option>').join('');
      sel.value = state.selectedRegion || (state.regions[0] ? state.regions[0].id : '');
      state.ask.regionId = sel.value;
    }
    renderAskFacts();
    renderAskThread();
    if (els.askStatus) els.askStatus.textContent = connected ? '可以把当前区间和两张图发给已接入的模型。' : '可以复制提问，下载两张图，然后一起粘贴到你常用的 AI 对话。';
    if (els.askDialog && typeof els.askDialog.showModal === 'function') els.askDialog.showModal();
    else if (els.askDialog) els.askDialog.setAttribute('open', '');
    if (els.askQuestion) els.askQuestion.focus();
    refreshAskImages();
  }

  /* ------------------------------------------------------------------ */
  /* records / exports                                                   */
  /* ------------------------------------------------------------------ */

  function sourceTextBlock() {
    const d = els.digitizedText.value;
    const s = els.simulatedText.value;
    if (d.length + s.length > 180000) return null;
    return { digitized: d, simulated: s };
  }

  function buildRecord(createdAt) {
    const r = state.result;
    if (!r) return null;
    const f = meta();
    const opt = optionsFromForm();
    const hashD = state.hash.digitized;
    const hashS = state.hash.simulated;
    return {
      schema: 'figure-repro/record@1',
      app: { name: 'FigureRepro', version: E.VERSION },
      createdAt: createdAt || new Date().toISOString(),
      demo: state.sourceKind === 'demo',
      annotations: (state.annot.items || []).map((item) => ({
        id: item.id, chart: item.chart, type: item.type, text: item.text || '', n: item.n || null,
        pts: item.pts, createdAt: item.createdAt,
      })),
      figure: {
        number: f.number,
        title: f.title,
        sourceFile: f.sourceFile,
        sourceNote: f.sourceNote,
        unitX: f.unitX,
        unitY: f.unitY,
        parameters: f.parameters,
        interpretation: f.interpretation,
      },
      hashes: {
        digitized: hashD ? hashD.algo + ':' + hashD.value : null,
        simulated: hashS ? hashS.algo + ':' + hashS.value : null,
      },
      inputs: {
        digitized: {
          role: 'digitized',
          fileName: state.fileName.digitized || '尚未命名',
          rowsRead: state.parsed ? state.parsed.digitized.points.length : null,
          usedRows: r.metrics.n,
          hasHeader: state.parsed ? state.parsed.digitized.hasHeader : null,
          delimiter: state.parsed ? state.parsed.digitized.delimiter : null,
          unitX: state.parsed && state.parsed.digitized.unitX ? state.parsed.digitized.unitX : f.unitX,
          unitY: state.parsed && state.parsed.digitized.unitY ? state.parsed.digitized.unitY : f.unitY,
          hash: hashD ? hashD.algo + ':' + hashD.value : null,
        },
        simulated: {
          role: 'simulated',
          fileName: state.fileName.simulated || '尚未命名',
          rowsRead: state.parsed ? state.parsed.simulated.points.length : null,
          hasHeader: state.parsed ? state.parsed.simulated.hasHeader : null,
          delimiter: state.parsed ? state.parsed.simulated.delimiter : null,
          unitX: state.parsed && state.parsed.simulated.unitX ? state.parsed.simulated.unitX : f.unitX,
          unitY: state.parsed && state.parsed.simulated.unitY ? state.parsed.simulated.unitY : f.unitY,
          hash: hashS ? hashS.algo + ':' + hashS.value : null,
        },
      },
      options: {
        interpolation: opt.interpolation,
        duplicateX: opt.duplicateX,
        xMin: opt.xMin,
        xMax: opt.xMax,
        tolerance: opt.tolerance,
      },
      result: r,
      sourceText: sourceTextBlock(),
    };
  }

  function saveRecord() {
    if (!state.result) { toast('先完成一次对照。', true); return; }
    if (state.dataDirty) { toast('材料已改，请重新计算后再保存。', true); return; }
    if (!figureNumberReady()) return;
    const record = buildRecord();
    if (!record) return;
    const list = loadRecords();
    list.unshift(record);
    try {
      localStorage.setItem(RECORD_KEY, JSON.stringify(list.slice(0, MAX_RECORDS)));
    } catch (err) {
      toast('浏览器本地存储不可用或已满；请直接导出 JSON。', true);
      return;
    }
    state.history = loadRecords();
    state.record = record;
    state.saved = true;
    state.metaDirty = false;
    clearDraft();
    renderProvenance();
    renderResultChips();
    renderHistory();
    toast('已保存到本机浏览器（不是云端）。');
  }

  function renderResultChips() {
    if (!state.result) return;
    const chips = [];
    if (state.resultIsPrevious) chips.push('<span class="chip chip--warn">上一份有效结果</span>');
    if (state.sourceKind === 'demo') chips.push('<span class="chip chip--demo">演示 · 合成数据</span>');
    else if (state.record && state.record.demo) chips.push('<span class="chip chip--demo">演示 · 合成数据</span>');
    if (state.sourceKind === 'file') chips.push('<span class="chip">自备文件</span>');
    if (state.sourceKind === 'record') chips.push('<span class="chip">历史记录</span>');
    chips.push('<span class="chip">' + esc(state.result.interpolation === 'linear' ? '线性插值' : '最近邻插值') + '</span>');
    chips.push('<span class="chip">区间 [' + esc(fmt(state.result.interval.xMin, 5)) + ', ' + esc(fmt(state.result.interval.xMax, 5)) + ']</span>');
    if (state.result.metrics.tolerance != null) {
      chips.push('<span class="chip ' + (state.result.metrics.withinTolerance ? 'chip--ok' : 'chip--warn') + '">'
        + (state.result.metrics.withinTolerance ? '容差通过' : '容差未通过') + '</span>');
    }
    if (state.saved) chips.push('<span class="chip chip--ok">已保存</span>');
    els.resultChips.innerHTML = chips.join('');
  }

  function loadRecords() {
    try {
      const raw = localStorage.getItem(RECORD_KEY);
      if (!raw) return [];
      const list = JSON.parse(raw);
      return Array.isArray(list) ? list : [];
    } catch (err) {
      return [];
    }
  }

  function formatTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function renderHistory() {
    const list = loadRecords();
    state.history = list;
    els.clearHistoryBtn.hidden = list.length === 0;
    if (!list.length) {
      els.historyList.innerHTML = '<li class="history-empty">还没有保存记录。先完成一次对照。</li>';
      return;
    }
    els.historyList.innerHTML = list.map((rec, idx) => {
      const fig = rec.figure && rec.figure.number ? rec.figure.number : '未编号';
      const m = rec.result && rec.result.metrics ? rec.result.metrics : null;
      const demo = rec.demo ? '<span class="chip chip--demo">演示</span>' : '';
      return '<li class="history-item">'
        + '<div class="history-item__main">'
          + '<div class="history-item__title"><span class="history-item__fig">' + esc(fig) + '</span>' + demo + '</div>'
          + '<div class="history-item__meta">' + esc(formatTime(rec.createdAt)) + (m ? ' · N=' + m.n + ' · RMSE ' + esc(fmt(m.rmse, 4)) : '') + '</div>'
        + '</div>'
        + '<div class="history-item__actions">'
          + '<button type="button" class="load-btn" data-load="' + idx + '">载入</button>'
          + '<button type="button" class="icon-btn" data-delete="' + idx + '" aria-label="删除记录 ' + esc(fig) + '" title="删除">✕</button>'
        + '</div>'
      + '</li>';
    }).join('');
    $$('[data-load]', els.historyList).forEach((btn) => btn.addEventListener('click', () => loadRecord(Number(btn.dataset.load))));
    $$('[data-delete]', els.historyList).forEach((btn) => btn.addEventListener('click', () => deleteRecord(Number(btn.dataset.delete))));
  }

  function loadRecord(idx) {
    const rec = loadRecords()[idx];
    if (!rec || !rec.result || !rec.result.ok) { toast('这条记录缺少结果，无法载入。', true); return; }
    if (draftActive && !window.confirm('当前有本机草稿，是否清除草稿并载入历史记录？')) return;
    clearDraft();
    const f = rec.figure || {};
    els.figureNo.value = f.number || '';
    els.figureTitle.value = f.title || '';
    els.sourceFile.value = f.sourceFile || '';
    els.unitX.value = f.unitX || '';
    els.unitY.value = f.unitY || '';
    state.plotUnits = { unitX: els.unitX.value, unitY: els.unitY.value };
    state.automaticUnits = {};
    els.parameters.value = f.parameters || '';
    els.interpretation.value = f.interpretation || '';
    els.digitizedText.value = rec.sourceText?.digitized || '';
    els.simulatedText.value = rec.sourceText?.simulated || '';
    autoGrowMeta();
    state.fileName.digitized = rec.inputs && rec.inputs.digitized ? rec.inputs.digitized.fileName : null;
    state.fileName.simulated = rec.inputs && rec.inputs.simulated ? rec.inputs.simulated.fileName : null;
    state.hash.digitized = parseStoredHash(rec.hashes && rec.hashes.digitized);
    state.hash.simulated = parseStoredHash(rec.hashes && rec.hashes.simulated);
    state.annot.items = (rec.annotations || []).slice();
    state.annot.draft = null;
    state.parsed = null;
    state.result = rec.result;
    state.record = rec;
    state.saved = true;
    state.metaDirty = false;
    state.dataDirty = false;
    state.demo = rec.demo ? 'record' : null;
    if (rec.sourceText) {
      try {
        const dup = rec.options && rec.options.duplicateX ? rec.options.duplicateX : 'error';
        state.parsed = {
          digitized: E.parseCsv(rec.sourceText.digitized || '', 'digitized', { duplicateX: dup }),
          simulated: E.parseCsv(rec.sourceText.simulated || '', 'simulated', { duplicateX: dup }),
        };
      } catch (err) { state.parsed = null; }
    }
    setSource('record', '载入于 ' + formatTime(rec.createdAt) + (rec.demo ? '（演示合成数据）' : '') + '；CSV 原文' + (rec.sourceText ? '已一并保存' : '未保存，仅保留指纹与结果'), null);
    clearError();
    renderResult();
    els.resultHead.hidden = false;
    els.saveBtn.disabled = false;
    ['exportJsonBtn', 'exportCsvBtn', 'exportMdBtn', 'exportSvgBtn'].forEach((k) => { els[k].disabled = false; });
    els.provTime.textContent = formatTime(rec.createdAt);
    els.provStamp.className = 'prov-stamp prov-stamp--saved';
    els.provStamp.textContent = '历史记录';
    els.provNote.textContent = '这是已保存记录的只读视图；修改后可另存为新记录。';
    els.provNote.className = 'prov-note is-ok';
    els.formStatus.textContent = '已载入历史记录：' + (f.number || '未编号') + '。';
    els.formStatus.className = 'form-status is-ok';
    toast('已载入历史记录（' + formatTime(rec.createdAt) + '）。');
  }

  function parseStoredHash(value) {
    if (!value || typeof value !== 'string') return null;
    const at = value.indexOf(':');
    if (at < 0) return { algo: 'unknown', value: value };
    return { algo: value.slice(0, at), value: value.slice(at + 1) };
  }

  function deleteRecord(idx) {
    const list = loadRecords();
    if (idx < 0 || idx >= list.length) return;
    if (!window.confirm('删除这条本机记录？删除后不可恢复；已导出的文件不受影响。')) return;
    list.splice(idx, 1);
    try {
      localStorage.setItem(RECORD_KEY, JSON.stringify(list));
    } catch (err) { toast('无法写入本地存储。', true); return; }
    renderHistory();
    toast('已删除本机记录。');
  }

  function figureNumberReady() {
    if (els.figureNo.value.trim()) return true;
    els.figureNo.classList.add('input-invalid');
    els.figureNo.focus();
    toast('先填图号或一个方便查找的编号，再保存或下载。', true);
    return false;
  }

  function exportRecord() {
    if (!state.result || state.dataDirty) { toast('先完成一次对照。', true); return; }
    if (!figureNumberReady()) return;
    return buildRecord();
  }

  function slug() {
    const raw = (els.figureNo.value || 'figure').trim();
    return raw.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'figure';
  }

  function stamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  }

  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function exportJson() {
    const rec = exportRecord();
    if (!rec) return;
    download(slug() + '-' + stamp() + '.json', JSON.stringify(rec, null, 2), 'application/json');
    els.provNote.textContent = '已导出 JSON：包含来源、指纹、区间、设置、全部逐点结果与解释。';
    els.provNote.className = 'prov-note is-ok';
    toast('已导出 JSON。');
  }

  function exportCsv() {
    if (!state.result || state.dataDirty || !figureNumberReady()) return;
    download(slug() + '-' + stamp() + '.residuals.csv', E.toResidualCsv(state.result), 'text/csv');
    toast('已导出逐点残差 CSV。');
  }

  function exportMd() {
    const rec = exportRecord();
    if (!rec) return;
    let md = E.buildReportMarkdown(rec);
    if (rec.annotations && rec.annotations.length) {
      md += '\n\n## 批注\n\n' + rec.annotations.map((item) => '- `' + item.type + '` ' + (item.text || '') + (item.pts && item.pts[0] ? ' @ x=' + Number(item.pts[0].x).toPrecision(4) : '')).join('\n') + '\n';
    }
    download(slug() + '-' + stamp() + '.report.md', md, 'text/markdown');
    toast('已导出 Markdown 报告。');
  }

  function exportSvg() {
    if (!state.result || !state.charts || state.dataDirty || !figureNumberReady()) return;
    const r = state.result;
    const f = meta();
    const o = state.charts.overlay;
    const rr = state.charts.residual;
    const w = Math.max(o.w, rr.w);
    const header = 96;
    const gap = 56;
    const footer = 58;
    const totalH = header + o.h + gap + rr.h + footer;
    const sans = '"Inter","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';
    const serif = '"Iowan Old Style","Palatino Linotype","Songti SC",Georgia,serif';
    const inner = (chart) => {
      const clone = chart.svg.cloneNode(true);
      clone.querySelectorAll('[data-hover]').forEach((n) => n.remove());
      return clone.innerHTML;
    };
    const xUnit = unitLabel(f.unitX, 'x');
    const yUnit = unitLabel(f.unitY, 'y');
    const svg = '<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + totalH + '" viewBox="0 0 ' + w + ' ' + totalH + '" font-family="' + esc(sans) + '">'
      + '<rect width="100%" height="100%" fill="#ffffff"/>'
      + '<text x="24" y="34" font-family="' + esc(serif) + '" font-size="21" fill="#202b3f">' + esc(f.number || '未编号') + ' · 图证对照</text>'
      + '<text x="24" y="54" font-size="10.5" fill="#6b6f75">' + esc((f.title || '') + ' · N=' + r.metrics.n + ' · RMSE ' + fmt(r.metrics.rmse, 4) + ' · 最大|Δ| ' + fmt(r.metrics.maxAbs, 4) + ' · 残差 = 仿真 − 数字化') + '</text>'
      + '<text x="' + (w - 24) + '" y="34" text-anchor="end" font-size="9.5" fill="#8a3b2e">' + (state.sourceKind === 'demo' ? '演示 · 合成数据' : 'FigureRepro') + '</text>'
      + '<text x="' + (w - 24) + '" y="54" text-anchor="end" font-size="9.5" fill="#85898f">' + esc('区间 [' + fmt(r.interval.xMin, 5) + ', ' + fmt(r.interval.xMax, 5) + '] ' + xUnit) + '</text>'
      + '<text x="24" y="' + (header + 14) + '" font-size="11" fill="#202b3f" font-weight="600">叠图 · 数字化点 vs 仿真线</text>'
      + '<g transform="translate(24,' + header + ')">' + inner(o) + '</g>'
      + '<text x="24" y="' + (header + o.h + 34) + '" font-size="11" fill="#202b3f" font-weight="600">残差 · 仿真 − 数字化</text>'
      + '<g transform="translate(24,' + (header + o.h + gap) + ')">' + inner(rr) + '</g>'
      + '<text x="24" y="' + (totalH - 22) + '" font-size="9.5" fill="#85898f">FigureRepro ' + E.VERSION + ' · ' + esc(formatTime(state.lastRunAt ? state.lastRunAt.toISOString() : new Date().toISOString())) + ' · 单位 x=' + esc(xUnit) + ', y=' + esc(yUnit) + ' · 仅供研究记录，不构成论文原文值</text>'
      + '</svg>';
    download(slug() + '-' + stamp() + '.figures.svg', svg, 'image/svg+xml');
    toast('已导出叠图 + 残差 SVG。');
  }

  /* ------------------------------------------------------------------ */
  /* file loading                                                        */
  /* ------------------------------------------------------------------ */

  async function loadFile(role, file) {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      toast('文件超过 5 MB；请先裁剪到需要对照的区间。', true);
      return;
    }
    let text;
    try {
      text = await file.text();
    } catch (err) {
      toast('读取文件失败：' + err.message, true);
      return;
    }
    if (state.sourceKind === 'demo') {
      const demo = window.FIGREPRO_DEMOS.demos[state.demo];
      const other = role === 'digitized' ? 'simulated' : 'digitized';
      els[other + 'Text'].value = '';
      state.fileName[other] = null;
      state.fileSize[other] = 0;
      state.hash[other] = null;
      for (const [field, key] of Object.entries({
        figureNo: 'number', figureTitle: 'title', sourceFile: 'sourceFile',
        parameters: 'parameters', interpretation: 'interpretation'
      })) {
        if (els[field].value === demo.figure[key]) els[field].value = '';
      }
      state.result = null;
      state.record = null;
      clearResultView();
      autoGrowMeta();
    }
    clearAutomaticUnits();
    if (role === 'digitized') els.digitizedText.value = text;
    else els.simulatedText.value = text;
    state.fileName[role] = file.name;
    state.fileSize[role] = file.size;
    state.hash[role] = null;
    state.demo = null;
    setSource('file', file.name + ' · ' + (file.size / 1024).toFixed(1) + ' KB');
    state.parsed = null;
    invalidateForDataChange();
    updateDataNotes();
    const hasBoth = els.digitizedText.value.trim() && els.simulatedText.value.trim();
    els.formStatus.textContent = '已载入 ' + file.name + '。' + (hasBoth
      ? '确认单位后即可重新对照。'
      : '接着放入' + (role === 'digitized' ? '你的结果' : '参考数据') + '。');
    els.formStatus.className = 'form-status';
    markDraft();
    await refreshHashes();
    if (state.result) renderProvenance();
    scheduleAutoRun();
  }

  function bindFileInputs() {
    els.digitizedFile.addEventListener('change', (e) => loadFile('digitized', e.target.files[0]));
    els.simulatedFile.addEventListener('change', (e) => loadFile('simulated', e.target.files[0]));
    $$('[data-file-for]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const role = btn.dataset.fileFor;
        (role === 'digitized' ? els.digitizedFile : els.simulatedFile).click();
      });
    });
    [['digitized', els.digitizedDrop], ['simulated', els.simulatedDrop]].forEach(([role, zone]) => {
      zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-over'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('is-over');
        const file = e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) loadFile(role, file);
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* form / interaction binding                                          */
  /* ------------------------------------------------------------------ */


  /* ------------------------------------------------------------------ */
  /* annotations                                                         */
  /* ------------------------------------------------------------------ */

  function eventDataPoint(holder, chartKey, evt) {
    const chart = state.charts && state.charts[chartKey];
    if (!chart) return null;
    const rect = holder.getBoundingClientRect();
    const px = evt.clientX - rect.left;
    const py = evt.clientY - rect.top;
    const box = chart.box;
    const d = chart.domain || currentDomain();
    const x = d.xMin + ((px - box.left) / Math.max(1, box.right - box.left)) * (d.xMax - d.xMin);
    const yLo = chart.yLo != null ? chart.yLo : 0;
    const yHi = chart.yHi != null ? chart.yHi : 1;
    const y = yLo + ((box.bottom - py) / Math.max(1, box.bottom - box.top)) * (yHi - yLo);
    return { x, y };
  }

  function annotationItems(chartKey) {
    return (state.annot.items || []).filter((item) => item.chart === chartKey);
  }

  function annotFontSize(box) {
    const plotW = Math.max(200, box.right - box.left);
    return Math.max(26, Math.round(plotW * 0.022));
  }

  function annotTextWidth(label, fs) {
    let w = 0;
    for (const ch of label) w += /[㐀-鿿＀-￯]/.test(ch) ? fs : fs * 0.56;
    return w;
  }

  function renderAnnotationLayer(svg, chartKey, scales, box) {
    const items = annotationItems(chartKey);
    if (!items.length && !state.annot.draft) return;
    const gradId = 'annot-bg-' + chartKey;
    if (!svg.querySelector('#' + gradId)) {
      const defs = svgEl('defs');
      const grad = svgEl('linearGradient', { id: gradId, x1: '0', y1: '0', x2: '1', y2: '1' });
      grad.appendChild(svgEl('stop', { offset: '0', 'stop-color': '#2E5BFF' }));
      grad.appendChild(svgEl('stop', { offset: '1', 'stop-color': '#FF4FA3' }));
      defs.appendChild(grad);
      svg.insertBefore(defs, svg.firstChild);
    }
    const g = svgEl('g', { 'data-annot-layer': '1' });
    const all = items.slice();
    if (state.annot.draft && state.annot.draft.chart === chartKey) all.push(state.annot.draft);
    all.forEach((item, index) => {
      const pts = (item.pts || []).map((pt) => ({ x: scales.sx(pt.x), y: scales.sy(pt.y) }));
      if (!pts.length) return;
      if (item.type === 'pen' && pts.length > 1) {
        let d = '';
        pts.forEach((pt, i) => { d += (i ? 'L' : 'M') + pt.x.toFixed(1) + ' ' + pt.y.toFixed(1); });
        g.appendChild(svgEl('path', { d, fill: 'none', stroke: item.color || '#FF6B00', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.95 }));
      } else if (item.type === 'arrow' && pts.length > 1) {
        const a = pts[0];
        const b = pts[pts.length - 1];
        g.appendChild(svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: item.color || '#FF6B00', 'stroke-width': 2.6, 'stroke-linecap': 'round' }));
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const len = 13;
        const p1 = { x: b.x - len * Math.cos(ang - 0.4), y: b.y - len * Math.sin(ang - 0.4) };
        const p2 = { x: b.x - len * Math.cos(ang + 0.4), y: b.y - len * Math.sin(ang + 0.4) };
        g.appendChild(svgEl('path', { d: 'M' + b.x + ' ' + b.y + 'L' + p1.x + ' ' + p1.y + 'L' + p2.x + ' ' + p2.y + 'Z', fill: item.color || '#FF6B00' }));
      } else if (item.type === 'text' && item.text) {
        const p = pts[0];
        const fs = annotFontSize(box);
        const label = item.text.slice(0, 40);
        const textW = annotTextWidth(label, fs);
        let tx = p.x;
        if (tx + textW + 18 > box.right) tx = Math.max(box.left + 4, box.right - textW - 18);
        const ty = Math.max(box.top + fs * 1.15, p.y);
        g.appendChild(svgEl('rect', {
          x: tx, y: ty - fs * 1.05, width: textW + 18, height: fs * 1.3, rx: Math.round(fs * 0.24),
          fill: 'url(#' + gradId + ')', 'fill-opacity': 0.2, stroke: 'none',
        }));
        g.appendChild(svgEl('text', {
          x: tx + 9, y: ty, 'font-size': fs, fill: '#FF6B00', stroke: '#1B2A6B',
          'stroke-width': Math.max(1, (fs * 0.06).toFixed(1)), 'paint-order': 'stroke',
          'font-weight': 700, 'font-family': MONO,
        }, label));
      } else if (item.type === 'pin') {
        const p = pts[0];
        const fs = annotFontSize(box);
        g.appendChild(svgEl('circle', { cx: p.x, cy: p.y, r: Math.round(fs * 0.62), fill: 'url(#' + gradId + ')', 'fill-opacity': 0.22, stroke: item.color || '#FF6B00', 'stroke-width': 2.2 }));
        g.appendChild(svgEl('text', { x: p.x, y: p.y + Math.round(fs * 0.28), 'text-anchor': 'middle', 'font-size': Math.round(fs * 0.72), fill: '#FF6B00', stroke: '#1B2A6B', 'stroke-width': 1.2, 'paint-order': 'stroke', 'font-weight': 700, 'font-family': MONO }, String(item.n || (index + 1))));
        if (item.text) g.appendChild(svgEl('text', { x: p.x + Math.round(fs * 0.8), y: p.y + Math.round(fs * 0.28), 'font-size': Math.round(fs * 0.8), fill: '#FF6B00', stroke: '#1B2A6B', 'stroke-width': 1.2, 'paint-order': 'stroke', 'font-weight': 700, 'font-family': MONO }, item.text.slice(0, 26)));
      }
    });
    svg.appendChild(g);
  }

  function setAnnotMode(mode) {
    state.annot.mode = mode;
    if (els.annotBar) {
      els.annotBar.querySelectorAll('[data-annot]').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.annot === mode));
    }
    [els.overlayHolder, els.residualHolder].forEach((holder) => {
      if (holder) holder.classList.toggle('is-annot', mode !== 'hand');
    });
    hideHint();
  }

  function startAnnotText(evt, holder, chartKey) {
    const pt = eventDataPoint(holder, chartKey, evt);
    if (!pt) return;
    state.annot.pending = { chart: chartKey, type: state.annot.mode === 'pin' ? 'pin' : 'text', pt };
    const input = els.annotInput;
    if (!input) return;
    input.hidden = false;
    input.value = '';
    input.style.left = Math.max(8, Math.min(window.innerWidth - 250, evt.clientX + 8)) + 'px';
    input.style.top = Math.max(8, Math.min(window.innerHeight - 34, evt.clientY + 8)) + 'px';
    input.focus();
  }

  function commitAnnotText() {
    const input = els.annotInput;
    const pending = state.annot.pending;
    if (!input || !pending) return;
    const text = input.value.trim();
    input.hidden = true;
    input.value = '';
    state.annot.pending = null;
    if (!text) return;
    state.annot.items.push({
      id: 'N' + (state.annot.items.length + 1),
      chart: pending.chart,
      type: pending.type,
      pts: [pending.pt],
      text,
      n: state.annot.items.filter((item) => item.type === 'pin').length + 1,
      color: '#FF6B00',
      createdAt: new Date().toISOString(),
    });
    markDraft();
    renderCharts();
  }

  function eraseAnnotAt(evt, holder, chartKey) {
    const chart = state.charts && state.charts[chartKey];
    if (!chart) return;
    const rect = holder.getBoundingClientRect();
    const px = evt.clientX - rect.left;
    const py = evt.clientY - rect.top;
    let best = -1;
    let bestD = 16;
    annotationItems(chartKey).forEach((item, index) => {
      (item.pts || []).forEach((pt) => {
        const d = Math.hypot(chart.scales.sx(pt.x) - px, chart.scales.sy(pt.y) - py);
        if (d < bestD) { bestD = d; best = state.annot.items.indexOf(item); }
      });
    });
    if (best >= 0) {
      state.annot.items.splice(best, 1);
      markDraft();
      renderCharts();
      toast('已擦除 1 条批注');
    }
  }

  function bindAnnotGestures(holder, chartKey) {
    if (!holder) return;
    let drag = null;
    holder.addEventListener('wheel', (evt) => {
      if (state.annot.mode !== 'hand' || !state.result) return;
      const chart = state.charts && state.charts[chartKey];
      if (!chart) return;
      evt.preventDefault();
      const rect = holder.getBoundingClientRect();
      const xAt = inverseX(chart, evt.clientX - rect.left);
      const domain = currentDomain();
      const factor = evt.deltaY > 0 ? 1.18 : 1 / 1.18;
      animateView({
        xMin: xAt - (xAt - domain.xMin) * factor,
        xMax: xAt + (domain.xMax - xAt) * factor,
      }, 120);
    }, { passive: false });

    holder.addEventListener('pointerdown', (evt) => {
      if (!state.result) return;
      if (state.annot.mode === 'hand') {
        drag = { x: evt.clientX, domain: currentDomain(), moved: 0 };
        holder.classList.add('is-panning');
        try { holder.setPointerCapture(evt.pointerId); } catch (err) { /* ignore */ }
      } else if (state.annot.mode === 'pen' || state.annot.mode === 'arrow') {
        const pt = eventDataPoint(holder, chartKey, evt);
        if (pt) {
          state.annot.draft = { chart: chartKey, type: state.annot.mode, pts: [pt], color: '#FF6B00' };
          try { holder.setPointerCapture(evt.pointerId); } catch (err) { /* ignore */ }
          renderCharts();
        }
      }
    });

    holder.addEventListener('pointermove', (evt) => {
      if (drag) {
        const rect = holder.getBoundingClientRect();
        const span = drag.domain.xMax - drag.domain.xMin;
        const shift = -((evt.clientX - drag.x) / Math.max(1, rect.width)) * span;
        drag.moved += Math.abs(evt.movementX || 0);
        state.view = clampDomain({ xMin: drag.domain.xMin + shift, xMax: drag.domain.xMax + shift });
        renderCharts();
        return;
      }
      if (state.annot.draft) {
        const pt = eventDataPoint(holder, chartKey, evt);
        if (pt) {
          state.annot.draft.pts.push(pt);
          renderCharts();
        }
      }
    });

    const finish = () => {
      if (drag) {
        holder.classList.remove('is-panning');
        if (drag.moved > 4) {
          state.suppressClick = true;
          setTimeout(() => { state.suppressClick = false; }, 0);
        }
        drag = null;
      }
      if (state.annot.draft) {
        const draft = state.annot.draft;
        state.annot.draft = null;
        if (draft.pts.length > 1) {
          state.annot.items.push({
            id: 'D' + (state.annot.items.length + 1),
            chart: draft.chart,
            type: draft.type,
            pts: draft.pts,
            color: '#FF6B00',
            createdAt: new Date().toISOString(),
          });
          markDraft();
        }
        renderCharts();
      }
    };
    holder.addEventListener('pointerup', finish);
    holder.addEventListener('pointercancel', finish);

    holder.addEventListener('dblclick', (evt) => {
      if (state.annot.mode !== 'hand') return;
      const target = evt.target instanceof Element ? evt.target.closest('[data-region]') : null;
      if (target && target.dataset.region) {
        selectRegion(target.dataset.region);
      } else {
        state.selectedRegion = null;
        if (els.zoomResetBtn) els.zoomResetBtn.hidden = true;
        renderRegionTabs();
        animateView(fullDomain());
      }
    });
  }

  function openQuery() {
    if (!els.queryDialog) return;
    if (typeof els.queryDialog.showModal === 'function') els.queryDialog.showModal();
    else els.queryDialog.setAttribute('open', '');
    if (els.queryInput) { els.queryInput.value = ''; els.queryInput.focus(); }
    runQuery('');
  }

  function closeQuery() {
    if (!els.queryDialog) return;
    if (typeof els.queryDialog.close === 'function') els.queryDialog.close();
    else els.queryDialog.removeAttribute('open');
  }

  function nearestPoints(target, limit) {
    if (!state.result) return [];
    return state.result.rows
      .map((row) => ({ row, d: Math.abs(row.x - target) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, limit || 8)
      .map((item) => item.row);
  }

  function runQuery(text) {
    const q = (text || '').trim();
    const items = [];
    const r = state.result;
    if (r) {
      const regionMatch = q.match(/^r(\d+)$/i);
      if (regionMatch) {
        const rg = (state.regions || []).find((item) => item.id.toLowerCase() === ('r' + regionMatch[1]));
        if (rg) items.push({ type: '差异区', label: rg.id + ' · ' + severityText(rg) + ' · ' + rg.pattern, meta: 'x∈[' + fmt(rg.xMin, 4) + ', ' + fmt(rg.xMax, 4) + ']', action: () => selectRegion(rg.id) });
      }
      const xMatch = q.match(/^x?\s*=\s*(-?\d+(?:\.\d+)?(?:e[-+]?\d+)?)$/i);
      const plain = q.match(/^(-?\d+(?:\.\d+)?(?:e[-+]?\d+)?)$/);
      const xVal = xMatch ? Number(xMatch[1]) : (plain ? Number(plain[1]) : null);
      if (xVal != null && Number.isFinite(xVal)) {
        nearestPoints(xVal, 8).forEach((row) => items.push({
          type: '点', label: 'x = ' + fmt(row.x, 5) + ' · 残差 ' + fmtSigned(row.residual, 4),
          meta: '#' + row.index, action: () => jumpToPoint(row),
        }));
      }
      const resMatch = q.match(/^\|?\s*[Δd]\s*\|?\s*>\s*(-?\d+(?:\.\d+)?)/i) || q.match(/^>\s*(-?\d+(?:\.\d+)?)/);
      if (resMatch) {
        const v = Number(resMatch[1]);
        r.rows.filter((row) => row.absResidual > v).sort((a, b) => b.absResidual - a.absResidual).slice(0, 12).forEach((row) => items.push({
          type: '超差', label: 'x = ' + fmt(row.x, 5) + ' · |Δ| = ' + fmt(row.absResidual, 5),
          meta: '#' + row.index, action: () => jumpToPoint(row),
        }));
      }
      const metric = q ? q.toLowerCase() : '';
      if (metric && /rmse|mae|bias|nrmse|r²|r2|最大|区间|插值/.test(metric)) {
        items.push({ type: '指标', label: '打开指标抽屉', meta: q, action: () => { openDrawer('metrics'); closeQuery(); } });
      }
      (state.annot.items || []).forEach((item) => {
        if (q && item.text && item.text.toLowerCase().includes(q.toLowerCase())) {
          items.push({ type: '批注', label: item.text, meta: item.type, action: () => { selectRegion(null, { drawer: false }); toast('批注：' + item.text); closeQuery(); } });
        }
      });
    }
    (state.history || []).forEach((rec, index) => {
      const hay = [rec.figure && rec.figure.number, rec.figure && rec.figure.title, rec.interpretation, rec.sourceFile].filter(Boolean).join(' ').toLowerCase();
      if (q && hay.includes(q.toLowerCase())) {
        items.push({ type: '记录', label: (rec.figure && rec.figure.number) || '未编号', meta: new Date(rec.createdAt).toLocaleDateString(), action: () => { loadRecord(index); closeQuery(); } });
      }
    });
    if (!q) {
      (state.regions || []).forEach((rg) => items.push({ type: '差异区', label: rg.id + ' · ' + severityText(rg) + ' · ' + rg.pattern, meta: 'x∈[' + fmt(rg.xMin, 4) + ', ' + fmt(rg.xMax, 4) + ']', action: () => selectRegion(rg.id) }));
      if (r) nearestPoints(r.metrics.maxAt.x, 3).forEach((row) => items.push({ type: '点', label: '最接近最大偏差：x = ' + fmt(row.x, 5), meta: '|Δ| ' + fmt(row.absResidual, 5), action: () => jumpToPoint(row) }));
    }
    state.query.items = items;
    state.query.active = 0;
    renderQueryList();
  }

  function renderQueryList() {
    const host = els.queryList;
    if (!host) return;
    const items = state.query.items || [];
    if (!items.length) { host.innerHTML = '<li class="query__empty">没有匹配；试试 R2、x=0.6、|Δ|>0.05 或图号。</li>'; return; }
    host.innerHTML = items.map((item, index) => (
      '<li class="query__item' + (index === state.query.active ? ' is-active' : '') + '" data-qi="' + index + '">'
      + '<span class="q-type">' + esc(item.type) + '</span>'
      + '<span class="q-text">' + esc(item.label) + '</span>'
      + '<span class="q-meta">' + esc(item.meta || '') + '</span>'
      + '</li>'
    )).join('');
  }

  function queryJump(index) {
    const item = (state.query.items || [])[index || 0];
    if (!item) return;
    item.action();
    closeQuery();
  }

  function jumpToPoint(row) {
    const idx = row.__pos != null ? row.__pos : state.result.rows.indexOf(row);
    if (idx < 0) return;
    const span = Math.max((state.result.interval.xMax - state.result.interval.xMin) * 0.04, 1e-6);
    animateView({ xMin: row.x - span, xMax: row.x + span }, 180);
    setHover(idx, 'overlay', true);
    openDrawer('points');
  }

  function bindEvents() {
    const toolbarMore = document.getElementById('toolbarMore');
    toolbarMore.addEventListener('click', event => {
      if (event.target.closest('button')) toolbarMore.open = false;
    });
    $$('[data-demo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (draftActive && !window.confirm('当前有本机草稿，是否清除草稿并载入演示？')) return;
        clearDraft();
        loadDemo(btn.dataset.demo, { run: true });
      });
    });
    els.runBtn.addEventListener('click', () => runComparison());
    if (els.runBtnMobile) els.runBtnMobile.addEventListener('click', () => runComparison());
    const resetAll = () => {
      if (draftActive && !window.confirm('清除当前材料和本机草稿？')) return;
      clearDraft();
      els.restoreNotice.hidden = true;
      state.result = null;
      state.parsed = null;
      state.record = null;
      state.saved = false;
      state.dataDirty = true;
      state.metaDirty = false;
      state.hash.digitized = null;
      state.hash.simulated = null;
      state.fileName.digitized = null;
      state.fileName.simulated = null;
      els.digitizedText.value = '';
      els.simulatedText.value = '';
      els.digitizedFile.value = '';
      els.simulatedFile.value = '';
      els.figureNo.value = '';
      els.figureTitle.value = '';
      els.sourceFile.value = '';
      els.unitX.value = '';
      els.unitY.value = '';
      state.automaticUnits = {};
      els.parameters.value = '';
      els.interpretation.value = '';
      els.tolerance.value = '';
      els.xMin.value = '';
      els.xMax.value = '';
      autoGrowMeta();
      state.annot.items = [];
      state.annot.draft = null;
      state.annot.pending = null;
      state.resultIsPrevious = false;
      els.staleBanner.hidden = true;
      setSource('none');
      clearError();
      clearResultView();
      updateDataNotes();
      els.formStatus.textContent = '已清空。可载入演示或选择自己的 CSV。';
      els.formStatus.className = 'form-status';
      openMaterials();
    };
    $$('[data-reset]').forEach(button => button.addEventListener('click', resetAll));
    els.dismissRestore.addEventListener('click', () => { els.restoreNotice.hidden = true; });
    $$('[data-open-source]').forEach(button => button.addEventListener('click', () => {
      openMaterials();
      document.querySelector('[data-file-for="' + button.dataset.openSource + '"]').focus();
    }));
    els.resetBtn.addEventListener('click', resetAll);
    if (els.resetBtnMobile) els.resetBtnMobile.addEventListener('click', resetAll);

    ['digitizedText', 'simulatedText', 'interpolation', 'duplicateX', 'xMin', 'xMax', 'tolerance'].forEach((id) => {
      els[id].addEventListener('input', () => {
        if (id === 'digitizedText' || id === 'simulatedText') {
          clearAutomaticUnits();
          state.hash[id === 'digitizedText' ? 'digitized' : 'simulated'] = null;
          if (state.sourceKind === 'demo') setSource('manual', '演示文本已被编辑；当前内容不再等于内置样例');
          else if (state.sourceKind === 'none') setSource('manual', '粘贴或手工输入的数据；请确认源文件与单位');
        }
        invalidateForDataChange();
        markDraft();
        updateDataNotes();
        scheduleAutoRun();
      });
      els[id].addEventListener('change', () => { invalidateForDataChange(); scheduleAutoRun(); });
    });
    ['unitX', 'unitY'].forEach((id) => {
      els[id].addEventListener('input', () => {
        if (state.automaticUnits) delete state.automaticUnits[id];
        invalidateForDataChange();
        markDraft();
        scheduleAutoRun();
      });
    });
    ['figureNo', 'figureTitle', 'sourceFile', 'parameters', 'interpretation'].forEach((id) => {
      els[id].addEventListener('input', () => {
        if (id === 'parameters' || id === 'interpretation') autoGrow(els[id], 220);
        markMetaDirty();
        markDraft();
        if (state.result) {
          const m = meta();
          if (m.number) els.resultFigure.textContent = m.number;
          const parts = [];
          if (m.title) parts.push(m.title);
          parts.push('N = ' + state.result.metrics.n);
          els.resultSub.textContent = parts.join(' · ');
          const actionsDisabled = !m.number || state.dataDirty || state.resultIsPrevious;
          ['saveBtn', 'exportJsonBtn', 'exportCsvBtn', 'exportMdBtn', 'exportSvgBtn'].forEach((k) => { els[k].disabled = actionsDisabled; });
        }
      });
    });
    els.figureNo.addEventListener('blur', () => {
      if (els.figureNo.value.trim()) els.figureNo.classList.remove('input-invalid');
    });

    els.saveBtn.addEventListener('click', saveRecord);
    els.exportJsonBtn.addEventListener('click', exportJson);
    els.exportCsvBtn.addEventListener('click', exportCsv);
    els.exportMdBtn.addEventListener('click', exportMd);
    els.exportSvgBtn.addEventListener('click', exportSvg);
    els.clearHistoryBtn.addEventListener('click', () => {
      if (!window.confirm('清空本机保存的全部对照记录？已导出的文件不受影响。')) return;
      try { localStorage.removeItem(RECORD_KEY); } catch (err) { /* ignore */ }
      renderHistory();
      toast('已清空本机记录。');
    });

    els.tableBtn.addEventListener('click', () => {
      els.tableWrap.open = true;
      openDrawer('points');
    });
    els.focusMaxBtn.addEventListener('click', () => {
      if (!state.result) return;
      const maxRow = state.result.rows.reduce((a, b) => (b.absResidual > a.absResidual ? b : a), state.result.rows[0]);
      const rg = (state.regions || []).find((item) => item.startIndex <= state.result.rows.indexOf(maxRow) && item.endIndex >= state.result.rows.indexOf(maxRow));
      if (rg) {
        selectRegion(rg.id);
      } else {
        const maxIdx = state.result.rows.indexOf(maxRow);
        setHover(maxIdx, 'overlay', true);
        els.overlayHolder.focus();
      }
    });
    els.errorFocus.addEventListener('click', () => {
      openMaterials();
      els[state.errorSource === 'simulated' ? 'simulatedText' : 'digitizedText'].focus();
    });
    els.errorAverage.addEventListener('click', () => {
      els.duplicateX.value = 'mean';
      markDraft();
      runComparison();
    });

    if (els.materialsBtn) els.materialsBtn.addEventListener('click', () => { if (els.materialsDrawer.hidden) openMaterials(); else closeMaterials(); });
    if (els.materialsClose) els.materialsClose.addEventListener('click', closeMaterials);
    if (els.dataBtn) els.dataBtn.addEventListener('click', () => { if (els.drawer.hidden) openDrawer(state.drawerTab || 'region'); else closeDrawer(); });
    if (els.askBtn) els.askBtn.addEventListener('click', openAskDialog);
    if (els.drawerClose) els.drawerClose.addEventListener('click', closeDrawer);
    if (els.drawer) {
      els.drawer.querySelectorAll('.dtab').forEach((btn) => btn.addEventListener('click', () => setDrawerTab(btn.dataset.tab)));
    }
    if (els.zoomResetBtn) els.zoomResetBtn.addEventListener('click', () => selectRegion(null, { drawer: false }));
    if (els.regionAskBtn) els.regionAskBtn.addEventListener('click', openAskDialog);
    if (els.regionZoomBtn) els.regionZoomBtn.addEventListener('click', () => {
      if (state.selectedRegion) selectRegion(state.selectedRegion, { drawer: false });
      else toast('先点一个差异缺口', true);
    });
    if (els.regionPointsBtn) els.regionPointsBtn.addEventListener('click', () => {
      state.pointsScope = state.pointsScope === 'region' ? 'all' : 'region';
      renderTable();
      openDrawer('points');
    });
    if (els.pointsScopeBtn) els.pointsScopeBtn.addEventListener('click', () => {
      state.pointsScope = state.pointsScope === 'region' ? 'all' : 'region';
      renderTable();
    });
    if (els.regionTabs) {
      els.regionTabs.addEventListener('click', (e) => {
        const btn = e.target instanceof Element ? e.target.closest('[data-region]') : null;
        if (!btn) return;
        selectRegion(btn.dataset.region, { drawer: btn.dataset.region ? true : false });
      });
    }
    if (els.regionSummary) {
      els.regionSummary.addEventListener('click', (e) => {
        const btn = e.target instanceof Element ? e.target.closest('[data-pick]') : null;
        if (btn) selectRegion(btn.dataset.pick);
      });
    }

    bindChartPointer(els.overlayHolder, els.overlayTip, 'overlay');
    bindChartPointer(els.residualHolder, els.residualTip, 'residual');

    const annotClick = (holder, chartKey) => (evt) => {
      if (state.suppressClick) return;
      if (state.annot.mode === 'text' || state.annot.mode === 'pin') { startAnnotText(evt, holder, chartKey); return; }
      if (state.annot.mode === 'eraser') { eraseAnnotAt(evt, holder, chartKey); return; }
      if (state.annot.mode !== 'hand') return;
      const target = evt.target instanceof Element ? evt.target.closest('[data-region]') : null;
      if (target && target.dataset.region) { selectRegion(target.dataset.region); return; }
      const chart = state.charts && state.charts[chartKey];
      if (!chart || !state.result) return;
      const local = nearestIndex(chart, evt.clientX);
      if (local < 0) return;
      const row = chart.rows[local];
      const idx = row.__pos != null ? row.__pos : state.result.rows.indexOf(row);
      if (idx >= 0) {
        setHover(idx, 'overlay', true);
        openDrawer('points');
      }
    };
    els.overlayHolder.addEventListener('click', annotClick(els.overlayHolder, 'overlay'));
    els.residualHolder.addEventListener('click', annotClick(els.residualHolder, 'residual'));
    bindAnnotGestures(els.overlayHolder, 'overlay');
    bindAnnotGestures(els.residualHolder, 'residual');

    if (els.annotBtn) els.annotBtn.addEventListener('click', () => {
      const show = els.annotBar.hidden;
      els.annotBar.hidden = !show;
      if (show) setAnnotMode(state.annot.mode === 'hand' ? 'pen' : state.annot.mode);
    });
    if (els.annotBar) {
      els.annotBar.addEventListener('click', (e) => {
        const btn = e.target instanceof Element ? e.target.closest('[data-annot]') : null;
        if (btn) setAnnotMode(btn.dataset.annot);
      });
    }
    if (els.annotClear) els.annotClear.addEventListener('click', () => {
      if (!state.annot.items.length) return;
      if (!window.confirm('清除全部批注？')) return;
      state.annot.items = [];
      markDraft();
      renderCharts();
      toast('已清除批注');
    });
    if (els.annotInput) {
      els.annotInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); commitAnnotText(); }
        if (e.key === 'Escape') { e.preventDefault(); els.annotInput.hidden = true; els.annotInput.value = ''; state.annot.pending = null; }
      });
      els.annotInput.addEventListener('blur', () => { if (!els.annotInput.hidden) commitAnnotText(); });
    }
    if (els.queryBtn) els.queryBtn.addEventListener('click', openQuery);
    if (els.autoRunBtn) els.autoRunBtn.addEventListener('click', toggleAutoRun);
    if (els.queryInput) {
      els.queryInput.addEventListener('input', () => runQuery(els.queryInput.value));
      els.queryInput.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); state.query.active = Math.min(state.query.items.length - 1, state.query.active + 1); renderQueryList(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); state.query.active = Math.max(0, state.query.active - 1); renderQueryList(); }
        else if (e.key === 'Enter') { e.preventDefault(); queryJump(state.query.active); }
        else if (e.key === 'Escape') { e.preventDefault(); closeQuery(); }
      });
    }
    if (els.queryList) {
      els.queryList.addEventListener('click', (e) => {
        const li = e.target instanceof Element ? e.target.closest('[data-qi]') : null;
        if (li) queryJump(Number(li.dataset.qi));
      });
    }

    const help = els.helpDialog;
    const openHelp = () => {
      closeInlineHelp();
      if (typeof help.showModal === 'function') help.showModal(); else help.setAttribute('open', '');
    };
    const closeHelp = () => { if (typeof help.close === 'function') help.close(); else help.removeAttribute('open'); };
    els.openHelp.addEventListener('click', openHelp);
    if (els.helpFab) els.helpFab.addEventListener('click', openHelp);
    els.closeHelp.addEventListener('click', closeHelp);
    els.helpOk.addEventListener('click', closeHelp);
    help.addEventListener('click', (e) => { if (e.target === help) closeHelp(); });

    document.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target.closest('[data-help]') : null;
      if (target) {
        e.preventDefault();
        e.stopPropagation();
        openInlineHelp(target);
        return;
      }
      if (els.inlineHelp && !els.inlineHelp.contains(e.target)) closeInlineHelp();
    }, true);
    window.addEventListener('scroll', closeInlineHelp, { passive: true });
    window.addEventListener('resize', closeInlineHelp);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && helpAnchor) { closeInlineHelp(); return; }
      const tag = (e.target && e.target.tagName) || '';
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key === 'Enter') {
        e.preventDefault();
        runComparison();
        return;
      }
      if (!typing && !mod && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'm') { e.preventDefault(); if (els.materialsDrawer.hidden) openMaterials(); else closeMaterials(); return; }
        if (key === 'd') { e.preventDefault(); if (els.drawer.hidden) openDrawer(state.drawerTab || 'region'); else closeDrawer(); return; }
        if (key === 'a') { e.preventDefault(); openAskDialog(); return; }
        if (key === 'r') { e.preventDefault(); selectRegion(null, { drawer: false }); return; }
        if (key === 'b') { e.preventDefault(); els.annotBar.hidden = !els.annotBar.hidden; if (!els.annotBar.hidden) setAnnotMode(state.annot.mode === 'hand' ? 'pen' : state.annot.mode); return; }
        if (key === '/') { e.preventDefault(); openQuery(); return; }
      }
      if (mod && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); openQuery(); return; }
      if (mod && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        saveRecord();
        return;
      }
      if (e.key === '?' && !typing && !mod) {
        e.preventDefault();
        if (help.open) closeHelp(); else openHelp();
        return;
      }
      if (e.altKey && !mod) {
        const map = { '1': 'figureNo', '2': 'digitizedText', '3': 'simulatedText', '4': 'interpretation' };
        const id = map[e.key];
        if (id && els[id]) {
          e.preventDefault();
          els[id].focus();
          els[id].scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      }
      if (e.key === 'Escape' && help.open) closeHelp();
    });

    const ro = new ResizeObserver(debounce(() => {
      if (state.result) {
        const keep = state.hoverIndex;
        drawOverlay();
        drawResidual();
        state.hoverIndex = keep;
        if (keep >= 0) updateHoverVisuals();
      }
    }, 80));
    ro.observe(els.overlayHolder);
    ro.observe(els.residualHolder);
    window.addEventListener('resize', debounce(autoGrowMeta, 120));
  }

  /* ------------------------------------------------------------------ */
  /* boot                                                                */
  /* ------------------------------------------------------------------ */

  function cacheEls() {
    [
      'figureNo', 'figureTitle', 'sourceFile', 'unitX', 'unitY', 'tolerance', 'parameters', 'interpretation',
      'digitizedText', 'simulatedText', 'digitizedFile', 'simulatedFile', 'digitizedNote', 'simulatedNote',
      'digitizedStat', 'simulatedStat', 'digitizedDrop', 'simulatedDrop', 'sourceBadge', 'demoHint',
      'interpolation', 'duplicateX', 'xMin', 'xMax', 'runBtn', 'resetBtn', 'formStatus',
      'resultHead', 'resultBody', 'resultFigure', 'resultSub', 'resultChips', 'emptyState', 'metrics',
      'overlayHolder', 'overlayChart', 'overlayTip', 'residualHolder', 'residualChart', 'residualTip',
      'resultNotes', 'warnings', 'tableWrap', 'tableBtn', 'residualTable', 'focusMaxBtn',
      'errorCard', 'errorCode', 'errorTitle', 'errorMessage', 'errorDetail', 'errorFocus', 'staleBanner',
      'provStamp', 'provTime', 'provInterval', 'provInterp', 'provHashD', 'provHashS', 'provCoverage',
      'saveBtn', 'exportJsonBtn', 'exportCsvBtn', 'exportMdBtn', 'exportSvgBtn', 'provNote',
      'historyList', 'clearHistoryBtn', 'helpDialog', 'openHelp', 'closeHelp', 'helpOk', 'toast',
      'inlineHelp', 'inlineHelpTitle', 'inlineHelpText', 'helpFab', 'runBtnMobile', 'resetBtnMobile',
      'regionTabs', 'zoomResetBtn', 'drawer', 'drawerClose', 'regionSummary', 'regionAskBtn', 'regionZoomBtn',
      'regionPointsBtn', 'pointsScope', 'pointsScopeBtn', 'dataBtn', 'materialsBtn', 'materialsClose', 'materialsDrawer',
      'askBtn', 'askDialog', 'askClose', 'askRegionSelect', 'askRegionFacts', 'askFullImg', 'askRegionImg',
      'askQuestion', 'askThreadBtn', 'askCopyBtn', 'askImagesBtn', 'askPackBtn', 'askSendBtn', 'askStatus',
      'askThread', 'askRenderHolder', 'annotBtn', 'annotBar', 'annotClear', 'annotInput', 'queryBtn',
      'queryDialog', 'queryInput', 'queryList', 'queryHint', 'autoRunBtn', 'hintBar',
      'startGuide', 'startGuideText', 'restoreNotice', 'dismissRestore', 'errorAverage',
    ].forEach((id) => { els[id] = document.getElementById(id); });
    els.appVersion = document.getElementById('appVersion');
  }

  document.addEventListener('DOMContentLoaded', async () => {
    cacheEls();
    const canAsk = typeof window.FIGREPRO_AI_BRIDGE === 'function';
    [els.askBtn, els.regionAskBtn].forEach(button => {
      button.textContent = canAsk ? '请 AI 分析' : '准备 AI 提问';
    });
    els.appVersion.textContent = 'v' + E.VERSION;
    bindEvents();
    bindAskEvents();
    bindFileInputs();
    setAnnotMode('hand');
    renderHistory();
    updateDataNotes();
    if (await restoreDraft()) return;
    if (window.FIGREPRO_DEMOS) {
      await loadDemo('A', { run: true });
    } else {
      setSource('none');
    }
  });
})();
