# 브라우저 QA

웹 영역이 필요한 작업에서 [공통 검증](verification.md)과 함께 읽는다.

## 브라우저에서 확인할 여섯 영역

| JSON key | 반드시 확인할 결과 |
|---|---|
| journey | AC ID별 실제 클릭·입력·navigation과 데이터 결과 |
| states | 적용되는 로딩·정상·빈 상태·입력/서버 오류·권한·처리 중·성공과 복구 |
| responsive | 설정한 뷰포트 전체, 긴 콘텐츠, 작은 화면 overflow, 200% 확대 |
| keyboard | Tab/Shift+Tab/Enter/Space/Escape, focus 유지·이동·복귀, IME |
| console | 새 오류·경고, hydration, 기존 오류와의 구분 |
| network | 실제 method/path/status, 중복·취소·응답 역전·재시도, 민감정보 노출 |

journey/responsive/keyboard는 해당 없음으로 처리하지 않는다. 나머지 영역이 없는 경우 `na`와 구체적인 이유를 남긴다. 예를 들어 정적 문구 변경에서는 network가 해당 없을 수 있다. 이 체크리스트는 전체 WCAG 인증을 대신하지 않는다.

브라우저·버전, 검증 URL, viewport, API 모드, 실제 결과를 `evidence/browser.json`에 쓴다. 스크린샷·trace·검사 결과를 같은 evidence 디렉터리에 저장하고 artifacts에 상대 경로를 넣는다. 파일 내용도 해시로 확인하므로 나중에 증거가 바뀌면 재기록해야 한다.

자동화가 설정된 프로젝트에서는 [browser-run](../adapters/browser-automation.md)으로 화면·키보드·API를 검사한다. 실행한 동작과 관측한 API 출처·성능 예산을 자동으로 기록한다. 화면이 포함되지 않은 작업은 기획 영역에 해당하는 자동 검사와 코드 리뷰를 요구한다.


## Mock과 실제 API

Mock은 계약에 기반한 정상·지연·빈 결과·400/401/403/409/429/500·timeout 케이스를 재현하는 데 쓴다. 실제 API를 붙였을 때 확인해야 할 CORS·쿠키·인증 만료·응답 schema·페이지네이션을 대체하지 못한다.

`apiMode: mock` 결과는 화면 검증으로 보고한다. `requireLiveApi: true`이면 `browser-run`에서 출처가 입증된 `live` 결과가 있어야 ready가 된다. 실제 API와 Mock이 함께 관측되면 `mixed`, 근거가 부족하면 `unknown`으로 남긴다. 수기 보고서는 실제 연동 필수 조건을 통과시킬 수 없다.

