/**
 * FigureRepro — official DSH apply-module plugin (raw tool definition, zero
 * runtime dependencies beyond the bundled core).
 *
 * Registered tool: figure_repro_compare
 *   digitized CSV (x,y)  ×  simulation/fit CSV (x,y)
 *   -> common-x-interval comparison, residual table, metrics, traceable record
 *
 * Residual = simulated - digitized. No extrapolation is performed.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const core = require('../core/engine.js');

export const name = 'figure-repro';
export const inject = ['tools', 'skills'];

const SKILL_DESCRIPTION = '对照论文图表的数字化点与自己的仿真/拟合 CSV：共同 x 区间、残差、误差分布、最大偏差，并写入图号/单位/来源哈希/解释的可追踪记录。';
const SKILL_WHEN = '当用户要对照论文图或复现图上的曲线、检查自己的拟合与数字化点的偏差、或需要保留图号/单位/来源/参数的解释时使用。';

function skillBody() {
  try {
    const raw = readFileSync(new URL('../skill/figure-repro/SKILL.md', import.meta.url), 'utf8');
    return raw.replace(/^---[\s\S]*?---\s*/, '');
  } catch {
    return '使用 figure_repro_compare 对照数字化点与仿真 CSV；残差 = 仿真 − 数字化，只在共同 x 区间比较，不外推。';
  }
}

const ERROR_TITLES = {
  NO_OVERLAP: '两套数据的 x 区间不相交',
  EMPTY_INTERVAL: '指定区间内没有可比数据',
  BAD_NUMBER: '有行不是有限的 x/y 数字',
  DUPLICATE_X: 'x 有重复，插值会有歧义',
  TOO_FEW_POINTS: '可比点太少',
  MISSING_COLUMN: '找不到 x / y 列',
  UNIT_MISMATCH: '对照的坐标单位不一致',
  EMPTY_INPUT: 'CSV 没有可用数据',
  BAD_CSV: 'CSV 格式有问题',
  BAD_OPTION: '对照设置不合法',
  READ_FAILED: '读取 CSV 失败',
  WRITE_FAILED: '写入结果文件失败',
};

function safeSlug(value) {
  const raw = String(value || 'figure').trim() || 'figure';
  return raw.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || 'figure';
}

function localStamp(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

async function uniqueBase(dir, base) {
  let candidate = base;
  for (let i = 2; i < 1000; i += 1) {
    try {
      await readFile(path.join(dir, candidate + '.json'));
      candidate = `${base}-${i}`;
    } catch {
      return candidate;
    }
  }
  return `${base}-${Date.now()}`;
}

function normalizedCsv(text) {
  // Same fingerprint convention as the browser: UTF-8 text, CRLF->LF, BOM removed.
  return String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function displayPath(abs, cwd) {
  const rel = path.relative(cwd, abs);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : abs;
}

function renderError(code, message, details) {
  const title = ERROR_TITLES[code] || '未能对照';
  const lines = [`图证未能对照：${code} — ${title}`, message];
  if (details && Object.keys(details).length) {
    if (details.digitizedRange) lines.push(`数字化 x 范围：${details.digitizedRange[0]} – ${details.digitizedRange[1]}`);
    if (details.simulatedRange) lines.push(`仿真 x 范围：${details.simulatedRange[0]} – ${details.simulatedRange[1]}`);
    if (details.rows) details.rows.forEach((r) => lines.push(`第 ${r.line} 行：${r.value}（${r.reason}）`));
    if (details.duplicates) details.duplicates.forEach((d) => lines.push(`重复 x = ${d.x}，行 ${d.lines.join('、')}`));
    if (details.used != null) lines.push(`区间内仅有 ${details.used} 个数字化点。`);
    if (details.found) lines.push(`表头：${details.found.join(' | ')}`);
    if (code === 'UNIT_MISMATCH') {
      lines.push(`${details.axis} 轴：参考 ${details.reference || '未声明'}，对照 ${details.comparison || '未声明'}${details.declared ? '，用户填写 ' + details.declared : ''}。`);
    }
  }
  lines.push('工作台不会外推，也不会静默补点；请检查单位、坐标轴方向或换一段数据。');
  return lines.join('\n');
}

export function apply(ctx) {
  ctx.tools.register({
    name: 'figure_repro_compare',
    description:
      'Compare digitized points read from a paper figure with a simulation/fit CSV. '
      + 'Only the intersection of both x ranges is compared (no extrapolation); the digitized x '
      + 'positions are the comparison grid and simulation values are linearly (or nearest) interpolated. '
      + 'Residual = simulated − digitized. Returns metrics, max deviation, warnings, and writes a '
      + 'traceable JSON record, residual CSV and Markdown report under figure-repro-out/ by default. '
      + 'CSV needs x and y columns (header optional, # comments allowed, dot decimals). '
      + 'Use this whenever the user asks to check or reproduce a figure numerically.',
    parameters: {
      type: 'object',
      properties: {
        digitized_path: { type: 'string', description: 'Path to the digitized-points CSV (x,y).' },
        simulated_path: { type: 'string', description: 'Path to the simulation or fit CSV (x,y).' },
        figure_no: { type: 'string', description: 'Figure number/label, e.g. "图 3(b)". Used in the record.' },
        figure_title: { type: 'string', description: 'Figure title or panel description.' },
        source_file: { type: 'string', description: 'Original figure source (file name, page, DOI, ...).' },
        source_note: { type: 'string', description: 'How the digitized points were obtained; provenance caveats.' },
        unit_x: { type: 'string', description: 'Unit of x, metadata only (no conversion is performed).' },
        unit_y: { type: 'string', description: 'Unit of y, metadata only.' },
        parameters: { type: 'string', description: 'Experimental/simulation parameters relevant to the comparison.' },
        interpretation: { type: 'string', description: 'The researcher’s interpretation of the deviation; stored verbatim.' },
        interpolation: { type: 'string', enum: ['linear', 'nearest'], description: 'Interpolation of sim data at digitized x. Default linear.' },
        duplicate_x: { type: 'string', enum: ['error', 'mean'], description: 'Duplicate x handling. Default error (safer).' },
        x_min: { type: 'number', description: 'Optional requested lower x bound; clipped to the data overlap.' },
        x_max: { type: 'number', description: 'Optional requested upper x bound; clipped to the data overlap.' },
        tolerance: { type: 'number', description: 'Optional positive |Δ| tolerance for a pass/fail flag.' },
        out_dir: { type: 'string', description: 'Output directory; relative paths resolve against the workspace cwd. Default figure-repro-out/.' },
        demo: { type: 'boolean', description: 'Mark this record as synthetic demo data (not a real paper extraction).' },
      },
      required: ['digitized_path', 'simulated_path'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          tool: { type: 'string' },
          code: { type: 'string' },
          message: { type: 'string' },
          figure: { type: 'object', additionalProperties: true },
          metrics: { type: 'object', additionalProperties: true },
          interval: { type: 'object', additionalProperties: true },
          artifacts: { type: 'object', additionalProperties: true },
          hashes: { type: 'object', additionalProperties: true },
          warnings: { type: 'array', items: { type: 'object', additionalProperties: true } },
          details: { type: 'object', additionalProperties: true },
        },
        required: ['ok', 'tool'],
        additionalProperties: true,
      },
      render(args, value) {
        if (!value || value.ok !== true) {
          const code = (value && value.code) || 'UNKNOWN';
          return [{ type: 'text', text: renderError(code, (value && value.message) || '未返回错误信息。', value && value.details) }];
        }
        const m = value.metrics || {};
        const lines = [];
        lines.push(`${value.figure && value.figure.number ? value.figure.number : '未编号'} 对照完成`
          + (value.demo ? '（演示合成数据）' : ''));
        lines.push(`N=${m.n} · RMSE=${core.formatNumber(m.rmse, 5)} · MAE=${core.formatNumber(m.mae, 5)}`
          + ` · 最大|Δ|=${core.formatNumber(m.maxAbs, 5)} @ x=${core.formatNumber(m.maxAt && m.maxAt.x, 5)}`
          + ` · bias=${core.formatNumber(m.bias, 5)}`
          + (m.nrmse == null ? '' : ` · NRMSE=${(m.nrmse * 100).toFixed(2)}%`)
          + (m.r2 == null ? '' : ` · R²=${core.formatNumber(m.r2, 4)}`));
        lines.push(`共同区间 [${core.formatNumber(value.interval && value.interval.xMin, 6)}, ${core.formatNumber(value.interval && value.interval.xMax, 6)}]`
          + (value.interpolation ? ` · ${value.interpolation === 'linear' ? '线性插值' : '最近邻插值'}` : '')
          + ` · 覆盖 ${value.coverage ? value.coverage.digitizedUsed : m.n}/${value.coverage ? value.coverage.digitizedTotal : '?'} 点`
          + (m.withinTolerance == null ? '' : ` · 容差${m.withinTolerance ? '通过' : '未通过'}`));
        if (value.warnings && value.warnings.length) {
          lines.push('警告：' + value.warnings.map((w) => w.code).join('、'));
        }
        const a = value.artifacts || {};
        lines.push(`记录：${a.record}`);
        lines.push(`残差：${a.residuals}`);
        lines.push(`报告：${a.report}`);
        lines.push('残差 = 仿真 − 数字化；只在共同区间内比较，未外推。');
        return [{ type: 'text', text: lines.join('\n') }];
      },
    },
    async execute(args, exec) {
      const cwd = process.cwd();
      const figureNo = (args.figure_no || '').trim() || '未编号';
      const createdAt = new Date().toISOString();
      let digitizedText;
      let simulatedText;
      let digitizedBuf;
      let simulatedBuf;
      const dPath = path.resolve(cwd, String(args.digitized_path || ''));
      const sPath = path.resolve(cwd, String(args.simulated_path || ''));
      const base = {
        ok: false,
        tool: 'figure_repro_compare',
        code: 'READ_FAILED',
        message: '',
        figure: { number: figureNo },
        details: {},
      };
      try {
        digitizedBuf = await readFile(dPath, { signal: exec.signal });
        simulatedBuf = await readFile(sPath, { signal: exec.signal });
        digitizedText = digitizedBuf.toString('utf8');
        simulatedText = simulatedBuf.toString('utf8');
      } catch (err) {
        if ((exec.signal && exec.signal.aborted) || (err && err.name === 'AbortError')) throw err;
        const which = err && err.path === sPath ? sPath : dPath;
        return { ...base, message: `无法读取 CSV：${which}（${err && err.code ? err.code : err.message}）`, details: { path: which } };
      }

      const duplicateX = args.duplicate_x || 'error';
      let parsed;
      let result;
      let units;
      try {
        parsed = {
          digitized: core.parseCsv(digitizedText, 'digitized', { duplicateX }),
          simulated: core.parseCsv(simulatedText, 'simulated', { duplicateX }),
        };
        units = core.checkCsvUnits(parsed, { unitX: args.unit_x, unitY: args.unit_y });
        result = core.compare({
          digitized: parsed.digitized.points,
          simulated: parsed.simulated.points,
          options: {
            interpolation: args.interpolation || 'linear',
            duplicateX,
            xMin: args.x_min == null ? null : args.x_min,
            xMax: args.x_max == null ? null : args.x_max,
            tolerance: args.tolerance == null ? null : args.tolerance,
          },
        });
      } catch (err) {
        if (err && err.name === 'FigureReproError') {
          return {
            ok: false,
            tool: 'figure_repro_compare',
            code: err.code,
            message: err.message,
            figure: { number: figureNo },
            details: err.details || {},
          };
        }
        throw err;
      }

      const hashD = 'sha256:' + createHash('sha256').update(Buffer.from(normalizedCsv(digitizedText), 'utf8')).digest('hex');
      const hashS = 'sha256:' + createHash('sha256').update(Buffer.from(normalizedCsv(simulatedText), 'utf8')).digest('hex');
      const figure = {
        number: figureNo,
        title: (args.figure_title || '').trim(),
        sourceFile: (args.source_file || '').trim(),
        sourceNote: (args.source_note || '').trim(),
        unitX: units.unitX,
        unitY: units.unitY,
        parameters: (args.parameters || '').trim(),
        interpretation: (args.interpretation || '').trim(),
      };
      const demo = args.demo === true;
      const record = {
        schema: 'figure-repro/record@1',
        app: { name: 'FigureRepro', version: core.VERSION },
        createdAt,
        demo,
        figure,
        hashes: { digitized: hashD, simulated: hashS },
        inputs: {
          digitized: {
            role: 'digitized',
            fileName: path.basename(dPath),
            rowsRead: parsed.digitized.points.length,
            usedRows: result.metrics.n,
            hasHeader: parsed.digitized.hasHeader,
            delimiter: parsed.digitized.delimiter,
            unitX: parsed.digitized.unitX,
            unitY: parsed.digitized.unitY,
            hash: hashD,
          },
          simulated: {
            role: 'simulated',
            fileName: path.basename(sPath),
            rowsRead: parsed.simulated.points.length,
            hasHeader: parsed.simulated.hasHeader,
            delimiter: parsed.simulated.delimiter,
            unitX: parsed.simulated.unitX,
            unitY: parsed.simulated.unitY,
            hash: hashS,
          },
        },
        options: {
          interpolation: args.interpolation || 'linear',
          duplicateX,
          xMin: args.x_min == null ? null : args.x_min,
          xMax: args.x_max == null ? null : args.x_max,
          tolerance: args.tolerance == null ? null : args.tolerance,
        },
        result,
      };

      const outRoot = args.out_dir
        ? path.resolve(cwd, String(args.out_dir))
        : path.join(cwd, 'figure-repro-out');
      const date = new Date();
      const slugBase = `${safeSlug(figureNo)}-${localStamp(date)}`;
      const dir = path.join(outRoot, slugBase);
      try {
        await mkdir(dir, { recursive: true });
        const recordBase = await uniqueBase(dir, slugBase);
        const recordPath = path.join(dir, recordBase + '.json');
        const residualsPath = path.join(dir, recordBase + '.residuals.csv');
        const reportPath = path.join(dir, recordBase + '.report.md');
        await writeFile(recordPath, JSON.stringify(record, null, 2) + '\n', 'utf8');
        await writeFile(residualsPath, core.toResidualCsv(result), 'utf8');
        await writeFile(reportPath, core.buildReportMarkdown(record), 'utf8');
        return {
          ok: true,
          tool: 'figure_repro_compare',
          demo,
          figure,
          metrics: result.metrics,
          interval: result.interval,
          interpolation: result.interpolation,
          coverage: result.coverage,
          warnings: result.warnings,
          hashes: record.hashes,
          artifacts: {
            record: recordPath,
            residuals: residualsPath,
            report: reportPath,
            recordRelative: displayPath(recordPath, cwd),
            residualsRelative: displayPath(residualsPath, cwd),
            reportRelative: displayPath(reportPath, cwd),
          },
        };
      } catch (err) {
        return {
          ok: false,
          tool: 'figure_repro_compare',
          code: 'WRITE_FAILED',
          message: `对照已算出，但写入结果失败：${err && err.message ? err.message : String(err)}`,
          figure: { number: figureNo },
          details: { outDir: dir },
        };
      }
    },
  });

  ctx.skills.register({
    name: 'figure-repro',
    description: SKILL_DESCRIPTION,
    whenToUse: SKILL_WHEN,
    source: 'runtime',
    content: skillBody(),
  });

  if (process.env.FIGURE_REPRO_DEBUG === '1') {
    console.error('[figure-repro] apply() ran; figure_repro_compare registered; skill figure-repro registered');
  }
}
