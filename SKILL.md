---
name: fullproject-workflow-harness
description: 웹·API·DB 기능과 버그 수정을 기획 승인부터 구현·리뷰·QA·PR까지 진행한다. 단순 설명·문구 수정에는 전체 사이클을 시작하지 않는다.
license: MIT
---

# 프로젝트 기능 개발

대상 프로젝트 지시를 확인하고, 착수·재개·단계 전환 때 앱 루트에서 번들의 `scripts/harness.mjs brief`를 실행한다. 현재 단계, 미완료 검사, 차단 사유와 읽을 파일 경로가 나온다. 같은 단계의 매 편집마다 반복하지 않는다. 처음 설정하거나 스택이 바뀔 때 `doctor`를 실행한다.

요청에 나온 화면·경로·심볼부터 `rg`로 찾고 일치한 코드 주변만 연다. 구현 파일, 직접 영향받는 호출부와 관련 테스트부터 본다. 확인할 계약이나 의존성이 생길 때만 범위를 넓힌다. 변경은 승인 범위에 필요한 파일로 제한하고, 제출 전에 변경 파일 목록으로 무관한 변경이 섞였는지 확인한다.

`brief.read.project`는 앱 루트 기준, `brief.read.bundle`은 설치된 스킬 폴더 기준 경로다. 필요한 문서와 해당 영역의 절을 아래 표에서 선택한다. 같은 세션에서 읽은 계약·기획·문서는 내용이나 판단이 바뀔 때 다시 확인한다.

| 상황 | 읽을 문서 |
|---|---|
| 첫 설정·스택 변경 | [프로젝트 설정](docs/rules/project-setup.md) |
| 기능 시작·복구 | [자동 사이클](docs/rules/agent-cycle.md) 또는 [진행 복구](docs/rules/progress.md) |
| 화면 계약 변경 | [프론트엔드 계약](docs/rules/frontend-contract.md) |
| API·권한·DB 변경 | [백엔드 계약](docs/rules/backend-contract.md) |
| diff 검토·QA | [리뷰](docs/rules/review.md), [검증](docs/rules/verification.md). 자동 브라우저 실행 시 [어댑터](docs/adapters/browser-automation.md) |
| GitHub 전달 | [GitHub 운영](docs/rules/github.md). 봇 리뷰 시 [CodeRabbit](docs/adapters/coderabbit.md) |

`scope`가 설정된 프로젝트에서는 `start --areas`에 예상 영향 영역을 지정한다. 변경 경로에 기획 밖 영역이 감지되면 계약과 범위를 검토하고 `replan --areas`로 재승인받는다. 필수 검사는 `run all --compact`로 실행한다. 실패하면 `log --check 검사이름 --lines 30`으로 끝부분을 확인하고, 원인이 없으면 표시된 로그 경로에서 `rg -n`으로 오류를 찾는다. 요약에 생략 표시가 있거나 상세 근거가 필요할 때 `status --compact` 또는 해당 원문을 읽는다.

하나의 기능을 기획 승인 범위 안에서 구현한다. 계약 변경 시 재승인받고, 코드·기획·설정 변경 뒤에는 만료된 증거를 재사용하지 않는다. 검증하지 않은 항목은 미검증으로 남긴다. PR·머지 등 원격 작업은 사용자 지시 범위를 따른다.
