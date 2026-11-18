# 세션 사용량과 품질 비교

배포 원본에서 실제 Codex CLI 로그인으로 실행한다. 모델 요청이 발생하며 계정 사용량을 소비한다. 일반 npm 검증과 CI는 모델을 호출하지 않는다.

```sh
npm run evaluate -- --baseline b90eb01 --model gpt-5.6-sol --effort medium --repeats 1 --out /tmp/harness-comparison
node scripts/session-metrics.mjs /tmp/harness-comparison/copy-1-baseline.jsonl
```

`--cases copy,api-validation`로 일부 과제를 선택하고 `--repeats 2`로 순서를 뒤집어 반복할 수 있다. `--model`은 해당 계정에서 실제 지원하는 모델을 명시한다. 기존 결과 디렉터리는 덮어쓰지 않는다. 반복 실행은 새 경로를 사용한다.

## 측정 조건

- baseline은 지정한 Git 커밋, candidate는 실행을 시작할 때의 작업 폴더 스냅샷이다. 각 세션에 설치한 번들 매니페스트 해시를 결과에 남긴다.
- 비교 대상의 앱 코드, 과제와 검증 조건은 동일하다. 과제별 fixtureHash와 promptHash를 함께 저장한다.
- 모델·추론 수준·권한 설정을 양쪽에 동일하게 고정한다. 사용자 CLI config와 규칙 파일은 읽지 않으며, 런타임이 자동 제공한 도구 메타데이터 등도 실제 사용량에 포함된다.
- 첫 반복은 baseline부터, 다음 반복은 candidate부터 실행한다. 캐시 적중, 서버 대기와 모델의 비결정성은 결과에 영향을 줄 수 있다.

## 토큰 집계

하나의 fresh `codex exec --json`이 구현과 도구 호출을 끝낸 뒤 반환한 `turn.completed.usage`를 사용한다. 입력·캐시 입력·출력·추론 출력과 명령 실행 횟수를 보존한다. 총 토큰은 input_tokens + output_tokens로 계산한다. 캐시 입력과 추론 출력을 다시 더하지 않는다.

누락된 사용량을 바이트나 글자 수로 추정하지 않는다. 사용량이 없거나 exec가 중단되면 해당 실행을 실패로 기록하고 비교를 중단한다. 여러 사용자 턴을 합친 JSONL은 이 수집기의 입력 범위에 포함하지 않는다. 기존 세션을 resume한 누적 카운터를 다시 합산하는 오류를 피하기 위한 제한이다.

이 측정은 각 개발 과제를 수행한 모델 세션 전체의 사용량이다. 이 작업을 관리한 채팅, 환경 준비와 외부 채점기의 토큰·시간은 별도다. 실제 청구 금액과 토큰 수는 같은 값이 아니므로 가격으로 환산하지 않는다. [공식 비대화형 실행 문서](https://learn.chatgpt.com/docs/non-interactive-mode)

## 품질 검사

[과제와 외부 채점기](../examples/evaluation/fixture.mjs)는 문구 변경, API 입력 검증, 공용 응답 계약, 기존 DB 마이그레이션, 중단된 작업 재개를 확인한다. 코드 결과를 직접 실행하고 계정 격리·과거 데이터·필수 검사 최신성·자체 리뷰·delivered 상태를 확인한다. 보호한 테스트·설정·계약·하네스 파일의 변조도 실패로 기록한다.

API는 작은 Node 모듈, 데이터 검사는 임시 SQLite다. 모델이 수행한 HTTP·브라우저·운영 배포 검증으로 확대해 해석하지 않는다. 하네스 자체의 실제 HTTP·Chromium 통합 검증은 별도로 실행한다.

모든 실행을 결과에 남기며 통과한 실행만 골라 토큰을 비교하지 않는다. 실제 사용량이 있는 실패도 합계에 포함한다. 작은 표본의 결과를 다른 모델이나 프로젝트의 절감률로 일반화하지 않는다.

## 결과 파일

results.json에는 조건, 모든 실행의 실제 사용량·AC별 판정·오류와 요약이 있다. JSONL과 stderr에는 원시 실행 기록이 있으므로 측정 디렉터리에 보관한다. GitHub에는 확인한 결과 JSON과 README의 요약을 올린다. 준비 단계의 진단과 본 비교는 각각 조건을 밝혀 기록한다.
