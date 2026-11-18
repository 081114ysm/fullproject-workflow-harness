# 커밋과 기능 브랜치

기획서를 포함해 수정 전에 기능 브랜치를 만든다. 배포 원본의 기본 형식은 `codex/<type>-<작업명>`이다. 예: `codex/feat-order-search`, `codex/fix-account-isolation`, `codex/docs-setup`. 소비 앱에서는 `branchPrefix`와 팀 규칙을 따른다. 통합 브랜치와 기본 브랜치에서 기능을 시작하지 않는다.

[Brachio의 브랜치](https://github.com/4n5rud/Brachio/branches)와 커밋에서 확인한 `feat/…`, `fix/…`, `docs/…`, `chore/…` 분류와 `feat: …` 제목 방식을 참고했다. 이 하네스의 Codex 작업 브랜치는 기본 접두사 `codex/`를 유지한다.

## 메시지

`type(scope): 변경 목적`을 사용한다. scope는 선택이고 제목은 100자 이내다. 변경 파일 나열보다 해결한 문제나 결과를 적는다.

| type | 용도 | 예 |
|---|---|---|
| feat | 새 기능 | `feat(api): validate order search limit` |
| fix | 버그 수정 | `fix(auth): isolate orders by account` |
| docs | 문서 | `docs: explain interview token measurements` |
| refactor | 동작을 유지하는 구조 개선 | `refactor(qa): share readiness checks` |
| test | 테스트 | `test(db): cover migration data preservation` |
| chore | 유지 관리 | `chore: bump harness to 0.4.0` |
| ci / build | CI·빌드 | `ci: validate feature commit messages` |
| perf | 성능 | `perf(context): avoid repeated report output` |
| revert | 변경 취소 | `revert: remove broken migration` |

한국어 목적도 허용한다. 호환성이 깨지면 `feat(api)!: …`처럼 `!`를 붙이고 본문에 영향과 전환 방법을 적는다. `update`, `수정`, `작업 완료`만 쓰는 제목은 피한다. 커밋은 하나의 검토 가능한 목적과 관련 검증으로 묶는다. 과거 커밋과 타인의 이력은 재작성하지 않는다.

## 전달 순서

```sh
git switch -c codex/feat-order-search
# 기획·구현·리뷰·QA
git add 확인한파일
git commit -m 'feat(api): add account-scoped order search'
node scripts/git-policy.mjs --base main
git push -u origin HEAD
```

명령 경로는 배포 원본 기준이다. 소비 앱에서는 설치된 번들의 `scripts/git-policy.mjs`를 사용한다. 검사기는 설정의 브랜치 접두사와 보호 브랜치, base 이후 일반 커밋 제목을 검사한다. 병합 커밋은 제외한다. 이 배포 원본의 CI에도 적용한다.

개발 중에는 기능 브랜치로만 push하고, 완료된 변경의 PR·현재 head의 CI·리뷰를 확인한 후 사용자 지시에 따라 마지막에 main으로 머지한다. 통합 브랜치가 dev라면 PR base는 dev이고 main 반영은 팀의 릴리스 절차를 따른다. 브랜치 push 요청만으로 main 머지 권한이 생기지 않는다.

로컬 명령을 직접 실행하면 규칙을 우회할 수 있다. 원격에서 직접 push까지 차단하려면 저장소 관리자가 GitHub ruleset의 PR 요구와 필수 체크를 설정해야 한다. 이 하네스는 원격 보호 설정을 임의 변경하지 않는다.
