# aiq

[한국어](./README.md) · [English](./README.en.md) · **日本語**

Claude、ChatGPT(Codex)、Geminiの**残りの利用枠とリセットまでの時間**を、ターミナルでまとめて表示するコマンドです。

![aiqの実行画面。モデルごとの5時間・週間の残量を、残りは緑、使用した部分は赤のバーで表示](./docs/images/aiq-remaining.ja.svg)

`5h`は5時間の上限、`1w`は1週間の上限です。バーは残りの部分が緑、使用した部分が赤で表示されます。括弧内は値を取得した時刻で、お使いのコンピューターの現地時間を24時間表記で表示します。すでにログイン済みのClaude Code、Codex、`agy`(Antigravity)から値を取得するため、`aiq`に別途ログインしたり、APIキーを入力したりする必要はありません。

[Chrome拡張機能](#chromeでも見る)も一緒にインストールすると、Chromeでも利用状況を確認できます。

> Google、Anthropic、OpenAIの公式製品や提携サービスではない、独立したツールです。

## インストール

Python 3.9以上が必要です。

**macOS** — ターミナル

```sh
curl -fsSL https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.sh | sh
```

**Windows** — PowerShell(実際のWindows環境ではまだ検証していません)

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.ps1)))
```

インストール後に`aiq`が見つからない場合は、新しいターミナルを開いてください。更新するときは、同じコマンドをもう一度実行します。

## 使い方

```sh
aiq            # 最新の利用状況を取得して表で表示
aiq --json     # スクリプトやエージェント向けのJSON出力
aiq --cached   # 取得せずに最後に保存された値を表示
```

`--cached`で表示されるのは、拡張機能と`agy`から取得した値だけです。Claude CodeとCodexから直接取得した値は保存しません。

### 表示基準と言語を変更する

```sh
aiq --mode used        # 使用量で表示
aiq --mode remaining   # 残量で表示
aiq --lang jp          # 言語を変更: ko, en, jp
```

使用量に切り替えると、使用した部分(赤)が左から表示されます。

![aiq --mode usedの実行画面。モデルごとの5時間・週間の使用量を、使用した部分は赤、残りは緑のバーで表示](./docs/images/aiq-used.ja.svg)

一度変更すると、次回以降も維持されます。`aiq --mode auto`または`aiq --lang auto`を実行すると既定に戻ります。既定では、拡張機能を接続している場合は拡張機能の設定、そうでない場合は残量とシステムの言語を使います。`aiq`で変更した設定は拡張機能には影響しません。

色はターミナルに直接出力するときだけ表示されます。色を無効にするには、環境変数`NO_COLOR=1`を設定してください。色がない場合は、バーの太さで区別します。

### 値はどこから取得しますか?

| 表示 | 取得元 | 必要なもの |
| --- | --- | --- |
| `Claude` | Claude Code (`claude -p "/usage"`) | Claude Codeへのログイン |
| `ChatGPT` | Codex (`codex app-server`) | Codexへのログイン |
| `Gemini (agy)`、`Claude (agy)` | Antigravity CLI (`agy usage --json`) | `agy`へのログイン |
| `Gemini (web)` | Chrome拡張機能 | 拡張機能のインストールとChromeの起動 |

拡張機能を接続すると、`Claude`と`ChatGPT`もChromeでログインしているアカウントの値を優先して取得します。Chromeが閉じている場合はClaude CodeとCodexから取得し、時刻の横に取得元を表示します。WebとCLIで異なるアカウントを使っている場合は、数値が異なることがあります。

`aiq`は各CLIを実行して結果だけを読み取り、ログイントークンを直接読み取ることはありません。

## Chromeでも見る

**AI Quota Bar**拡張機能をインストールすると、Gemini、Claude、ChatGPTのWebサイトのプロフィール横と拡張機能のポップアップでも利用状況を確認できます。`aiq`にはGeminiのWeb利用状況が追加されます。

**[Chromeウェブストアからインストール](https://chromewebstore.google.com/detail/ichlhjfankdhehghcggkfbleepcogoml)** · [拡張機能の説明書](./docs/chrome-extension.ja.md) · [動画を見る](https://youtu.be/jOX94kBUaLE)

ウェブストアからインストールした拡張機能は、`aiq`に自動で接続されます。拡張機能だけを使うこともできます。

## スクリプトで使う

`aiq --json`の`providers`に、サービスごとの値が入っています。

- `fiveHour`、`weekly`: 5時間と1週間の上限です。`remainingPct`は残りの割合(0~100)、`resetAt`はリセット時刻(ミリ秒)です。提供されない値は`null`です。
- `source`: 値の取得元です。
- `results`: 今回の取得におけるサービスごとの成否とエラーです。

| 終了コード | 意味 |
| --- | --- |
| 0 | 取得成功。一部のサービスだけ成功した場合も含む |
| 1 | 取得できた値がない。`--json`では`ok: false`と`error`を返す |
| 2 | `--cached`で拡張機能に接続できず、ファイルに保存された値を表示 |

## トラブルシューティング

| 症状 | 対処方法 |
| --- | --- |
| `aiq`コマンドが見つからない | 新しいターミナルを開きます。それでも解決しない場合、macOSは`~/.local/bin/aiq`、Windowsは`& "$env:USERPROFILE\.ai-quota\bin\aiq.cmd"`で実行します。 |
| 「取得できるツールがありません」と表示される | Claude Code、Codex、`agy`のいずれかをインストールしてログインします。 |
| ClaudeまたはChatGPTが表示されない | ターミナルで`claude`または`codex`を実行し、ログイン状態を確認します。 |
| Chrome拡張機能に接続されない | [拡張機能の接続トラブル](./docs/chrome-extension.ja.md#aiqと接続できない場合)を確認します。 |

## アンインストール

**macOS**

```sh
curl -fsSL https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.sh | sh -s -- --uninstall
```

**Windows**

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.ps1))) -Uninstall
```

最後に保存された値と設定は`~/.ai-quota`に残ります。macOSでは、インストール時に`~/.zshrc`または`~/.bash_profile`に追加されたPATHの行も残ります。

## ドキュメント

- [Chrome拡張機能の説明書](./docs/chrome-extension.ja.md)
- [プライバシーポリシー](./PRIVACY.ja.md)
