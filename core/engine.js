/*!
 * FigureRepro core — figure digitization vs. simulation comparison.
 *
 * One implementation, three entry points:
 *   - browser classic <script>  -> window.FigureRepro
 *   - Node / tests / CLI        -> require('./core/engine.js')
 *   - DSH plugin                -> require() from plugin/index.js
 *
 * Residual convention: residual = simulated - digitized.
 * No extrapolation: only the intersection of both x ranges is compared.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FigureRepro = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '1.0.0';
  var EPS = 1e-12;

  function FigureReproError(code, message, details) {
    var err = Error.call(this, message);
    this.message = message;
    this.name = 'FigureReproError';
    this.code = code;
    this.details = details || {};
    if (Error.captureStackTrace) Error.captureStackTrace(this, FigureReproError);
    else this.stack = err.stack;
  }
  FigureReproError.prototype = Object.create(Error.prototype);
  FigureReproError.prototype.constructor = FigureReproError;

  function fail(code, message, details) {
    throw new FigureReproError(code, message, details);
  }

  function isNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function signif(v, digits) {
    if (!isNum(v)) return v;
    if (v === 0) return 0;
    var r = Number(v.toPrecision(digits || 12));
    return Object.is(r, -0) ? 0 : r;
  }

  function fmt(v, digits) {
    if (!isNum(v)) return '—';
    return String(signif(v, digits || 6));
  }

  function near(a, b) {
    return Math.abs(a - b) <= EPS * Math.max(1, Math.abs(a), Math.abs(b));
  }

  function quantile(sorted, p) {
    if (!sorted.length) return null;
    if (sorted.length === 1) return sorted[0];
    var h = (sorted.length - 1) * p;
    var lo = Math.floor(h);
    var hi = Math.ceil(h);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
  }

  function clampInt(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  /* ------------------------------------------------------------------ */
  /* CSV parsing                                                         */
  /* ------------------------------------------------------------------ */

  var DELIMS = [',', ';', '\t', '|'];

  function splitCsvLine(line, delim) {
    var out = [];
    var cur = '';
    var quoted = false;
    for (var i = 0; i < line.length; i += 1) {
      var ch = line[i];
      if (quoted) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            cur += '"';
            i += 1;
          } else {
            quoted = false;
          }
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        quoted = true;
      } else if (ch === delim) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (quoted) fail('BAD_CSV', 'Unclosed quote in CSV line.', { line: line });
    out.push(cur);
    return out;
  }

  function detectDelimiter(line) {
    var best = ',';
    var bestScore = -1;
    for (var i = 0; i < DELIMS.length; i += 1) {
      var d = DELIMS[i];
      var score = splitCsvLine(line, d).length;
      if (score > bestScore) {
        bestScore = score;
        best = d;
      }
    }
    return best;
  }

  var NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

  function parseNumber(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return null;
    if (!NUMBER_RE.test(s)) return null;
    var n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  function stripBom(s) {
    return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
  }

  function normalizeHeaderCell(cell) {
    return String(cell == null ? '' : cell)
      .replace(/^\uFEFF/, '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '_');
  }

  /** Split "x (nm)" / "signal [a.u.]" into name + unit hint. */
  function headerNameUnit(cell) {
    var s = String(cell == null ? '' : cell).trim();
    var m = s.match(/^(.*?)[\s]*[\(\[\{]([^\)\]\}]*)[\)\]\}]\s*$/);
    if (m && m[1].trim()) {
      return { name: normalizeHeaderCell(m[1]), unit: m[2].trim() || null };
    }
    return { name: normalizeHeaderCell(s), unit: null };
  }

  var X_ALIASES = ['x', 'xvalue', 'x_value', 'xdata', 'x_data'];
  var Y_ALIASES = ['y', 'yvalue', 'y_value', 'ydata', 'y_data', 'signal', 'value'];

  function findColumn(headers, aliases, requested) {
    if (requested) {
      var want = normalizeHeaderCell(requested);
      for (var i = 0; i < headers.length; i += 1) {
        if (headers[i].name === want) return i;
      }
      return -1;
    }
    for (var a = 0; a < aliases.length; a += 1) {
      for (var j = 0; j < headers.length; j += 1) {
        if (headers[j].name === aliases[a]) return j;
      }
    }
    return -1;
  }

  /**
   * Parse a two-column (x, y) CSV. Header optional; '#' comments allowed.
   * Extra columns are ignored. Dot decimal only.
   */
  function parseCsv(text, role, options) {
    role = role || 'data';
    options = options || {};
    if (typeof text !== 'string' || !text.trim()) {
      fail('EMPTY_INPUT', 'CSV input is empty.', { role: role });
    }
    text = stripBom(text);
    var allLines = text.split(/\r?\n/);
    var content = [];
    for (var i = 0; i < allLines.length; i += 1) {
      var raw = allLines[i];
      var t = raw.trim();
      if (!t || t.charAt(0) === '#') continue;
      content.push({ text: raw, line: i + 1 });
    }
    if (!content.length) fail('EMPTY_INPUT', 'CSV contains no data rows.', { role: role });

    var delim = detectDelimiter(content[0].text);
    var firstCells = splitCsvLine(content[0].text, delim).map(function (c) { return c.trim(); });
    var hasHeader = !(parseNumber(firstCells[0]) !== null && parseNumber(firstCells[1]) !== null);

    var headers = [];
    var xIndex;
    var yIndex;
    var dataStart = 0;
    var xUnit = null;
    var yUnit = null;

    if (hasHeader) {
      headers = firstCells.map(headerNameUnit);
      xIndex = findColumn(headers, X_ALIASES, options.xColumn);
      yIndex = findColumn(headers, Y_ALIASES, options.yColumn);
      if (xIndex < 0 || yIndex < 0) {
        fail('MISSING_COLUMN', 'CSV header must expose x and y columns.', {
          role: role,
          found: firstCells,
          xColumn: options.xColumn || 'x',
          yColumn: options.yColumn || 'y',
        });
      }
      xUnit = headers[xIndex].unit;
      yUnit = headers[yIndex].unit;
      dataStart = 1;
    } else {
      xIndex = options.xColumn ? 0 : 0;
      yIndex = options.yColumn ? 1 : 1;
      if (firstCells.length < 2) {
        fail('MISSING_COLUMN', 'CSV needs at least two columns (x, y).', { role: role, found: firstCells });
      }
    }

    var points = [];
    var bad = [];
    var skipped = 0;
    for (var r = dataStart; r < content.length; r += 1) {
      var cells = splitCsvLine(content[r].text, delim);
      if (cells.length <= Math.max(xIndex, yIndex)) {
        bad.push({ line: content[r].line, value: content[r].text.trim(), reason: 'missing column' });
        continue;
      }
      var x = parseNumber(cells[xIndex]);
      var y = parseNumber(cells[yIndex]);
      if (x === null || y === null) {
        bad.push({ line: content[r].line, value: content[r].text.trim(), reason: 'not a finite decimal' });
        continue;
      }
      points.push({ x: x, y: y, line: content[r].line });
    }
    if (bad.length) {
      fail('BAD_NUMBER', 'CSV contains rows that are not finite decimal x/y pairs.', {
        role: role,
        count: bad.length,
        rows: bad.slice(0, 6),
      });
    }
    if (!points.length) fail('EMPTY_INPUT', 'CSV contains no usable x/y rows.', { role: role });

    var diagnostics = normalizePoints(points, role, {
      duplicateX: options.duplicateX,
      minPoints: options.minPoints,
    });

    return {
      role: role,
      points: diagnostics.points,
      delimiter: delim,
      hasHeader: hasHeader,
      header: hasHeader ? firstCells : null,
      xColumn: hasHeader ? firstCells[xIndex] || 'x' : 'col 1',
      yColumn: hasHeader ? firstCells[yIndex] || 'y' : 'col 2',
      unitX: xUnit,
      unitY: yUnit,
      rowsRead: points.length,
      skippedRows: skipped,
      warnings: diagnostics.warnings,
      sorted: diagnostics.sorted,
      duplicatesMerged: diagnostics.duplicatesMerged,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Point validation                                                    */
  /* ------------------------------------------------------------------ */

  function checkCsvUnits(parsed, declared) {
    declared = declared || {};
    var effective = {};
    ['X', 'Y'].forEach(function (axis) {
      var key = 'unit' + axis;
      var reference = parsed.digitized[key];
      var comparison = parsed.simulated[key];
      var label = String(declared[key] || '').trim();
      var known = [reference, comparison, label].filter(Boolean);
      var normalized = known.map(function (unit) {
        return unit.normalize('NFC').replace(/µ/g, 'μ').replace(/\s+/g, '');
      });
      if (new Set(normalized).size > 1) {
        fail('UNIT_MISMATCH', 'Convert both CSV columns to the same unit before comparison.', {
          axis: axis.toLowerCase(), reference: reference || null,
          comparison: comparison || null, declared: label || null,
        });
      }
      effective[key] = known[0] || '';
    });
    return effective;
  }

  function normalizePoints(input, role, options) {
    role = role || 'data';
    options = options || {};
    if (!Array.isArray(input)) {
      fail('BAD_INPUT', role + ' points must be an array.', { role: role });
    }
    if (!input.length) fail('EMPTY_INPUT', role + ' points are empty.', { role: role });

    var pts = [];
    for (var i = 0; i < input.length; i += 1) {
      var p = input[i];
      var x;
      var y;
      var line;
      if (Array.isArray(p)) {
        x = Number(p[0]);
        y = Number(p[1]);
        line = p[2] != null ? p[2] : i + 1;
      } else if (p && typeof p === 'object') {
        x = Number(p.x);
        y = Number(p.y);
        line = p.line != null ? p.line : i + 1;
      } else {
        fail('BAD_INPUT', role + ' point #' + (i + 1) + ' is not an object or pair.', { role: role, index: i + 1 });
      }
      if (!isNum(x) || !isNum(y)) {
        fail('BAD_NUMBER', role + ' point #' + (i + 1) + ' has a non-finite x or y.', {
          role: role,
          index: i + 1,
          line: line,
          x: p && p.x,
          y: p && p.y,
        });
      }
      pts.push({ x: x, y: y, line: line, originalIndex: i });
    }

    var sorted = true;
    for (var k = 1; k < pts.length; k += 1) {
      if (pts[k].x < pts[k - 1].x - EPS) { sorted = false; break; }
    }
    if (!sorted) pts.sort(function (a, b) { return a.x - b.x || a.originalIndex - b.originalIndex; });

    var warnings = [];
    if (!sorted) {
      warnings.push({
        code: 'UNSORTED_INPUT',
        message: role + ' rows were not sorted by x; sorted ascending for comparison.',
        role: role,
      });
    }

    var duplicates = [];
    var merged = [];
    var duplicatesMerged = 0;
    for (var j = 0; j < pts.length; j += 1) {
      var prev = merged[merged.length - 1];
      if (prev && near(prev.x, pts[j].x)) {
        duplicates.push({ x: pts[j].x, lines: [prev.line, pts[j].line] });
        if (options.duplicateX === 'mean') {
          prev.y = (prev.y * prev._n + pts[j].y) / (prev._n + 1);
          prev._n += 1;
          prev.line = Math.min(prev.line, pts[j].line);
          duplicatesMerged += 1;
        }
        continue;
      }
      merged.push({ x: pts[j].x, y: pts[j].y, line: pts[j].line, originalIndex: pts[j].originalIndex, _n: 1 });
    }
    if (duplicates.length && options.duplicateX !== 'mean') {
      fail('DUPLICATE_X', role + ' contains duplicate x values; interpolation would be ambiguous.', {
        role: role,
        duplicates: duplicates.slice(0, 6),
        count: duplicates.length,
      });
    }
    if (duplicatesMerged) {
      warnings.push({
        code: 'DUPLICATE_X_MERGED',
        message: duplicatesMerged + ' duplicate x row(s) in ' + role + ' were merged by mean y.',
        role: role,
        count: duplicatesMerged,
      });
    }
    for (var m = 0; m < merged.length; m += 1) delete merged[m]._n;

    var minPoints = options.minPoints != null ? options.minPoints : 3;
    if (merged.length < minPoints) {
      fail('TOO_FEW_POINTS', role + ' needs at least ' + minPoints + ' distinct points.', {
        role: role,
        count: merged.length,
        minPoints: minPoints,
      });
    }

    return {
      points: merged,
      sorted: sorted,
      warnings: warnings,
      duplicatesMerged: duplicatesMerged,
    };
  }

  function pointRange(points) {
    return { min: points[0].x, max: points[points.length - 1].x };
  }

  /* ------------------------------------------------------------------ */
  /* Comparison                                                          */
  /* ------------------------------------------------------------------ */

  function interpolateAt(points, x, mode) {
    var lo = 0;
    var hi = points.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (points[mid].x < x - EPS) lo = mid + 1;
      else if (points[mid].x > x + EPS) hi = mid - 1;
      else {
        return { value: points[mid].y, mode: 'exact', bracket: [points[mid].x, points[mid].x], bracketY: [points[mid].y, points[mid].y], idx: mid };
      }
    }
    // lo is the first point with x > target.
    if (lo <= 0 || lo >= points.length) {
      fail('INTERPOLATION_OUT_OF_RANGE', 'Interpolation target lies outside the simulation x range.', { x: x });
    }
    var a = points[lo - 1];
    var b = points[lo];
    var t = (x - a.x) / (b.x - a.x);
    if (mode === 'nearest') {
      var da = Math.abs(x - a.x);
      var db = Math.abs(x - b.x);
      var pick = db < da ? b : a; // ties choose lower x
      return { value: pick.y, mode: 'nearest', bracket: [a.x, b.x], bracketY: [a.y, b.y], idx: pick === a ? lo - 1 : lo };
    }
    var v = a.y + t * (b.y - a.y);
    return { value: v, mode: 'linear', bracket: [a.x, b.x], bracketY: [a.y, b.y], idx: lo };
  }

  function histogramOf(values) {
    var n = values.length;
    var min = Math.min.apply(null, values);
    var max = Math.max.apply(null, values);
    var bins = min === max ? 1 : clampInt(Math.ceil(Math.sqrt(n)), 5, 12);
    var edges = [];
    var counts = [];
    if (bins === 1) {
      edges = [signif(min - 0.5, 12), signif(max + 0.5, 12)];
      counts = [n];
    } else {
      for (var i = 0; i <= bins; i += 1) edges.push(min + (max - min) * (i / bins));
      for (var c = 0; c < bins; c += 1) counts.push(0);
      for (var k = 0; k < values.length; k += 1) {
        var idx = Math.min(bins - 1, Math.max(0, Math.floor(((values[k] - min) / (max - min)) * bins)));
        counts[idx] += 1;
      }
    }
    return { edges: edges, counts: counts, binCount: counts.length };
  }

  /**
   * Compare digitized reference points with simulated data on their common
   * interval. The comparison grid is the digitized x positions; simulation
   * values are obtained only by interpolation inside the simulated range.
   *
   * @param {object} input {digitized, simulated, options}
   * @returns {object} deterministic result object (no timestamps)
   */
  function compare(input) {
    if (!input || typeof input !== 'object') fail('BAD_INPUT', 'compare() needs {digitized, simulated}.');
    var options = input.options || {};
    var interpolation = options.interpolation || 'linear';
    if (interpolation !== 'linear' && interpolation !== 'nearest') {
      fail('BAD_OPTION', 'interpolation must be "linear" or "nearest".', { got: interpolation });
    }
    var duplicateX = options.duplicateX || 'error';
    if (duplicateX !== 'error' && duplicateX !== 'mean') {
      fail('BAD_OPTION', 'duplicateX must be "error" or "mean".', { got: duplicateX });
    }
    var minPoints = options.minPoints != null ? options.minPoints : 3;
    if (!Number.isInteger(minPoints) || minPoints < 2) {
      fail('BAD_OPTION', 'minPoints must be an integer >= 2.', { got: minPoints });
    }
    var tolerance = null;
    if (options.tolerance != null && options.tolerance !== '') {
      tolerance = Number(options.tolerance);
      if (!isNum(tolerance) || tolerance <= 0) {
        fail('BAD_OPTION', 'tolerance must be a positive finite number.', { got: options.tolerance });
      }
    }
    var windowReq = null;
    if (options.xMin != null || options.xMax != null) {
      var xMin = options.xMin != null && options.xMin !== '' ? Number(options.xMin) : null;
      var xMax = options.xMax != null && options.xMax !== '' ? Number(options.xMax) : null;
      if ((xMin != null && !isNum(xMin)) || (xMax != null && !isNum(xMax))) {
        fail('BAD_OPTION', 'xMin/xMax must be finite numbers.', { xMin: options.xMin, xMax: options.xMax });
      }
      if (xMin != null && xMax != null && xMin >= xMax) {
        fail('BAD_OPTION', 'xMin must be less than xMax.', { xMin: xMin, xMax: xMax });
      }
      windowReq = { xMin: xMin, xMax: xMax };
    }

    var d = normalizePoints(input.digitized, 'digitized', { duplicateX: duplicateX, minPoints: minPoints });
    var s = normalizePoints(input.simulated, 'simulated', { duplicateX: duplicateX, minPoints: 2 });
    var dR = pointRange(d.points);
    var sR = pointRange(s.points);

    // Common interval = data intersection ∩ requested window.
    var lo = Math.max(dR.min, sR.min);
    var hi = Math.min(dR.max, sR.max);
    var clippedByWindow = false;
    if (windowReq) {
      if (windowReq.xMin != null) { lo = Math.max(lo, windowReq.xMin); clippedByWindow = true; }
      if (windowReq.xMax != null) { hi = Math.min(hi, windowReq.xMax); clippedByWindow = true; }
    }
    if (hi < lo || near(hi, lo)) {
      var code = dR.max < sR.min || sR.max < dR.min ? 'NO_OVERLAP' : 'EMPTY_INTERVAL';
      fail(code, code === 'NO_OVERLAP'
        ? 'Digitized and simulated x ranges do not overlap.'
        : 'The requested interval contains no usable common range.', {
        digitizedRange: [dR.min, dR.max],
        simulatedRange: [sR.min, sR.max],
        requestedWindow: windowReq,
        interval: [lo, hi],
      });
    }

    var refs = d.points.filter(function (p) { return p.x >= lo - EPS && p.x <= hi + EPS; });
    if (refs.length < minPoints) {
      fail('TOO_FEW_POINTS', 'Fewer than ' + minPoints + ' digitized points fall inside the common interval.', {
        used: refs.length,
        minPoints: minPoints,
        interval: [lo, hi],
      });
    }

    var rows = [];
    var residualCounts = { exact: 0, linear: 0, nearest: 0 };
    for (var i = 0; i < refs.length; i += 1) {
      var rp = refs[i];
      var it = interpolateAt(s.points, rp.x, interpolation);
      var res = it.value - rp.y;
      residualCounts[it.mode] += 1;
      rows.push({
        index: i + 1,
        x: rp.x,
        yRef: rp.y,
        ySim: it.value,
        residual: res,
        absResidual: Math.abs(res),
        interpolation: it.mode,
        bracket: it.bracket,
        bracketY: it.bracketY,
        refLine: rp.line,
      });
    }

    var n = rows.length;
    var sum = 0;
    var sumAbs = 0;
    var sse = 0;
    var maxRow = rows[0];
    for (var j = 0; j < rows.length; j += 1) {
      sum += rows[j].residual;
      sumAbs += rows[j].absResidual;
      sse += rows[j].residual * rows[j].residual;
      if (rows[j].absResidual > maxRow.absResidual) maxRow = rows[j];
    }
    var meanRes = sum / n;
    var rmse = Math.sqrt(sse / n);
    var mae = sumAbs / n;
    var sd = 0;
    for (var k = 0; k < rows.length; k += 1) sd += (rows[k].residual - meanRes) * (rows[k].residual - meanRes);
    sd = n > 1 ? Math.sqrt(sd / (n - 1)) : null;

    var absSorted = rows.map(function (r) { return r.absResidual; }).sort(function (a, b) { return a - b; });
    var p95 = quantile(absSorted, 0.95);

    var yValues = rows.map(function (r) { return r.yRef; });
    var yMin = Math.min.apply(null, yValues);
    var yMax = Math.max.apply(null, yValues);
    var yRange = yMax - yMin;
    var nrmse = yRange > 0 ? rmse / yRange : null;

    var refMean = yValues.reduce(function (a, b) { return a + b; }, 0) / n;
    var sst = 0;
    for (var q = 0; q < yValues.length; q += 1) sst += (yValues[q] - refMean) * (yValues[q] - refMean);
    var r2 = sst > 0 ? 1 - sse / sst : null;

    function medianSpacing(points) {
      var gaps = [];
      for (var gi = 1; gi < points.length; gi += 1) gaps.push(points[gi].x - points[gi - 1].x);
      gaps.sort(function (a, b) { return a - b; });
      return quantile(gaps, 0.5);
    }

    var warnings = d.warnings.concat(s.warnings);
    var refSpacing = medianSpacing(d.points);
    var simSpacing = medianSpacing(s.points);
    if (simSpacing > refSpacing * 1.5) {
      warnings.push({
        code: 'COARSE_SIM_GRID',
        message: 'Simulation grid is coarser than the digitized grid; residuals include interpolation error.',
        refSpacing: signif(refSpacing, 6),
        simSpacing: signif(simSpacing, 6),
      });
    }
    if (n < 8) {
      warnings.push({ code: 'SPARSE_DIGITIZED', message: 'Only ' + n + ' digitized points are compared; metrics are coarse.' });
    }
    if (refs.length / d.points.length < 0.5) {
      warnings.push({ code: 'LOW_COVERAGE', message: 'Less than half of the digitized points fall inside the common interval.' });
    }
    if (clippedByWindow) {
      warnings.push({ code: 'WINDOW_CLIPPED', message: 'The requested window was clipped to the data overlap.' });
    }
    if (maxRow.absResidual === 0) {
      warnings.push({ code: 'PERFECT_MATCH', message: 'All compared residuals are exactly zero.' });
    }

    var histSource = rows.map(function (r) { return r.residual; });
    var result = {
      ok: true,
      version: VERSION,
      residualDefinition: 'simulated - digitized',
      interpolation: interpolation,
      interval: {
        xMin: lo,
        xMax: hi,
        width: hi - lo,
        requested: windowReq,
        clippedByWindow: clippedByWindow,
        clippedByData: lo > (windowReq && windowReq.xMin != null ? windowReq.xMin : -Infinity)
          || hi < (windowReq && windowReq.xMax != null ? windowReq.xMax : Infinity),
      },
      metrics: {
        n: n,
        rmse: signif(rmse, 12),
        mae: signif(mae, 12),
        maxAbs: signif(maxRow.absResidual, 12),
        maxAt: {
          x: maxRow.x,
          yRef: maxRow.yRef,
          ySim: maxRow.ySim,
          residual: signif(maxRow.residual, 12),
          refLine: maxRow.refLine,
        },
        bias: signif(meanRes, 12),
        sdResidual: sd == null ? null : signif(sd, 12),
        p95Abs: p95 == null ? null : signif(p95, 12),
        yRange: signif(yRange, 12),
        nrmse: nrmse == null ? null : signif(nrmse, 12),
        r2: r2 == null ? null : signif(r2, 12),
        tolerance: tolerance,
        withinTolerance: tolerance == null ? null : maxRow.absResidual <= tolerance,
      },
      coverage: {
        digitizedTotal: d.points.length,
        digitizedUsed: n,
        usedFraction: signif(n / d.points.length, 12),
        simulatedTotal: s.points.length,
        digitizedRange: [dR.min, dR.max],
        simulatedRange: [sR.min, sR.max],
      },
      interpolationUsed: residualCounts,
      histogram: histogramOf(histSource),
      rows: rows,
      warnings: warnings,
    };
    return result;
  }

  /* ------------------------------------------------------------------ */
  /* Export helpers                                                      */
  /* ------------------------------------------------------------------ */

  function toResidualCsv(result) {
    if (!result || !result.ok) fail('BAD_INPUT', 'toResidualCsv() needs a successful result.');
    var lines = [
      '# figure-repro residual table',
      '# residual = simulated - digitized',
      '# interpolation: ' + result.interpolation,
      'index,x,y_digitized,y_simulated,residual,abs_residual,interpolation,digitized_source_line',
    ];
    for (var i = 0; i < result.rows.length; i += 1) {
      var r = result.rows[i];
      lines.push([
        r.index,
        signif(r.x, 12),
        signif(r.yRef, 12),
        signif(r.ySim, 12),
        signif(r.residual, 12),
        signif(r.absResidual, 12),
        r.interpolation,
        r.refLine,
      ].join(','));
    }
    return lines.join('\n') + '\n';
  }

  function buildReportMarkdown(record) {
    var res = record && record.result;
    if (!res || !res.ok) fail('BAD_INPUT', 'buildReportMarkdown() needs record.result.');
    var fig = record.figure || {};
    var lines = [];
    lines.push('# 图证复现对照：' + (fig.number || '未编号') + (fig.panel ? ' ' + fig.panel : ''));
    lines.push('');
    lines.push('> 本报告由 FigureRepro 生成。残差定义为 **仿真 − 数字化**。');
    lines.push('');
    if (record.demo) lines.push('> **演示样例：合成数据，不代表任何真实论文结论。**');
    lines.push('');
    lines.push('## 溯源');
    lines.push('');
    lines.push('| 字段 | 值 |');
    lines.push('| --- | --- |');
    var meta = [
      ['图号', fig.number || '—'],
      ['图题', fig.title || '—'],
      ['原图文件', fig.sourceFile || '—'],
      ['原图备注', fig.sourceNote || '—'],
      ['x 单位', fig.unitX || '—'],
      ['y 单位', fig.unitY || '—'],
      ['实验参数/说明', fig.parameters || '—'],
      ['对照解释', fig.interpretation || '—'],
      ['创建时间', record.createdAt || '—'],
      ['工具版本', 'FigureRepro ' + VERSION],
      ['插值', res.interpolation + '（不外推）'],
      ['共同区间', '[' + fmt(res.interval.xMin) + ', ' + fmt(res.interval.xMax) + ']'],
    ];
    if (record.hashes) {
      meta.push(['数字化文件 SHA-256', record.hashes.digitized || '—']);
      meta.push(['仿真文件 SHA-256', record.hashes.simulated || '—']);
    }
    for (var i = 0; i < meta.length; i += 1) {
      lines.push('| ' + meta[i][0] + ' | ' + String(meta[i][1]).replace(/\|/g, '\\|') + ' |');
    }
    lines.push('');
    lines.push('## 误差指标');
    lines.push('');
    lines.push('| 指标 | 值 |');
    lines.push('| --- | --- |');
    var m = res.metrics;
    lines.push('| 对照点数 N | ' + m.n + ' |');
    lines.push('| RMSE | ' + fmt(m.rmse) + ' |');
    lines.push('| MAE | ' + fmt(m.mae) + ' |');
    lines.push('| 最大绝对偏差 | ' + fmt(m.maxAbs) + ' @ x=' + fmt(m.maxAt.x) + ' |');
    lines.push('| 偏差均值 (bias) | ' + fmt(m.bias) + ' |');
    lines.push('| 残差标准差 | ' + fmt(m.sdResidual) + ' |');
    lines.push('| P95 绝对偏差 | ' + fmt(m.p95Abs) + ' |');
    lines.push('| 归一化 RMSE | ' + (m.nrmse == null ? '—' : fmt(m.nrmse)) + ' |');
    lines.push('| R² | ' + (m.r2 == null ? '—' : fmt(m.r2)) + ' |');
    if (m.tolerance != null) {
      lines.push('| 容差判定 | ' + (m.withinTolerance ? '通过' : '未通过') + '（|Δ| ≤ ' + fmt(m.tolerance) + '） |');
    }
    lines.push('');
    if (res.warnings && res.warnings.length) {
      lines.push('## 警告');
      lines.push('');
      for (var w = 0; w < res.warnings.length; w += 1) lines.push('- `' + res.warnings[w].code + '` ' + res.warnings[w].message);
      lines.push('');
    }
    lines.push('## 最大偏差行');
    lines.push('');
    lines.push('| # | x | 数字化 | 仿真 | 残差 | 插值 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    var top = res.rows.slice().sort(function (a, b) { return b.absResidual - a.absResidual; }).slice(0, 10);
    for (var t = 0; t < top.length; t += 1) {
      var r = top[t];
      lines.push('| ' + r.index + ' | ' + fmt(r.x) + ' | ' + fmt(r.yRef) + ' | ' + fmt(r.ySim) + ' | ' + fmt(r.residual) + ' | ' + r.interpolation + ' |');
    }
    lines.push('');
    lines.push('完整逐点残差见同名 `*.residuals.csv`，机器可读记录见 `*.json`。');
    return lines.join('\n') + '\n';
  }

  return {
    VERSION: VERSION,
    FigureReproError: FigureReproError,
    parseCsv: parseCsv,
    checkCsvUnits: checkCsvUnits,
    normalizePoints: normalizePoints,
    compare: compare,
    toResidualCsv: toResidualCsv,
    buildReportMarkdown: buildReportMarkdown,
    formatNumber: fmt,
    signif: signif,
    quantile: quantile,
    _internals: { splitCsvLine: splitCsvLine, detectDelimiter: detectDelimiter, headerNameUnit: headerNameUnit },
  };
});
