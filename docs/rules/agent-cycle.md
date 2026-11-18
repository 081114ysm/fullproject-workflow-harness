# 기능 설명 한 번으로 진행하는 에이전트 사이클

사용자는 기능을 자연어로 설명하고 승인 지점에서 판단한다. CLI 명령·이슈 본문·상태 JSON을 사용자에게 매번 작성하게 떠넘기지 않는다. 에이전트가 필요한 문서를 읽고 아래 작업을 수행한다. 이 문서는 하네스가 적용된 소비 앱의 절차이며 하네스 배포 원본을 수정하는 작업과 구분한다.

## 최초 실행

1. 프로젝트 지시·README·기존 구현을 읽고 `doctor`로 scripts/lockfile/브랜치를 확인한다.
2. 실제 스택과 기존 문서에서 확인되지 않은 값만 구조화된 질문으로 확정한다. 브랜치 전략, 영역 경로와 검사 명령, 디자인·API 원본, 테스트 DB와 지원 환경, GitHub 저장소와 CodeRabbit 사용 여부를 파일에 반영한다. 자동 QA를 사용할 앱은 [브라우저 시나리오](../adapters/browser-automation.md)와 출처 확인 규칙을 준비한다.
3. config를 검증하고 `setup-github.mjs --preview`로 준비할 템플릿·CodeRabbit 파일과 충돌을 확인한 뒤 프로젝트에 적용한다. 기존 파일은 보존하고 필요한 부분만 병합한다.
4. GitHub 모드에서는 connector 또는 인증된 `gh`로 실제 저장소·default·권한을 확인한다. CodeRabbit App 연결은 [연동 문서](../adapters/coderabbit.md)의 별도 초기 설정이다. YAML 파일 생성만으로 연결됐다고 보고하지 않는다.

## 매 기능의 자동 진행

| 순서 | 에이전트가 수행 | 사용자에게 보여줄 것 |
|---|---|---|
| 1 | `brief`로 재개 여부와 다음에 열 파일 확인 | 이미 진행 중인 작업이 있다면 현재 상태 |
| 2 | 관련 코드·화면·API·데이터 계약을 읽고 범위 하나로 이슈 생성 | 이슈 URL과 포함·제외 범위 |
| 3 | 통합 브랜치에서 기능 브랜치 생성, start --areas, 기획서·인수 조건·상태 작성 | 검토 가능한 기획서 링크 |
| 4 | 미결정 사항만 [짧은 인터뷰](interview.md)로 묻고 답변 재사용, 기획 반영 후 실제 승인 확인·기록 | 필요한 질문 1~3개와 검토 가능한 기획서. **기획 승인 게이트** |
| 5 | 승인 범위 구현, 의미 있는 테스트·커밋, 구현 계약 변경 분류 | 진행 중 중요한 발견과 변경 |
| 6 | 리뷰, 영향 영역의 API·DB·웹 검사, QA.md 자동 갱신 | 리뷰 결과와 기능별 QA.md·증거 링크 |
| 7 | qa-report로 최신성을 대조하고 diff·미검증·API 모드·롤백을 정리한 뒤 ready | **QA 확인·PR 승인 게이트**. 최신 QA.md를 보여주고 지적된 수정 반영 |
| 8 | 지시된 범위에서 push·PR 생성, 이슈 진행 동기화 | PR URL과 현재 CI·CodeRabbit 상태 |
| 9 | 현재 head의 CI와 실제 CodeRabbit 리뷰 확인, 지적 분류·수정 | 해결한 지적, 수용한 위험, 재검증 결과 |
| 10 | 머지 지시가 있을 때만 실제 머지·기록·이슈 종료 | 머지와 종료 확인. PR 전달만 요청됐다면 pr에 남김 |

각 단계의 이슈 진행 블록을 갱신한다. GitHub 도구가 쓰기 실패를 반환하면 성공 체크를 하지 않는다. 문서·검사 결과는 repo에, 이슈에는 현재 단계와 결과 링크를 남겨 세션이 바뀌어도 둘을 읽고 재개할 수 있게 한다.

기능 구현 요청 자체가 아직 작성하지 않은 기획서에 대한 승인은 아니다. 다만 사용자가 실제 범위와 기획서를 이미 승인했거나 특정 게이트 통과를 지시한 경우 같은 승인을 반복해서 요구하지 않는다. 응답 없음과 피드백을 승인으로 해석하지 않는다.

## 에이전트용 명령

아래 `H`와 `G`는 번들 안의 `scripts/harness.mjs`와 `scripts/github.mjs`를 뜻한다. 설치 위치는 SKILL.md 기준으로 해석하고 대상 앱 루트에서 실행한다.

```text
H brief → 최초 설정 또는 현재 작업 재개 여부와 읽을 경로 확인
G check
G issue-create --key auth-login-20261028 --title 로그인 오류 복구 --body-file 요청본문.md
이슈 번호 확인 → 기능 브랜치 → H start --id 42-auth-login --areas web,api,db --issue 실제URL
필요한 경우 H interview --from ... → 실제 응답 → H answer ...
기획서 작성 → 실제 승인 → H approve --gate plan ... → H advance --to implement
구현 → H run all --compact → H advance --to review → 실제 리뷰 기록
H advance --to qa → 브라우저가 필요한 경우 H browser-run --from qa/browser.json → H qa-report → H advance --to ready
QA 결과 보고 → 실제 PR 승인 → H approve --gate pr ...
범위에 맞춰 커밋·push → G pr-create --title ... --body-file PR본문.md
G pr-inspect → CI·CodeRabbit 지적 검토 → 필요하면 수정·재검증
지시에 따라 실제 머지 → G finalize → G issue-sync → G issue-close
```

`G pr-create`는 준비 조건을 확인하고 실제 PR의 base/head를 검증한 뒤 상태를 pr로 바꾼다. Git push·머지는 자동 실행하지 않는다. 해당 작업을 승인받은 에이전트가 수행한다. 댓글 재리뷰 명령은 사용자가 봇 리뷰 요청까지 지시한 범위에서만 보낸다.

에이전트는 QA 결과 보고에 `.project-workflow/features/{id}/QA.md` 링크를 포함한다. 자동 검사 실행 결과와 실제 브라우저 조작 후 기록한 내용을 구분한다. 실패·차단된 보고서도 문서에 남기되 통과로 처리하지 않는다. 사용자가 JSON이나 Markdown을 매번 직접 작성하도록 요구하지 않는다.

GitHub를 사용하지 않는 프로젝트는 ready 뒤 `H advance --to delivered`로 로컬 전달을 기록한다. 화면에 영향이 없는 기능은 예를 들어 `H start --id 기능ID --areas api,db`로 시작한다. 실제 변경 파일이 웹 영역에 매핑되면 웹까지 재기획한다.

## 사용자에게 보이는 예

```text
사용자: 주문 목록 검색을 구현해줘.
에이전트: 이슈 #42를 만들고 검색·빈 결과·오류 복구 기획서를 작성했어.
          이 문서의 범위를 승인하면 구현을 시작할게.
사용자: 이 범위로 진행해.
에이전트: 구현·리뷰·브라우저 검증 완료. Mock 검증이며 실제 연동은 아직 미검증이야.
          QA 보고서와 남은 제한을 확인해줘. PR 생성은 승인이 필요해.
사용자: 제한 확인했어. PR 만들어.
에이전트: PR #51 생성. 현재 head의 CI와 CodeRabbit 결과를 확인하고 있어.
          완료되면 결과와 남은 지적을 보고하고, 머지는 별도 지시를 기다릴게.
```

가상의 대화이며 실제 수행 기록이 아니다. 검증 결과에 따라 계속할 수 없는 부분은 구체적인 원인과 필요한 입력을 남긴다.
