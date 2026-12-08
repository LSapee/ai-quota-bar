# aiq

**한국어** · [English](./README.en.md) · [日本語](./README.ja.md)

Claude, ChatGPT(Codex), Gemini의 **남은 사용량과 초기화까지 남은 시간**을 터미널에서 한 번에 보여주는 명령어입니다.

![aiq 실행 화면. 모델별 5시간·주간 잔여량을 남은 부분은 초록색, 쓴 부분은 빨간색 막대로 표시](./docs/images/aiq-remaining.ko.svg)

`5h`는 5시간 한도, `1w`는 1주일 한도입니다. 막대는 남은 부분이 초록색, 쓴 부분이 빨간색입니다. 괄호 안은 값을 가져온 시각으로, 컴퓨터의 현지 시간을 24시간제로 표시합니다. 이미 로그인해 둔 Claude Code, Codex, `agy`(Antigravity)에서 값을 가져오므로 `aiq`에 따로 로그인하거나 API 키를 넣을 필요가 없습니다.

[Chrome 확장 프로그램](#크롬에서도-보기)을 함께 설치하면 크롬에서도 사용량을 볼 수 있습니다.

> Google, Anthropic, OpenAI의 공식 제품이나 제휴 서비스가 아닌 독립적인 도구입니다.

## 설치

Python 3.9 이상이 필요합니다.

**macOS** — 터미널

```sh
curl -fsSL https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.sh | sh
```

**Windows** — PowerShell (실제 Windows 환경에서는 아직 검증하지 않았습니다)

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.ps1)))
```

설치 후 `aiq`를 찾을 수 없으면 새 터미널을 여세요. 업데이트할 때는 같은 명령을 다시 실행합니다.

## 사용법

```sh
aiq            # 사용량을 새로 조회해 표로 출력
aiq --json     # 스크립트·에이전트용 JSON 출력
aiq --cached   # 새로 조회하지 않고 마지막 저장값 출력
```

`--cached`는 확장과 `agy`에서 가져온 값만 보여줍니다. Claude Code와 Codex에서 직접 가져온 값은 저장하지 않습니다.

### 표시 기준과 언어 바꾸기

```sh
aiq --mode used        # 사용량으로 표시
aiq --mode remaining   # 남은 양으로 표시
aiq --lang en          # 언어 변경: ko, en, jp
```

사용량으로 바꾸면 쓴 부분(빨간색)이 왼쪽부터 표시됩니다.

![aiq --mode used 실행 화면. 모델별 5시간·주간 사용량을 쓴 부분은 빨간색, 남은 부분은 초록색 막대로 표시](./docs/images/aiq-used.ko.svg)

한 번 바꾸면 다음 실행에도 유지됩니다. `aiq --mode auto`나 `aiq --lang auto`를 실행하면 기본값으로 돌아갑니다. 기본값은 확장을 연결했으면 확장의 설정, 아니면 남은 양과 시스템 언어입니다. `aiq`에서 바꾼 설정은 확장에 영향을 주지 않습니다.

색상은 터미널에 직접 출력할 때만 나옵니다. 색상을 끄려면 환경 변수 `NO_COLOR=1`을 설정하세요. 색상이 없으면 막대의 굵기로 구분합니다.

### 어디에서 값을 가져오나요?

| 표시 | 가져오는 곳 | 필요한 것 |
| --- | --- | --- |
| `Claude` | Claude Code (`claude -p "/usage"`) | Claude Code 로그인 |
| `ChatGPT` | Codex (`codex app-server`) | Codex 로그인 |
| `Gemini (agy)`, `Claude (agy)` | Antigravity CLI (`agy usage --json`) | `agy` 로그인 |
| `Gemini (web)` | 크롬 확장 프로그램 | 확장 설치, 크롬 실행 |

확장을 연결하면 `Claude`와 `ChatGPT`도 크롬에 로그인한 계정의 값을 먼저 가져옵니다. 크롬이 꺼져 있으면 Claude Code와 Codex에서 가져오고, 이때는 가져온 시각 옆에 출처가 표시됩니다. 웹과 CLI에 다른 계정으로 로그인했다면 수치가 다를 수 있습니다.

`aiq`는 각 CLI를 실행해 결과만 읽으며 로그인 토큰을 직접 읽지 않습니다.

## 크롬에서도 보기

**AI Quota Bar** 확장 프로그램을 설치하면 Gemini, Claude, ChatGPT 웹사이트의 프로필 옆과 확장 팝업에서도 사용량을 볼 수 있습니다. `aiq`에는 Gemini 웹 사용량이 추가됩니다.

**[Chrome 웹 스토어에서 설치](https://chromewebstore.google.com/detail/ichlhjfankdhehghcggkfbleepcogoml)** · [확장 프로그램 설명서](./docs/chrome-extension.md) · [영상 보기](https://youtu.be/jOX94kBUaLE)

웹 스토어에서 설치한 확장은 `aiq`와 자동으로 연결됩니다. 확장만 따로 써도 됩니다.

## 스크립트에서 사용하기

`aiq --json`의 `providers`에 서비스별 값이 들어 있습니다.

- `fiveHour`, `weekly`: 5시간과 1주일 한도입니다. `remainingPct`는 남은 비율(0~100), `resetAt`은 초기화 시각(밀리초)입니다. 제공되지 않는 값은 `null`입니다.
- `source`: 값을 가져온 곳입니다.
- `results`: 이번 조회의 서비스별 성공 여부와 오류입니다.

| 종료 코드 | 의미 |
| --- | --- |
| 0 | 조회 성공. 일부 서비스만 성공한 경우도 포함 |
| 1 | 가져온 값이 없음. `--json`에서는 `ok: false`와 `error`를 반환 |
| 2 | `--cached`에서 확장에 연결하지 못해 파일에 저장된 값을 출력 |

## 문제 해결

| 증상 | 해결 방법 |
| --- | --- |
| `aiq` 명령을 찾을 수 없음 | 새 터미널을 엽니다. 그래도 안 되면 macOS는 `~/.local/bin/aiq`, Windows는 `& "$env:USERPROFILE\.ai-quota\bin\aiq.cmd"`로 실행합니다. |
| 조회할 수 있는 도구가 없다고 나옴 | Claude Code, Codex, `agy` 중 하나 이상을 설치하고 로그인합니다. |
| Claude나 ChatGPT가 표시되지 않음 | 터미널에서 `claude` 또는 `codex`를 실행해 로그인 상태를 확인합니다. |
| 크롬 확장에 연결되지 않음 | [확장 연결 문제 해결](./docs/chrome-extension.md#aiq와-연결되지-않을-때)을 확인합니다. |

## 제거

**macOS**

```sh
curl -fsSL https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.sh | sh -s -- --uninstall
```

**Windows**

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.ps1))) -Uninstall
```

마지막 저장값과 설정은 `~/.ai-quota`에 남습니다. macOS에서 설치할 때 `~/.zshrc`나 `~/.bash_profile`에 추가된 PATH 줄도 그대로 남습니다.

## 문서

- [Chrome 확장 프로그램 설명서](./docs/chrome-extension.md)
- [개인정보처리방침](./PRIVACY.md)
