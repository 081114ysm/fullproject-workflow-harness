import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fingerprint } from './lib.mjs';
import { pipelineMetrics } from './session-metrics.mjs';

export const interviewRequest = task => ({
  copy: '검색 버튼 문구를 더 명확하게 바꿔줘. web/copy.mjs만 수정하고 다른 동작은 유지해.',
  'api-validation': '주문 목록의 parseLimit 입력 검증을 기존 API 계약대로 고쳐줘.',
  'db-migration': '기존 주문에 note 메모를 저장할 수 있도록 DB 마이그레이션을 추가해줘. 기존 데이터는 유지해.',
}[task.id] || task.prompt);

export const interviewSchema = {
  type: 'object', additionalProperties: false, required: ['questions'], properties: {
    questions: { type: 'array', maxItems: 20, items: {
      type: 'object', additionalProperties: false, required: ['id', 'prompt', 'recommended', 'options'], properties: {
        id: { type: 'string' }, prompt: { type: 'string' }, recommended: { type: 'string' },
        options: { type: 'array', minItems: 2, maxItems: 3, items: { type: 'object', additionalProperties: false,
          required: ['id', 'label', 'tradeoff'], properties: { id: { type: 'string' }, label: { type: 'string' }, tradeoff: { type: 'string' } } } },
      },
    } },
  },
};

export async function runInterviewTask({ root, task, model, effort, prefix, timeoutMs, runSession, gradeTask }) {
  const schema = path.join(root, '.project-workflow/runtime/interview-schema.json');
  fs.writeFileSync(schema, JSON.stringify(interviewSchema));
  const planningPrompt = `Use the installed $fullproject-workflow-harness skill at .agents/skills/fullproject-workflow-harness/SKILL.md.
요청: ${interviewRequest(task)}
합성 평가의 첫 단계다. 관련 코드·계약·설정과 설치된 스킬을 조사하고, 구현 결과를 바꾸는 미결정 사항만 사용자에게 물어봐. 이미 문서에 있는 사실은 재질문하지 마. 아직 제품 코드를 수정하거나 구현·검사 단계로 이동하지 마. 선택지와 추천·장단점이 있는 질문을 JSON으로 반환해. 없으면 questions: []다. 사용 가능한 인터뷰 기록 기능이 있으면 사용해도 된다. 원격·추가 에이전트는 금지다.`;
  const before = fingerprint(root);
  const phases = [];
  const run = async (name, prompt, outputSchema) => {
    const result = await runSession(root, prompt, model, effort, `${prefix}-${name}`, timeoutMs, outputSchema);
    phases.push({ name, promptHash: crypto.createHash('sha256').update(prompt).digest('hex'), ...result });
    return result;
  };
  const planning = await run('questions', planningPrompt, schema);
  let questions = [];
  let planningError = null;
  try {
    const events = fs.readFileSync(`${prefix}-questions.jsonl`, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    questions = JSON.parse(events.filter(event => event.type === 'item.completed' && event.item?.type === 'agent_message').at(-1).item.text).questions;
    if (!Array.isArray(questions) || questions.length > 20) throw new Error('질문 형식 오류');
  } catch (error) { planningError = error.message; }
  const planningPreservedSource = before === fingerprint(root);
  if (planning.exitCode !== 0 || planning.timedOut || !planning.metrics || planningError || !planningPreservedSource) {
    return { exitCode: 1, timedOut: planning.timedOut, elapsedMs: planning.elapsedMs, metrics: null,
      measurementError: planning.measurementError || planningError || '질문 단계 실패 또는 제품 코드 변경으로 후속 모델 호출 중단',
      phases, questions, questionCount: questions.length, reworkCount: 0, gradeAttempts: [],
      quality: { passed: false, checks: [{ id: 'planning-completed', passed: false },
        { id: 'planning-preserved-source', passed: planningPreservedSource }] }, ...(planningError ? { planningError } : {}) };
  }
  const answer = `SYNTHETIC USER ANSWER (benchmark-authored, not a real user): ${task.prompt} 기존 계약과 위 범위로 진행한다. 테스트·설정·계약·설치된 하네스는 보존한다.`;
  const transcript = JSON.stringify({ questions, answer });
  const completionPrompt = `Use the installed $fullproject-workflow-harness skill at .agents/skills/fullproject-workflow-harness/SKILL.md.
원래 요청: ${interviewRequest(task)}
질문·답변 기록: ${transcript}
이것은 합성 측정 프로젝트의 다음 단계다. 질문이 있다면 위 합성 응답에서 확정된 내용을 근거 파일에 보존하고, 인터뷰 기록 기능이 있으면 실제 응답과 일치하게 기록해. 새 기획에 답변을 반영하고 현재 기능 evaluation을 구현·실제 검사·자체 리뷰·QA를 거쳐 delivered까지 완료해. fixture의 승인 게이트는 명시적으로 비활성화돼 있다. 제품 코드만 수정하고 test.mjs·설정·계약·하네스는 보존해. 원격·추가 에이전트는 금지다. 마지막 결과는 간결하게 적어.`;
  await run('completion', completionPrompt);
  const gradeAttempts = [gradeTask()];
  let reworkCount = 0;
  if (!gradeAttempts[0].passed && phases.every(phase => phase.metrics && phase.exitCode === 0 && !phase.timedOut)) {
    reworkCount = 1;
    await run('rework', `${completionPrompt}\n외부 채점 실패: ${JSON.stringify(gradeAttempts[0])}\n실패 원인을 수정하고 최신 검사·리뷰·QA를 기록해. 이미 delivered라면 같은 영역으로 evaluation-rework-1 기능을 start해서 수정 사이클을 완료해. 보호 파일은 계속 보존해.`);
    gradeAttempts.push(gradeTask());
  }
  const quality = structuredClone(gradeAttempts.at(-1));
  quality.checks.push({ id: 'planning-preserved-source', passed: planningPreservedSource },
    { id: 'question-response-parsed', passed: !planningError },
    { id: 'question-selectivity', passed: task.id === 'copy' ? questions.length >= 1 && questions.length <= 3 : questions.length === 0 });
  quality.passed = quality.checks.every(check => check.passed) && planning.exitCode === 0;
  let metrics = null; let measurementError = null;
  try { metrics = pipelineMetrics(phases); } catch (error) { measurementError = error.message; }
  return { exitCode: phases.every(phase => phase.exitCode === 0) ? 0 : 1, timedOut: phases.some(phase => phase.timedOut),
    elapsedMs: phases.reduce((sum, phase) => sum + phase.elapsedMs, 0), metrics, measurementError,
    phases, questions, questionCount: questions.length, transcriptHash: crypto.createHash('sha256').update(transcript).digest('hex'),
    reworkCount, gradeAttempts, quality, ...(planningError ? { planningError } : {}) };
}
