import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Codex의 한 번의 fresh exec가 완료한 전체 작업 사용량을 수집한다. */
export function sessionMetrics(jsonl) {
  const events = jsonl.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
  const threads = events.filter(event => event.type === 'thread.started');
  const completed = events.filter(event => event.type === 'turn.completed');
  if (threads.length !== 1 || completed.length !== 1) throw new Error('fresh exec 한 세션의 thread.started와 turn.completed가 각각 하나 필요');
  if (events.some(event => event.type === 'turn.failed' || event.type === 'error')) throw new Error('실패 이벤트가 포함된 세션');
  const usage = completed[0].usage;
  for (const key of ['input_tokens', 'cached_input_tokens', 'output_tokens']) {
    if (!Number.isSafeInteger(usage?.[key]) || usage[key] < 0) throw new Error(`잘못된 실제 사용량: ${key}`);
  }
  if (usage.cached_input_tokens > usage.input_tokens) throw new Error('캐시 입력이 전체 입력보다 큼');
  const commands = events.filter(event => event.type === 'item.completed' && event.item?.type === 'command_execution').map(event => event.item);
  const toolTypes = new Set(['command_execution', 'file_change', 'mcp_tool_call', 'web_search']);
  const toolItemsByType = {};
  for (const event of events) if (event.type === 'item.completed' && toolTypes.has(event.item?.type)) {
    toolItemsByType[event.item.type] = (toolItemsByType[event.item.type] || 0) + 1;
  }
  return {
    threadId: threads[0].thread_id,
    usage: { ...usage, uncached_input_tokens: usage.input_tokens - usage.cached_input_tokens,
      total_tokens: usage.input_tokens + usage.output_tokens },
    commandCount: commands.length,
    failedCommandCount: commands.filter(command => command.exit_code !== 0).length,
    commandOutputBytes: commands.reduce((total, command) => total + Buffer.byteLength(command.aggregated_output || ''), 0),
    toolItemCount: Object.values(toolItemsByType).reduce((sum, count) => sum + count, 0), toolItemsByType,
  };
}

export function aggregateRuns(runs) {
  const totals = {};
  for (const variant of ['baseline', 'candidate']) {
    const selected = runs.filter(run => run.variant === variant);
    const measured = selected.filter(run => run.metrics);
    const completeUsage = selected.length > 0 && measured.length === selected.length;
    const sumUsage = key => completeUsage ? measured.reduce((sum, run) => sum + run.metrics.usage[key], 0) : null;
    totals[variant] = {
      attempts: selected.length, measured: measured.length,
      passed: selected.filter(run => run.quality.passed).length,
      inputTokens: sumUsage('input_tokens'),
      cachedInputTokens: sumUsage('cached_input_tokens'),
      outputTokens: sumUsage('output_tokens'),
      totalTokens: sumUsage('total_tokens'),
      elapsedMs: selected.reduce((sum, run) => sum + run.elapsedMs, 0),
      failedCommands: completeUsage ? measured.reduce((sum, run) => sum + run.metrics.failedCommandCount, 0) : null,
      toolItems: completeUsage && measured.every(run => Number.isInteger(run.metrics.toolItemCount))
        ? measured.reduce((sum, run) => sum + run.metrics.toolItemCount, 0) : null,
      ...(selected.some(run => Number.isInteger(run.reworkCount)) ? {
        reworkCount: selected.reduce((sum, run) => sum + (run.reworkCount || 0), 0),
        questions: selected.reduce((sum, run) => sum + (run.questionCount || 0), 0),
        firstPass: selected.filter(run => run.gradeAttempts?.[0]?.passed).length,
      } : {}),
    };
  }
  const allMeasured = runs.length > 0 && runs.every(run => run.metrics);
  const completePairs = runs.every(run => ['baseline', 'candidate'].includes(run.variant))
    && new Set(runs.map(run => `${run.caseId}:${run.repeat}`)).size * 2 === runs.length
    && new Set(runs.map(run => `${run.caseId}:${run.repeat}:${run.variant}`)).size === runs.length
    && runs.every(run => runs.filter(other => other.caseId === run.caseId && other.repeat === run.repeat)
      .every(other => other.fixtureHash === run.fixtureHash && other.promptHash === run.promptHash));
  return { ...totals, comparable: allMeasured && completePairs,
    tokenReductionPercent: allMeasured && completePairs && totals.baseline.totalTokens > 0
      ? (1 - totals.candidate.totalTokens / totals.baseline.totalTokens) * 100 : null };
}

/** 서로 다른 fresh exec의 전체 사용량만 합친다. resume 카운터를 임의 합산하지 않는다. */
export function pipelineMetrics(sessions) {
  if (!sessions.length || sessions.some(session => !session.metrics)) throw new Error('모든 단계의 실제 사용량 필요');
  const metrics = sessions.map(session => session.metrics);
  if (new Set(metrics.map(item => item.threadId)).size !== metrics.length) throw new Error('같은 thread 사용량은 중복 합산할 수 없음');
  const keys = new Set(metrics.flatMap(item => Object.keys(item.usage)));
  return { threadIds: metrics.map(item => item.threadId),
    usage: Object.fromEntries([...keys].map(key => [key, metrics.reduce((sum, item) => sum + (item.usage[key] || 0), 0)])),
    ...Object.fromEntries(['commandCount', 'failedCommandCount', 'commandOutputBytes'].map(key => [key, metrics.reduce((sum, item) => sum + item[key], 0)])),
    ...(metrics.every(item => Number.isInteger(item.toolItemCount)) ? { toolItemCount: metrics.reduce((sum, item) => sum + item.toolItemCount, 0) } : {}) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('사용법: node scripts/session-metrics.mjs fresh-exec.jsonl');
    console.log(JSON.stringify(sessionMetrics(fs.readFileSync(process.argv[2], 'utf8')), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
