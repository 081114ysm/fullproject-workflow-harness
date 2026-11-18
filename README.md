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

## 에이전트 출력 줄이기

착수·재개·단계 전환 때 `brief`로 현재 단계, 미완료 검사, 차단 사유와 다음에 읽을 문서 경로를 확인한다. 검사와 증거의 최신성은 현재 파일과 다시 대조한다. 상세 결과는 기능의 원본 기록에 보존한다.

```sh
node .agents/skills/fullproject-workflow-harness/scripts/harness.mjs brief
node .agents/skills/fullproject-workflow-harness/scripts/harness.mjs run all --compact
node .agents/skills/fullproject-workflow-harness/scripts/harness.mjs log --check api-integration --lines 30
```

`brief`는 미완료 검사 최대 12개, 차단 사유 최대 5개를 출력하며 생략 여부를 표시한다. 전체 목록은 `status --compact`로 확인한다. `log`는 끝부분을 최대 80줄·6,000자로 제한하고 잘린 여부와 원문 경로를 반환한다. `--compact` JSON은 한 줄로 출력한다. 실제 토큰 절감량은 사용하는 모델과 읽는 코드·문서의 양에 따라 달라진다.

## 검증

```sh
npm run verify
npm ci
npx playwright install chromium
npm run test:browser
```

브라우저 통합 검사는 로컬 HTTP 서버와 임시 SQLite를 사용해 검색 UI, 계정별 조회, 마이그레이션 결과를 확인한다. 소비 프로젝트는 자체 검사 명령과 테스트 환경을 설정한다. [검증 범위](docs/VERIFICATION.md)

기반 코드는 [Frontend Workflow Harness 1.1.0](https://github.com/081114ysm/frontend-workflow-harness/tree/ce1e5820a8c8eebb43e312b1be8772f9ab32d23b)이며 원본의 [MIT 라이선스](LICENSE)를 포함한다.
