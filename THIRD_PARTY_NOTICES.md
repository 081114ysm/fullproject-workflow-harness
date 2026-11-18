# 포함한 외부 코드

- `vendor/babel-parser/index.cjs`: `@babel/parser` 7.28.5의 `lib/index.js` 원본. MIT 라이선스이며 [라이선스 전문](vendor/babel-parser/LICENSE)을 함께 배포한다.
- [공식 사용법](https://babeljs.io/docs/babel-parser), 배포 URL·아카이브 SHA-512 integrity·런타임 SHA-256은 [고정 원본 정보](vendor/babel-parser/upstream.json)에 있다. 다운로드 아카이브의 integrity를 검증하고 원본 런타임을 복사했다. 소비 앱은 parser를 별도 설치하거나 네트워크로 내려받지 않는다.
- Python 심볼 추출은 설치된 Python 표준 라이브러리 `ast`를 사용하며 Python 런타임 자체를 배포하지 않는다.
