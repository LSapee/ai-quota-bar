# AI Quota Bar — Chrome拡張機能

[한국어](./chrome-extension.md) · [English](./chrome-extension.en.md) · **日本語**

[← aiqのドキュメントに戻る](../README.ja.md)

Gemini、Claude、ChatGPTのWebサイト左下のプロフィール横に、**5時間と1週間の上限の残りの割合と、リセットまでの時間**を表示します。`aiq`がなくても、拡張機能だけで使えます。

```text
[プロフィール] ユーザー ━━━━───  43% 1:20 後    [⚙]
               Pro      ━━━────  32% 72:30 後
```

[動画を見る (YouTube)](https://youtu.be/jOX94kBUaLE)

> Google、Anthropic、OpenAIの公式製品や提携サービスではありません。ログインしている各Webサイトで確認できる利用状況を取得して表示する、独立したツールです。

## インストール

**[Chromeウェブストアからインストール](https://chromewebstore.google.com/detail/ichlhjfankdhehghcggkfbleepcogoml)** (Chrome 116以上)

インストール後、すでに開いていたGemini、Claude、ChatGPTのタブを再読み込みしてください。

ソースを直接読み込む場合は、次の手順で行います。

1. リポジトリのソースをダウンロードして展開するか、Gitでクローンします。
2. Chromeで`chrome://extensions`を開き、**デベロッパー モード**をオンにします。
3. **パッケージ化されていない拡張機能を読み込む**をクリックし、`manifest.json`があるフォルダーを選択します。

## 使い方

- **更新**: プロフィール横のウィジェットをクリックします。マウスを重ねている間も更新されます。
- **使用量ページを開く**: ウィジェットを`Shift + クリック`すると、各サービスの公式の使用量ページが開きます。
- **表示基準**: ポップアップで残量か使用量を選びます。
- **言語**: ポップアップで한국어、English、日本語から選びます。ウィジェットにも適用されます。初回インストール時はブラウザーの言語に従い、対応していない言語の場合は英語で表示します。
- **サービスのオン・オフと順序**: ポップアップのチェックボックスで切り替え、カードをドラッグして順序を変更します。

## aiqと接続する

`aiq`を接続すると、ターミナルでもWebの利用状況を確認できます。`aiq`はポップアップで選んだ言語と表示基準に従いますが、[`aiq`で変更した設定](../README.ja.md#表示基準と言語を変更する)がある場合はそちらを優先します。

**ウェブストアからインストールした拡張機能**は、[aiqをインストール](../README.ja.md#インストール)すると自動で接続されます。どちらを先にインストールしてもかまいません。拡張機能がすでに動作していた場合は、ポップアップを開くとすぐに接続されます。

**ソースを直接読み込んだ拡張機能**は、次のように接続します。

1. ポップアップ下部の**インストールコマンドをコピー**をクリックします。拡張機能のIDを含むコマンドがコピーされます。
2. ターミナル(WindowsではPowerShell)に貼り付けて実行します。
3. ポップアップを開き直し、**接続済み**に変わったことを確認します。

macOSでは、拡張機能として読み込んだリポジトリのフォルダーで`sh scripts/install-native-host.sh`を実行しても接続できます。この場合はリポジトリのファイルを直接使うため、フォルダーを移動したらもう一度実行してください。

ウェブストア版と直接読み込んだ版を両方オンにしていると、`aiq`は後から接続された方の値を取得します。どちらか一方だけをオンにすることをおすすめします。

### aiqと接続できない場合

| 症状 | 対処方法 |
| --- | --- |
| ポップアップに**未接続**と表示される | ポップアップからインストールコマンドをコピーして実行し、ポップアップを開き直します。 |
| インストール後も接続されない | `chrome://extensions`の拡張機能カードで再読み込み(↻)をクリックし、**エラー**または**Service Worker**のコンソールを確認します。 |
| 特定のサービスだけ更新されない | Chromeでそのサービスにログインしてタブを開き、もう一度取得します。 |

接続情報は次のコマンドで確認します。`allowed_origins`に、使用中の拡張機能のIDが含まれている必要があります。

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

macOSで`aiq.sock`がない場合は、Chromeと接続されていない状態です。Windowsではこのファイルを作成しません。

## 取得の仕組み

ログイン済みのブラウザーセッションで、各サービスに利用状況をリクエストします。開いているサービスのタブから先に取得し、タブがない場合はバックグラウンドで取得します。

| サービス | リクエスト |
| --- | --- |
| Claude | `/api/organizations/{id}/usage` |
| ChatGPT | `/backend-api/wham/usage` |
| Gemini | `/usage`ページのHTMLに事前に含まれる使用量データ。ページが使うクエリ識別子を覚え、以降は`/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery` (`UsagePageQuery`)で取得 |

公開APIではないため、サービスが変更されると取得に失敗することがあります。Geminiの取得に失敗した場合は、[使用量ページ](https://gemini.google.com/usage)を直接開いてください。ページが韓国語または英語で表示されている場合は、画面の値を読み取ります。

保存する情報と権限については、[プライバシーポリシー](../PRIVACY.ja.md)をご覧ください。

## 配布ファイルを作成する

バージョンごとのZIPは[release](../release)フォルダーにあります。Python 3とNode.jsがインストールされた環境で`python3 scripts/package-release.py`を実行すると、拡張機能の実行ファイルだけを含むZIPとSHA-256チェックサムを作成します。`aiq`はZIPに含まれません。
