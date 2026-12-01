# Chrome 웹 스토어 배포 자료

## 업로드할 파일

| 항목 | 파일 |
| --- | --- |
| 확장 프로그램 ZIP | [ai-quota-bar-1.0.1.zip](../release/ai-quota-bar-1.0.1.zip) |
| 스토어 아이콘 128×128 | [기존 아이콘](../icons/icon128.png) |
| 스크린샷·아이콘 안내 | [이미지 자료 안내](assets/README.md) |
| 등록 문구 | [listing-ko.md](listing-ko.md) |
| 개인정보처리방침 | [PRIVACY.md](../PRIVACY.md) |
| 단일 목적·권한·데이터 신고 | [privacy-practices.md](privacy-practices.md) |
| 심사자 안내 | [reviewer-notes.md](reviewer-notes.md) |
| 검증 결과 | [validation.md](validation.md) |

## 등록 순서

1. [개발자 대시보드](https://chrome.google.com/webstore/devconsole)에 등록하고 계정 인증·등록비 결제 등 표시되는 절차를 완료합니다. 개발자 표시명과 공개 연락처를 본인 정보로 입력합니다.
2. 공개 GitHub 저장소에 `PRIVACY.md`를 올립니다. 로그아웃한 브라우저에서도 열리는 HTTPS 링크를 복사합니다. 문의 이메일은 `dlworhks94@gmail.com`입니다.
3. 개발자 대시보드에서 새 항목을 만들고 `release/ai-quota-bar-1.0.1.zip`을 업로드합니다. 프로젝트 전체나 `store` 폴더를 ZIP으로 업로드하지 않습니다.
4. `listing-ko.md`의 문구, 아이콘, 스크린샷을 입력합니다. 스크린샷은 최소 1장, 최대 5장이고 1280×800 또는 640×400입니다. 홍보 이미지는 선택 사항이며 small 440×280, marquee 1400×560입니다.
5. `privacy-practices.md`를 참고해 실제 권한과 데이터 사용을 신고하고 공개 개인정보처리방침 URL을 입력합니다.
6. 테스트 안내에 `reviewer-notes.md`의 영문 내용을 입력합니다. 지원 URL은 실제 공개 저장소의 Issues 주소를 사용합니다.
7. 아래 실제 서비스 점검을 마치고 공개 범위·지역을 선택한 다음 심사를 요청합니다. 이 작업은 등록 자료 제작이며 스토어 업로드나 심사 요청을 실행하지 않았습니다.

## 제출 전 실제 서비스 점검

- [ ] 새 브라우저 프로필에서 ZIP을 풀고 압축 해제된 확장 프로그램을 로드한다.
- [ ] 로그인된 각 서비스에서 직접 확인한 사용량과 팝업·위젯 값이 일치한다.
- [ ] ChatGPT 응답이 어떤 제품 한도를 의미하는지 실제 계정에서 확인한다. 모든 모델 통합 잔여량이라고 안내하지 않는다.
- [ ] 로그아웃·탭 없음·네트워크 오류·지원되지 않는 계정에서 표시와 오류 안내를 확인한다.
- [ ] 계정 전환 후 새로 동기화해 마지막 계정 값이 남지 않는지 확인한다. 현재 저장소는 계정별로 분리되지 않는다.
- [ ] Gemini 숨김 프레임과 직접 사용량 페이지 조회를 모두 확인한다. 헤더 변경 규칙의 범위를 이해하고 심사 설명에 포함한다.
- [ ] 남은 양/사용량 전환, 표시 켜기·끄기, 순서 변경, 수동 갱신, Shift+클릭을 확인한다.
- [ ] 스토어 문구와 PRIVACY.md의 공개 링크·연락처가 정확하다.

## 재생성

프로젝트 루트에서 `python3 scripts/package-release.py`를 실행합니다. Python 표준 라이브러리와 Node.js를 사용하며 별도 패키지 설치는 필요하지 않습니다. `manifest.json` 버전을 읽어 ZIP 이름을 정하고 확장 실행 파일만 허용 목록으로 포함합니다. `.DS_Store`, `_metadata`, 테스트, 문서, 스크린샷, 로컬 호스트와 설치 스크립트는 포함하지 않습니다. 터미널 도구는 저장소의 전체 소스에서 별도로 설치합니다.

공식 자료: [등록](https://developer.chrome.com/docs/webstore/register), [게시 절차](https://developer.chrome.com/docs/webstore/publish), [이미지 규격](https://developer.chrome.com/docs/webstore/images), [개인정보 신고](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy). 2026-12-01 확인.
