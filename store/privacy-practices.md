# Privacy practices 입력 자료

현재 1.0.0 코드 기준입니다. 아래 항목은 로컬 처리도 포함해 작성했습니다. “외부 서버로 전송하지 않음”을 “데이터 처리 없음”으로 바꾸지 마세요.

## 단일 목적

사용자가 로그인한 Gemini, Claude, ChatGPT에서 제공하는 사용량을 조회하여 남은 할당량 비율과 초기화 시각을 페이지 위젯 및 확장 프로그램 팝업에 표시합니다.

## 권한별 사유 — 각 필드에 복사

| 권한 | 입력할 설명 |
| --- | --- |
| storage | Stores the latest per-provider quota, reset timestamps and display preferences locally in the browser. No Chrome sync storage or developer backend is used. |
| alarms | Schedules periodic Gemini quota refreshes when a Gemini tab is open and that provider is enabled. |
| nativeMessaging | Connects to the optional, separately installed local aiq host to handle quota refresh and read requests. Exchanges quota values and sync status, not service cookies or access tokens. The browser extension remains usable without the local host. |
| offscreen | Creates an offscreen document with a Gemini usage-page iframe so the packaged content script can parse the rendered quota information without opening a visible tab. |
| declarativeNetRequest | A static modifyHeaders rule removes X-Frame-Options and Content-Security-Policy response headers for sub_frame requests matching Gemini /usage, enabling the usage page to load in an iframe. The current rule applies to matching subframes, not exclusively extension-initiated requests. No other service responses are modified. |
| https://gemini.google.com/* | Reads rendered quota values on /usage, locates the quota widget in Gemini pages, and detects an Enter event in the input area to schedule a refresh without recording prompt text. |
| https://claude.ai/* | Uses the existing login session to retrieve organizations and usage from Claude, then displays quota in the page. The selected organization ID is kept temporarily in page memory. |
| https://chatgpt.com/* | Temporarily reads the access token from the logged-in session response and uses it only to authenticate the same-provider usage request. Displays the returned quota in the page. The token is not persisted in extension storage. |

## 원격 코드

선택: **No, I am not using remote code**.

설명: Extension logic is packaged in local JavaScript files. There is no remote JavaScript import, eval, CDN dependency or downloaded executable logic. The offscreen document embeds the provider's remote usage webpage; that webpage runs its own site scripts in its own web origin, while the extension's parser is bundled locally. The usage endpoints return data, not extension code.

## 데이터 유형 — 현재 코드 기준의 보수적인 신고안

대시보드의 실제 정의와 아래 처리 내역을 함께 대조해 입력합니다. “전부 미수집”으로 입력하지 않습니다.

| 유형 | 신고안 및 근거 |
| --- | --- |
| 개인 식별 정보 | 선택. 로그인 세션·조직 응답과 프로필 DOM에 계정 정보가 포함될 수 있고 Claude 조직 식별자를 일시 처리합니다. 영구 저장하지 않습니다. |
| 인증 정보 | 선택. 로그인 세션을 이용하며 ChatGPT 접근 토큰을 일시적으로 읽고 같은 서비스에 사용합니다. |
| 웹사이트 콘텐츠 | 선택. 사용량 페이지 텍스트, API 응답과 UI 위치를 위한 DOM을 읽습니다. |
| 웹 기록 | 선택. 지원 서비스의 현재 URL 및 열린 대상 탭을 확인합니다. 일반 방문 이력은 저장하지 않습니다. |
| 사용자 활동 | 선택. Gemini 입력 영역의 Enter 키 이벤트로 갱신을 예약합니다. 키 입력 로그나 프롬프트는 저장하지 않습니다. |
| 금융·결제 / 건강 / 위치 / 개인 통신 | 해당 정보를 수집하기 위한 기능 없음. 사용량 비율은 결제 정보가 아니며 채팅 메시지 내용을 수집하지 않습니다. |

데이터 사용 인증: 사용자 데이터를 판매하거나 승인된 목적 외로 이전하지 않음, 단일 목적과 무관하게 사용하지 않음, 신용도·대출 목적으로 사용하지 않음에 해당합니다. 실제 운영도 이 내용과 일치하도록 유지합니다.

## 개인정보처리방침 URL

공개 GitHub 저장소에 [PRIVACY.md](../PRIVACY.md)를 올린 뒤 로그인 없이 읽을 수 있는 해당 파일의 HTTPS URL을 입력합니다. 아직 저장소 주소가 정해지지 않아 이 문서에는 URL을 임의로 만들지 않았습니다.

## 심사에서 확인할 사항

현재 Gemini 규칙은 CSP 전체 헤더를 제거하고 확장 프로그램 이외의 일치하는 하위 프레임에도 적용됩니다. 이 범위를 심사자에게 숨기지 않습니다. 제출 전 필요성과 실제 동작을 점검하고, 심사에서 더 좁은 범위 또는 수동 사용량 페이지 방식이 요구되면 구현과 이 설명을 함께 수정해야 합니다. 심사 통과를 보장하는 자료는 아닙니다.

근거: [Privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy), [로컬 처리도 공개해야 하는 User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq).
