'use strict';
/* Verification for the FigureRepro core. Run: node --test tests/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const E = require('../core/engine.js');

const ROOT = path.resolve(__dirname, '..');
const S = path.join(ROOT, 'samples');
const read = (name) => fs.readFileSync(path.join(S, name), 'utf8');
const expected = JSON.parse(read('expected.json'));

function dataset(key) {
  const spec = expected.datasets[key];
  const d = E.parseCsv(read(spec.digitized), 'digitized');
  const s = E.parseCsv(read(spec.simulated), 'simulated');
  const result = E.compare({ digitized: d.points, simulated: s.points, options: { interpolation: 'linear' } });
  return { spec, d, s, result };
}

function close(actual, want, what, tol = 1e-9) {
  assert.ok(Math.abs(actual - want) <= tol, `${what}: ${actual} != ${want}`);
}

test('parser: header units, comments and row count (dataset A)', () => {
  const { d, s } = dataset('A');
  assert.equal(d.unitX, 'a.u.');
  assert.equal(d.unitY, 'a.u.');
  assert.equal(d.hasHeader, true);
  assert.equal(d.points.length, 21);
  assert.equal(s.points.length, 51);
  assert.equal(d.delimiter, ',');
  assert.deepEqual(d.warnings, []);
});

test('dataset A: metrics match the independent Python expectation', () => {
  const { spec, result } = dataset('A');
  const m = spec.metrics;
  close(result.metrics.n, m.n, 'n');
  close(result.metrics.rmse, m.rmse, 'rmse');
  close(result.metrics.mae, m.mae, 'mae');
  close(result.metrics.maxAbs, m.maxAbs, 'maxAbs');
  close(result.metrics.bias, m.bias, 'bias');
  close(result.metrics.p95Abs, m.p95Abs, 'p95Abs');
  close(result.metrics.nrmse, m.nrmse, 'nrmse');
  close(result.metrics.r2, m.r2, 'r2');
  close(result.metrics.maxAt.x, m.maxAtX, 'maxAt.x');
  close(result.metrics.maxAt.residual, m.maxResidual, 'maxAt.residual');
  close(result.interval.xMin, m.interval[0], 'interval.min');
  close(result.interval.xMax, m.interval[1], 'interval.max');
  assert.equal(result.residualDefinition, 'simulated - digitized');
});

test('dataset B: coarse simulation grid interpolates and matches Python', () => {
  const { spec, result } = dataset('B');
  const m = spec.metrics;
  assert.equal(result.metrics.n, 31);
  close(result.metrics.rmse, m.rmse, 'rmse');
  close(result.metrics.maxAbs, m.maxAbs, 'maxAbs');
  close(result.metrics.bias, m.bias, 'bias');
  close(result.metrics.nrmse, m.nrmse, 'nrmse');
  assert.ok(result.interpolationUsed.linear > 0, 'linear interpolation was exercised');
  assert.ok(result.warnings.some((w) => w.code === 'COARSE_SIM_GRID'), 'coarse-grid warning is emitted');
  assert.equal(result.metrics.withinTolerance, null);
});

test('residual convention and max-deviation row are explicit', () => {
  const { result } = dataset('A');
  const maxRow = result.rows.reduce((a, b) => (b.absResidual > a.absResidual ? b : a));
  assert.equal(maxRow.x, 0.6);
  assert.ok(Math.abs(maxRow.residual + 0.054) < 1e-12, 'simulated is below the misread digitized point');
  assert.equal(result.metrics.maxAt.refLine, maxRow.refLine);
  assert.ok(result.histogram.counts.reduce((a, b) => a + b, 0) === result.metrics.n);
});

test('no overlap: explicit NO_OVERLAP with both ranges, no silent extrapolation', () => {
  const d = E.parseCsv(read('edge-no-overlap-digitized.csv'), 'digitized');
  const s = E.parseCsv(read('edge-no-overlap-simulation.csv'), 'simulated');
  assert.throws(
    () => E.compare({ digitized: d.points, simulated: s.points }),
    (err) => {
      assert.equal(err.name, 'FigureReproError');
      assert.equal(err.code, 'NO_OVERLAP');
      assert.deepEqual(err.details.digitizedRange, [1.5, 2]);
      assert.deepEqual(err.details.simulatedRange, [0, 1]);
      return true;
    },
  );
});

test('bad input: duplicate x is rejected with line trace', () => {
  assert.throws(
    () => E.parseCsv(read('edge-bad-duplicate-x.csv'), 'digitized'),
    (err) => {
      assert.equal(err.code, 'DUPLICATE_X');
      assert.equal(err.details.duplicates[0].x, 0.5);
      assert.equal(err.details.duplicates[0].lines.length, 2);
      return true;
    },
  );
  // The same guard exists at the compare() boundary for programmatic callers.
  assert.throws(
    () => E.compare({
      digitized: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 2 }],
      simulated: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }],
    }),
    (err) => err.code === 'DUPLICATE_X',
  );
});

test('bad input: non-numeric cell reports the source line', () => {
  assert.throws(
    () => E.parseCsv(read('edge-bad-nan.csv'), 'simulated'),
    (err) => {
      assert.equal(err.code, 'BAD_NUMBER');
      assert.equal(err.details.rows[0].line, 7);
      return true;
    },
  );
});

test('bad input: fewer than three points', () => {
  assert.throws(
    () => E.parseCsv(read('edge-too-few-points.csv'), 'digitized'),
    (err) => err.code === 'TOO_FEW_POINTS',
  );
});

test('interpolation: linear vs nearest on a known bracket', () => {
  const ref = [{ x: 0.6, y: 0 }, { x: 1.0, y: 0 }, { x: 1.4, y: 0 }];
  const sim = [{ x: 0, y: 0 }, { x: 1, y: 10 }, { x: 2, y: 20 }];
  const lin = E.compare({ digitized: ref, simulated: sim });
  assert.equal(lin.rows[0].ySim, 6);
  assert.equal(lin.rows[0].interpolation, 'linear');
  assert.deepEqual(lin.rows[0].bracket, [0, 1]);
  const near = E.compare({ digitized: ref, simulated: sim, options: { interpolation: 'nearest' } });
  assert.equal(near.rows[0].ySim, 10, 'nearest grid point is x=1');
  assert.equal(near.rows[0].interpolation, 'nearest');
  const tie = E.compare({ digitized: [{ x: 0.5, y: 0 }, { x: 1, y: 0 }, { x: 1.5, y: 0 }], simulated: sim, options: { interpolation: 'nearest' } });
  assert.equal(tie.rows[0].ySim, 0, 'a tie chooses the lower x');
});

test('window clips to data and warns', () => {
  const { result } = dataset('A');
  const clipped = E.compare({
    digitized: result.rows.map((r) => ({ x: r.x, y: r.yRef })),
    simulated: E.parseCsv(read('demo-A-simulation.csv'), 'simulated').points,
    options: { xMin: 0.3, xMax: 2 },
  });
  assert.equal(clipped.interval.xMin, 0.3);
  assert.equal(clipped.interval.xMax, 1);
  assert.ok(clipped.warnings.some((w) => w.code === 'WINDOW_CLIPPED'));
  assert.ok(clipped.coverage.usedFraction < 1);
});

test('unsorted input is sorted with a warning, not silently reordered', () => {
  const points = [
    { x: 0.3, y: 0.3 },
    { x: 0.1, y: 0.1 },
    { x: 0.2, y: 0.2 },
    { x: 0.4, y: 0.4 },
  ];
  const res = E.compare({ digitized: points, simulated: points });
  assert.ok(res.warnings.some((w) => w.code === 'UNSORTED_INPUT'));
  assert.deepEqual(res.rows.map((r) => r.x), [0.1, 0.2, 0.3, 0.4]);
  assert.equal(res.metrics.rmse, 0);
});

test('duplicateX mean is opt-in and recorded', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 0, y: 2 },
    { x: 1, y: 1 },
    { x: 2, y: 2 },
  ];
  const res = E.compare({ digitized: points, simulated: points, options: { duplicateX: 'mean' } });
  assert.ok(res.warnings.some((w) => w.code === 'DUPLICATE_X_MERGED'));
  assert.equal(res.rows[0].yRef, 1);
});

test('CSV export has the documented residual convention', () => {
  const { result } = dataset('A');
  const csv = E.toResidualCsv(result);
  const lines = csv.trim().split(/\r?\n/);
  assert.match(lines[0], /residual table/);
  assert.match(lines[3], /index,x,y_digitized,y_simulated,residual,abs_residual,interpolation,digitized_source_line/);
  assert.equal(lines.length, 4 + result.rows.length);
  const cells = lines[4].split(',');
  close(Number(cells[4]), Number(cells[3]) - Number(cells[2]), 'csv residual');
});

test('Markdown report contains traceability fields and demo disclaimer', () => {
  const { result } = dataset('A');
  const md = E.buildReportMarkdown({
    demo: true,
    createdAt: '2026-12-03T00:00:00.000Z',
    result,
    figure: {
      number: '图 2(b)',
      title: '演示吸收峰',
      sourceFile: 'demo.svg',
      unitX: 'a.u.',
      unitY: 'a.u.',
      parameters: 'Δt = 0.5',
      interpretation: '峰位右移的演示解释',
    },
    hashes: { digitized: 'abc', simulated: 'def' },
  });
  assert.match(md, /演示样例/);
  assert.match(md, /图 2\(b\)/);
  assert.match(md, /峰位右移的演示解释/);
  assert.match(md, /SHA-256/);
  assert.match(md, /仿真 − 数字化/);
  assert.match(md, /最大绝对偏差/);
});
