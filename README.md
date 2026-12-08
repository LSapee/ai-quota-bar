# AI Quota Bar (Gemini · Claude · ChatGPT)

Gemini, Claude, ChatGPT 웹 좌측 하단 프로필 옆에 **5시간 할당량 남은 양(%) + 초기화까지 남은 시간**과 **1주일 할당량 남은 양(%) + 초기화까지 남은 시간**을 2줄로 표시하는 크롬 확장 프로그램입니다.

**Google, Anthropic, OpenAI의 공식 제품이나 제휴 서비스가 아닙니다.** 사용자가 로그인한 각 웹사이트에서 조회할 수 있는 사용량 정보를 가져와 표시하는 독립적인 도구입니다.

[영상 보기 (YouTube)](https://youtu.be/jOX94kBUaLE)

```text
[프로필] 사용자 ━━━━───  43% 1:20 후    [⚙]
         Pro   ━━━────  32% 72:30 후
```

## 사용 팁

- **수동 새로고침**: 프로필 옆 위젯을 클릭하면 즉시 다시 동기화합니다.
- **사용량 페이지 바로가기**: 위젯을 `Shift + 클릭`하면 각 서비스의 공식 사용량 페이지(`gemini.google.com/usage`, `claude.ai/settings/usage`, `chatgpt.com/#settings/Usage`)가 새 탭으로 열립니다.
- **Gemini 자동 동기화**: Gemini는 사용량 페이지가 내부적으로 쓰는 요청(`/_/BardChatUi/data/batchexecute`, RPC `qpEbW`)을 로그인 세션으로 직접 호출합니다. 공개 API가 아니어서 실패할 수 있으며, 사용자가 직접 `/usage` 페이지를 열면 화면 값도 자동으로 캡처합니다.
- **Claude / ChatGPT**: 각 서비스의 웹 로그인 세션 API(`/api/organizations/{id}/usage`, `/backend-api/wham/usage`)를 사용하며, 추후 사이트 UI 구조가 바뀌면 `providers/claude.js`, `providers/chatgpt.js`의 앵커 선택자만 손쉽게 조정할 수 있도록 분리되어 있습니다.

## 터미널에서 조회하기 (aiq)

**aiq는 크롬 확장에 연결해 값을 받아옵니다.** 크롬이 꺼져 있거나 확장에 연결할 수 없으면, 설치·로그인된 Claude Code와 Codex CLI에서 Claude·ChatGPT 사용량을 대신 조회합니다. Gemini 웹 사용량은 크롬이 실행 중일 때만 새로 가져올 수 있습니다. 확장 프로그램 설치만으로 aiq가 자동 설치되지는 않습니다.

`aiq`는 실행 중인 크롬 확장에 사용량 갱신을 요청하고 결과를 터미널에 표시합니다. **웹 사용량 조회에는 크롬 실행, 최신 확장 활성화, 로컬 호스트 설치가 모두 필요합니다.** **macOS 또는 Windows의 Google Chrome**과 **Python 3.9 이상**이 필요합니다. Windows에서는 PowerShell 설치 스크립트를 사용합니다. Windows 지원 코드는 추가되었으며, 실제 Windows·Chrome 환경의 설치 및 연결 검증은 아직 진행하지 않았습니다.

서비스 탭이 없어도 조회를 시도하지만, 각 서비스에 로그인된 상태여야 합니다. 직접 조회가 실패하면 해당 서비스 탭을 열고 다시 시도하세요.

### 1. 소스 다운로드 및 확장 로드

1. 저장소의 소스를 다운로드해 압축을 풀거나 Git으로 복제합니다. 터미널 도구를 설치하려면 `scripts`와 `native-host` 폴더가 포함된 전체 소스가 필요합니다. 웹 스토어 업로드용 ZIP에는 터미널 도구가 포함되지 않습니다.
2. 크롬에서 `chrome://extensions`를 열고 **개발자 모드**를 켭니다.
3. **압축해제된 확장 프로그램을 로드합니다**를 눌러 다운로드한 소스의 `manifest.json`이 있는 폴더를 선택합니다.
4. AI Quota Bar가 켜져 있는지 확인하고 카드의 **ID**를 복사합니다.

아래 이미지에서 표시한 위치의 ID를 복사하세요. 설치 환경에 따라 ID가 달라질 수 있으므로 반드시 본인의 크롬에 표시된 값을 사용합니다.

![크롬 확장 관리 화면에서 AI Quota Bar의 ID를 확인하는 위치](<./screenshot/AI 할당량 카드의 보안 마스킹.png>)

### 2. 로컬 호스트 설치

터미널에서 다운로드한 소스 폴더를 엽니다. 아래는 폴더 이름이 `ai-quota-bar`일 때 상위 폴더에서 이동하는 예시입니다. 압축을 푼 폴더 이름이 다르면 실제 이름으로 바꿉니다.

```sh
cd ai-quota-bar
```

**macOS — 터미널**

다음 명령을 실행하고, 안내가 나오면 앞에서 복사한 확장 ID를 붙여넣은 뒤 Enter를 누릅니다.

```sh
printf 'AI Quota Bar 확장 ID를 붙여넣으세요: '
read -r aiq_extension_id
sh scripts/install-native-host.sh "$aiq_extension_id"
```

macOS 설치 스크립트는 `~/.local/bin/aiq` 명령과 크롬의 Native Messaging 호스트를 등록합니다.

**Windows — PowerShell**

소스 폴더에서 아래 명령을 실행하고 복사한 확장 ID를 입력합니다. 관리자 권한은 필요하지 않습니다.

```powershell
$aiqExtensionId = Read-Host 'AI Quota Bar 확장 ID를 붙여넣으세요'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-native-host.ps1 -ExtensionId $aiqExtensionId
```

`-ExecutionPolicy Bypass`는 이 설치 프로세스에만 적용되며 시스템 실행 정책을 변경하지 않습니다. 조직 정책으로 실행이 차단된 환경에서는 관리자 정책을 따르세요.

Windows 설치 스크립트는 사용자 홈의 `.ai-quota\bin`에 `aiq.cmd`를 만들고 사용자 PATH에 추가합니다. 크롬 호스트는 현재 사용자의 `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.aiquotabar.host`에 등록합니다. CLI와 호스트는 인증된 Windows 로컬 파이프로 통신합니다.

두 설치 스크립트 모두 프로젝트 파일을 직접 참조하므로 설치 후 프로젝트 폴더를 이동했다면 새 위치에서 다시 설치하세요.

### 3. PATH 적용과 확장 새로고침

**macOS**

`~/.zshrc`에 아래 줄이 없으면 추가합니다. 설치 스크립트는 PATH 설정을 자동으로 추가하지 않습니다.

```sh
export PATH="$HOME/.local/bin:$PATH"
```

현재 터미널에 적용합니다.

```sh
source ~/.zshrc
command -v aiq
```

`command -v aiq`가 본인의 홈 폴더 아래 `.local/bin/aiq` 경로를 출력하면 됩니다.

**Windows**

터미널 앱을 완전히 닫았다가 새로 열고 `Get-Command aiq`로 확인합니다. 기존 PowerShell에서 바로 사용하려면 아래처럼 실행할 수 있습니다.

```powershell
& "$env:USERPROFILE\.ai-quota\bin\aiq.cmd" --json
```

**공통**

설치 후 **`chrome://extensions`의 AI Quota Bar 카드에서 새로고침(↻)**을 누릅니다. 서비스 웹페이지의 새로고침과는 다릅니다.

### 4. 사용량 조회

```sh
aiq            # 활성화된 서비스의 사용량 갱신 요청 후 표로 출력
aiq --json     # 스크립트·에이전트용 JSON 출력
aiq --cached   # 갱신 요청 없이 확장에 저장된 값 조회
```

연결 후 터미널에 표시되는 사용량 예시입니다. 수치와 초기화 시간은 계정 및 조회 시점에 따라 달라집니다.

![aiq 명령으로 Gemini, ChatGPT, Claude의 남은 사용량과 초기화 시간을 조회한 화면](<./screenshot/cli .png>)

- 대시보드와 `aiq` 표는 동일한 ‘사용량/남은 양’ 표시 설정을 따릅니다. hover·팝업·CLI는 공통 갱신 경로와 저장 결과를 공유하며, 열린 대시보드에도 외부 갱신이 즉시 반영됩니다. JSON은 `displayMode`를 함께 제공하며 `remainingPct`는 남은 비율을 유지합니다.
- 기본 `aiq`는 갱신 결과를 기다린 뒤 출력합니다. 마지막 성공 후 5초 이내에 다시 요청하면 남은 시간을 기다렸다가 새로 조회합니다.
- 기본 조회에서 확장과 연결할 수 없으면 `claude -p "/usage"`(Claude Code)와 `codex app-server`(Codex)로 조회하고, 갱신 시각 옆에 `Claude Code`·`Codex`로 출처를 표시합니다. CLI에 로그인한 계정의 값이므로 웹과 다른 계정이면 수치도 다릅니다.
- `agy` CLI(Antigravity)가 있으면 크롬 연결 여부와 관계없이 `Gemini (agy)`·`Claude (agy)`를 함께 표시합니다.
- Claude Code와 Codex 중 하나라도 조회하지 못하면 연결 실패 메시지를 함께 출력합니다. Chrome이 실행 중이 아니면 `크롬 브라우저가 열려있지 않아서 받아오지 못합니다`입니다. 하나라도 조회된 값이 있으면 종료 코드 0, 아무 값도 없으면 종료 코드 1이며 `--json`에서는 `ok: false`와 `error`로 반환합니다.
- `--cached`를 명시했을 때만 연결 실패 시 마지막 파일 저장값(`~/.ai-quota/quota.json`)을 경고와 함께 표시하고 종료 코드 2를 반환합니다. 저장값도 없으면 종료 코드 1을 반환합니다.
- 서비스별 조회 실패는 표의 경고 또는 JSON의 `results`에서 확인합니다. 연결 성공만으로 모든 서비스의 최신 값 수집이 보장되지는 않습니다.

### 크롬이 켜져 있는데 연결되지 않을 때

| 증상 | 확인 방법 |
| --- | --- |
| `scripts/install-native-host.sh`를 찾을 수 없음 | 위의 `cd` 명령으로 프로젝트 폴더에 먼저 들어갑니다. |
| `aiq` 명령을 찾을 수 없음 | macOS는 PATH를 적용하거나 `~/.local/bin/aiq --json`으로 실행합니다. Windows는 터미널 앱을 다시 열거나 위의 `aiq.cmd` 전체 경로 명령을 사용합니다. |
| `크롬 확장에 연결되지 않았습니다` | 최신 소스의 확장이 켜져 있는지, 설치한 ID와 카드의 ID가 같은지 확인하고 확장 카드의 ↻을 누릅니다. 이 메시지만으로 크롬이 꺼졌다고 판단할 수는 없습니다. |
| 새로고침해도 연결 실패 | 확장 카드의 **오류** 또는 **서비스 워커** 콘솔에서 호스트 연결 오류를 확인합니다. 아래 등록 파일의 ID와 실행 경로도 확인합니다. |
| 연결은 되지만 특정 서비스 갱신 실패 | 해당 크롬 프로필에서 서비스에 로그인한 뒤 서비스 탭을 열고 다시 조회합니다. |

**macOS**에서는 호스트 등록과 연결 소켓을 다음 명령으로 확인할 수 있습니다.

```sh
cat "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.aiquotabar.host.json"
ls -l "$HOME/.ai-quota/aiq.sock"
```

**Windows PowerShell**에서는 호스트 등록을 다음 명령으로 확인합니다. Windows는 `aiq.sock` 파일을 만들지 않습니다.

```powershell
Get-ItemProperty 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.aiquotabar.host'
Get-Content "$env:USERPROFILE\.ai-quota\com.aiquotabar.host.json"
```

등록 파일의 `allowed_origins`에 현재 확장 ID가 있어야 합니다. macOS에서 소켓이 없으면 로컬 호스트가 연결을 받을 준비가 되지 않은 상태입니다. 소켓이 있어도 통신 성공 여부는 `aiq --json`으로 확인하세요. ID가 바뀌었다면 새 ID로 설치 명령을 다시 실행하고 확장을 새로고침합니다.

### 제거

프로젝트 폴더에서 실행합니다. 마지막 저장값은 `~/.ai-quota`에 남습니다.

macOS:

```sh
sh scripts/install-native-host.sh --uninstall
```

Windows PowerShell:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-native-host.ps1 -Uninstall
```

Windows에서는 호스트 등록, 실행 파일, 사용자 PATH 항목을 제거하며 저장값과 로컬 파이프 인증 키는 남깁니다. 제거 후 확장을 새로고침하면 실행 중인 호스트 연결도 종료됩니다.

## Chrome 웹 스토어 배포

- [개인정보처리방침](./PRIVACY.md)
- [업로드용 ZIP](./release/ai-quota-bar-1.0.2.zip)

Chrome 116 이상을 지원합니다. Python 3와 Node.js가 설치된 환경에서 `python3 scripts/package-release.py`를 실행하면 최신 소스의 확장 실행 파일만 포함한 ZIP과 SHA-256 체크섬을 생성합니다. 터미널 도구는 ZIP에 포함되지 않으므로 위의 소스 기반 설치 절차를 이용하세요.
