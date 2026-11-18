import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateRuns, sessionMetrics, pipelineMetrics } from '../scripts/session-metrics.mjs';

const stream = usage => [
  { type: 'thread.started', thread_id: 'synthetic-session' },
  { type: 'item.completed', item: { type: 'command_execution', exit_code: 1, aggregated_output: 'failure' } },
  { type: 'turn.completed', usage },
].map(event => JSON.stringify(event)).join('\n');

test('세션 토큰에서 캐시와 추론을 이중 합산하지 않고 실패 명령을 기록한다', () => {
  const measured = sessionMetrics(stream({ input_tokens: 1000, cached_input_tokens: 800, output_tokens: 120, reasoning_output_tokens: 60 }));
  assert.equal(measured.usage.total_tokens, 1120);
  assert.equal(measured.usage.uncached_input_tokens, 200);
  assert.equal(measured.failedCommandCount, 1);
});

test('도구 항목은 셸 명령뿐 아니라 파일 수정·MCP·검색 완료도 포함한다', () => {
  const events = stream({ input_tokens: 1000, cached_input_tokens: 800, output_tokens: 120 }).split('\n').map(line => JSON.parse(line));
  const completed = events.pop();
  const jsonl = [...events,
    { type: 'item.completed', item: { type: 'file_change' } },
    { type: 'item.completed', item: { type: 'mcp_tool_call' } },
    { type: 'item.completed', item: { type: 'web_search' } },
    { type: 'item.completed', item: { type: 'agent_message' } },
    completed,
  ].map(item => JSON.stringify(item)).join('\n');
  const measured = sessionMetrics(jsonl);
  assert.equal(measured.commandCount, 1); assert.equal(measured.toolItemCount, 4);
  assert.equal(measured.toolItemsByType.file_change, 1);
});

test('미완료·중복 완료·잘못된 사용량을 추정치로 대체하지 않는다', () => {
  const valid = stream({ input_tokens: 1000, cached_input_tokens: 800, output_tokens: 120 });
  assert.throws(() => sessionMetrics(valid.split('\n').slice(0, 2).join('\n')), /각각 하나/);
  assert.throws(() => sessionMetrics(valid + '\n' + JSON.stringify({ type: 'turn.completed', usage: {} })), /각각 하나/);
  assert.throws(() => sessionMetrics(stream({ input_tokens: 100, cached_input_tokens: 200, output_tokens: 5 })), /캐시 입력/);
  assert.throws(() => sessionMetrics(valid + '\n{"type":"error"}'), /실패 이벤트/);
});

test('비교에 실패 실행을 포함하고 불완전한 쌍에는 절감률을 내지 않는다', () => {
  const metrics = sessionMetrics(stream({ input_tokens: 1000, cached_input_tokens: 800, output_tokens: 120 }));
  const run = { caseId: 'api', repeat: 1, elapsedMs: 100, metrics, quality: { passed: false } };
  const both = aggregateRuns([{ ...run, variant: 'baseline' }, { ...run, variant: 'candidate' }]);
  assert.equal(both.baseline.passed, 0);
  assert.equal(both.baseline.attempts, 1);
  assert.equal(both.tokenReductionPercent, 0);
  assert.equal(aggregateRuns([{ ...run, variant: 'candidate' }]).tokenReductionPercent, null);
  const incomplete = aggregateRuns([{ ...run, variant: 'baseline' }, { ...run, variant: 'candidate', metrics: null }]);
  assert.equal(incomplete.candidate.totalTokens, null);
  assert.equal(incomplete.candidate.failedCommands, null);
  assert.equal(incomplete.tokenReductionPercent, null);
});

test('질문·답변·구현 파이프라인은 서로 다른 fresh exec만 합산한다', () => {
  const first = sessionMetrics(stream({ input_tokens: 1000, cached_input_tokens: 800, output_tokens: 120 }));
  const second = { ...first, threadId: 'synthetic-second-session' };
  const total = pipelineMetrics([{ metrics: first }, { metrics: second }]);
  assert.equal(total.usage.total_tokens, 2240);
  assert.equal(total.failedCommandCount, 2);
  assert.throws(() => pipelineMetrics([{ metrics: first }, { metrics: first }]), /중복/);
  assert.throws(() => pipelineMetrics([{ metrics: null }]), /실제 사용량/);
});
