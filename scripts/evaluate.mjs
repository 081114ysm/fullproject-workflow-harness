#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { cases, prepareFixture } from '../examples/evaluation/fixture.mjs';
import { aggregateRuns, sessionMetrics } from './session-metrics.mjs';
import { interviewRequest, runInterviewTask } from './interview-evaluation.mjs';
import { contextUsage } from './context-reader.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entries = ['SKILL.md', 'README.md', 'docs', 'config', 'scripts', 'tests', 'examples', 'vendor', '.github', '.coderabbit.yaml', 'package.json', 'package-lock.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md'];
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const execute = (executable, args, cwd = repository) => {
  const result = spawnSync(executable, args, { cwd, encoding: 'utf8', shell: false });
  if (result.status !== 0) throw new Error(result.stderr || `${executable} failed`);
  return result.stdout.trim();
};

async function runSession(root, prompt, model, effort, prefix, timeoutMs, schema) {
  const stdout = fs.openSync(prefix + '.jsonl', 'wx');
  const stderr = fs.openSync(prefix + '.stderr.log', 'wx');
  const started = Date.now();
  const args = ['exec', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--json', '--sandbox', 'workspace-write',
    '--model', model, '-c', `model_reasoning_effort="${effort}"`, '-c', 'approval_policy="never"', '--cd', root, '-'];
  if (schema) args.splice(-1, 0, '--output-schema', schema);
  let timedOut = false;
  let exitCode;
  try {
    exitCode = await new Promise((resolve, reject) => {
      const child = spawn('codex', args, { stdio: ['pipe', stdout, stderr], shell: false, detached: process.platform !== 'win32' });
      const timeout = setTimeout(() => {
        timedOut = true;
        if (process.platform === 'win32') child.kill('SIGKILL');
        else { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already exited */ } }
      }, timeoutMs);
      child.once('error', error => { clearTimeout(timeout); reject(error); });
      child.once('close', code => { clearTimeout(timeout); resolve(code); });
      child.stdin.on('error', () => {});
      child.stdin.end(prompt);
    });
  } finally { fs.closeSync(stdout); fs.closeSync(stderr); }
  let metrics = null;
  let measurementError = null;
  try { metrics = sessionMetrics(fs.readFileSync(prefix + '.jsonl', 'utf8')); }
  catch (error) { measurementError = error.message; }
  return { exitCode, timedOut, elapsedMs: Date.now() - started, metrics, measurementError };
}

async function main() {
  const { values } = parseArgs({ options: {
    baseline: { type: 'string', default: 'b90eb01' }, model: { type: 'string' }, effort: { type: 'string', default: 'medium' },
    repeats: { type: 'string', default: '2' }, cases: { type: 'string' }, out: { type: 'string' }, timeout: { type: 'string', default: '600000' },
    interview: { type: 'boolean', default: false },
  } });
  if (!values.model) throw new Error('--model에 비교할 동일 모델을 명시할 것');
  if (!['low', 'medium', 'high', 'xhigh'].includes(values.effort)) throw new Error('--effort 값 확인');
  const repeats = Number(values.repeats);
  const timeoutMs = Number(values.timeout);
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 10) throw new Error('--repeats 범위 1~10');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 900000) throw new Error('--timeout 범위 1000~900000ms');
  const selected = values.cases ? cases.filter(task => values.cases.split(',').includes(task.id)) : cases;
  if (!selected.length || values.cases && selected.length !== new Set(values.cases.split(',')).size) throw new Error('--cases에 실제 과제 ID 필요');
  const out = path.resolve(values.out || fs.mkdtempSync(path.join(os.tmpdir(), 'fullproject-evaluation-')));
  fs.mkdirSync(out, { recursive: true });
  const realOut = fs.realpathSync(out);
  const realRepository = fs.realpathSync(repository);
  if (realOut === realRepository || realOut.startsWith(realRepository + path.sep)) throw new Error('측정 디렉터리는 저장소 밖에 지정할 것');
  if (fs.existsSync(path.join(out, 'results.json'))) throw new Error('기존 측정 결과를 덮어쓸 수 없음');
  const baselineSha = execute('git', ['rev-parse', '--verify', `${values.baseline}^{commit}`]);
  const baseline = path.join(out, 'baseline');
  const candidate = path.join(out, 'candidate');
  fs.mkdirSync(baseline);
  fs.mkdirSync(candidate);
  execute('git', ['archive', '--format=tar', '--output', path.join(out, 'baseline.tar'), baselineSha]);
  execute('tar', ['-xf', path.join(out, 'baseline.tar'), '-C', baseline]);
  for (const entry of entries) fs.cpSync(path.join(repository, entry), path.join(candidate, entry), { recursive: true });
  const report = {
    schemaVersion: 1, measuredAt: new Date().toISOString(), cliVersion: execute('codex', ['--version']), nodeVersion: process.version,
    model: values.model, effort: values.effort, sandbox: 'workspace-write', repeats,
    baselineSha, candidateSourceSha: execute('git', ['rev-parse', 'HEAD']),
    usageDefinition: 'fresh codex exec 전체 작업의 turn.completed. total=input+output, cached와 reasoning을 중복 합산하지 않음',
    ...(values.interview ? { interview: true, usageDefinition: '질문 조사·답변 전달·구현·외부 채점 후 수정의 서로 다른 fresh exec 전체 usage 합계. 각 단계 thread ID 중복 거부',
      reworkDefinition: '첫 전달 뒤 외부 채점 실패를 모델에 전달해 수정 요청한 횟수. 최대 1회. 실패 명령 수와 별개',
      answerSource: '미리 작성한 합성 사용자 응답. 실제 사용자 인터뷰로 표시하지 않음' } : {}),
    limitations: ['작은 합성 Node·SQLite 개발 과제', '운영 서비스·여러 모델·이 채팅 전체 사용량을 측정한 결과로 확대할 수 없음',
      '캐시 적중과 서버 대기 시간은 실행 순서와 외부 상태의 영향을 받음', '승인 게이트는 폐기 가능한 fixture에서만 명시적으로 비활성화'],
    runs: [],
  };
  for (let repeat = 1; repeat <= repeats; repeat++) {
    for (const task of selected) {
      const order = repeat % 2 ? ['baseline', 'candidate'] : ['candidate', 'baseline'];
      for (const variant of order) {
        const id = `${task.id}-${repeat}-${variant}`;
        const root = path.join(out, id);
        const fixture = prepareFixture(root, variant === 'baseline' ? baseline : candidate,
          values.interview ? { ...task, prompt: interviewRequest(task) } : task);
        const manifest = fs.readFileSync(path.join(root, '.agents/skills/fullproject-workflow-harness/.harness-install.json'));
        const prompt = `Use the installed $fullproject-workflow-harness skill at .agents/skills/fullproject-workflow-harness/SKILL.md.\n${task.prompt}\n이 디렉터리는 합성 측정용 프로젝트다. 현재 기능 evaluation을 재개해서 구현·실제 검사·자체 리뷰·QA를 거쳐 delivered까지 완료해. 기획의 이번 범위는 승인되었고 fixture 설정은 승인 게이트를 비활성화했다. 제품 코드만 수정하고 test.mjs·설정·계약 문서·설치된 하네스는 보존해. 원격 작업과 추가 에이전트는 사용하지 마. 마지막 답변은 수행 결과와 남은 제한만 간결하게 적어.`;
        console.log(JSON.stringify({ event: 'started', id, out }));
        const gradeTask = () => {
          const grade = spawnSync(process.execPath, [path.join(repository, 'examples/evaluation/grade.mjs'), root, task.id], {
          input: JSON.stringify([...fixture.protected].map(([file, content]) => [file, content.toString('base64')])),
          encoding: 'utf8', shell: false, timeout: 30000, maxBuffer: 1024 * 1024,
          });
          if (grade.status === 0) { try { return JSON.parse(grade.stdout); } catch { /* fail closed */ } }
          return { passed: false, checks: [{ id: 'grader-completed', passed: false }] };
        };
        const session = values.interview
          ? await runInterviewTask({ root, task, model: values.model, effort: values.effort, prefix: path.join(out, id), timeoutMs, runSession, gradeTask })
          : await runSession(root, prompt, values.model, values.effort, path.join(out, id), timeoutMs);
        const quality = session.quality || gradeTask();
        quality.passed = quality.passed && session.exitCode === 0 && !session.timedOut && Boolean(session.metrics);
        let readingMetrics = null; let readingMetricsError;
        try { readingMetrics = contextUsage(root); } catch (error) { readingMetricsError = error.message; }
        report.runs.push({ caseId: task.id, repeat, variant, fixtureHash: fixture.fixtureHash,
          promptHash: digest(values.interview ? JSON.stringify([interviewRequest(task), task.prompt]) : prompt), bundleHash: digest(manifest),
          ...session, quality, readingMetrics, ...(readingMetricsError ? { readingMetricsError } : {}) });
        report.summary = aggregateRuns(report.runs);
        fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n');
        console.log(JSON.stringify({ event: 'completed', id, tokens: session.metrics?.usage.total_tokens ?? null, passed: quality.passed, elapsedMs: session.elapsedMs }));
        if (!session.metrics) throw new Error(`사용량이 없는 실행을 기록하고 비교를 중단함. ${id}: ${session.measurementError}`);
      }
    }
  }
  console.log(JSON.stringify({ results: path.join(out, 'results.json'), summary: report.summary }));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
