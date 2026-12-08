import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../plugin/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SAMPLES = path.join(ROOT, 'samples');
const OUT = path.join(ROOT, '.test-out', 'plugin');

function mockContext() {
  let definition;
  let skill;
  const ctx = {
    tools: {
      register(def) {
        definition = def;
        return () => {};
      },
    },
    skills: {
      register(def) {
        skill = def;
        return () => {};
      },
    },
  };
  apply(ctx);
  assert.ok(definition, 'apply() registered a tool');
  assert.equal(skill.name, 'figure-repro');
  assert.equal(skill.source, 'runtime');
  assert.match(skill.content, /figure_repro_compare/);
  return definition;
}

test('plugin registers the official raw tool definition', () => {
  const def = mockContext();
  assert.equal(def.name, 'figure_repro_compare');
  assert.equal(def.parameters.type, 'object');
  assert.deepEqual(def.parameters.required, ['digitized_path', 'simulated_path']);
  assert.equal(typeof def.execute, 'function');
  assert.equal(typeof def.output.render, 'function');
  assert.equal(def.output.schema.type, 'object');
});

test('plugin core: writes record, residuals and report; hashes are sha256', async () => {
  const def = mockContext();
  const value = await def.execute({
    digitized_path: path.join(SAMPLES, 'demo-A-digitized.csv'),
    simulated_path: path.join(SAMPLES, 'demo-A-simulation.csv'),
    figure_no: '图 2(b)',
    figure_title: '插件验收（合成演示）',
    source_file: 'demo-A-source-plot.svg',
    unit_x: 'a.u.',
    unit_y: 'a.u.',
    parameters: 'demo only',
    interpretation: '插件路径验收',
    tolerance: 0.06,
    out_dir: OUT,
    demo: true,
  }, { signal: new AbortController().signal });

  assert.equal(value.ok, true);
  assert.equal(value.metrics.n, 21);
  assert.ok(Math.abs(value.metrics.maxAbs - 0.054) < 1e-12);
  assert.equal(value.metrics.withinTolerance, true);
  assert.equal(value.interpolation, 'linear');
  assert.match(value.hashes.digitized, /^sha256:[0-9a-f]{64}$/);
  assert.match(value.hashes.simulated, /^sha256:[0-9a-f]{64}$/);
  const norm = (t) => t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

  const hashFile = async (p) => 'sha256:' + createHash('sha256').update(Buffer.from(norm(await readFile(p, 'utf8')), 'utf8')).digest('hex');
  assert.equal(value.hashes.digitized, await hashFile(path.join(SAMPLES, 'demo-A-digitized.csv')));
  assert.equal(value.hashes.simulated, await hashFile(path.join(SAMPLES, 'demo-A-simulation.csv')));
  for (const key of ['record', 'residuals', 'report']) {
    const info = await stat(value.artifacts[key]);
    assert.ok(info.isFile() && info.size > 0, key + ' exists');
  }

  const record = JSON.parse(await readFile(value.artifacts.record, 'utf8'));
  assert.equal(record.schema, 'figure-repro/record@1');
  assert.equal(record.demo, true);
  assert.equal(record.figure.number, '图 2(b)');
  assert.equal(record.figure.interpretation, '插件路径验收');
  assert.equal(record.result.metrics.n, 21);
  assert.equal(record.hashes.digitized, value.hashes.digitized);

  const csv = await readFile(value.artifacts.residuals, 'utf8');
  assert.match(csv, /index,x,y_digitized,y_simulated,residual,abs_residual,interpolation,digitized_source_line/);
  const md = await readFile(value.artifacts.report, 'utf8');
  assert.match(md, /演示样例/);
  assert.match(md, /插件路径验收/);
  assert.match(md, /最大绝对偏差/);

  const rendered = def.output.render({}, value);
  assert.equal(rendered[0].type, 'text');
  assert.match(rendered[0].text, /图 2\(b\) 对照完成/);
  assert.match(rendered[0].text, /N=21/);
  assert.match(rendered[0].text, /记录：/);
});

test('plugin core: no-overlap returns a structured domain failure, no artifacts', async () => {
  const def = mockContext();
  const value = await def.execute({
    digitized_path: path.join(SAMPLES, 'edge-no-overlap-digitized.csv'),
    simulated_path: path.join(SAMPLES, 'edge-no-overlap-simulation.csv'),
    figure_no: '边界用例',
    out_dir: OUT,
  }, { signal: new AbortController().signal });
  assert.equal(value.ok, false);
  assert.equal(value.code, 'NO_OVERLAP');
  assert.deepEqual(value.details.digitizedRange, [1.5, 2]);
  assert.deepEqual(value.details.simulatedRange, [0, 1]);
  const rendered = def.output.render({}, value);
  assert.match(rendered[0].text, /两套数据的 x 区间不相交/);
  assert.match(rendered[0].text, /1.5 – 2/);
});

test('plugin core: read failure is reported, not thrown', async () => {
  const def = mockContext();
  const value = await def.execute({
    digitized_path: path.join(SAMPLES, 'does-not-exist.csv'),
    simulated_path: path.join(SAMPLES, 'demo-A-simulation.csv'),
  }, { signal: new AbortController().signal });
  assert.equal(value.ok, false);
  assert.equal(value.code, 'READ_FAILED');
  assert.match(value.message, /无法读取 CSV/);
});

test('plugin core: incompatible unit labels stop comparison before writing artifacts', async () => {
  const def = mockContext();
  const value = await def.execute({
    digitized_path: path.join(SAMPLES, 'demo-A-digitized.csv'),
    simulated_path: path.join(SAMPLES, 'demo-A-simulation.csv'),
    unit_y: '%',
    out_dir: OUT,
  }, { signal: new AbortController().signal });
  assert.equal(value.ok, false);
  assert.equal(value.code, 'UNIT_MISMATCH');
  assert.equal(value.details.axis, 'y');
  assert.equal(value.artifacts, undefined);
  assert.match(def.output.render({}, value)[0].text, /坐标单位不一致/);
});

test.after(async () => {
  const resolved = path.resolve(OUT);
  assert.ok(resolved.includes(path.join(ROOT, '.test-out')), 'test output stays inside the repo');
  await rm(resolved, { recursive: true, force: true });
});
