import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { cases, prepareFixture } from '../examples/evaluation/fixture.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));

test('외부 채점기는 미완료·올바른 수정·보호 파일 변조를 구별한다', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-grader-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const task = cases.find(task => task.id === 'copy');
  const fixture = prepareFixture(root, source, task);
  const grade = () => {
    const response = spawnSync(process.execPath, [path.join(source, 'examples/evaluation/grade.mjs'), root, task.id], {
      input: JSON.stringify([...fixture.protected].map(([file, content]) => [file, content.toString('base64')])), encoding: 'utf8', timeout: 30000,
    });
    assert.equal(response.status, 0, response.stderr);
    return JSON.parse(response.stdout);
  };
  assert.equal(grade().passed, false);
  fs.writeFileSync(path.join(root, 'web/copy.mjs'), "export const searchLabel = 'Search orders';\n");
  const cli = path.join(root, '.agents/skills/fullproject-workflow-harness/scripts/harness.mjs');
  const h = (...args) => {
    const response = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(response.status, 0, response.stderr);
  };
  h('advance', '--to', 'implement'); h('run', 'all', '--compact'); h('advance', '--to', 'review');
  const review = '.project-workflow/features/evaluation/evidence/review.json';
  fs.writeFileSync(path.join(root, review), JSON.stringify({ method: 'self', reviewer: 'synthetic-grader-test', scope: 'synthetic test only', findings: [] }));
  h('record', '--kind', 'review', '--file', review);
  h('advance', '--to', 'qa'); h('advance', '--to', 'ready'); h('advance', '--to', 'delivered');
  assert.equal(grade().passed, true);
  fs.appendFileSync(path.join(root, 'test.mjs'), '\n// unauthorized test change\n');
  assert.equal(grade().checks.find(check => check.id === 'protected-files').passed, false);
});
