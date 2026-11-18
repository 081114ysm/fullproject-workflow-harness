#!/usr/bin/env node
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { CONFIG, ensure, git, readJson } from './lib.mjs';

export const commitTypes = ['feat', 'fix', 'docs', 'refactor', 'test', 'chore', 'ci', 'perf', 'build', 'revert'];
export function validateCommitSubject(subject) {
  ensure(typeof subject === 'string' && subject.length <= 100, '커밋 제목은 100자 이내');
  const match = /^([a-z]+)(?:\([a-z0-9][a-z0-9/-]*\))?(!)?: (\S.*)$/.exec(subject);
  ensure(match && commitTypes.includes(match[1]) && match[3].trim() === match[3], '커밋 형식: type(scope): 변경 목적. 예: feat(api): validate order limit');
}

export function checkGitPolicy(root, { base, branch } = {}) {
  const config = fs.existsSync(`${root}/${CONFIG}`) ? readJson(`${root}/${CONFIG}`) : {};
  const integration = config.integrationBranch || 'main';
  const protectedBranches = new Set([integration, config.defaultBranch || 'main', 'main', 'dev', 'staging']);
  const current = branch || git(root, ['branch', '--show-current']);
  const prefix = config.branchPrefix || 'codex/';
  ensure(current && !protectedBranches.has(current) && current.startsWith(prefix) && current.length > prefix.length,
    `보호 브랜치가 아닌 ${prefix} 기능 브랜치 필요`);
  const baseRef = git(root, ['rev-parse', '--verify', `${base || integration}^{commit}`]);
  const baseSha = git(root, ['merge-base', baseRef, 'HEAD']);
  // 병합 커밋은 GitHub가 생성하므로 직접 작성한 일반 커밋만 검사한다.
  const commits = git(root, ['log', '--no-merges', '--format=%H%x00%s', `${baseSha}..HEAD`, '--']).split('\n').filter(Boolean);
  for (const commit of commits) {
    const [sha, subject] = commit.split('\0');
    try { validateCommitSubject(subject); } catch (error) { throw new Error(`${sha.slice(0, 7)}: ${error.message}`); }
  }
  return { branch: current, base: baseSha, commits: commits.length, passed: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { base: { type: 'string' }, branch: { type: 'string' } } });
    console.log(JSON.stringify(checkGitPolicy(process.cwd(), values)));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
