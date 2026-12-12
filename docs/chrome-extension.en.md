# AI Quota Bar — Chrome extension

[한국어](./chrome-extension.md) · **English** · [日本語](./chrome-extension.ja.md)

[← Back to aiq](../README.en.md)

Shows **how much of your 5-hour and weekly limits is left, and the time until they reset**, next to your profile at the bottom left of the Gemini, Claude and ChatGPT websites. You can use the extension without `aiq`.

```text
[Profile] User ━━━━───  43% in 1:20    [⚙]
          Pro  ━━━────  32% in 72:30
```

[Watch the video (YouTube)](https://youtu.be/jOX94kBUaLE)

> Not an official product of, or affiliated with, Google, Anthropic or OpenAI. This is an independent tool that fetches and shows the usage available on each website you are signed in to.

## Install

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/ichlhjfankdhehghcggkfbleepcogoml)** (Chrome 116 or newer)

After installing, reload any Gemini, Claude and ChatGPT tabs that were already open.

To load the source yourself:

1. Download and unzip the repository source, or clone it with Git.
2. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder that contains `manifest.json`.

## Usage

- **Refresh**: Click the widget next to your profile. It also refreshes while you hover over it.
- **Open the usage page**: `Shift + click` the widget to open the service's official usage page.
- **Show**: Choose remaining or used in the popup.
- **Language**: Choose 한국어, English or 日本語 in the popup. It also applies to the widget. On first install the extension follows your browser language, or uses English if that language is not supported.
- **Turn services on or off and reorder them**: Use the checkboxes in the popup, and drag the cards to change their order.

## Connect to aiq

Connect `aiq` to see your web usage in the terminal too. `aiq` follows the language and display mode chosen in the popup, unless you have [changed them in `aiq`](../README.en.md#change-what-is-shown-and-the-language).

**If you installed from the Web Store**, the extension connects automatically once you [install aiq](../README.en.md#install). You can install them in either order. If the extension was already running, it connects as soon as you open the popup.

**If you loaded the source yourself**, connect it like this:

1. Click **Copy install command** at the bottom of the popup. The copied command includes your extension ID.
2. Paste and run it in Terminal (PowerShell on Windows).
3. Reopen the popup and check that it says **Connected**.

On macOS you can also run `sh scripts/install-native-host.sh` in the repository folder you loaded as the extension. This uses the repository files directly, so run it again if you move the folder.

If the Web Store version and a version you loaded yourself are both turned on, `aiq` uses whichever connected last. It is best to keep only one turned on.

### When aiq does not connect

| Problem | What to do |
| --- | --- |
| The popup says **Not connected** | Copy the install command from the popup, run it, and reopen the popup. |
| Still not connected after installing | Click reload (↻) on the extension card in `chrome://extensions`, then check **Errors** or the **service worker** console. |
| Only one service does not update | Sign in to that service in Chrome, open a tab for it, and try again. |

Check the connection details with the commands below. `allowed_origins` must contain the ID of the extension you are using.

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

On macOS, if `aiq.sock` does not exist, aiq is not connected to Chrome. Windows does not create this file.

## How usage is fetched

The extension requests usage from each service with your signed-in browser session. It uses an open tab for the service first, and fetches in the background if there is none.

| Service | Request |
| --- | --- |
| Claude | `/api/organizations/{id}/usage` |
| ChatGPT | `/backend-api/wham/usage` |
| Gemini | Usage data preloaded in the `/usage` page HTML. The extension learns the page's query signature and then uses `/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery` (`UsagePageQuery`) |

These are not public APIs, so fetching can fail when a service changes. If Gemini fails, open its [usage page](https://gemini.google.com/usage) yourself. When the page is shown in Korean or English, the extension reads the values on screen.

See the [privacy policy](../PRIVACY.en.md) for stored data and permissions.

## Build the release file

ZIP files for each version are in the [release](../release) folder. With Python 3 and Node.js installed, run `python3 scripts/package-release.py` to create a ZIP containing only the extension's runtime files, along with its SHA-256 checksum. `aiq` is not included in the ZIP.
