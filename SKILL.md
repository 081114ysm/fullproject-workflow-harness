---
name: fullproject-workflow-harness
description: 웹·API·DB 기능과 버그 수정을 기획 승인부터 구현·리뷰·QA·PR까지 진행한다. 단순 설명·문구 수정에는 전체 사이클을 시작하지 않는다.
license: MIT
---

# 기능 하나 개발하기

1. 대상 프로젝트 지시를 읽고 앱 루트에서 번들의 `scripts/harness.mjs brief`로 착수·재개 상태를 확인한다. 성공한 단계 전환 명령으로 새 단계가 확인됐으면 같은 상태 조회를 반복하지 않는다. 오류·범위 변경을 진단할 때 다시 조회한다. 첫 설정과 스택 변경 때 `doctor`를 사용한다.
2. `read.project`와 `read.bundle`은 **파일 경로 목록이며 명령이 아니다**. 각각 앱 루트와 스킬 폴더 기준이다. [읽기 도구](docs/rules/context-reading.md)로 필요한 원문을 한 묶음에 조회한다. 작은 파일은 전체를 한 번, 큰 파일은 심볼·범위로 읽는다. 첫 read가 기록을 만들므로 open·status를 반복하지 않는다. 새 모델 세션에는 새 session ID, 압축 뒤에는 reset을 사용한다. 같은 컨텍스트에 남은 동일 해시·구간은 다시 요청하지 않는다.
3. 요청의 경로·심볼과 직접 호출부·테스트부터 탐색한다. 기능 브랜치에서 `start --areas`로 영향 영역을 지정한다. 요청·계약·프로젝트 선호·기존 답변으로 확정되지 않은 결정만 [짧은 인터뷰](docs/rules/interview.md)로 묻는다. 질문이 없으면 바로 기획한다. 답변을 재사용하고 실제 기획을 승인받는다. 범위나 계약이 바뀌면 `replan --areas`로 돌아간다. 기존의 구체적인 승인 근거는 재사용한다.
4. `run all --compact`로 필수 검사를 실행한다. 실패하면 `log --check 이름 --lines 30`과 원문 경로의 오류 검색으로 원인을 찾는다. 요약의 생략 항목은 `status --compact`에서 확인한다.
5. 현재 코드의 리뷰·검사·해당 영역 QA를 기록하고 사용자에게 최신 `QA.md`를 전달한다. [커밋 규칙](docs/rules/git-conventions.md)에 따라 권한이 있는 기능 브랜치 커밋·push를 수행한다. PR·머지·배포는 실제 지시 범위에서 수행한다.

독립적인 파일 조회는 한 호출에 묶는다. 결과에 따른 새 판단이 필요 없는 확정된 명령 순서는 실패 시 중단하도록 연결할 수 있다. 예를 들어 검사 성공 뒤 리뷰 단계로 이동하는 두 명령을 묶되, 실패한 검사는 먼저 진단한다.

CLI 사용법은 `--help`와 해당 단계 문서로 확인한다. 문서에 있는 보고서 형식을 재확인하려고 하네스 구현·테스트 전체를 읽지 않는다. 오류 메시지와 문서로 해결되지 않을 때 관련 함수만 조사한다. 앱 코드·호출부·실제 diff의 리뷰와 필수 검증은 그대로 수행한다.

| 필요한 판단 | 참고 문서 |
|---|---|
| 초기 설정과 작업 선호 | [설정](docs/rules/project-setup.md) |
| 단계·승인 또는 상태 복구 | [흐름](docs/rules/workflow.md), [복구](docs/rules/progress.md). 원격 자동 진행은 [에이전트 사이클](docs/rules/agent-cycle.md) |
| 웹 또는 API·DB 계약 | [웹](docs/rules/frontend-contract.md), [백엔드](docs/rules/backend-contract.md) 중 해당 영역 |
| 리뷰와 QA | [리뷰](docs/rules/review.md), [공통 검증](docs/rules/verification.md). 화면은 [브라우저 QA](docs/rules/browser-qa.md)와 [실행 어댑터](docs/adapters/browser-automation.md) |
| GitHub 전달 | [GitHub](docs/rules/github.md). 필수 봇 리뷰가 있으면 [CodeRabbit](docs/adapters/coderabbit.md) |
| 기획·리뷰 작성 예시 | [주문 검색 예시](examples/order-search-plan.md). 예시를 실행·승인 증거로 복사하지 않는다. |

최신성·승인·원격 성공은 CLI와 실제 결과로 확인한다. 해시는 내용 변경을 감지하며 보고서의 진실성을 인증하지 않는다.
