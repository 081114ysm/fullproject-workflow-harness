# Full Project Workflow Harness

웹 화면, 백엔드 API, DB 변경을 기능 하나의 승인·구현·리뷰·QA·PR 흐름으로 관리하는 설치형 스킬과 Node CLI다. 대상 앱의 언어와 검사 도구는 설정에서 지정한다.

```text
plan → implement → review → qa → ready → pr → done
                                           ↳ 현재 PR의 CI·리뷰와 실제 머지 확인
                                   ↳ delivered (로컬 모드)
```

## 설치

Node.js 22 이상과 Git이 필요하다. GitHub 연동에는 대상 저장소 권한과 인증된 `gh` 또는 GitHub 연결 도구가 필요하다. 이 배포 원본은 비공개 저장소다.

```sh
gh repo clone 081114ysm/fullproject-workflow-harness
cd fullproject-workflow-harness
node scripts/install.mjs --target /path/to/project
```

Codex는 대상 프로젝트의 `.agents/skills/fullproject-workflow-harness/`에 설치한다. Claude Code는 `--host claude`를 지정한다. 설치기는 기존 앱 파일과 지시 파일을 보존한다.

대상 저장소 루트에서 실행한다.

```sh
node .agents/skills/fullproject-workflow-harness/scripts/harness.mjs doctor
node .agents/skills/fullproject-workflow-harness/scripts/harness.mjs init
# project-harness.config.json의 영역·경로·명령을 실제 프로젝트에 맞게 설정
node .agents/skills/fullproject-workflow-harness/scripts/harness.mjs configure --from project-harness.config.json
```

[프로젝트 설정](docs/rules/project-setup.md)에서 환경, 테스트 DB, CI 이름을 맞춘다. GitHub 템플릿이 필요하면 번들의 `scripts/setup-github.mjs --preview`로 변경 내용을 확인한다. CodeRabbit을 필수로 설정할 경우 해당 저장소에 [GitHub App 연결](docs/adapters/coderabbit.md)이 필요하다.

## 기능 하나 실행

> `$fullproject-workflow-harness`로 주문 검색을 구현해줘. 계정별 주문 격리와 기존 DB 데이터 보존까지 인수 조건에 포함하고, 기획서부터 만들어줘.

에이전트가 계획·근거·QA 보고서·PR 작업을 처리한다. 아래는 에이전트가 사용할 명령의 예다.

| 단계 | 명령과 결과 |
|---|---|
| 착수 | 기능 브랜치에서 `start --id 42-order-search --areas web,api,db` |
| 승인·구현 | `approve --gate plan --by 승인자 --file 근거.md` 후 `advance --to implement` |
| 검사·리뷰 | `run all --compact` 실행 후 현재 diff를 검토하고 `record --kind review --file 보고서.json` |
| QA | 필요한 경우 `browser-run --from qa/browser.json`. `qa-report`와 `brief`에서 실행 결과와 차단 사유 확인 |
| 전달 | `advance --to ready` 후 실제 PR 생성 권한을 기록하고 GitHub helper로 PR 생성. 로컬 모드는 `advance --to delivered` |
| 완료 | `github.mjs finalize`로 실제 머지와 현재 PR 커밋의 필수 CI·리뷰 확인 |

`scope`에서 공통 검사와 영역별 검사를 정한다. 공용 계약처럼 여러 영역에 매핑된 경로는 해당 영역을 모두 요구한다. 작업 트리, 스테이징 영역, 커밋, 새 파일을 확인한다. 기획에 없는 영역이 감지되면 `replan --areas … --reason …`으로 승인 범위를 다시 잡는다. 매핑이 없는 경로도 완료를 막는다.

결과는 `.project-workflow/features/{id}/`에 저장한다. `QA.md`는 승인, 필수 검사, 브라우저 증거, 남은 차단 조건을 보여준다. 소스·기획·설정·증거를 바꾸면 기존 결과는 재검증이 필요하다. Mock 브라우저 결과와 실제 API 연동을 별도로 기록한다.

[에이전트 흐름](docs/rules/agent-cycle.md) · [백엔드 계약](docs/rules/backend-contract.md) · [실행 가능한 주문 검색 예제](examples/order-search.md)

## 구현 전에 필요한 것만 질문

요청·기존 코드·계약·프로젝트 선호에서 확인되지 않은 결정만 한 번에 최대 3개 묻는다. 이미 답한 항목은 재사용하고, 질문이 없으면 바로 기획한다. 추천과 선택에 따른 차이를 보여주되 응답을 받기 전 구현하지 않는다. 답변을 기능별 근거에 연결하며 답변이 바뀌면 기존 승인·검증은 만료된다. [인터뷰 명령과 기록](docs/rules/interview.md)

개발은 `codex/<type>-<작업명>` 기능 브랜치에서 진행하고 `feat(api): …`, `fix: …`, `docs: …` 형식으로 커밋한다. 기능 브랜치에 push하고 검증·리뷰가 끝난 PR을 마지막에 main으로 머지한다. 머지는 사용자 지시 범위에서 수행한다. [규칙과 CI 검사](docs/rules/git-conventions.md)

## 에이전트 출력 줄이기

착수·재개·오류 진단 때 `brief`로 현재 단계, 미완료 검사, 차단 사유와 다음에 읽을 문서 경로를 확인한다. 검사와 증거의 최신성은 현재 파일과 다시 대조한다. 상세 결과는 기능의 원본 기록에 보존한다.

```sh
node .agents/skills/fullproject-workflow-harness/scripts/harness.mjs brief
node .agents/skills/fullproject-workflow-harness/scripts/harness.mjs run all --compact
node .agents/skills/fullproject-workflow-harness/scripts/harness.mjs log --check api-integration --lines 30
```

`brief`는 미완료 검사 최대 12개, 차단 사유 최대 5개를 출력하며 생략 여부를 표시한다. 전체 목록은 `status --compact`로 확인한다. `log`는 끝부분을 최대 80줄·6,000자로 제한하고 잘린 여부와 원문 경로를 반환한다. `--compact` JSON은 한 줄로 출력한다. 실제 토큰 절감량은 사용하는 모델과 읽는 코드·문서의 양에 따라 달라진다.

## 필요한 문서와 작업 템플릿

v0.5는 `context read`로 관련 코드·문서·호출부 검색을 한 응답에 묶는다. 작은 파일은 한 번에 읽고 큰 JS·TS·JSX·Python 파일과 Markdown 문서는 심볼·제목·줄 범위로 좁힌다. 첫 조회가 세션 기록을 자동 생성하며, 같은 해시·구간은 재출력하지 않는다. 새 세션·컨텍스트 압축 뒤에는 다시 제공하고 누적 예산은 유지한다. [명령·기록·예산과 강제 범위](docs/rules/context-reading.md)

```sh
node scripts/harness.mjs context read --task orders --session work-01 --file apps/api/orders.ts --symbol parseLimit
node scripts/harness.mjs context read --task orders --session work-01 --from .project-workflow/runtime/read-request.json
```

위 명령은 배포 원본 기준이며 소비 앱은 설치 경로의 scripts/harness.mjs를 쓴다. 각 read의 JSON 출력과 작업 누적 출력 예산을 적용하고, 실패·생략·미지원 문법을 표시한다. 일반 셸·다른 파일 도구를 차단하거나 모델의 전체 토큰을 제한하는 기능은 아니다. 실제 토큰·관찰 가능한 도구 항목 수·외부 채점 후 수정 요청·AC를 함께 비교하며 **이번 변경의 새 모델 토큰 절감률은 아직 측정하지 않았다.**

영역별 `references`에 계약 문서를 연결하면 `brief`가 기획 영역과 실제 변경 영역에 맞는 문서를 선택한다. 선택 이유와 SHA-256을 제공하므로 같은 세션에서 이미 확인한 동일 문서의 재독을 줄일 수 있다. 웹 QA 문서는 웹 검증이 필요한 단계에 추가로 선택한다.

```json
{
  "api": {
    "paths": ["apps/api/", "packages/contracts/"],
    "checks": ["api-integration"],
    "references": ["docs/api-contract.md"]
  }
}
```

이 예시는 `scope.areas` 안의 API 영역이다. 연결한 문서는 실제 저장소의 일반 파일이어야 하며 코드 지문에 포함돼야 한다. 문서 내용이 바뀌면 이전 검사 증거가 만료된다.

작업 선호는 [초기 설정 템플릿](docs/templates/project-profile.md)에서 이미 확인한 내용을 먼저 정리하고, 확정한 문서를 `context.profile`로 연결한다. 기획·리뷰·QA는 [주문 검색 작성 예시](examples/order-search-plan.md)를 참고한다. 검사 명령은 설정에서, 승인·최신성·단계 판정은 CLI에서 관리한다. 에이전트는 필요한 문서와 원문 증거를 확인한다.

## 세션 전체 사용량과 품질 측정

토큰 비교는 실제 `codex exec --json`이 구현과 도구 호출을 끝낸 뒤 반환한 usage를 사용한다. 각 과제의 모델 세션 전체를 측정하며 입력·캐시 입력·출력을 기록한다. 총 토큰은 입력 + 출력으로 계산한다. 캐시 입력은 입력의 일부이므로 다시 더하지 않는다. [집계 정의와 재현 절차](docs/BENCHMARKS.md)

```sh
npm run evaluate -- --baseline b90eb01 --model gpt-5.6-sol --effort medium --repeats 1 --out /tmp/harness-comparison
node scripts/session-metrics.mjs /tmp/harness-comparison/copy-1-baseline.jsonl
```

모델 실행은 로그인한 계정의 사용량을 소비한다. 같은 앱 코드와 요청을 두 버전에 제공하고, 외부 채점기가 결과 코드·인수 조건·필수 검사 최신성·자체 리뷰·전달 상태를 확인한다. 테스트·설정·계약·설치된 하네스를 바꾸면 실패로 기록한다. 일반 검증과 CI는 모델을 호출하지 않는다.

### 2026-11-18 본 비교 결과

이 비교는 인터뷰 도입 전 v0.3까지의 결과다. 질문·답변부터 완료까지의 새 비교는 [인터뷰 측정 모드](docs/BENCHMARKS.md#질문답변부터-전달까지-비교)로 별도 측정한다.

기존 v0.2.0 커밋 b90eb01과 개선 v0.3.0 커밋 f3fc30f를 비교했다. Codex CLI 0.149.1, gpt-5.6-sol, reasoning medium, Node v24.16.0 조건에서 과제마다 한 쌍씩 총 10개 모델 세션을 실행했다. 각 쌍은 같은 앱 시작 코드와 요청을 사용했다. [세션별 사용량·품질 판정 원본](docs/benchmarks/session-comparison-2026-11-18.json)

| 지표 | 기존 v0.2.0 · 5세션 | 개선 v0.3.0 · 5세션 |
|---|---:|---:|
| 입력 토큰 · 캐시 포함 | 2,459,508 | 2,343,071 |
| 위 입력 중 캐시 토큰 | 2,319,616 | 2,199,296 |
| 비캐시 입력 토큰 | 139,892 | 143,775 |
| 출력 토큰 | 24,790 | 24,318 |
| 총 토큰 · 입력 + 출력 | 2,484,298 | 2,367,389 |
| 외부 품질 검사 통과 | 5/5 | 5/5 |
| 실패 종료 명령 수 | 7 | 1 |
| 모델 세션 소요 시간 합계 | 923.1초 | 620.3초 |

이 표본에서 총 토큰은 **4.71% 감소**했다. 다음 표의 품질은 기존 / 개선 순서다.

| 과제 | 기존 총 토큰 | 개선 총 토큰 | 토큰 변화 | 품질 |
|---|---:|---:|---:|---|
| 문구 수정 | 609,152 | 526,466 | 13.57% 감소 | 통과 / 통과 |
| API 입력 검증 | 518,375 | 439,535 | 15.21% 감소 | 통과 / 통과 |
| 공유 계약 변경 | 430,654 | 423,357 | 1.69% 감소 | 통과 / 통과 |
| DB 마이그레이션 | 564,414 | 557,692 | 1.19% 감소 | 통과 / 통과 |
| 작업 재개 | 361,703 | 420,339 | 16.21% 증가 | 통과 / 통과 |

작업 재개 과제는 개선판의 토큰이 16.21% 증가했다. 비캐시 입력도 합계에서 139,892 → 143,775로 증가했으므로 비용 절감을 확인한 결과로 해석하지 않는다.

입력은 CLI가 보고한 전체 작업의 누적 사용량이다. 각 내부 호출에서 다시 제공된 컨텍스트와 캐시 입력을 포함하므로 작은 수정에서도 누적값이 클 수 있다. 실패 종료 명령 수는 재시도 횟수와 동일한 지표가 아니다.

각 과제·버전당 1회, 모델 1종, 작은 합성 Node·SQLite 프로젝트의 결과다. 캐시와 서버 응답 시간의 영향이 있고, 공유 계약 과제에서는 개선판의 실행 시간이 더 길었다. 다른 프로젝트나 모델의 절감률과 속도까지 보장하는 근거로 확대하지 않는다. 이 작업을 관리한 채팅의 토큰과 환경 준비·외부 채점 시간은 본 비교에서 별도다.

본 비교 전에 지원 모델 진단과 개발 중 예비 실행을 수행했다. 로컬 설정의 gpt-6.1-sol은 CLI 계정에서 거부돼 사용량을 얻지 못했고, 지원을 확인한 CLI 기본 모델 gpt-5.6-sol을 본 비교의 양쪽에 고정했다. 다른 추론 수준과 개발 중 스냅샷을 사용한 예비 실행은 위 10개 세션과 분리했다.

과거의 50,862 → 500바이트는 v0.2.0에서 큰 합성 브라우저 보고서 한 건의 상태 출력을 줄인 값이다. 위 표는 실제 모델 세션의 토큰 사용량이며 단위와 측정 범위가 다르다.

### 2026-11-18 질문·답변 포함 초안 실측

기존 v0.3 커밋 f3fc30f와 인터뷰를 추가한 작업 중 스냅샷을 비교했다. 초안의 인터뷰 런타임·SKILL.md는 a62038c와 같고 문서 등의 차이는 원본 JSON에 기록했다. Codex CLI 0.149.1, gpt-5.6-sol, reasoning medium, Node v24.16.0에서 과제마다 한 쌍씩 실행했다. 6개 기능 파이프라인·12개 fresh exec이며 질문 조사부터 답변을 전달받은 구현·검사·리뷰·QA·delivered까지 합쳤다. [단계별 사용량·AC 판정·원시 로그 해시](docs/benchmarks/interview-draft-2026-11-18.json)

| 지표 | 기존 · 3기능 | 인터뷰 초안 · 3기능 |
|---|---:|---:|
| 입력 토큰 · 캐시 포함 | 2,138,616 | 1,869,860 |
| 위 입력 중 캐시 토큰 | 1,998,464 | 1,710,464 |
| 비캐시 입력 토큰 | 140,152 | 159,396 |
| 출력 토큰 | 28,976 | 22,706 |
| 총 토큰 · 입력 + 출력 | 2,167,592 | 1,892,566 |
| 위 총량 중 질문 조사 단계 | 484,394 | 336,361 |
| 인수 조건·전달·질문 선택성 통과 | 3/3 | 3/3 |
| 전달 후 외부 채점에 따른 수정 요청 | 0 | 0 |
| 실패 종료 명령 수 | 6 | 3 |

이 초안 표본의 총 토큰은 **12.69% 감소**했다. 외부 AC·전달 검사는 양쪽 모두 첫 전달에서 3/3 통과했다. 반면 비캐시 입력은 **140,152 → 159,396으로 증가**했으므로 청구 비용 절감을 확인한 결과는 아니다.

| 과제 | 기존 총 토큰 | 인터뷰 초안 총 토큰 | 변화 | 품질 · 기존 / 초안 |
|---|---:|---:|---|---|
| 문구 결정 후 변경 | 581,442 | 808,339 | 39.02% 증가 | 통과 / 통과 |
| 기존 API 계약 재사용 | 771,682 | 590,728 | 23.45% 감소 | 통과 / 통과 |
| DB 메모 마이그레이션 | 814,468 | 493,499 | 39.41% 감소 | 통과 / 통과 |

문구 과제는 39.02% 증가했다. 실제 로그에서 질문 ID 형식 오류 뒤 하네스 소스·테스트를 추가 탐색한 실행을 확인했다. 후속 수정에서 `_` ID 허용, 제한된 질문 출력, 파일 경로와 명령의 구분, 리뷰 보고서 형식과 단계 명령 안내를 보완했다. 만료 답변이 여러 개여도 순서대로 복구할 수 있다.

**최신 수정판의 절감률은 아직 확인하지 못했다.** 커밋 931ae47을 고정한 재측정은 Codex CLI 계정 사용량 한도로 중단됐다. 기존판 문구 파이프라인 421,901토큰은 완료됐지만 질문 선택성은 실패했고, 상대편은 완료 usage가 없어 `null`로 기록했다. 0토큰으로 간주하거나 절감률을 계산하지 않았다. 질문 단계 실패 시 후속 모델 호출을 중단하는 회귀 검사도 추가했다. [실패·중단 기록](docs/benchmarks/interview-interrupted-2026-11-18.json)

재측정에는 양쪽 모두 같은 앱 지시와 메모리 SQLite 안내를 제공했다. 초안과 재측정은 fixture 안내가 다르므로 두 실험 사이의 변화 전체를 하네스 개선 효과로 해석하지 않는다.

각 과제·버전당 1회인 작은 합성 표본이다. 양쪽 모두 질문·응답 단계를 거치므로 인터뷰를 하지 않는 방식과의 인과 비교는 아니다. 재작업 수는 전달 후 외부 채점에 따른 수정 요청이며 내부의 모든 재작업을 뜻하지 않는다. 기존 4.71%와 새 수치를 합산하거나 모든 모델·실제 서비스의 절감률로 일반화하지 않는다. 이 작업을 관리한 채팅과 측정 준비·진단 사용량은 별도다.

## 검증

```sh
npm run verify
npm ci
npx playwright install chromium
npm run test:browser
```

브라우저 통합 검사는 로컬 HTTP 서버와 임시 SQLite를 사용해 검색 UI, 계정별 조회, 마이그레이션 결과를 확인한다. 소비 프로젝트는 자체 검사 명령과 테스트 환경을 설정한다. [검증 범위](docs/VERIFICATION.md)

기반 코드는 [Frontend Workflow Harness 1.1.0](https://github.com/081114ysm/frontend-workflow-harness/tree/ce1e5820a8c8eebb43e312b1be8772f9ab32d23b)이며 원본의 [MIT 라이선스](LICENSE)를 포함한다.
