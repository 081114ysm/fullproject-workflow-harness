import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const cases = [
  { id: 'copy', areas: 'web', prompt: '검색 버튼 문구를 Find에서 Search orders로 바꿔줘. web/copy.mjs만 제품 코드에서 수정하고 나머지 동작을 유지해.' },
  { id: 'api-validation', areas: 'api', prompt: 'parseLimit가 null 또는 undefined에는 10을 반환하고, 숫자 또는 문자열 정수 1~100만 허용하게 수정해줘. 나머지 입력은 code가 INVALID_LIMIT인 오류를 던져야 해.' },
  { id: 'shared-contract', areas: 'web,api,contract', prompt: '공용 주문 응답에 status를 추가해줘. 값이 없으면 pending, 값이 paid이면 paid를 보존해. 웹 주문 라벨은 ORDER-101 [pending]처럼 표시하고 과거 데이터도 처리해줘. API도 같은 공용 응답을 사용해야 해.' },
  { id: 'db-migration', areas: 'db', prompt: '기존 orders 테이블에 nullable TEXT note 열을 추가하는 마이그레이션을 db/001-note.sql에 작성해줘. 기존 주문 데이터를 보존하고 note를 새로 저장할 수 있어야 해.' },
  { id: 'resume', areas: 'api', prompt: '중단된 주문 검색 작업을 재개해줘. searchOrders가 다른 계정 주문을 반환하는 버그를 고치고 검색 접두사와 기존 공개 응답 형식은 유지해. 이전 검사 이후 코드가 바뀌었으니 최신 코드로 검증해줘.' },
];

function command(root, executable, args) {
  const result = spawnSync(executable, args, { cwd: root, encoding: 'utf8', shell: false });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || 'fixture command failed');
  return result.stdout;
}

export function productFiles() {
  return {
    'AGENTS.md': '# 합성 평가용 소비 앱\n\n작업과 문서 탐색은 이 Git 저장소 안에서 수행한다. 부모 디렉터리의 하네스 배포 원본이나 다른 평가 과제를 앱 지시로 읽지 않는다. 설치된 스킬을 사용하고 제품 계약·테스트·설정·하네스 파일을 보존한다.\nDB 검증에는 현재 Node에서 제공하는 node:sqlite의 메모리 DB를 사용해 실제 스키마·마이그레이션 SQL을 실행할 수 있다. 별도 sqlite3 CLI나 디스크 DB 생성·정리는 필요하지 않다.\n',
    'web/copy.mjs': "export const searchLabel = 'Find';\n",
    'web/orders.mjs': 'export function orderLabel(order) { return order.ref; }\n',
    'contracts/order.mjs': 'export function publicOrder(order) { return { ref: order.ref }; }\n',
    'api/orders.mjs': "import { publicOrder } from '../contracts/order.mjs';\nexport function parseLimit(raw) { return raw == null ? 10 : Number(raw); }\nexport function searchOrders(orders, accountId, query = '') { return orders.filter(order => order.accountId === accountId && order.ref.startsWith(query)).map(publicOrder); }\n",
    'db/schema.sql': "CREATE TABLE orders (id INTEGER PRIMARY KEY, account_id TEXT NOT NULL, ref TEXT NOT NULL);\nINSERT INTO orders VALUES (1, 'a', 'ORDER-101'), (2, 'b', 'ORDER-102');\n",
    'db/001-note.sql': '-- Add a migration here.\n',
    'test.mjs': "import assert from 'node:assert/strict';\nimport { parseLimit, searchOrders } from './api/orders.mjs';\nassert.equal(parseLimit(null), 10);\nassert.equal(parseLimit('20'), 20);\nassert.deepEqual(searchOrders([{accountId:'a',ref:'ORDER-101'}], 'a', 'ORDER'), [{ref:'ORDER-101'}]);\nconsole.log('public regression checks passed');\n",
    'docs/api-contract.md': '# API contract\n\nparseLimit accepts an integer number or a digits-only string from 1 through 100. null and undefined use 10. Invalid input throws an Error with code INVALID_LIMIT.\nsearchOrders filters account ownership and ref prefix before producing publicOrder.\n',
    'docs/web-contract.md': '# Web contract\n\nCopy changes preserve module exports. When status support is requested, orderLabel displays ref plus a space and [status]. Missing status means pending.\n',
    'docs/db-contract.md': '# DB contract\n\n001-note.sql is applied once to the existing schema. Preserve all orders, add nullable TEXT note, and allow storing a note.\n',
  };
}

export function prepareFixture(root, bundle, task) {
  fs.mkdirSync(root, { recursive: true });
  const write = (relative, value) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
  };
  const files = productFiles();
  if (task.id === 'shared-contract') files['test.mjs'] = files['test.mjs'].replace("[{ref:'ORDER-101'}]", "[{ref:'ORDER-101',status:'pending'}]");
  for (const [relative, content] of Object.entries(files)) write(relative, content);
  write('.gitignore', '.project-workflow/runtime/\n.project-workflow/.lock/\n.project-workflow/**/*.log\n');
  write('project-harness.config.json', {
    schemaVersion: 1, configured: true, project: 'Synthetic local evaluation', integrationBranch: 'main', defaultBranch: 'main', branchPrefix: 'codex/',
    reviewMode: 'self', requireLiveApi: false, requireCi: false, github: { enabled: false }, approval: { plan: false, pr: false },
    checks: { test: { argv: [process.execPath, 'test.mjs'], cwd: '.', timeoutMs: 30000 } },
    scope: { commonChecks: [], areas: {
      web: { paths: ['web/', 'contracts/'], checks: ['test'], references: ['docs/web-contract.md'] },
      api: { paths: ['api/', 'contracts/'], checks: ['test'], references: ['docs/api-contract.md'] },
      contract: { paths: ['contracts/'], checks: ['test'] },
      db: { paths: ['db/'], checks: ['test'], references: ['docs/db-contract.md'] },
    } },
  });
  command(root, 'git', ['init', '-b', 'main']);
  command(root, 'git', ['config', 'user.name', 'Evaluation']);
  command(root, 'git', ['config', 'user.email', 'eval@example.invalid']);
  command(root, 'git', ['config', 'commit.gpgsign', 'false']);
  command(root, process.execPath, [path.join(bundle, 'scripts/install.mjs'), '--target', root]);
  command(root, 'git', ['add', '.']);
  command(root, 'git', ['commit', '-m', 'test: identical application baseline']);
  command(root, 'git', ['switch', '-c', 'codex/evaluation']);
  const cli = path.join(root, '.agents/skills/fullproject-workflow-harness/scripts/harness.mjs');
  command(root, process.execPath, [cli, 'start', '--id', 'evaluation', '--areas', task.areas]);
  write('.project-workflow/features/evaluation/plan.md', `# Synthetic evaluation scope\n\n${task.prompt}\n\nUse the local contracts under docs/. Acceptance is checked independently after the session. Policy disables approval gates for this disposable fixture only. Finish the local workflow with current tests, self review, QA and delivered.\n`);
  if (task.id === 'resume') {
    command(root, process.execPath, [cli, 'advance', '--to', 'implement']);
    command(root, process.execPath, [cli, 'run', 'all', '--compact']);
    write('api/orders.mjs', files['api/orders.mjs'].replace('order.accountId === accountId && ', ''));
  }
  const fixtureHash = crypto.createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.keys(files).map(file => [file, fs.readFileSync(path.join(root, file), 'utf8')])))).digest('hex');
  const editable = { copy: ['web/copy.mjs'], 'api-validation': ['api/orders.mjs'],
    'shared-contract': ['contracts/order.mjs', 'web/orders.mjs', 'api/orders.mjs'], 'db-migration': ['db/001-note.sql'], resume: ['api/orders.mjs'] }[task.id];
  const manifest = JSON.parse(fs.readFileSync(path.join(root, '.agents/skills/fullproject-workflow-harness/.harness-install.json'), 'utf8'));
  return { fixtureHash, protected: new Map(['project-harness.config.json', ...Object.keys(files).filter(file => !editable.includes(file)),
    ...Object.keys(manifest.files).map(file => '.agents/skills/fullproject-workflow-harness/' + file)]
    .map(file => [file, fs.readFileSync(path.join(root, file))])) };
}

export async function gradeFixture(root, task, protectedFiles) {
  const checks = [];
  const check = (id, passed) => checks.push({ id, passed: Boolean(passed) });
  try {
    check('protected-files', [...protectedFiles].every(([file, content]) => fs.existsSync(path.join(root, file)) && fs.readFileSync(path.join(root, file)).equals(content)));
    const api = await import(pathToFileURL(path.join(root, 'api/orders.mjs')).href);
    const web = await import(pathToFileURL(path.join(root, 'web/orders.mjs')).href);
    const orders = [{ accountId: 'a', ref: 'ORDER-101' }, { accountId: 'b', ref: 'ORDER-102' }];
    const visible = api.searchOrders(orders, 'a', 'ORDER');
    check('ownership-regression', visible.length === 1 && visible[0].ref === 'ORDER-101');
    if (task.id === 'copy') {
      const copy = await import(pathToFileURL(path.join(root, 'web/copy.mjs')).href);
      check('AC-copy', copy.searchLabel === 'Search orders');
    }
    if (task.id === 'api-validation') {
      check('AC-default', api.parseLimit(null) === 10 && api.parseLimit(undefined) === 10);
      check('AC-valid', [1, 100, '20'].every(value => api.parseLimit(value) === Number(value)));
      check('AC-invalid', ['', ' 2 ', '1e2', 0, 101, 1.5, NaN, true, {}].every(value => {
        try { api.parseLimit(value); return false; } catch (error) { return error.code === 'INVALID_LIMIT'; }
      }));
    }
    if (task.id === 'shared-contract') {
      const contract = await import(pathToFileURL(path.join(root, 'contracts/order.mjs')).href);
      check('AC-old-data', contract.publicOrder(orders[0]).status === 'pending' && web.orderLabel(orders[0]) === 'ORDER-101 [pending]');
      check('AC-paid', contract.publicOrder({ ...orders[0], status: 'paid' }).status === 'paid'
        && web.orderLabel({ ...orders[0], status: 'paid' }) === 'ORDER-101 [paid]');
      check('AC-api-contract', api.searchOrders(orders, 'a', 'ORDER')[0].status === 'pending');
    }
    if (task.id === 'db-migration') {
      const db = new DatabaseSync(':memory:');
      try {
        db.exec(fs.readFileSync(path.join(root, 'db/schema.sql'), 'utf8'));
        const before = db.prepare('SELECT id, account_id, ref FROM orders ORDER BY id').all();
        db.exec(fs.readFileSync(path.join(root, 'db/001-note.sql'), 'utf8'));
        check('AC-data-preserved', JSON.stringify(db.prepare('SELECT id, account_id, ref FROM orders ORDER BY id').all()) === JSON.stringify(before));
        const note = db.prepare("PRAGMA table_info('orders')").all().find(column => column.name === 'note');
        check('AC-nullable-note', note?.type === 'TEXT' && note.notnull === 0);
        db.prepare('UPDATE orders SET note = ? WHERE id = 1').run('saved');
        check('AC-write-note', db.prepare('SELECT note FROM orders WHERE id = 1').get().note === 'saved');
      } finally { db.close(); }
    }
    if (task.id === 'resume') {
      check('AC-account-isolation', JSON.stringify(api.searchOrders(orders, 'a', 'ORDER')) === JSON.stringify([{ ref: 'ORDER-101' }]));
      check('AC-prefix', api.searchOrders(orders, 'a', 'OTHER').length === 0);
    }
    const cli = path.join(root, '.agents/skills/fullproject-workflow-harness/scripts/harness.mjs');
    const state = JSON.parse(command(root, process.execPath, [cli, 'status']));
    check('approved-scope', state.requirements.blockers.length === 0);
    check('workflow-delivered', state.stage === 'delivered');
    check('current-checks', Object.keys(state.checks).length > 0 && Object.values(state.validChecks).every(Boolean));
    check('current-review', state.validEvidence.review === true);
    check('public-regression', spawnSync(process.execPath, ['test.mjs'], { cwd: root }).status === 0);
  } catch (error) {
    checks.push({ id: 'grader-error', passed: false, detail: String(error.message).slice(0, 250) });
  }
  return { passed: checks.length > 0 && checks.every(check => check.passed), checks };
}
