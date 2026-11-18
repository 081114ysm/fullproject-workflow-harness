import fs from 'node:fs';
import { ensure, featureDirectory, inside } from './lib.mjs';

const STAGE_DOCS = {
  plan: ['docs/rules/workflow.md'],
  implement: [],
  review: ['docs/rules/review.md'],
  qa: ['docs/rules/verification.md'],
  ready: [],
  pr: ['docs/rules/github.md'],
  done: [],
  delivered: [],
};

/** 상태 원문을 복제하지 않고 현재 작업의 미완료 항목과 읽을 경로를 안내한다. */
export function featureBrief(status, config, context) {
  if (!status.configured) return { configured: false, config: status.config, next: '프로젝트 설정', read: { bundle: ['docs/rules/project-setup.md'] } };
  if (status.active === false) return { active: false, branch: status.branch, next: '기능 착수 또는 restore', read: { bundle: ['docs/rules/agent-cycle.md'] } };

  const pending = Object.entries(status.checks).filter(([, outcome]) => outcome !== 'passed');
  const scopeBlockers = status.requirements?.blockers || [];
  const blockers = [
    ...(status.actualBranch ? [`작업 브랜치 불일치. ${status.branch}에서 재개`] : []),
    ...scopeBlockers,
    ...(context?.blockers || []),
    ...(!status.hasPlan ? ['기획서 파일 없음'] : []),
    ...(status.interview?.pending.length ? ['미해결 질문에 대한 실제 답변 필요'] : []),
  ];
  const docs = [...STAGE_DOCS[status.stage]];
  let next = {
    plan: '기획 작성과 실제 승인 확인', implement: '승인 범위 구현과 검사', review: '현재 diff 리뷰와 지적 처리',
    qa: '필수 검사와 해당 영역 QA', ready: config.github?.enabled ? 'QA 확인과 PR 생성 권한 확인' : 'QA 확인과 로컬 전달',
    pr: '현재 PR head의 CI·리뷰·머지 확인', done: '기능 완료', delivered: '로컬 전달 완료',
  }[status.stage];
  if (!['done', 'delivered'].includes(status.stage)) {
    if (['missing', 'stale'].includes(status.approvals.plan)) next = '기획 작성과 실제 승인 확인';
    else if (['review', 'qa', 'ready', 'pr'].includes(status.stage) && pending.length) next = '미완료 검사 실행';
    else if (['qa', 'ready', 'pr'].includes(status.stage) && status.evidence.review !== 'passed') next = '현재 diff 리뷰와 지적 처리';
    else if (['ready', 'pr'].includes(status.stage) && status.evidence.browser && status.evidence.browser !== 'passed') next = '해당 영역 QA';
  }
  if (status.stage === 'ready' && config.github?.enabled) docs.push('docs/rules/github.md');
  if (status.stage === 'pr' && config.codeRabbit?.required) docs.push('docs/adapters/coderabbit.md');
  if (status.stage === 'qa' && Object.hasOwn(status.evidence, 'browser')) docs.push('docs/rules/browser-qa.md');

  return {
    id: status.id, stage: status.stage, branch: status.branch, next: blockers.length ? '차단 사유 해결' : next,
    ...(status.issue ? { issue: status.issue } : {}),
    ...(status.pullRequestUrl ? { pullRequestUrl: status.pullRequestUrl } : {}),
    approvals: status.approvals,
    ...(status.interview ? { interview: status.interview } : {}),
    checks: { total: Object.keys(status.checks).length, passed: Object.keys(status.checks).length - pending.length,
      pending: pending.slice(0, 12).map(([name, outcome]) => ({ name, status: outcome })), omitted: Math.max(0, pending.length - 12) },
    evidence: status.evidence,
    blockers: blockers.slice(0, 5).map(reason => reason.length > 300 ? reason.slice(0, 300) + '…' : reason),
    ...(blockers.length > 5 || blockers.some(reason => reason.length > 300) ? { blockersTruncated: true } : {}),
    read: { project: context ? context.files.map(file => file.path) : [status.plan, ...(['qa', 'ready', 'pr'].includes(status.stage) ? [status.qaReport] : [])], bundle: docs },
    ...(context ? { context: context.files } : {}),
    details: 'status --compact',
  };
}

/** 실제 실행 로그의 끝부분만 읽는다. 상태와 원시 로그 파일을 변경하지 않는다. */
export function readCheckLog(root, state, options) {
  ensure(/^[a-z][a-z0-9-]*$/.test(options.check || '') && Object.hasOwn(state.checks, options.check), '--check에 실행 기록이 있는 검사 이름 필요');
  const limit = options.lines === undefined ? 30 : Number(options.lines);
  ensure(options.lines === undefined || /^\d+$/.test(options.lines), '--lines: 1~80 정수 필요');
  ensure(Number.isInteger(limit) && limit >= 1 && limit <= 80, '--lines: 1~80 정수 필요');
  const relative = `${featureDirectory(state)}/evidence/check-${options.check}.log`;
  const file = inside(root, relative);
  ensure(fs.lstatSync(file).isFile(), '로그는 일반 파일이어야 함');
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const stat = fs.fstatSync(descriptor);
    ensure(stat.isFile(), '로그는 일반 파일이어야 함');
    const start = Math.max(0, stat.size - 65536);
    const buffer = Buffer.alloc(stat.size - start);
    const bytes = fs.readSync(descriptor, buffer, 0, buffer.length, start);
    const lines = buffer.toString('utf8', 0, bytes).split(/\r\n|\n|\r/);
    if (lines.at(-1) === '') lines.pop();
    const selected = lines.slice(-limit).join('\n');
    return { name: options.check, at: state.checks[options.check].at, log: relative,
      truncated: start > 0 || lines.length > limit || selected.length > 6000,
      text: selected.slice(-6000) };
  } finally {
    fs.closeSync(descriptor);
  }
}
