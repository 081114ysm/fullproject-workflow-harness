# 주문 검색 풀스택 예제

로컬 브라우저에서 주문을 검색하면 실제 HTTP API가 임시 SQLite를 조회한다. 예제의 고정 세션은 테스트 계정 두 개의 접근 경계를 확인하기 위한 값이다. 서버는 loopback에만 바인딩한다.

| 인수 조건 | 검사 |
|---|---|
| AC-01 · 주문 접두사로 내 주문 검색 | Chromium과 실제 API 요청 |
| AC-02 · 다른 계정 주문은 빈 결과 | Chromium 및 HTTP 테스트 |
| AC-03 · 검색 입력에 키보드로 접근 | Chromium |
| AC-04 · 미인증과 잘못된 검색어 처리 | [API 테스트](order-search/api/orders.test.mjs) |
| AC-05 · 인덱스 추가 후 기존 데이터와 조회 보존 | [DB 테스트](order-search/db/migration.test.mjs) |

## 빠른 검증

하네스 저장소에서 실행한다. Chromium 통합 테스트가 임시 Git 프로젝트를 만들고 예제의 API 검사, DB 검사, 브라우저 검사를 하네스 CLI로 실행한다.

```sh
npm ci
npx playwright install chromium
npm run test:browser
```

서버를 직접 실행하려면 `node examples/order-search/api/server.mjs`를 실행하고 `http://127.0.0.1:4317`을 연다. `ORDER`는 `ORDER-101`을 보여주고, 다른 테스트 계정의 `ORDER-102`는 빈 결과가 된다.

## 기능 흐름에 적용

[예제 설정](order-search/project.example.json)을 앱 루트의 `project-harness.config.json`에 적용한다. 앱과 하네스 설정을 통합 브랜치에 준비하고 기능 브랜치를 만든다. 예제는 GitHub를 사용하지 않는 설정이므로 로컬 전달까지 실행할 수 있다.

```text
start --id 42-order-search --areas web,api,db
기획서와 실제 승인 근거 작성 → approve --gate plan … → advance --to implement
구현 → run all --compact → advance --to review
record --kind review --file … → advance --to qa
browser-run --from qa/browser.json → qa-report → advance --to ready
advance --to delivered
```

`browser-run`에는 앱에서 접근할 수 있는 Playwright와 Chromium이 필요하다. 예제의 [브라우저 시나리오](order-search/qa/browser.json)는 기본 포트 4317을 사용한다. 포트를 바꿀 경우 base URL과 API rule의 origin을 함께 바꾼다.

GitHub 사용 프로젝트에서는 [GitHub 절차](../docs/rules/github.md)에 따라 PR 승인, 생성, CI 확인과 머지 기록을 진행한다. 테스트의 합성 승인·리뷰는 실제 사용자 지시와 별도로 취급한다.
