import fs from 'node:fs';
import { inside, sha, sourceFiles } from './lib.mjs';

/** 선택한 프로젝트 문서의 원문 위치와 지문을 제공한다. 읽음 여부는 세션이 판단한다. */
export function projectContext(root, status, config) {
  const selected = new Map([[status.plan, ['현재 기능 기획']]]);
  if (['qa', 'ready', 'pr'].includes(status.stage)) selected.set(status.qaReport, ['현재 검증 결과']);
  const add = (relative, reason) => selected.set(relative, [...(selected.get(relative) || []), reason]);
  if (config.context?.profile) add(config.context.profile, '프로젝트 작업 선호');
  if (!['done', 'delivered'].includes(status.stage)) {
    const areas = new Set([...(status.requirements?.plannedAreas || []), ...(status.requirements?.changedAreas || [])]);
    for (const name of areas) for (const relative of config.scope?.areas[name]?.references || []) add(relative, `${name} 영역 계약`);
  }
  const sources = new Set(sourceFiles(root));
  const blockers = [];
  const files = [...selected].map(([relative, reasons]) => {
    const result = { path: relative, reasons };
    try {
      const full = inside(root, relative);
      if (!fs.lstatSync(full).isFile()) throw new Error('일반 파일 필요');
      if (relative !== status.plan && relative !== status.qaReport && !sources.has(relative)) throw new Error('코드 지문에 포함되는 파일 필요');
      return { ...result, sha256: sha(fs.readFileSync(full)) };
    } catch (error) {
      blockers.push(`${relative}: ${error.code === 'ENOENT' ? '문서 파일 없음' : error.message}`);
      return { ...result, unavailable: true };
    }
  });
  return { files, blockers };
}
