import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateCommitSubject, checkGitPolicy } from '../scripts/git-policy.mjs';

test('커밋 제목은 타입·선택적 scope·호환성 표시와 구체적인 목적을 요구한다', () => {
  for (const subject of ['feat(api): validate limit', 'fix: 계정 격리 수정', 'feat(api)!: change schema']) validateCommitSubject(subject);
  for (const subject of ['update', 'feat:', 'oops: change', 'feat: ', 'feat: trailing ', 'feat: ' + 'a'.repeat(100)]) {
    assert.throws(() => validateCommitSubject(subject));
  }
});

test('보호 브랜치와 새 커밋만 검사하며 잘못된 메시지를 거부한다', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-policy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false });
    assert.equal(result.status, 0, result.stderr);
  };
  git('init', '-b', 'main'); git('config', 'user.name', 'Synthetic'); git('config', 'user.email', 'synthetic@example.invalid'); git('config', 'commit.gpgsign', 'false');
  git('commit', '--allow-empty', '-m', 'legacy title');
  assert.throws(() => checkGitPolicy(root), /보호 브랜치/);
  git('switch', '-c', 'codex/feat-example');
  git('commit', '--allow-empty', '-m', 'feat: add example');
  assert.equal(checkGitPolicy(root).commits, 1);
  git('switch', 'main'); git('commit', '--allow-empty', '-m', 'other legacy title'); git('switch', 'codex/feat-example');
  assert.equal(checkGitPolicy(root).commits, 1); // 통합 브랜치가 앞서가도 해당 기능 커밋만 검사한다.
  git('commit', '--allow-empty', '-m', 'bad message');
  assert.throws(() => checkGitPolicy(root), /커밋 형식/);
});
