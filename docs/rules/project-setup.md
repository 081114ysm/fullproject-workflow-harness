# 최초 설정과 스택 변경

사용할 때마다 긴 인터뷰를 반복하지 않는다. 실제 코드·문서·사용자 지시에서 알아낼 수 있는 값은 먼저 확인하고, 결정되지 않은 필수 항목만 묻는다. 이 번들은 앱의 패키지나 설정을 자동 교체하지 않는다.

## 확인 순서

1. 프로젝트 AGENTS/CLAUDE 지시, README, 개발 문서.
2. `package.json`과 실제 lockfile. `packageManager`, Node 버전, monorepo workspace·앱 경로.
3. 웹 앱, API·워커 진입점, 공유 계약, DB 마이그레이션, 테스트 데이터와 CI 설정.
4. Git 리모트·default·통합 브랜치, 디자인과 API 원본, 배포·인증 환경.

```sh
node scripts/harness.mjs doctor
node scripts/harness.mjs init
```

생성된 `project-harness.config.json`은 `configured: false`인 예시다. 명령을 실제 프로젝트에 맞게 수정한 뒤에만 활성화한다.

```sh
node scripts/harness.mjs configure --from project-harness.config.json
```

## 확정할 값

| 값 | 판단 근거 |
|---|---|
| integrationBranch / defaultBranch | 실제 팀 전략과 리모트. 무조건 main으로 정하지 않는다 |
| branchPrefix | 기본 codex/. 기존 팀 규칙이 있으면 따른다 |
| checks | 실제 argv, 앱 기준 cwd, 제한 시간. shell 구문 대신 인자 배열 |
| scope | `commonChecks`와 `areas`에서 공통 검사와 영향 영역을 선언 |
| scope.areas.*.references | 해당 영역의 실제 계약 문서 경로. 기획과 변경에서 선택한 영역만 brief에 표시 |
| reviewMode | self 또는 independent. 후자는 독립 검토 도구·사람을 실제로 사용할 때만 |
| requireLiveApi | 브라우저가 필요한 작업에서 실제 API 관측을 필수로 삼을지 |
| requireCi | CI 필수 여부. false여도 'CI 통과'라고 보고할 수는 없음 |
| github | 기본 GitHub 모드 여부와 실제 owner/repo. 로컬 전용이면 enabled: false |
| github.requiredChecks | `requireCi: true`인 GitHub 모드의 필수 check run 이름과 GitHub App slug. 기능 착수와 PR 생성 전에 확인한다 |
| qa.automationRequired | 화면 QA에 수기 보고서 대신 `browser-run` 증거를 요구할지 |
| codeRabbit.required | 현재 PR head의 실제 CodeRabbit 리뷰를 완료 조건으로 삼을지 |
| approval | 기존 지시를 포함해 승인 근거를 요구할 단계 |
| context | framework, packageManager, designSource, apiSource, 지원 브라우저, viewports |

작업 선호는 [선호 템플릿](../templates/project-profile.md)을 기준으로 기존 지시부터 확인한다. 확정한 파일을 `context.profile`로 연결하면 brief가 위치와 해시를 보여준다. 매 기능마다 인터뷰를 반복하지 않는다. 선호와 계약의 원문은 Git 지문에 포함되는 파일로 관리한다. 명령과 영역은 설정에서, 승인·검사 판정은 CLI에서 관리한다.

영역에 `"references": ["docs/api-contract.md"]`를 지정하면 현재 기획과 실제 변경 영역에 해당하는 문서만 선택한다. 선택 이유와 SHA-256을 제공하므로 같은 세션에서 이미 확인한 동일 내용은 재독을 줄일 수 있다. 존재하지 않거나 Git에서 무시한 파일, 심볼릭 링크는 실행·검증 근거로 사용하지 않는다.

`configure`는 schema와 경로를 확인할 뿐 명령의 안전성·유효성이나 API 접근을 증명하지 않는다. 검토한 저장소의 명령만 실행한다. 명령 결과가 설정과 다르면 해당 검사부터 고친다.

## 경로와 검사 연결

- `scope.areas`의 각 영역은 `paths`, `checks`, 선택적인 `browser`를 가진다. 경로는 Git 루트 기준 파일 또는 `/`로 끝나는 디렉터리다. glob은 사용하지 않는다.
- 예를 들어 `packages/contracts/`는 웹과 API 두 영역에, `db/`는 DB와 API 두 영역에 등록할 수 있다. 루트 설정과 CI·lockfile도 영향을 받는 영역에 연결한다.
- 모든 검사 ID는 루트 `checks`에 정의한다. 영역은 자체 검사, 브라우저 QA, 공통 검사 중 하나 이상의 완료 조건을 가져야 한다. 브라우저가 없는 서버 저장소에는 뷰포트 설정이 필요 없다.
- 작업 트리, 스테이징 영역, 새 파일과 통합 브랜치 분기점 이후 커밋을 비교한다. 매핑되지 않은 경로와 기획 밖 영역은 `status --compact`에 표시된다. 새 작업에 들어가기 전에 초기 설정과 설치 번들을 기준 브랜치에 준비한다.
- 기존 단일 웹 프로젝트 방식으로 설정하려면 `scope`를 생략하고 `lint`, `typecheck`, `test`, `build` 또는 항목별 `notApplicable` 사유를 지정한다. 이때만 `--qa non-ui --reason …`를 사용할 수 있다.

모노레포는 `cwd: "apps/web"`와 루트 패키지 매니저의 filter 인자를 실제 구조에 맞춰 사용한다. 실행하는 프로젝트와 `--root`가 같아야 한다. 설정을 바꾸면 기존 승인·검증 기록은 무효가 된다.

선택 도구는 [어댑터 목록](../adapters/README.md)에서 필요한 것만 적용한다. 안 쓰는 어댑터를 삭제하며 core 링크를 깨뜨리지 않는다.

자동 QA와 실제 API 출처 확인을 설정하려면 [브라우저 자동화](../adapters/browser-automation.md)를 따른다. 로그인, 테스트 데이터, 검증 URL·시나리오, 응답 출처 규칙은 프로젝트가 제공한다.

프론트엔드 하네스를 쓰던 프로젝트에는 이 번들을 별도 스킬로 설치한다. 새 설정 파일을 작성하고 이전 진행 기록은 원래 하네스에서 마무리한다.

최초 설정은 에이전트가 수행한다. GitHub 모드라면 `github.mjs check`로 대상과 default를 대조하고 `setup-github.mjs`로 템플릿·CodeRabbit 파일을 준비한다. 3단계 전략은 integrationBranch를 dev, defaultBranch를 main 등 실제 값으로 지정한다. 라벨은 기존 것을 재사용하고 필요하다고 합의한 경우에만 추가한다. 사용하지 않는 dev/staging 브랜치를 형식적으로 만들지 않는다.
