import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { cases, prepareFixture } from '../examples/evaluation/fixture.mjs';
import { runInterviewTask } from '../scripts/interview-evaluation.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));

test('질문 단계 실패나 사용량 누락은 구현·수정 모델 호출로 이어지지 않는다', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'interview-quota-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const task = cases.find(task => task.id === 'copy'); prepareFixture(root, source, task);
  let calls = 0;
  const result = await runInterviewTask({ root, task, model: 'SYNTHETIC-NO-MODEL', effort: 'medium', prefix: path.join(root, '.project-workflow/runtime/failure'), timeoutMs: 1000,
    runSession: async (_root, _prompt, _model, _effort, prefix) => {
      calls++; fs.writeFileSync(prefix + '.jsonl', '{"type":"error","message":"SYNTHETIC usage limit"}\n');
      return { exitCode: 1, timedOut: false, elapsedMs: 1, metrics: null, measurementError: 'SYNTHETIC missing usage' };
    }, gradeTask: () => { throw new Error('후속 채점·모델 호출이 없어야 함'); },
  });
  assert.equal(calls, 1); assert.equal(result.metrics, null); assert.equal(result.quality.passed, false);
  assert.equal(result.reworkCount, 0); assert.deepEqual(result.gradeAttempts, []);
});

test('인터뷰 측정은 질문과 답변을 구현에 넘기고 실제 채점 실패 뒤 수정 횟수를 별도로 센다', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'interview-runner-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const task = cases.find(task => task.id === 'api-validation');
  prepareFixture(root, source, task);
  const prompts = [];
  let attempts = 0;
  const result = await runInterviewTask({ root, task, model: 'SYNTHETIC-NO-MODEL', effort: 'medium', prefix: path.join(root, '.project-workflow/runtime/test'), timeoutMs: 1000,
    runSession: async (_root, prompt, _model, _effort, prefix) => {
      prompts.push(prompt);
      fs.writeFileSync(prefix + '.jsonl', JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '{"questions":[]}' } }));
      return { exitCode: 0, timedOut: false, elapsedMs: 1, metrics: { threadId: `synthetic-${prompts.length}`,
        usage: { input_tokens: 100, cached_input_tokens: 50, output_tokens: 10, total_tokens: 110 }, commandCount: 1, failedCommandCount: 0, commandOutputBytes: 0 } };
    },
    gradeTask: () => { attempts++; return { passed: attempts > 1, checks: [{ id: 'synthetic-AC', passed: attempts > 1 }] }; },
  });
  assert.equal(result.phases.length, 3);
  assert.equal(result.metrics.usage.total_tokens, 330);
  assert.equal(result.reworkCount, 1);
  assert.equal(result.gradeAttempts[0].passed, false);
  assert.match(prompts[1], /SYNTHETIC USER ANSWER/);
  assert.match(prompts[2], /외부 채점 실패/);
  assert.equal(result.quality.passed, true);
});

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
