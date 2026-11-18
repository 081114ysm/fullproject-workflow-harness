# 필요한 원문을 묶어서 읽기

작은 관련 파일을 한 번 읽으면 끝날 일을 함수별 조회 여러 번으로 나누지 않는다. 큰 파일만 심볼·줄 범위로 좁힌다. 호출부·공용 타입·테스트·API 계약이 판단에 필요하면 같은 묶음에 넣고, 새로운 판단이 필요한 경우 다음 조회에서 범위를 넓힌다. 읽는 줄 수뿐 아니라 전체 모델 usage·관찰 가능한 도구 항목 수·전달 후 수정 요청·AC 통과를 함께 비교한다.

아래 `H`는 설치된 번들의 `scripts/harness.mjs`다. 하네스 소스 자체에도 소비 앱의 승인 사이클 없이 사용할 수 있다.

## 첫 조회와 묶음

```text
H context read --task 42-orders --session work-01 --file apps/api/orders.ts --symbol parseLimit
```

첫 `read`가 기록을 자동으로 만든다. 별도 open·status 호출은 필요 없다. 활성 기능이 있으면 `--task`는 생략할 수 있다. 배포 원본처럼 활성 기능이 없는 작업은 ID를 지정한다. `--session`은 현재 모델 컨텍스트를 식별하는 이름이며 새 모델 세션에는 새 이름을 사용한다.

경로를 이미 알면 여러 파일과 호출부 검색을 한 번에 요청한다. 에이전트가 아래 JSON을 `.project-workflow/runtime/read-request.json`에 작성한다. 사용자가 직접 작성할 필요는 없다.

```json
{
  "reads": [
    { "file": "apps/api/orders.ts", "symbol": "parseLimit" },
    { "file": "tests/orders.test.ts" },
    { "source": "bundle", "file": "docs/rules/backend-contract.md" }
  ],
  "searches": [
    { "query": "parseLimit", "paths": ["apps/", "tests/"] }
  ]
}
```

```text
H context read --task 42-orders --session work-01 --from .project-workflow/runtime/read-request.json
```

요청 JSON 작성과 CLI 실행은 가능하면 같은 도구 호출에 묶는다. 외부 문자열을 셸 코드에 삽입하지 않는다. 같은 파일의 여러 범위는 한 결과로 합치고 이미 반환한 동일 구간은 다시 출력하지 않는다. 반환한 usage에 출력량과 잔여 예산이 있으므로 확인 목적의 status를 매번 호출하지 않는다.

## 선택 범위

- 선택 구간이 없는 4KiB·160줄 이하 파일은 전체를 한 번에 반환한다. 작은 파일에 symbol을 지정해도 존재를 확인한 뒤 전체를 반환한다. 명시적 range는 그대로 유지한다.
- JS·TS·JSX·TSX·MJS·CJS·MTS·CTS는 번들에 고정한 Babel AST를 사용한다. 함수·변수·클래스·메서드·타입 선언을 선택하며 클래스 메서드는 `OrderService.search`처럼 지정한다. 정규식으로 중괄호를 세지 않는다.
- 선택 심볼이 참조하는 같은 파일의 작은 최상위 선언·import를 1단계 후보로 함께 제공한다. 최대 8개이며 40줄·4KiB를 넘는 후보는 deferred에 남긴다. 완전한 타입 분석·동적 호출 그래프는 아니다. import된 외부 파일·권한·데이터 계약은 필요하면 별도로 확인한다.
- Python은 python3의 AST로 함수·클래스·선언 범위를 구한다. Python 미설치·구문 오류·미지원 언어는 명시적 줄 조회를 사용한다. 소스를 실행하지 않는다.
- Markdown의 ATX 제목(`#`)은 symbol로 선택한다. 코드 블록 안 제목은 무시한다. 큰 파일을 선택자 없이 요청하면 최대 24개 심볼·제목의 위치를 반환한다.
- 이름이 중복되거나 구문이 깨졌으면 추측하지 않고 오류·후보를 반환한다. `range: [시작, 끝]`은 1부터 세며 양 끝을 포함한다. CLI에서는 `--start 20 --end 70`을 쓴다. 함수가 예산보다 커도 중간을 조용히 자르지 않는다.

반환 단위는 완전한 줄이다. 같은 줄의 다른 코드도 함께 들어갈 수 있으며 미니파이된 한 줄 전체가 예산을 넘으면 거부한다. 이름이 같은 TypeScript 오버로드도 임의로 하나를 고르지 않는다.

검색은 정규식이 아닌 대소문자 구분 리터럴이다. `--query parseLimit --path apps/`로도 실행한다. 한 검색은 최대 160파일·4MiB·24개 일치를 조사한다. 제외·잘린 검색, 긴 줄의 잘린 snippet을 표시하므로 결과가 전체라고 가정하지 않는다. 기본 검색에서 설치 스킬·vendor·벤치마크 자료를 제외한다. vendor·벤치마크는 해당 경로를 명시하면 검색할 수 있다.

## 기록과 예산

기록은 `.project-workflow/runtime/context/{task}.json`에 저장하고 Git·제품 지문에서 제외한다. source·파일 경로·SHA-256·전달한 줄을 세션별로 기록한다. 파일이 바뀌면 다시 전달하고, 조회 중 변경되면 읽음 기록을 저장하지 않는다. 같은 내용의 검색 결과도 같은 컨텍스트에서 재출력하지 않는다. 기록은 읽기 증거를 인증하거나 실제 리뷰·테스트를 대신하지 않는다.

**읽었던 파일이 현재 모델의 기억에 남아 있다고 단정하지 않는다.** 새 모델 세션은 새 session 이름, 컨텍스트 압축 뒤에는 새 session 또는 다음 명령을 쓴다.

```text
H context reset --task 42-orders --session work-01 --reason 컨텍스트압축
```

reset은 전달 구간만 비우며 작업 누적 출력량을 되돌리지 않는다. 같은 작업의 여러 session도 누적 예산을 공유한다. 다른 활성 기능의 task로 예산을 우회할 수 없다. 브랜치가 다른 기록은 재사용하지 않는다.

프로젝트 설정의 선택적 `context.reading` 기본값은 다음과 같다. 오래된 설정에는 자동 적용한다.

설정은 새 작업의 초기 예산에 적용한다. 진행 중인 작업은 기록된 예산을 사용하며 expand로 변경 이유를 남긴다.

```json
{
  "perCallBytes": 24000,
  "totalBytes": 240000,
  "smallFileBytes": 4096,
  "smallFileLines": 160,
  "maxFiles": 8
}
```

1회 한도는 read 응답의 한 줄 JSON과 개행을 포함한 실제 UTF-8 바이트다. 누적 한도는 해당 작업에서 성공한 read 응답의 합계다. open·status·reset·expand 응답은 별도 controlCalls로 세며 이 바이트 예산에 포함하지 않는다. readCalls는 성공한 묶음 수, rejectedReads는 거부된 묶음 수다. codeBytes는 출력한 코드 조각, reusedBytes는 중복 생략으로 이번 요청에서 출력하지 않은 코드 조각의 바이트다. 실제 모델 토큰으로 환산하지 않는다.

예산 초과 시 내용·읽음 구간을 출력·저장하지 않는다. 먼저 묶음이나 범위를 조절하고, 필요한 검토를 위해 확장하면 이유를 남긴다. 매번 사용자에게 승인을 다시 받는 절차가 아니다.

```text
H context expand --task 42-orders --call-bytes 48000 --total-bytes 480000 --reason 공용계약과호출부검토
H context status --task 42-orders
```

1회 최대 128KiB·작업 최대 2MiB로 제한한다. 단일 입력 파일은 2MiB 이하 UTF-8 일반 파일만 허용한다. Git 추적·비무시 파일과 현재 기능 기록만 읽고 경로 탈출·symlink·바이너리는 거부한다. 지원 범위 밖 자료는 생략했다고 명시하고 필요한 다른 도구로 조사한다.

## 강제되는 경계와 평가

이 CLI로 나가는 소스 출력에는 제한이 적용된다. **Codex·Claude 등의 기본 셸/파일 도구를 차단하는 실행 환경은 아니다.** 일반 셸·다른 파일 도구를 쓰면 이 예산을 우회할 수 있다. 모든 읽기를 강제하려면 호스트가 허용하는 도구 전체를 중계하는 별도 실행 환경이 필요하다. 기존 도구를 사용할 경우에도 이 스킬의 범위·출력 최소화 원칙을 따른다.

`evaluate`는 실제 세션 usage와 함께 CLI가 노출한 명령·파일 수정·MCP·웹 검색 완료 항목 수, 재작업·AC, 읽기 기록이 있으면 readingMetrics를 수집한다. 일반 셸에서 직접 읽은 양은 readingMetrics로 알 수 없다. 계측이 없는 구버전의 읽기량은 0으로 간주하지 않는다. 전체 검증용 파일 해시는 계속 로컬에서 계산하며 모델에 전체 원문을 전달하지 않는다.

이 기능 추가 자체로 새 토큰 절감률을 주장하지 않는다. 합성 출력 비교와 실제 모델의 전체 usage 비교는 구분한다. [측정 정의](../BENCHMARKS.md)
