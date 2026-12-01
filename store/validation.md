# 배포 자료 검증 기록

검증일: 2026-12-02 · 버전: 1.0.1

## 완료

- `node --test`는 이 환경에 Node가 없어 실행하지 못했습니다. 테스트 파일은 1.0.1 구조(Gemini RPC 직접 조회)에 맞게 수정했습니다.
- macOS JavaScriptCore(`jsc`)로 JavaScript 문법을 검사하고, Gemini 응답 파서(5시간·주간 구분, 0~1 비율 변환, 소진 한도, RPC 오류)를 모의 응답으로 검증했습니다.
- `python3 scripts/package-release.py`: `node --check` 대신 `jsc` 문법 검사를 쓰는 임시 명령으로 실행했습니다. manifest/HTML 파일 참조, ZIP 항목 및 압축 무결성을 검사하고 ZIP을 생성했습니다.
- 배포 ZIP은 확장 실행 파일 15개를 포함합니다. `offscreen`, `declarativeNetRequest` 권한과 관련 파일은 제거했습니다.
- `.DS_Store`, `_metadata`, 문서, 테스트, 스크린샷, 로컬 호스트와 설치 스크립트는 배포 ZIP에 포함하지 않습니다.
- 파일 목록은 [CONTENTS.txt](../release/CONTENTS.txt), SHA-256은 [체크섬 파일](../release/ai-quota-bar-1.0.1.zip.sha256)에 기록했습니다.

## 별도 확인이 필요한 사항

- 실제 로그인 계정의 Gemini·Claude·ChatGPT 사용량 조회와 위젯 위치는 이번 패키징 작업에서 검증하지 않았습니다. 특히 Gemini 내부 RPC(`qpEbW`)는 공개 분석 자료를 기준으로 구현했으며 실계정 동작을 확인해야 합니다. 단위 테스트 성공은 라이브 서비스 연동 성공을 의미하지 않습니다.
- Windows 설치·Chrome 연결은 실제 Windows 환경에서 검증하지 않았습니다. 터미널 도구는 소스에서 별도로 설치합니다.
- 스토어 제출용 이미지는 별도로 준비해야 합니다. 저장소에 포함된 설치·터미널 안내 스크린샷은 [이미지 자료 안내](assets/README.md)를 참고하세요.
- 개인정보처리방침의 공개 GitHub URL, 개발자 표시명, 공개 범위 및 배포 지역은 계정 소유자가 입력해야 합니다.
- 웹 스토어 업로드·등록비 결제·심사 제출은 수행하지 않았습니다.
