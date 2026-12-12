# AI Quota Bar — Chrome 확장 프로그램

**한국어** · [English](./chrome-extension.en.md) · [日本語](./chrome-extension.ja.md)

[← aiq 문서로 돌아가기](../README.md)

Gemini, Claude, ChatGPT 웹사이트의 왼쪽 아래 프로필 옆에 **5시간 한도와 1주일 한도의 남은 비율, 초기화까지 남은 시간**을 표시합니다. `aiq` 없이 확장만 써도 됩니다.

```text
[프로필] 사용자 ━━━━───  43% 1:20 후    [⚙]
         Pro   ━━━────  32% 72:30 후
```

[영상 보기 (YouTube)](https://youtu.be/jOX94kBUaLE)

> Google, Anthropic, OpenAI의 공식 제품이나 제휴 서비스가 아닙니다. 사용자가 로그인한 각 웹사이트에서 조회할 수 있는 사용량을 가져와 표시하는 독립적인 도구입니다.

## 설치

**[Chrome 웹 스토어에서 설치](https://chromewebstore.google.com/detail/ichlhjfankdhehghcggkfbleepcogoml)** (Chrome 116 이상)

설치한 뒤 열려 있던 Gemini, Claude, ChatGPT 탭을 새로고침하세요.

소스를 직접 로드하려면 다음 순서로 진행합니다.

1. 저장소의 소스를 다운로드해 압축을 풀거나 Git으로 복제합니다.
2. 크롬에서 `chrome://extensions`를 열고 **개발자 모드**를 켭니다.
3. **압축해제된 확장 프로그램을 로드합니다**를 눌러 `manifest.json`이 있는 폴더를 선택합니다.

## 사용법

- **새로고침**: 프로필 옆 위젯을 클릭합니다. 마우스를 올려두는 동안에도 갱신됩니다.
- **사용량 페이지 열기**: 위젯을 `Shift + 클릭`하면 각 서비스의 공식 사용량 페이지가 열립니다.
- **표시 기준**: 팝업에서 남은 양과 사용량 중 하나를 고릅니다.
- **언어**: 팝업에서 한국어, English, 日本語를 고릅니다. 위젯에도 적용됩니다. 처음 설치하면 브라우저 언어를 따르고, 지원하지 않는 언어면 영어로 표시합니다.
- **서비스 켜기·끄기와 순서**: 팝업에서 체크박스로 켜고 끄고, 카드를 드래그해 순서를 바꿉니다.

## aiq와 연결하기

`aiq`를 연결하면 터미널에서도 웹 사용량을 볼 수 있습니다. `aiq`는 팝업에서 고른 언어와 표시 기준을 따르며, [`aiq`에서 따로 바꾼 설정](../README.md#표시-기준과-언어-바꾸기)이 있으면 그 설정을 먼저 씁니다.

**웹 스토어에서 설치한 확장**은 [aiq를 설치](../README.md#설치)하면 자동으로 연결됩니다. 어느 쪽을 먼저 설치해도 됩니다. 확장이 이미 켜져 있었다면 팝업을 열 때 바로 연결됩니다.

**소스를 직접 로드한 확장**은 다음과 같이 연결합니다.

1. 팝업 아래쪽의 **설치 명령 복사**를 누릅니다. 확장 ID가 포함된 명령이 복사됩니다.
2. 터미널(Windows는 PowerShell)에 붙여넣어 실행합니다.
3. 팝업을 다시 열어 **연결됨**으로 바뀌었는지 확인합니다.

macOS에서는 확장으로 로드한 저장소 폴더에서 `sh scripts/install-native-host.sh`를 실행해도 연결됩니다. 이때는 저장소 파일을 직접 사용하므로 폴더를 옮기면 다시 실행하세요.

웹 스토어 버전과 직접 로드한 버전을 함께 켜 두면 `aiq`는 나중에 연결된 쪽의 값을 가져옵니다. 하나만 켜 두는 것이 좋습니다.

### aiq와 연결되지 않을 때

| 증상 | 해결 방법 |
| --- | --- |
| 팝업에 **연결 안 됨**으로 표시됨 | 팝업에서 설치 명령을 복사해 실행한 뒤 팝업을 다시 엽니다. |
| 설치한 뒤에도 연결되지 않음 | `chrome://extensions`의 확장 카드에서 새로고침(↻)을 누르고, **오류** 또는 **서비스 워커** 콘솔을 확인합니다. |
| 특정 서비스만 갱신되지 않음 | 크롬에서 그 서비스에 로그인하고 탭을 연 뒤 다시 조회합니다. |

연결 정보는 다음 명령으로 확인합니다. `allowed_origins`에 사용 중인 확장의 ID가 있어야 합니다.

macOS:

```sh
cat "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.aiquotabar.host.json"
ls -l "$HOME/.ai-quota/aiq.sock"
```

Windows PowerShell:

```powershell
Get-ItemProperty 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.aiquotabar.host'
Get-Content "$env:USERPROFILE\.ai-quota\com.aiquotabar.host.json"
```

macOS에서 `aiq.sock`이 없으면 크롬과 연결되지 않은 상태입니다. Windows는 이 파일을 만들지 않습니다.

## 조회 방식

로그인된 브라우저 세션으로 각 서비스의 사용량을 요청합니다. 열린 서비스 탭에서 먼저 조회하고, 탭이 없으면 백그라운드에서 조회합니다.

| 서비스 | 요청 |
| --- | --- |
| Claude | `/api/organizations/{id}/usage` |
| ChatGPT | `/backend-api/wham/usage` |
| Gemini | `/usage` 페이지 HTML에 미리 실린 사용량 데이터. 페이지가 쓰는 쿼리 식별자를 익혀 두고 다음부터는 `/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery` (`UsagePageQuery`)로 조회 |

공개 API가 아니므로 서비스가 바뀌면 조회가 실패할 수 있습니다. Gemini 조회가 실패하면 [사용량 페이지](https://gemini.google.com/usage)를 직접 열어 주세요. 페이지가 한국어나 영어로 표시되면 화면의 값을 읽어 옵니다.

저장하는 정보와 권한은 [개인정보처리방침](../PRIVACY.md)에 있습니다.

## 배포 파일 만들기

버전별 ZIP은 [release](../release) 폴더에 있습니다. Python 3와 Node.js가 설치된 환경에서 `python3 scripts/package-release.py`를 실행하면 확장 실행 파일만 담은 ZIP과 SHA-256 체크섬을 만듭니다. `aiq`는 ZIP에 포함되지 않습니다.
