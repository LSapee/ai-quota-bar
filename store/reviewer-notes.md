# 심사자 안내 / Reviewer instructions

## English — Test instructions field

AI Quota Bar displays quota data returned by the user's own signed-in Gemini, Claude and ChatGPT accounts. It does not provide accounts or subscriptions. Availability of the quota windows depends on the provider and account. No extension-specific login is required.

1. Install the extension in Chrome 116 or later.
2. Open the relevant provider website and sign in with your own eligible test account. Reload the page after installing the extension.
3. Open the extension popup. Each service has an enable checkbox, refresh button and usage-page link.
4. Press a service's refresh button. The extension first requests usage from the background with the signed-in session, then falls back to an open signed-in provider tab. For Gemini, if refresh fails, visit https://gemini.google.com/usage directly, wait for its usage values to render, and reopen the popup.
5. Check that the displayed available windows match the provider's returned data. Missing data is shown as --%, not as zero. The ChatGPT source is /backend-api/wham/usage; this is not a claim to cover all ChatGPT models or API billing balances.
6. Switch the display mode between remaining and used, reorder cards with their drag handles (or Up/Down arrow keys when focused), and toggle a service's display off and on.
7. On a supported page, click the quota widget to refresh, or Shift+click to open its usage page. Some layouts may use a floating widget fallback.

Authentication details: ChatGPT's session access token is used temporarily for the same-origin usage request and is not persisted. Claude uses the existing cookie-authenticated session and temporarily caches the selected organization ID in page memory. No developer backend, analytics, advertising or remote extension code is used.

Gemini reads the request token from the signed-in /app page and calls the same-site usage request used by gemini.google.com/usage. The token is used only for that request and is not persisted. No response headers are modified.

Optional terminal integration: The nativeMessaging permission connects to a separately installed local aiq host. The host is not bundled in the store ZIP and is not required for the browser UI. Messages contain quota values and sync status, not service cookies or access tokens. Installation instructions and platform verification status are in the repository README.

Support: dlworhks94@gmail.com

## 제출 전 운영자 확인

- 실제 서비스 계정으로 로그인·사용량 조회·로그아웃·계정 전환을 확인해야 합니다. 이 자료를 만드는 과정에서 실제 계정 연결 성공 여부를 검증한 것은 아닙니다.
- 저장소의 스크린샷은 설치·터미널 사용 안내용입니다. 스토어 제출용 이미지는 실제 기능을 확인한 뒤 별도로 준비합니다.
- 심사에 별도 테스트 계정이 필요하면 개발자 대시보드의 비공개 안내란을 이용하세요. 공개 저장소나 문서에 계정 비밀번호·쿠키·토큰을 넣지 마세요.
