import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { renderQaReport, mergeQaReport } from './qa-report.mjs';
import { readingPolicy } from './reading-policy.mjs';

export const STATE_DIR = '.project-workflow';
export const ACTIVE_STATE = `${STATE_DIR}/runtime/active.json`;
const LEGACY_STATE = `${STATE_DIR}/state.json`;
export const CONFIG = 'project-harness.config.json';
export const STAGES = ['plan', 'implement', 'review', 'qa', 'ready', 'pr', 'done'];
export const terminal = state => ['done', 'delivered'].includes(state?.stage);
export const BROWSER_CHECKS = ['journey', 'states', 'responsive', 'keyboard', 'console', 'network'];
export const fail = (message) => { throw new Error(message); };
export const ensure = (condition, message) => { if (!condition) fail(message); };
export const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');
export const now = () => new Date().toISOString();
export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
export const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;

/**
 * 로컬 issue-body와 GitHub 동기화에서 공유하는 관리 블록을 만든다.
 * 현재 단계 이전의 항목을 완료로 표시하고 연결된 PR이 있으면 URL을 포함한다.
 * @param {object} state 저장된 기능 ID·기획서·진행 단계와 선택적 PR URL
 * @returns {string} 사용자 이슈 본문과 구별할 시작·종료 마커가 있는 진행 블록
 */
export function progressBlock(state) {
  return ['<!-- project-workflow:begin -->', `기능: ${state.id}`, `기획서: ${state.plan}`,
    `QA: ${featureDirectory(state)}/QA.md`,
    ...STAGES.map((stage, index) => `- [${index < STAGES.indexOf(state.stage) || state.stage === 'done' || (state.stage === 'delivered' && index <= STAGES.indexOf('ready')) ? 'x' : ' '}] ${stage}`),
    `현재 단계: ${state.stage}`, ...(state.pullRequestUrl ? [`PR: ${state.pullRequestUrl}`] : []),
    '<!-- project-workflow:end -->'].join('\n');
}

// Resolve existing ancestors too: a symlink must not escape the selected project.
export function inside(root, relative) {
  ensure(nonempty(relative) && !path.isAbsolute(relative), `프로젝트 상대 경로가 필요함: ${relative}`);
  const base = fs.realpathSync(root);
  const target = path.resolve(base, relative);
  ensure(target === base || target.startsWith(base + path.sep), `프로젝트 밖 경로 거부: ${relative}`);
  let ancestor = target;
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  const real = fs.realpathSync(ancestor);
  ensure(real === base || real.startsWith(base + path.sep), `프로젝트 밖 심볼릭 링크 거부: ${relative}`);
  return target;
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(temporary, file);
}

export function git(root, args, optional = false) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  if (optional && result.status !== 0) return '';
  ensure(result.status === 0, `Git 실패: ${args.join(' ')}\n${result.stderr || result.error || ''}`);
  return args.includes('-z') ? result.stdout : result.stdout.trim();
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const checkName = /^[a-z][a-z0-9-]*$/;
export const referencePath = value => nonempty(value) && !/[\\:*?\[\]\x00-\x1f]/.test(value)
  && value.split('/').every(segment => segment && segment !== '.' && segment !== '..');

function validateScope(scope, checks) {
  ensure(isObject(scope) && isObject(scope.areas) && Object.keys(scope.areas).length, 'scope.areas에 영역 하나 이상 필요');
  const validateNames = (names, key) => ensure(Array.isArray(names) && new Set(names).size === names.length
    && names.every(name => typeof name === 'string' && Object.hasOwn(checks, name)), `${key}: 설정된 검사 이름을 중복 없이 지정`);
  validateNames(scope.commonChecks, 'scope.commonChecks');
  for (const [name, area] of Object.entries(scope.areas)) {
    ensure(checkName.test(name) && isObject(area), `잘못된 영역: ${name}`);
    ensure(Array.isArray(area.paths) && area.paths.length > 0 && area.paths.every(relative =>
      nonempty(relative) && !/[\\:*?\[\]\x00-\x1f]/.test(relative)
      && relative.replace(/\/$/, '').split('/').every(segment => segment && segment !== '.' && segment !== '..')),
    `${name}.paths: 저장소 상대 파일 또는 /로 끝나는 디렉터리 접두사 필요`);
    validateNames(area.checks, `${name}.checks`);
    if (area.references !== undefined) ensure(Array.isArray(area.references) && new Set(area.references).size === area.references.length
      && area.references.every(referencePath), `${name}.references: 중복 없는 저장소 상대 파일 경로 필요`);
    ensure(area.browser === undefined || typeof area.browser === 'boolean', `${name}.browser: boolean 필요`);
    ensure(area.checks.length || area.browser || scope.commonChecks.length, `${name}: 필수 검사 또는 브라우저 QA 필요`);
  }
}

/** 설정의 형식과 지원 옵션을 검증한다. 기존 설정도 읽을 수 있도록 원격 진입 조건과 분리한다. */
export function validateConfig(config) {
  ensure(config.schemaVersion === 1 && config.configured === true, '설정 예시를 실제 값으로 바꾸고 configured: true를 지정해야 함');
  for (const key of ['project', 'integrationBranch', 'defaultBranch', 'branchPrefix']) {
    ensure(nonempty(config[key]), `설정 누락: ${key}`);
  }
  ensure(['self', 'independent'].includes(config.reviewMode), 'reviewMode: self 또는 independent');
  for (const key of ['requireLiveApi', 'requireCi']) ensure(typeof config[key] === 'boolean', `${key}: boolean 필요`);
  if (config.github) {
    ensure(typeof config.github.enabled === 'boolean', 'github.enabled: boolean 필요');
    ensure(!config.github.enabled || /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(config.github.repository || ''), 'github.repository: 실제 owner/repo 필요');
    if (config.github.requiredChecks !== undefined) {
      ensure(Array.isArray(config.github.requiredChecks) && config.github.requiredChecks.every(check => nonempty(check?.name) && /^[a-z0-9-]+$/.test(check?.app || '')), 'github.requiredChecks: name과 GitHub App slug 필요');
      ensure(new Set(config.github.requiredChecks.map(check => `${check.app}:${check.name}`)).size === config.github.requiredChecks.length, '중복된 필수 GitHub 체크');
    }
  }
  if (config.qa !== undefined) {
    ensure(config.qa && typeof config.qa === 'object' && !Array.isArray(config.qa), 'qa 객체 필요');
    for (const key of ['allowNonUi', 'automationRequired']) ensure(config.qa[key] === undefined || typeof config.qa[key] === 'boolean', `qa.${key}: boolean 필요`);
  }
  if (config.codeRabbit) ensure(typeof config.codeRabbit.required === 'boolean', 'codeRabbit.required: boolean 필요');
  for (const gate of ['plan', 'pr']) ensure(typeof config.approval?.[gate] === 'boolean', `approval.${gate}: boolean 필요`);
  ensure(config.checks && typeof config.checks === 'object' && !Array.isArray(config.checks), 'checks 객체 필요');
  ensure(Object.keys(config.checks).length > 0, '실행할 검사 명령이 하나 이상 필요함');
  if (config.scope === undefined) {
    for (const key of ['lint', 'typecheck', 'test', 'build']) {
      ensure(config.checks[key] || nonempty(config.notApplicable?.[key]), `${key} 명령 또는 구체적인 미적용 사유 필요`);
      ensure(!(config.checks[key] && config.notApplicable?.[key]), `${key}: 실행과 미적용을 동시에 지정할 수 없음`);
    }
  } else {
    validateScope(config.scope, config.checks);
  }
  for (const [name, check] of Object.entries(config.checks)) {
    ensure(checkName.test(name) && name !== 'all', `잘못된 검사 이름: ${name}`);
    ensure(Array.isArray(check?.argv) && check.argv.length > 0 && check.argv.every(nonempty), `${name}: argv 문자열 배열 필요`);
    ensure(nonempty(check.cwd), `${name}: cwd 필요`);
    ensure(Number.isInteger(check.timeoutMs) && check.timeoutMs >= 100 && check.timeoutMs <= 1800000, `${name}: timeoutMs 범위 100~1800000`);
  }
  const browserConfigured = !config.scope || Object.values(config.scope.areas).some(area => area.browser);
  if (config.context?.profile !== undefined) ensure(referencePath(config.context.profile), 'context.profile: 저장소 상대 파일 경로 필요');
  if (config.context?.reading !== undefined) readingPolicy(config.context.reading);
  if (browserConfigured) ensure(Array.isArray(config.context?.viewports) && config.context.viewports.length > 0 && config.context.viewports.every(v => Number.isInteger(v) && v >= 240), 'context.viewports: 240 이상 정수 배열 필요');
  else ensure(!config.requireLiveApi && !config.qa?.automationRequired, '브라우저 필수 정책에는 browser: true 영역 필요');
  return config;
}

export function loadConfig(root) { return validateConfig(readJson(inside(root, CONFIG))); }

/** 계약 문서와 작업 선호가 코드 지문에 포함되는 실제 파일인지 확인한다. */
export function assertReferences(root, config, areas = Object.keys(config.scope?.areas || {})) {
  const references = [...new Set([...(config.context?.profile ? [config.context.profile] : []),
    ...areas.flatMap(name => config.scope?.areas[name]?.references || [])])];
  if (!references.length) return;
  const sources = new Set(sourceFiles(root));
  for (const relative of references) {
    const full = inside(root, relative);
    ensure(fs.existsSync(full) && fs.lstatSync(full).isFile() && sources.has(relative), `${relative}: 코드 지문에 포함되는 계약·선호 파일 필요`);
  }
}

/** GitHub CI의 필수 체크가 비어 있으면 기능 시작과 원격 PR 작업 전에 거부한다. */
export function requiredGithubChecks(config) {
  if (!config.github?.enabled || !config.requireCi) return [];
  const checks = config.github.requiredChecks;
  ensure(checks?.length, 'github.requiredChecks에 실제 필수 검사 이름과 앱을 설정할 것');
  return checks;
}

export function sourceFiles(root) {
  const result = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  ensure(result.status === 0, '먼저 Git 저장소를 초기화해야 함');
  return [...new Set(result.stdout.split('\0').filter(Boolean))]
    .filter(file => !file.startsWith(STATE_DIR + '/')).sort();
}

/** 저장소에 선언한 영향 영역과 현재 작업 트리의 변경을 같은 기준으로 계산한다. */
export function requirementsFor(root, state, config) {
  if (!config.scope) return { checks: Object.keys(config.checks), browser: state.qaProfile?.kind !== 'non-ui', blockers: [] };
  ensure(fs.realpathSync(git(root, ['rev-parse', '--show-toplevel'])) === root, '영역 검증은 Git 저장소 루트에서 실행할 것');
  const { areas, commonChecks } = config.scope;
  const planned = state.plannedAreas ?? [];
  const blockers = [];
  const changed = new Set();
  const unmapped = [];
  if (!planned.length) blockers.push('기획 영향 영역이 없음. replan --areas로 지정할 것');
  for (const name of planned) if (!Object.hasOwn(areas, name)) blockers.push(`설정에 없는 기획 영역: ${name}`);

  if (git(root, ['branch', '--show-current']) !== state.branch) {
    blockers.push(`작업 브랜치 불일치: ${state.branch}`);
  } else {
    // Use the current fork point so a rebase onto the integration branch doesn't add its files.
    const base = git(root, ['merge-base', 'HEAD', config.integrationBranch]);
    const paths = new Set([
      ...git(root, ['diff', '--name-only', '--no-renames', '-z', base, '--']).split('\0'),
      ...git(root, ['diff', '--cached', '--name-only', '--no-renames', '-z', base, '--']).split('\0'),
      ...git(root, ['ls-files', '-z', '--others', '--exclude-standard']).split('\0'),
    ].filter(file => file && !file.startsWith(STATE_DIR + '/')));
    for (const file of [...paths].sort()) {
      const matches = Object.entries(areas).filter(([, area]) => area.paths.some(relative =>
        relative.endsWith('/') ? file.startsWith(relative) : file === relative));
      if (!matches.length) unmapped.push(file);
      for (const [name] of matches) changed.add(name);
    }
  }
  if (unmapped.length) blockers.push(`영역이 매핑되지 않은 변경: ${unmapped.join(', ')}`);
  const unplanned = [...changed].filter(name => !planned.includes(name));
  if (unplanned.length) blockers.push(`승인 범위에 없는 영역: ${unplanned.join(', ')}. replan --areas로 재기획할 것`);
  const selected = [...new Set([...planned, ...changed])].filter(name => Object.hasOwn(areas, name));
  const checks = [...new Set([...commonChecks, ...selected.flatMap(name => areas[name].checks)])];
  return { checks, browser: selected.some(name => areas[name].browser), blockers, plannedAreas: planned, changedAreas: [...changed] };
}

export function fingerprint(root) {
  const hash = crypto.createHash('sha256');
  for (const file of sourceFiles(root)) {
    const full = inside(root, file);
    let stat;
    try { stat = fs.lstatSync(full); } catch (error) {
      // A deleted path must disappear both before and after committing the deletion.
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    hash.update(file + '\0');
    ensure(stat.isFile() || stat.isSymbolicLink(), `지원하지 않는 Git 항목: ${file}`);
    hash.update(stat.isSymbolicLink() ? `link:${fs.readlinkSync(full)}` : `file:${stat.mode & 0o111}:`);
    if (stat.isFile()) hash.update(fs.readFileSync(full));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function featureDirectory(state) { return `${STATE_DIR}/features/${state.id}`; }
export function readInterview(root, state) {
  if (!state.interview) return { schemaVersion: 1, questions: [] };
  ensure(state.interview === `${featureDirectory(state)}/interview.json`, '인터뷰 경로가 기능과 일치하지 않음');
  const file = inside(root, state.interview);
  ensure(fs.lstatSync(file).isFile(), '인터뷰는 일반 파일이어야 함');
  const data = readJson(file);
  validateQuestions(data.questions, 30);
  ensure(data.schemaVersion === 1, '인터뷰 schemaVersion 확인');
  for (const question of data.questions) {
    if (!question.answer) continue;
    const answer = question.answer;
    ensure(nonempty(answer.by) && answer.by.length <= 100 && nonempty(answer.file)
      && answer.file.startsWith(`${featureDirectory(state)}/evidence/`) && /^[a-f0-9]{64}$/.test(answer.fileHash)
      && (question.options.some(option => option.id === answer.choice) || (nonempty(answer.text) && answer.text.length <= 500)), '답변 형식 또는 근거 경로 확인');
  }
  return data;
}

export function validateQuestions(questions, limit = 3) {
  const text = (value, max) => nonempty(value) && value.length <= max;
  const id = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,39}$/.test(value);
  ensure(Array.isArray(questions) && questions.length <= limit, `질문은 최대 ${limit}개`);
  ensure(new Set(questions.map(question => question?.id)).size === questions.length, '질문 ID 중복');
  ensure(new Set(questions.map(question => question?.prompt?.trim())).size === questions.length, '질문 내용 중복');
  for (const question of questions) {
    ensure(id(question?.id) && text(question.prompt, 240), '질문 ID: [a-z][a-z0-9_-]{0,39}, prompt: 1~240자 필요');
    ensure(Array.isArray(question.options) && question.options.length >= 2 && question.options.length <= 3, '질문별 선택지는 2~3개');
    ensure(new Set(question.options.map(option => option?.id)).size === question.options.length
      && question.options.every(option => id(option?.id) && text(option.label, 80) && text(option.tradeoff, 160)), '선택지 ID·설명·장단점 확인');
    ensure(question.options.some(option => option.id === question.recommended), '추천 선택지 필요');
  }
}

function answerCurrent(root, answer) {
  if (!answer) return false;
  const file = inside(root, answer.file);
  return fs.existsSync(file) && fs.lstatSync(file).isFile() && sha(fs.readFileSync(file)) === answer.fileHash;
}

export function interviewSummary(root, state) {
  if (!state.interview) return undefined;
  const data = readInterview(root, state);
  const pending = data.questions.filter(question => !answerCurrent(root, question.answer));
  return { file: state.interview, total: data.questions.length, answered: data.questions.length - pending.length,
    pendingCount: pending.length, omitted: Math.max(0, pending.length - 3),
    pending: pending.slice(0, 3).map(question => ({ id: question.id, prompt: question.prompt, recommended: question.recommended,
      options: question.options.map(({ id, label, tradeoff }) => ({ id, label, tradeoff })), ...(question.answer ? { stale: true } : {}) })) };
}

export function assertInterview(root, state) {
  ensure(!interviewSummary(root, state)?.pending.length, '미해결 질문 또는 만료된 답변이 있음. 실제 답변을 기록한 뒤 진행할 것');
}

export function planHash(root, state) {
  const plan = fs.readFileSync(inside(root, state.plan));
  if (!state.interview) return sha(plan); // 이전 기능 기록의 해시는 유지한다.
  const data = readInterview(root, state);
  return sha(JSON.stringify([sha(plan), data, data.questions.map(question => answerCurrent(root, question.answer))]));
}
export function configHash(root) { return sha(fs.readFileSync(inside(root, CONFIG))); }

/** 읽은 기능 상태의 ID와 기획 경로가 서로 일치하는지 확인한다. */
function validatedState(state) {
  ensure(state?.schemaVersion === 1 && /^[a-z0-9][a-z0-9-]{0,79}$/.test(state.id) && (STAGES.includes(state.stage) || terminal(state)), '상태 파일 형식이 올바르지 않음');
  ensure(state.plan === `${featureDirectory(state)}/plan.md`, '기획서 경로가 상태와 일치하지 않음');
  ensure(state.plannedAreas === undefined || Array.isArray(state.plannedAreas) && state.plannedAreas.every(name =>
    typeof name === 'string' && checkName.test(name)), '기획 영향 영역 형식 오류');
  return state;
}

/** 현재 활성 상태를 읽는다. 통합 브랜치의 구버전 스냅샷은 이력으로 취급한다. */
export function activeState(root, config = loadConfig(root)) {
  const active = inside(root, ACTIVE_STATE);
  if (fs.existsSync(active)) return validatedState(readJson(active));
  const legacy = inside(root, LEGACY_STATE);
  if (!fs.existsSync(legacy)) return null;
  const raw = fs.readFileSync(legacy, 'utf8');
  const state = validatedState(JSON.parse(raw));
  // A v1 snapshot shipped on the integration branch is history in a different checkout.
  const integrated = git(root, ['show', `${config.integrationBranch}:${LEGACY_STATE}`], true);
  return state.branch !== git(root, ['branch', '--show-current']) && raw.trim() === integrated ? null : state;
}

export function loadState(root) {
  const state = activeState(root);
  ensure(state, '활성 기능이 없음. start 또는 restore --id 실행');
  return state;
}

/** 원래 기능 브랜치에서 보관 상태를 복구한다. 진행 중인 다른 기능은 보존한다. */
export function restoreState(root, config, id) {
  ensure(/^[a-z0-9][a-z0-9-]{0,79}$/.test(id || ''), '--id: 소문자/숫자/하이픈 필요');
  const current = activeState(root, config);
  ensure(!current || terminal(current), '활성 기능이 있음. 현재 상태를 덮어쓸 수 없음');
  const archive = inside(root, `${featureDirectory({ id })}/state.json`);
  ensure(fs.existsSync(archive), '이 브랜치에 기능 기록이 없음');
  const state = validatedState(readJson(archive));
  ensure(state.id === id && state.branch === git(root, ['branch', '--show-current']), '기능 ID 또는 작업 브랜치가 기록과 다름');
  saveState(root, state, 'restore');
  return { id, stage: state.stage, plan: state.plan };
}

/**
 * 기능 이력과 활성 상태를 먼저 저장한 뒤 파생 QA 문서를 갱신한다.
 * 문서 생성 실패 시 저장된 사실은 유지하고 명시적인 복구 오류를 반환한다.
 * @param {string} root 대상 프로젝트 루트
 * @param {object} state 변경한 기능 상태
 * @param {string} action 기록할 작업명
 * @param {object} detail 이력에 추가할 작업 정보
 */
export function saveState(root, state, action, detail = {}) {
  state.updatedAt = now();
  state.history.push({ at: state.updatedAt, action, stage: state.stage, ...detail });
  // Archive and active pointer contain the same data; recover from the archive after a crash.
  writeJson(inside(root, `${featureDirectory(state)}/state.json`), state);
  writeJson(inside(root, ACTIVE_STATE), state);
  try { writeQaReport(root, state); } catch (error) {
    fail(`상태는 저장됐지만 QA.md 갱신 실패: ${error.message}. 원인을 해결한 뒤 qa-report로 다시 생성할 것`);
  }
}

/**
 * 현재 증거의 유효성을 재계산해 기능별 QA.md를 원자적으로 갱신한다.
 * @param {string} root 대상 프로젝트 루트
 * @param {object} state 저장된 기능 상태
 * @returns {string} 생성된 문서의 프로젝트 상대 경로
 */
export function writeQaReport(root, state) {
  const config = loadConfig(root);
  const relative = `${featureDirectory(state)}/QA.md`;
  const full = inside(root, relative);
  ensure(!fs.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink(), 'QA.md 심볼릭 링크는 덮어쓸 수 없음');
  const validity = {
    plan: !config.approval.plan || approvalValid(root, state, 'plan'),
    checks: Object.fromEntries(Object.entries(state.checks).map(([name, record]) => [name, evidenceValid(root, state, record)])),
    evidence: Object.fromEntries(Object.entries(state.evidence).map(([kind, record]) => [kind, evidenceValid(root, state, record)])),
  };
  const block = renderQaReport({ state, config, validity, requirements: requirementsFor(root, state, config), headSha: git(root, ['rev-parse', 'HEAD']),
    sourceFingerprint: fingerprint(root), generatedAt: now() });
  const content = mergeQaReport(fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '', block);
  const temporary = `${full}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, content, { flag: 'wx' });
  fs.renameSync(temporary, full);
  return relative;
}

export function approvalValid(root, state, gate) {
  const approval = state.approvals[gate];
  if (!approval || approval.planHash !== planHash(root, state) || approval.configHash !== configHash(root)) return false;
  if (state.plannedAreas && approval.areasHash !== sha(JSON.stringify(state.plannedAreas))) return false;
  if (gate === 'pr' && approval.fingerprint !== fingerprint(root)) return false;
  return fs.existsSync(inside(root, approval.file)) && sha(fs.readFileSync(inside(root, approval.file))) === approval.fileHash;
}

export function assertPlan(root, state, config) {
  assertReferences(root, config, state.plannedAreas);
  assertInterview(root, state);
  ensure(!config.approval.plan || approvalValid(root, state, 'plan'), '기획서/설정에 대한 유효한 승인 기록이 없음. 실제 사용자 지시를 기록해야 함');
}

export function evidenceValid(root, state, record) {
  return Boolean(record && record.fingerprint === fingerprint(root) && record.planHash === planHash(root, state)
    && record.configHash === configHash(root)
    && (!record.summary?.headSha || record.summary.headSha === git(root, ['rev-parse', 'HEAD']))
    && record.files.every(item => {
      const full = inside(root, item.path);
      return fs.existsSync(full) && sha(fs.readFileSync(full)) === item.hash;
    }));
}

export function evidenceFile(root, state, relative) {
  const prefix = `${featureDirectory(state)}/evidence/`;
  ensure(relative?.startsWith(prefix) && path.posix.normalize(relative).startsWith(prefix) && !relative.includes('\\'), '증거는 현재 기능의 evidence/ 아래에 저장해야 함');
  const full = inside(root, relative);
  const evidenceRoot = fs.realpathSync(inside(root, prefix));
  ensure(fs.realpathSync(full).startsWith(evidenceRoot + path.sep), '다른 디렉터리로 연결된 증거를 사용할 수 없음');
  ensure(fs.statSync(full).isFile() && fs.statSync(full).size > 0, `비어 있지 않은 증거 파일 필요: ${relative}`);
  return { path: relative, hash: sha(fs.readFileSync(full)) };
}

/** 보고서가 검증 종류별 필수 조건을 충족하는지 확인하고 관련 증거를 연결한다. */
export function validateReport(root, state, config, kind, report) {
  const extraFiles = [];
  if (kind === 'review') {
    ensure(['self', 'independent'].includes(report.method) && nonempty(report.reviewer), '리뷰 방법과 실제 리뷰어 필요');
    ensure(config.reviewMode !== 'independent' || report.method === 'independent', '독립 리뷰가 설정된 프로젝트임. 자체 리뷰로 대체할 수 없음');
    ensure(Array.isArray(report.findings), 'review.findings 배열 필요');
    for (const finding of report.findings) {
      ensure(['critical', 'high', 'medium', 'low'].includes(finding.severity) && ['open', 'fixed', 'accepted'].includes(finding.status) && nonempty(finding.detail), '리뷰 항목의 severity/status/detail 확인');
      ensure(!(['critical', 'high'].includes(finding.severity) && finding.status !== 'fixed'), 'Critical/High는 실제 수정 후에만 통과');
      ensure(finding.status !== 'open', '미해결 리뷰 항목이 있음');
      ensure(finding.status !== 'accepted' || nonempty(finding.reason), '수용한 위험의 사유 필요');
    }
    ensure(nonempty(report.scope), '실제 리뷰 범위 필요');
  } else if (kind === 'browser') {
    ensure(nonempty(report.url) && /^https?:\/\//.test(report.url) && nonempty(report.browser), '검증 URL과 브라우저/버전 필요');
    ensure(['mock', 'live', 'none', 'mixed', 'unknown'].includes(report.apiMode), 'apiMode: mock/live/none/mixed/unknown');
    ensure(!config.requireLiveApi || report.apiMode === 'live', '실제 API 연동 검증이 필수임');
    ensure(report.automation?.performance?.passed !== false, '설정한 성능 예산을 충족하지 못함');
    ensure(config.context.viewports.every(width => report.viewports?.includes(width)), '설정한 모든 뷰포트의 검증 필요');
    for (const name of BROWSER_CHECKS) {
      const check = report.checks?.[name];
      ensure(check && ['pass', 'na'].includes(check.status) && nonempty(check.detail), `브라우저 ${name}: 통과 결과 또는 미적용 사유 필요`);
      ensure(!(['journey', 'responsive', 'keyboard'].includes(name) && check.status === 'na'), `${name} 검증은 생략할 수 없음`);
    }
    ensure(Array.isArray(report.artifacts) && report.artifacts.length > 0, '스크린샷/trace/검사 결과 등 브라우저 증거 필요');
    for (const file of report.artifacts) extraFiles.push(evidenceFile(root, state, file));
  } else if (kind === 'coderabbit') {
    ensure(report.status === 'completed' && report.provider === 'coderabbitai', 'CodeRabbit의 실제 완료 결과 필요. skipped/rate_limited/pending은 통과하지 않음');
    ensure(report.headSha === git(root, ['rev-parse', 'HEAD']), 'CodeRabbit이 현재 HEAD를 리뷰하지 않았음');
    ensure(nonempty(state.pullRequestUrl) && report.reviewUrl?.startsWith(state.pullRequestUrl + '#'), '현재 PR의 실제 리뷰/검사 결과 링크 필요');
    ensure(Array.isArray(report.findings), 'CodeRabbit 지적과 처리 결과 findings 배열 필요');
    for (const finding of report.findings) {
      ensure(['critical', 'high', 'medium', 'low'].includes(finding.severity) && ['fixed', 'accepted'].includes(finding.status) && nonempty(finding.detail), 'CodeRabbit 미해결 지적이 있거나 severity/detail이 올바르지 않음');
      ensure(finding.status !== 'accepted' || nonempty(finding.reason), 'CodeRabbit 지적 수용 사유 필요');
      ensure(!['critical', 'high'].includes(finding.severity) || finding.status === 'fixed', 'CodeRabbit Critical/High를 먼저 수정해야 함');
    }
  } else fail(`지원하지 않는 증거 종류: ${kind}`);
  return extraFiles;
}

/** 현재 코드에 유효한 승인·검사·리뷰와 해당 기능의 QA 프로필을 확인한다. */
export function assertReady(root, state, config) {
  assertPlan(root, state, config);
  const requirements = requirementsFor(root, state, config);
  ensure(!requirements.blockers.length, requirements.blockers.join('\n'));
  for (const name of requirements.checks) {
    const record = state.checks[name];
    ensure(record?.passed && evidenceValid(root, state, record), `현재 코드의 ${name} 검사 통과 기록이 없음`);
  }
  ensure(evidenceValid(root, state, state.evidence.review), '현재 코드의 review 증거가 없거나 변경됨');
  if (!config.scope && !requirements.browser) {
    ensure(config.qa?.allowNonUi && !config.requireLiveApi && nonempty(state.qaProfile.reason) && config.checks.test, 'non-ui: 프로젝트 허용, 미적용 사유, test 검사 필요');
  } else if (requirements.browser) {
    ensure(evidenceValid(root, state, state.evidence.browser), '현재 코드의 browser 증거가 없거나 변경됨');
    if (config.requireLiveApi || config.qa?.automationRequired) ensure(state.evidence.browser.automated === true, 'browser-run의 실제 관측 결과 필요');
  }
}

export function assertCleanSource(root) {
  const dirty = git(root, ['diff', 'HEAD', '--name-only', '--', '.', `:(exclude)${STATE_DIR}/**`]);
  const others = git(root, ['ls-files', '--others', '--exclude-standard']).split('\n').filter(file => file && !file.startsWith(STATE_DIR + '/'));
  ensure(!dirty && others.length === 0, 'PR/CI 기록 전에 제품 코드와 설정을 커밋해야 함');
}

/** 변경 작업을 직렬화하고 실패해도 프로젝트 lock을 해제한다. */
export function withLock(root, callback) {
  const lock = inside(root, `${STATE_DIR}/.lock`);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  try { fs.mkdirSync(lock); } catch (error) {
    if (error.code === 'EEXIST') fail('다른 하네스 명령이 실행 중이거나 종료되지 않은 lock이 있음. 실행 PID 확인 후 복구할 것');
    throw error;
  }
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, at: now() }));
  try {
    const ignore = inside(root, `${STATE_DIR}/.gitignore`);
    const managed = '# project-workflow: private runtime files\n.lock/\n**/*.log\ninstall-*/\n/runtime/\n/state.json\n';
    const existing = fs.existsSync(ignore) ? fs.readFileSync(ignore, 'utf8') : '';
    if (!existing.endsWith(managed)) fs.writeFileSync(ignore, existing + (existing && !existing.endsWith('\n') ? '\n' : '') + managed);
    return callback();
  } finally { fs.rmSync(lock, { recursive: true }); }
}
