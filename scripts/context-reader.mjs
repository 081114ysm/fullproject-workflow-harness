import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { ACTIVE_STATE, CONFIG, STATE_DIR, ensure, inside, sha, git, readJson, writeJson, sourceFiles, withLock } from './lib.mjs';
import { codeSymbols, symbolSelection } from './code-symbols.mjs';
import { readingPolicy } from './reading-policy.mjs';

const MAX_FILE = 2 * 1024 * 1024;
const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(value);
const encodedBytes = value => Buffer.byteLength(JSON.stringify(value)) + 1;
const intervalText = (lines, [start, end]) => lines.slice(start - 1, end).join('\n');
const publicSymbol = ({ name, range, kind }) => ({ name, range, kind });

function noSymlinks(base, relative) {
  const full = inside(base, relative); let current = fs.realpathSync(base);
  for (const segment of path.relative(current, full).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) break;
    ensure(!stat.isSymbolicLink(), `${relative}: 경로 중간의 심볼릭 링크도 사용할 수 없음`);
  }
  return full;
}

export function mergeRanges(ranges) {
  const result = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    if (result.length && start <= result.at(-1)[1] + 1) result.at(-1)[1] = Math.max(end, result.at(-1)[1]);
    else result.push([start, end]);
  }
  return result;
}

export function missingRanges(requested, covered) {
  let remaining = mergeRanges(requested);
  for (const [left, right] of mergeRanges(covered)) remaining = remaining.flatMap(([start, end]) =>
    right < start || left > end ? [[start, end]] : [...(left > start ? [[start, left - 1]] : []), ...(right < end ? [[right + 1, end]] : [])]);
  return remaining;
}

function readText(base, file) {
  const full = noSymlinks(base, file);
  ensure(fs.lstatSync(full).isFile(), `${file}: 심볼릭 링크가 아닌 일반 파일 필요`);
  const descriptor = fs.openSync(full, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  let data;
  try {
    const stat = fs.fstatSync(descriptor);
    ensure(stat.isFile() && stat.size <= MAX_FILE, `${file}: 2MiB 이하 일반 텍스트 파일 필요`);
    data = fs.readFileSync(descriptor);
    ensure(data.length <= MAX_FILE && !data.includes(0), `${file}: 크기 또는 바이너리 파일 거부`);
  } finally { fs.closeSync(descriptor); }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { throw new Error(`${file}: UTF-8 텍스트 필요`); }
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return { full, text, lines, bytes: data.length, hash: sha(data) };
}

function taskId(root, options) {
  let active;
  const pointer = inside(root, ACTIVE_STATE);
  if (fs.existsSync(pointer)) active = readJson(pointer);
  const task = options.task || active?.id;
  ensure(id(task), '--task 작업ID 필요. 활성 기능이 있으면 자동 사용');
  ensure(!active || active.id === task, '활성 기능과 다른 작업의 읽기 예산을 사용할 수 없음');
  return task;
}

function ledgerPath(root, task) { return inside(root, `${STATE_DIR}/runtime/context/${task}.json`); }
function validateLedger(ledger, branch) {
  ensure(ledger?.schemaVersion === 1 && ledger.branch === branch, '읽기 기록의 브랜치가 다름. 현재 브랜치의 새 작업 ID를 사용할 것');
  readingPolicy(ledger.policy);
  ensure(ledger.sessions && typeof ledger.sessions === 'object' && !Array.isArray(ledger.sessions), '읽기 세션 기록 형식 확인');
  for (const key of ['readCalls', 'controlCalls', 'emittedBytes', 'codeBytes', 'reusedBytes', 'rejectedReads', 'resets']) {
    ensure(Number.isSafeInteger(ledger.stats?.[key]) && ledger.stats[key] >= 0, '읽기 계측 값 확인');
  }
}

function summary(task, ledger) {
  return { task, branch: ledger.branch, policy: ledger.policy, stats: ledger.stats,
    remainingBytes: ledger.policy.totalBytes - ledger.stats.emittedBytes,
    sessions: Object.entries(ledger.sessions).map(([session, state]) => ({ session, epoch: state.epoch, files: Object.keys(state.coverage).length })),
    expansions: ledger.expansions.slice(-5), enforcement: '이 도구의 출력만 제한. 일반 셸·파일 도구와 전체 모델 입력은 통제하지 않음' };
}

function packetFrom(options) {
  if (options.from) return null; // 경로는 프로젝트 경계 검증 뒤 연다.
  if (options.file) return { reads: [{ file: options.file, ...(options.source ? { source: options.source } : {}),
    ...(options.symbol ? { symbol: options.symbol } : {}), ...(options.start || options.end ? { range: [Number(options.start), Number(options.end)] } : {}) }] };
  if (options.query) return { searches: [{ query: options.query, paths: [options.path || '.'], ...(options.source ? { source: options.source } : {}) }] };
  throw new Error('--file 파일 [--symbol 이름 | --start 시작 --end 끝], --query 문자열 [--path 경로] 또는 --from 묶음.json 필요');
}

function bundleFiles(base) {
  const files = [];
  const visit = relative => {
    const directory = inside(base, relative);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (['.git', 'node_modules', '.project-workflow', '.agents', '.claude'].includes(entry.name) || entry.isSymbolicLink()) continue;
      const file = relative === '.' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) visit(file); else if (entry.isFile()) files.push(file);
    }
  };
  visit('.'); return files.sort();
}

function collect(root, bundle, task, packet, ledger, session) {
  ensure(packet && typeof packet === 'object' && !Array.isArray(packet), '읽기 요청 객체 필요');
  const reads = packet.reads || []; const searches = packet.searches || [];
  ensure(Array.isArray(reads) && Array.isArray(searches) && reads.length + searches.length > 0
    && reads.length + searches.length <= ledger.policy.maxFiles, `한 묶음은 최대 ${ledger.policy.maxFiles}개 조회`);
  const project = new Set(sourceFiles(root));
  let bundled;
  const cache = new Map(); const groups = new Map();
  const baseFor = source => { ensure(['project', 'bundle'].includes(source), 'source: project|bundle 필요'); return source === 'bundle' ? bundle : root; };
  const filesFor = source => source === 'bundle' ? (bundled ||= bundleFiles(bundle)) : [...project];
  const load = (source, file) => {
    const base = baseFor(source); inside(base, file);
    ensure(typeof file === 'string' && file.length <= 2048 && !file.includes('\\') && path.posix.normalize(file) === file && file !== '.', '정규화된 상대 파일 경로 필요');
    if (source === 'project') ensure(project.has(file) || file.startsWith(`${STATE_DIR}/features/${task}/`), 'Git 추적·비무시 파일 또는 현재 기능 기록만 읽을 수 있음');
    const key = `${source}:${file}`;
    if (!cache.has(key)) cache.set(key, { ...readText(base, file), source, file });
    return cache.get(key);
  };
  for (const request of reads) {
    ensure(request && typeof request === 'object', '파일 조회 객체 필요');
    const source = request.source || 'project'; const data = load(source, request.file);
    ensure(!(request.symbol && request.range), 'symbol과 range는 하나만 지정');
    const key = `${source}:${request.file}`;
    const group = groups.get(key) || { data, ranges: [], related: [], deferred: [], deferredOmitted: 0, selectors: [] };
    if (request.range) {
      ensure(Array.isArray(request.range) && request.range.length === 2 && request.range.every(Number.isSafeInteger)
        && request.range[0] >= 1 && request.range[1] >= request.range[0] && request.range[1] <= data.lines.length, `${request.file}: 실제 파일 안의 [시작, 끝] range 필요`);
      group.ranges.push(request.range); group.selectors.push('range');
    } else {
      let selection;
      if (request.symbol) {
        ensure(typeof request.symbol === 'string' && request.symbol.length <= 160, 'symbol 문자열 길이 확인');
        selection = symbolSelection(codeSymbols(request.file, data.text), request.symbol, data.lines);
      }
      if (data.bytes <= ledger.policy.smallFileBytes && data.lines.length <= ledger.policy.smallFileLines) {
        group.ranges.push([1, data.lines.length]); group.selectors.push('small-file');
      } else if (selection) {
        group.ranges.push(...selection.ranges); group.related.push(...selection.related); group.deferred.push(...selection.deferred);
        group.deferredOmitted += selection.deferredOmitted; group.selectors.push(`symbol:${request.symbol}`);
      } else {
        const index = codeSymbols(request.file, data.text);
        group.outline = { supported: index.supported, ...(index.reason ? { reason: index.reason } : {}),
          symbols: index.declarations.slice(0, 24).map(publicSymbol), omitted: Math.max(0, index.declarations.length - 24), needsSelector: true };
      }
    }
    groups.set(key, group);
  }
  const files = []; let codeBytes = 0; let reusedBytes = 0;
  for (const [key, group] of groups) {
    const { data } = group;
    const wanted = mergeRanges(group.ranges);
    const old = session.coverage[key];
    const covered = old?.hash === data.hash ? old.ranges : [];
    const missing = missingRanges(wanted, covered);
    const requestedBytes = wanted.reduce((sum, range) => sum + Buffer.byteLength(intervalText(data.lines, range)), 0);
    const emitted = missing.map(range => ({ range, text: intervalText(data.lines, range) }));
    const emittedCodeBytes = emitted.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0);
    codeBytes += emittedCodeBytes; reusedBytes += Math.max(0, requestedBytes - emittedCodeBytes);
    files.push({ source: data.source, file: data.file, sha256: data.hash, lineCount: data.lines.length,
      requested: wanted, selectors: [...new Set(group.selectors)], emitted, reused: wanted.length > 0 && !missing.length,
      related: group.related, deferred: group.deferred, deferredOmitted: group.deferredOmitted,
      ...(group.outline && !wanted.length ? { outline: group.outline } : {}) });
    if (wanted.length) session.coverage[key] = { hash: data.hash, ranges: mergeRanges([...covered, ...wanted]) };
  }
  const searchResults = [];
  for (const request of searches) {
    const source = request.source || 'project'; baseFor(source);
    ensure(typeof request.query === 'string' && request.query.trim().length > 0 && request.query.length <= 160 && !/[\r\n\x00]/.test(request.query), 'query: 1~160자 한 줄 리터럴 문자열 필요');
    ensure(Array.isArray(request.paths) && request.paths.length > 0 && request.paths.length <= 8, '검색할 paths 1~8개 필요');
    for (const relative of request.paths) {
      inside(baseFor(source), relative);
      ensure(relative === '.' || (typeof relative === 'string' && !relative.includes('\\') && path.posix.normalize(relative.replace(/\/$/, '')) === relative.replace(/\/$/, '')), '검색 경로 정규화 필요');
    }
    const candidates = filesFor(source).filter(file => request.paths.some(relative => relative === '.' || file === relative || file.startsWith(relative.replace(/\/$/, '') + '/')))
      .filter(file => !file.startsWith('.agents/') && !file.startsWith('.claude/') && (!file.startsWith('vendor/') || request.paths.some(relative => relative.startsWith('vendor/')))
        && (!file.startsWith('docs/benchmarks/') || request.paths.some(relative => relative.startsWith('docs/benchmarks/')))).sort();
    const matches = []; const scanned = []; let bytes = 0; let skipped = 0; let truncated = false;
    for (const file of candidates) {
      if (scanned.length + skipped >= 160 || bytes >= 4 * 1024 * 1024) { truncated = true; break; }
      let data;
      try { data = load(source, file); } catch { skipped++; continue; }
      if (bytes + data.bytes > 4 * 1024 * 1024) { truncated = true; break; }
      bytes += data.bytes; scanned.push([file, data.hash]);
      for (let line = 0; line < data.lines.length; line++) {
        const offset = data.lines[line].indexOf(request.query);
        if (offset < 0) continue;
        if (matches.length >= 24) { truncated = true; break; }
        const left = Math.max(0, offset - 60); const snippet = data.lines[line].slice(left, left + 160);
        matches.push({ file, line: line + 1, text: snippet, clipped: left > 0 || left + 160 < data.lines[line].length });
      }
      if (truncated) break;
    }
    const signature = sha(JSON.stringify([source, request, scanned, skipped, truncated]));
    const reused = Object.hasOwn(session.searches, signature);
    searchResults.push({ source, query: request.query, paths: request.paths, scannedFiles: scanned.length, skippedFiles: skipped,
      truncated: truncated || skipped > 0, reused, matches: reused ? [] : matches });
    session.searches[signature] = true;
  }
  ensure(Object.keys(session.coverage).length <= 512 && Object.values(session.coverage).reduce((sum, item) => sum + item.ranges.length, 0) <= 2048
    && Object.keys(session.searches).length <= 512, '세션 기록 상한. context reset으로 현재 컨텍스트를 갱신할 것. 누적 예산은 유지됨');
  // 도중에 바뀐 파일을 읽었다고 기록하지 않는다. 출력 직전 같은 스냅샷인지 재확인한다.
  for (const data of cache.values()) ensure(readText(baseFor(data.source), data.file).hash === data.hash, `${data.file}: 조회 중 변경됨. 다시 조회할 것`);
  return { files, searches: searchResults, codeBytes, reusedBytes };
}

/** 기록과 예산은 이 게이트웨이로 반환된 출력만 계측한다. 모델 토큰 수로 환산하지 않는다. */
export function contextReader(root, bundle, action, options) {
  for (const relative of [`${STATE_DIR}/runtime/context`, `${STATE_DIR}/.lock`, `${STATE_DIR}/.gitignore`]) noSymlinks(root, relative);
  const task = taskId(root, options);
  const branch = git(root, ['branch', '--show-current']);
  ensure(branch, '브랜치가 있는 Git 작업 트리에서 읽을 것');
  return withLock(root, () => {
    const file = ledgerPath(root, task);
    let ledger;
    if (fs.existsSync(file)) {
      ensure(fs.lstatSync(file).isFile(), '읽기 기록은 일반 파일이어야 함'); ledger = readJson(file); validateLedger(ledger, branch);
    } else {
      ensure(['open', 'read'].includes(action), 'context read 또는 open으로 현재 컨텍스트를 시작할 것');
      const configFile = inside(root, CONFIG);
      const config = fs.existsSync(configFile) ? readJson(configFile) : {};
      ledger = { schemaVersion: 1, branch, policy: readingPolicy(config.context?.reading), sessions: {}, expansions: [],
        stats: { readCalls: 0, controlCalls: 0, emittedBytes: 0, codeBytes: 0, reusedBytes: 0, rejectedReads: 0, resets: 0 } };
    }
    ensure(['open', 'status', 'reset', 'expand', 'read'].includes(action), 'context open|read|status|reset|expand 필요');
    if (action === 'expand') {
      ensure(options.reason?.trim() && options.reason.length <= 240, '예산 확장 이유 --reason 필요');
      const candidate = readingPolicy({ ...ledger.policy, ...(options['call-bytes'] ? { perCallBytes: Number(options['call-bytes']) } : {}),
        ...(options['total-bytes'] ? { totalBytes: Number(options['total-bytes']) } : {}) });
      ensure(candidate.perCallBytes >= ledger.policy.perCallBytes && candidate.totalBytes >= ledger.policy.totalBytes
        && (candidate.perCallBytes > ledger.policy.perCallBytes || candidate.totalBytes > ledger.policy.totalBytes), '예산은 명시적으로 늘릴 것');
      ledger.expansions.push({ reason: options.reason, before: ledger.policy, after: candidate });
      ensure(ledger.expansions.length <= 32, '예산 확장 기록 상한'); ledger.policy = candidate;
    }
    if (['open', 'reset', 'read'].includes(action)) {
      ensure(id(options.session), '--session에 현재 모델 컨텍스트 ID 필요. 새 세션·압축 뒤에는 새 ID 또는 reset 사용');
      if (['open', 'read'].includes(action) && !Object.hasOwn(ledger.sessions, options.session)) {
        ensure(Object.keys(ledger.sessions).length < 16, '최대 16개 세션. 기존 세션을 reset할 것');
        Object.defineProperty(ledger.sessions, options.session, { value: { epoch: 1, coverage: {}, searches: {} }, enumerable: true, writable: true, configurable: true });
      }
      ensure(Object.hasOwn(ledger.sessions, options.session), 'context open으로 현재 세션을 먼저 만들 것');
      if (action === 'reset') {
        ensure(options.reason?.trim() && options.reason.length <= 240, '컨텍스트 초기화 --reason 필요');
        const session = ledger.sessions[options.session]; session.epoch++; session.coverage = {}; session.searches = {}; ledger.stats.resets++;
      }
    }
    if (action !== 'read') {
      ledger.stats.controlCalls++; writeJson(file, ledger); return summary(task, ledger);
    }
    const updated = structuredClone(ledger);
    try {
      ensure(!options.from || !(options.file || options.query), '--from과 직접 조회 옵션을 함께 쓰지 않을 것');
      const packet = options.from ? JSON.parse(readText(root, options.from).text) : packetFrom(options);
      const collected = collect(root, bundle, task, packet, updated, updated.sessions[options.session]);
      updated.stats.readCalls++; updated.stats.codeBytes += collected.codeBytes; updated.stats.reusedBytes += collected.reusedBytes;
      const result = { task, session: options.session, epoch: updated.sessions[options.session].epoch, files: collected.files, searches: collected.searches,
        usage: { readCalls: updated.stats.readCalls, responseBytes: 0, emittedBytes: 0, remainingBytes: 0 } };
      let bytes = 0;
      for (let iteration = 0; iteration < 12; iteration++) {
        result.usage = { readCalls: updated.stats.readCalls, responseBytes: bytes, emittedBytes: ledger.stats.emittedBytes + bytes,
          remainingBytes: ledger.policy.totalBytes - ledger.stats.emittedBytes - bytes };
        const next = encodedBytes(result); if (next === bytes) break; bytes = next;
      }
      ensure(encodedBytes(result) === bytes, '출력 바이트 계산 실패');
      ensure(bytes <= ledger.policy.perCallBytes, `1회 출력 예산 초과: ${bytes}/${ledger.policy.perCallBytes}바이트. 관련 구간을 좁히거나 context expand --call-bytes 값 --reason 이유 사용`);
      ensure(ledger.stats.emittedBytes + bytes <= ledger.policy.totalBytes, '작업 누적 출력 예산 초과. 조회를 합치거나 이유를 기록해 예산을 확장할 것');
      updated.stats.emittedBytes += bytes; writeJson(file, updated); return result;
    } catch (error) {
      ledger.stats.rejectedReads++; writeJson(file, ledger);
      const message = String(error.message || error);
      throw new Error(Buffer.byteLength(message) > 512 ? Buffer.from(message).subarray(0, 512).toString('utf8').replace(/\uFFFD$/, '') + '… (생략)' : message);
    }
  });
}

/** 평가 실행 후 읽기 계측만 수집한다. 기록이 없으면 0회로 추측하지 않는다. */
export function contextUsage(root) {
  const directory = inside(root, `${STATE_DIR}/runtime/context`);
  if (!fs.existsSync(directory)) return null;
  ensure(fs.lstatSync(directory).isDirectory(), '컨텍스트 계측 디렉터리 확인');
  const names = fs.readdirSync(directory).filter(file => /^[a-z0-9][a-z0-9_-]{0,79}\.json$/.test(file));
  return names.map(file => {
    const full = inside(root, `${STATE_DIR}/runtime/context/${file}`);
    ensure(fs.lstatSync(full).isFile(), '컨텍스트 계측 파일 확인');
    const data = readJson(full); validateLedger(data, git(root, ['branch', '--show-current']));
    return { task: file.slice(0, -5), stats: data.stats, remainingBytes: data.policy.totalBytes - data.stats.emittedBytes };
  });
}
