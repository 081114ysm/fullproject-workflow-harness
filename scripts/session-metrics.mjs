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
  return {
    threadId: threads[0].thread_id,
    usage: { ...usage, uncached_input_tokens: usage.input_tokens - usage.cached_input_tokens,
      total_tokens: usage.input_tokens + usage.output_tokens },
    commandCount: commands.length,
    failedCommandCount: commands.filter(command => command.exit_code !== 0).length,
    commandOutputBytes: commands.reduce((total, command) => total + Buffer.byteLength(command.aggregated_output || ''), 0),
  };
}

export function aggregateRuns(runs) {
  const totals = {};
  for (const variant of ['baseline', 'candidate']) {
    const selected = runs.filter(run => run.variant === variant);
    const measured = selected.filter(run => run.metrics);
    totals[variant] = {
      attempts: selected.length, measured: measured.length,
      passed: selected.filter(run => run.quality.passed).length,
      inputTokens: measured.reduce((sum, run) => sum + run.metrics.usage.input_tokens, 0),
      cachedInputTokens: measured.reduce((sum, run) => sum + run.metrics.usage.cached_input_tokens, 0),
      outputTokens: measured.reduce((sum, run) => sum + run.metrics.usage.output_tokens, 0),
      totalTokens: measured.reduce((sum, run) => sum + run.metrics.usage.total_tokens, 0),
      elapsedMs: selected.reduce((sum, run) => sum + run.elapsedMs, 0),
      failedCommands: measured.reduce((sum, run) => sum + run.metrics.failedCommandCount, 0),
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('사용법: node scripts/session-metrics.mjs fresh-exec.jsonl');
    console.log(JSON.stringify(sessionMetrics(fs.readFileSync(process.argv[2], 'utf8')), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
