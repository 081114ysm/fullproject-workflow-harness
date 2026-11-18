import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { contextReader } from '../scripts/context-reader.mjs';
import { fingerprint, validateConfig } from '../scripts/lib.mjs';
import { codeSymbols, symbolSelection } from '../scripts/code-symbols.mjs';
import { readingPolicy } from '../scripts/reading-policy.mjs';

const bundle = fileURLToPath(new URL('../', import.meta.url));
function fixture(t, reading = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'context-reader-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false });
    assert.equal(result.status, 0, result.stderr); return result.stdout.trim();
  };
  git('init', '-b', 'main'); git('config', 'user.name', 'Synthetic'); git('config', 'user.email', 'synthetic@example.invalid'); git('config', 'commit.gpgsign', 'false');
  const write = (file, value) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)); };
  write('.gitignore', '.env\nnode_modules/\n'); write('app.js', 'export const value = 1;\n');
  write('project-harness.config.json', { context: { reading } });
  git('add', '.'); git('commit', '-m', 'test: fixture'); git('switch', '-c', 'codex/fixture');
  const run = (action, extra = {}) => contextReader(root, bundle, action, { task: 'fixture', session: 'current', ...extra });
  const read = packet => { write('.project-workflow/runtime/packet.json', packet); return run('read', { from: '.project-workflow/runtime/packet.json' }); };
  run('open');
  return { root, write, git, run, read };
}

test('여러 작은 관련 파일과 호출부 검색을 한 응답으로 묶고 정확한 출력 바이트를 기록한다', t => {
  const f = fixture(t);
  f.write('src/a.ts', 'export const answer = 42;\n'); f.write('tests/a.ts', 'import { answer } from "../src/a";\n');
  const before = fingerprint(f.root);
  const result = f.read({ reads: [{ file: 'src/a.ts' }, { file: 'tests/a.ts' }], searches: [{ query: 'answer', paths: ['src/', 'tests/'] }] });
  assert.equal(result.files.length, 2); assert.equal(result.files[0].selectors[0], 'small-file');
  assert.match(result.files[0].emitted[0].text, /answer = 42/); assert.equal(result.searches[0].matches.length, 2);
  assert.equal(result.usage.responseBytes, Buffer.byteLength(JSON.stringify(result)) + 1);
  assert.equal(fingerprint(f.root), before);
  const again = f.read({ reads: [{ file: 'src/a.ts' }, { file: 'tests/a.ts' }], searches: [{ query: 'answer', paths: ['src/', 'tests/'] }] });
  assert(again.files.every(file => file.reused && file.emitted.length === 0));
  assert.equal(again.searches[0].reused, true); assert.deepEqual(again.searches[0].matches, []);
  assert(f.run('status').stats.reusedBytes > 0);
  assert(!f.git('ls-files', '--others', '--exclude-standard').includes('runtime/context'));
});

test('JS·TSX AST는 문자열·정규식·주석의 중괄호에 속지 않고 타입·상수·import를 함께 선택한다', t => {
  const f = fixture(t);
  const source = ['import { check } from "./guard";', 'type Limit = number;', 'const MAX = 100;',
    'export const Panel = <T extends Limit>(value: T) => {', '  const text = "}"; // }', '  const pattern = /[{}]/;',
    '  return <div>{check(value) && pattern.test(text) ? MAX : value}</div>;', '};', ...Array(200).fill('// unrelated padding to keep this file large')].join('\n');
  f.write('src/panel.tsx', source);
  const result = f.run('read', { file: 'src/panel.tsx', symbol: 'Panel' });
  const text = result.files[0].emitted.map(item => item.text).join('\n');
  assert.match(text, /type Limit = number/); assert.match(text, /const MAX = 100/); assert.match(text, /import.*check/);
  assert.match(text, /return <div>/); assert(!text.includes('unrelated padding'));
  assert(result.files[0].requested.some(([start, end]) => start <= 4 && end >= 8));
});

test('겹치는 구간은 합치고 같은 해시의 이미 전달한 줄만 제외하며 변경 뒤에는 다시 전달한다', t => {
  const f = fixture(t); f.write('lines.txt', 'one\ntwo\nthree\nfour\nfive\n');
  const first = f.read({ reads: [{ file: 'lines.txt', range: [1, 3] }, { file: 'lines.txt', range: [2, 4] }] });
  assert.equal(first.files.length, 1); assert.deepEqual(first.files[0].emitted[0].range, [1, 4]);
  const second = f.read({ reads: [{ file: 'lines.txt', range: [3, 5] }] });
  assert.deepEqual(second.files[0].emitted.map(item => item.range), [[5, 5]]);
  f.write('lines.txt', 'changed\ntwo\nthree\nfour\nfive\n');
  const changed = f.read({ reads: [{ file: 'lines.txt', range: [1, 2] }] });
  assert.notEqual(changed.files[0].sha256, first.files[0].sha256); assert.match(changed.files[0].emitted[0].text, /changed/);
  const bytes = f.run('status').stats.emittedBytes;
  f.run('reset', { reason: 'synthetic compaction' });
  assert.equal(f.run('status').stats.emittedBytes, bytes);
  assert.equal(f.run('read', { file: 'lines.txt' }).files[0].reused, false);
  f.run('open', { session: 'new-context' });
  assert.equal(f.run('read', { file: 'lines.txt', session: 'new-context' }).files[0].reused, false);
});

test('예산 초과는 내용·읽음 기록을 남기지 않고 확장 이유와 누적 예산을 유지한다', t => {
  const f = fixture(t, { perCallBytes: 1024, totalBytes: 2048 }); f.write('large.txt', 'x'.repeat(1500));
  assert.throws(() => f.run('read', { file: 'large.txt' }), /1회 출력 예산/);
  let status = f.run('status'); assert.equal(status.stats.emittedBytes, 0); assert.equal(status.sessions[0].files, 0); assert.equal(status.stats.rejectedReads, 1);
  assert.throws(() => f.run('expand', { 'call-bytes': '4096', 'total-bytes': '8192' }), /이유/);
  f.run('expand', { 'call-bytes': '4096', 'total-bytes': '8192', reason: 'synthetic complete file review' });
  assert.equal(f.run('read', { file: 'large.txt' }).files[0].reused, false);
  const before = f.run('status').stats.emittedBytes;
  f.run('reset', { reason: 'synthetic new context' }); assert.equal(f.run('status').stats.emittedBytes, before);
  assert.throws(() => f.run('expand', { 'total-bytes': '9999999', reason: 'too much' }), /정수 필요/);
  status = f.run('status'); assert.equal(status.expansions[0].reason, 'synthetic complete file review');
});

test('한 작업의 세션 여러 개가 누적 예산을 공유하고 reset으로 우회하지 않는다', t => {
  const f = fixture(t, { perCallBytes: 2048, totalBytes: 2048 }); f.write('text.txt', 'x'.repeat(600));
  f.run('read', { file: 'text.txt' }); f.run('open', { session: 'next' });
  assert.throws(() => f.run('read', { file: 'text.txt', session: 'next' }), /누적 출력 예산/);
  f.run('reset', { reason: 'synthetic compaction' });
  assert.throws(() => f.run('read', { file: 'text.txt' }), /누적 출력 예산/);
});

test('경로·symlink·Git 무시 파일·바이너리·잘못된 구간을 거부하고 소스를 실행하지 않는다', t => {
  const f = fixture(t); f.write('.env', 'PRIVATE_SENTINEL'); f.write('binary.dat', Buffer.from([1, 0, 2]));
  fs.symlinkSync(path.join(f.root, 'app.js'), path.join(f.root, 'link.js'));
  for (const file of ['../outside.txt', '.git/config', '.env', 'link.js', 'binary.dat', '.project-workflow/runtime/context/fixture.json']) {
    assert.throws(() => f.run('read', { file }));
  }
  fs.mkdirSync(path.join(f.root, '.project-workflow/features/fixture'), { recursive: true });
  fs.symlinkSync(path.join(f.root, '.project-workflow/runtime'), path.join(f.root, '.project-workflow/features/fixture/alias'), 'dir');
  assert.throws(() => f.run('read', { file: '.project-workflow/features/fixture/alias/context/fixture.json' }), /심볼릭 링크/);
  assert.throws(() => f.read({ reads: [{ file: 'app.js', range: [0, 10] }] }), /range/);
  f.write('danger.js', 'throw new Error("SOURCE_MUST_NOT_EXECUTE");\nexport function safe() { return "ok"; }\n');
  assert.match(f.run('read', { file: 'danger.js', symbol: 'safe' }).files[0].emitted[0].text, /SOURCE_MUST_NOT_EXECUTE/);
});

test('심볼 중복과 파싱 실패는 추측하지 않고 줄 조회로 복구하며 Python AST도 경계를 보존한다', t => {
  const f = fixture(t);
  f.write('same.ts', 'class Box { get value() { return 1; } set value(x: number) {} }');
  assert.throws(() => f.run('read', { file: 'same.ts', symbol: 'Box.value' }), /여러 개/);
  f.write('broken.ts', 'export function unfinished(\n');
  assert.throws(() => f.run('read', { file: 'broken.ts', symbol: 'unfinished' }), /구문 분석/);
  assert.equal(f.run('read', { file: 'broken.ts', start: '1', end: '1' }).files.length, 1);
  const python = '@decorator\nasync def work(value):\n    text = "}"\n    return value\n';
  const index = codeSymbols('api.py', python);
  if (spawnSync('python3', ['--version']).status === 0) {
    assert.equal(index.supported, true); assert.deepEqual(symbolSelection(index, 'work', python.split('\n')).ranges[0], [1, 4]);
  }
  else assert.match(index.reason, /Python AST/);
  f.write('overload.ts', 'function parse(x: string): string;\nfunction parse(x: number): number;\nfunction parse(x: any) { return x; }');
  assert.throws(() => f.run('read', { file: 'overload.ts', symbol: 'parse' }), /여러 개/);
  f.write('long.ts', 'export const ' + '이름'.repeat(3000) + ' = 1;');
  assert.throws(() => f.run('read', { file: 'long.ts', symbol: 'missing' }), error => Buffer.byteLength(error.message) < 600);
});

test('검색은 누락·잘린 결과를 표시하고 새 파일·내용 변경을 재검색한다', t => {
  const f = fixture(t); f.write('many.txt', Array(30).fill('needle').join('\n'));
  const packet = { searches: [{ query: 'needle', paths: ['many.txt'] }] };
  const first = f.read(packet); assert.equal(first.searches[0].matches.length, 24); assert.equal(first.searches[0].truncated, true);
  f.write('many.txt', Array(24).fill('needle').join('\n'));
  assert.equal(f.read(packet).searches[0].truncated, false);
  f.write('many.txt', 'needle updated');
  assert.equal(f.read(packet).searches[0].reused, false);
  f.write('other.txt', 'needle');
  assert.equal(f.read({ searches: [{ query: 'needle', paths: ['.'] }] }).searches[0].matches.length, 2);
});

test('긴 문서는 제목 단위로 읽으며 코드 블록 안의 가짜 제목을 경계로 사용하지 않는다', t => {
  const f = fixture(t);
  f.write('guide.md', '# Guide\n## Target\nUseful\n```sh\n## Fake\necho ok\n```\n## Other\n' + 'unrelated\n'.repeat(800));
  const result = f.run('read', { file: 'guide.md', symbol: 'Target' });
  assert.deepEqual(result.files[0].emitted[0].range, [2, 7]);
  assert.match(result.files[0].emitted[0].text, /## Fake/);
  assert(!result.files[0].emitted[0].text.includes('unrelated'));
});

test('소비 앱은 번들 문서와 프로젝트 코드를 함께 읽고 다른 브랜치·기능 기록을 섞지 않는다', t => {
  const f = fixture(t);
  const result = f.read({ reads: [{ source: 'bundle', file: 'SKILL.md' }, { file: 'app.js' }] });
  assert.equal(result.files[0].source, 'bundle');
  f.git('switch', '-c', 'codex/other'); assert.throws(() => f.run('status'), /브랜치/);
  f.git('switch', 'codex/fixture');
  f.write('.project-workflow/runtime/active.json', { id: 'other' });
  assert.throws(() => f.run('status'), /활성 기능/);
});

test('설정 검증은 읽기 예산 오류를 거부한다', () => {
  assert.throws(() => readingPolicy({ perCallBytes: 3000, totalBytes: 2000 }), /전체 읽기 예산/);
  assert.throws(() => readingPolicy({ perCallBytes: '24000' }), /정수/);
  const config = JSON.parse(fs.readFileSync(path.join(bundle, 'config/project.example.json'))); config.configured = true;
  config.github = { enabled: false };
  config.context.reading = { totalBytes: -1 }; assert.throws(() => validateConfig(config), /정수/);
});

test('설치본은 추가 npm 설치 없이 첫 조회 한 번으로 기록을 만들고 AST를 추출한다', t => {
  const f = fixture(t); f.write('feature.ts', 'export function chosen(value: number) { return value + 1; }\n');
  const installed = spawnSync(process.execPath, [path.join(bundle, 'scripts/install.mjs'), '--target', f.root], { encoding: 'utf8', shell: false });
  assert.equal(installed.status, 0, installed.stderr);
  const executable = path.join(f.root, '.agents/skills/fullproject-workflow-harness/scripts/harness.mjs');
  const response = spawnSync(process.execPath, [executable, 'context', 'read', '--task', 'one-call', '--session', 'fresh', '--file', 'feature.ts', '--symbol', 'chosen'],
    { cwd: f.root, encoding: 'utf8', shell: false });
  assert.equal(response.status, 0, response.stderr);
  const data = JSON.parse(response.stdout);
  assert.equal(Buffer.byteLength(response.stdout), data.usage.responseBytes);
  assert.match(data.files[0].emitted[0].text, /return value \+ 1/);
  const ledger = JSON.parse(fs.readFileSync(path.join(f.root, '.project-workflow/runtime/context/one-call.json')));
  assert.equal(ledger.stats.controlCalls, 0); assert.equal(ledger.stats.readCalls, 1);
  assert(!fs.existsSync(path.join(f.root, 'node_modules')));
});
