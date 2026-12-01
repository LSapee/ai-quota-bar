# 배포 자료 검증 기록

검증일: 2026-12-02 · 버전: 1.0.0

## 완료

- `node --test tests/background.test.cjs tests/gemini.test.cjs`: 15개 통과, 실패 0개. 저장 동시성·저장 실패 복구·Gemini 요청 식별·타임아웃·퍼센트 변환·DOM 파싱·초기화 시각을 검증했습니다.
- `python3 scripts/package-release.py`: JavaScript 문법, manifest/HTML 파일 참조, ZIP 항목 및 압축 무결성을 검사하고 최신 소스로 ZIP을 재생성했습니다.
- 배포 ZIP은 확장 실행 파일 17개를 포함합니다. 모든 항목이 현재 소스와 일치하며, `manifest.json`의 `nativeMessaging` 권한과 백그라운드 연결 코드가 포함됩니다.
- `.DS_Store`, `_metadata`, 문서, 테스트, 스크린샷, 로컬 호스트와 설치 스크립트는 배포 ZIP에 포함하지 않습니다.
- 파일 목록은 [CONTENTS.txt](../release/CONTENTS.txt), SHA-256은 [체크섬 파일](../release/ai-quota-bar-1.0.0.zip.sha256)에 기록했습니다.
- Git에서 제외된 로컬 문서 링크와 삭제된 이미지 생성 스크립트 실행 안내를 공개 문서에서 정리했습니다.
- 스토어 권한 설명에 선택적 로컬 호스트 연결을 위한 `nativeMessaging`을 반영했습니다.

## 별도 확인이 필요한 사항

- 실제 로그인 계정의 Gemini·Claude·ChatGPT 사용량 조회와 위젯 위치는 이번 패키징 작업에서 검증하지 않았습니다. 단위 테스트 성공은 라이브 서비스 연동 성공을 의미하지 않습니다.
- Windows 설치·Chrome 연결은 실제 Windows 환경에서 검증하지 않았습니다. 터미널 도구는 소스에서 별도로 설치합니다.
- 스토어 제출용 이미지는 별도로 준비해야 합니다. 저장소에 포함된 설치·터미널 안내 스크린샷은 [이미지 자료 안내](assets/README.md)를 참고하세요.
- 개인정보처리방침의 공개 GitHub URL, 개발자 표시명, 공개 범위 및 배포 지역은 계정 소유자가 입력해야 합니다.
- 웹 스토어 업로드·등록비 결제·심사 제출은 수행하지 않았습니다.
