# aiq

[한국어](./README.md) · **English** · [日本語](./README.ja.md)

A command that shows **how much of your Claude, ChatGPT (Codex) and Gemini usage is left, and when it resets**, all in one place in your terminal.

![aiq output showing the 5-hour and weekly usage left for each model, with green bars for what is left and red for what is used](./docs/images/aiq-remaining.en.svg)

`5h` is the 5-hour limit and `1w` is the weekly limit. In the bar, green is what is left and red is what you have used. The time in parentheses is when the value was fetched, shown in your computer's local time (24-hour clock). aiq reads values from Claude Code, Codex and `agy` (Antigravity), which you have already signed in to, so there is no separate sign-in and no API key to enter.

Install the [Chrome extension](#see-it-in-chrome-too) as well to see your usage in Chrome.

> This is an independent tool. It is not an official product of, or affiliated with, Google, Anthropic or OpenAI.

## Install

Python 3.9 or newer is required.

**macOS** — Terminal

```sh
curl -fsSL https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.sh | sh
```

**Windows** — PowerShell (not yet verified on a real Windows machine)

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.ps1)))
```

If `aiq` is not found after installing, open a new terminal. To update, run the same command again.

## Usage

```sh
aiq            # fetch current usage and print a table
aiq --json     # JSON output for scripts and agents
aiq --cached   # print the last saved values without fetching
```

`--cached` only shows values that came from the extension and `agy`. Values read directly from Claude Code and Codex are not saved.

### Change what is shown and the language

```sh
aiq --mode used        # show how much you have used
aiq --mode remaining   # show how much is left
aiq --lang en          # change the language: ko, en, jp
```

When showing used, the used part (red) starts from the left.

![aiq --mode used output showing the 5-hour and weekly usage for each model, with red bars for what is used and green for what is left](./docs/images/aiq-used.en.svg)

Your choice is kept for later runs. Run `aiq --mode auto` or `aiq --lang auto` to go back to the default: the extension's settings if it is connected, otherwise remaining usage and your system language. Changing settings in `aiq` does not affect the extension.

Colors are used only when printing directly to a terminal. To turn them off, set the environment variable `NO_COLOR=1`. Without colors, the bar uses line thickness instead.

### Where do the values come from?

| Row | Source | What you need |
| --- | --- | --- |
| `Claude` | Claude Code (`claude -p "/usage"`) | Signed in to Claude Code |
| `ChatGPT` | Codex (`codex app-server`) | Signed in to Codex |
| `Gemini (agy)`, `Claude (agy)` | Antigravity CLI (`agy usage --json`) | Signed in to `agy` |
| `Gemini (web)` | Chrome extension | Extension installed, Chrome running |

When the extension is connected, `Claude` and `ChatGPT` also use the accounts you are signed in to in Chrome first. If Chrome is closed, aiq reads them from Claude Code and Codex and shows the source next to the time. The numbers can differ if you use different accounts on the web and in the CLIs.

`aiq` runs each CLI and reads only its output. It does not read your sign-in tokens.

## See it in Chrome too

With the **AI Quota Bar** extension, you can also see your usage next to your profile on the Gemini, Claude and ChatGPT websites, and in the extension popup. It also adds Gemini web usage to `aiq`.

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/ichlhjfankdhehghcggkfbleepcogoml)** · [Extension guide](./docs/chrome-extension.en.md) · [Watch the video](https://youtu.be/jOX94kBUaLE)

The Web Store version connects to `aiq` automatically. You can also use the extension on its own.

## Use it in scripts

The `providers` field of `aiq --json` holds the values for each service.

- `fiveHour`, `weekly`: the 5-hour and weekly limits. `remainingPct` is the percentage left (0–100) and `resetAt` is the reset time in milliseconds. Values that are not available are `null`.
- `source`: where the value came from.
- `results`: whether this fetch succeeded for each service, and any error.

| Exit code | Meaning |
| --- | --- |
| 0 | Success, including when only some services succeeded |
| 1 | No values were fetched. With `--json`, returns `ok: false` and `error` |
| 2 | `--cached` could not reach the extension and printed values saved on disk |

## Troubleshooting

| Problem | What to do |
| --- | --- |
| `aiq` command not found | Open a new terminal. If that does not help, run `~/.local/bin/aiq` on macOS or `& "$env:USERPROFILE\.ai-quota\bin\aiq.cmd"` on Windows. |
| "No usage source found" | Install and sign in to at least one of Claude Code, Codex or `agy`. |
| Claude or ChatGPT is missing | Run `claude` or `codex` in your terminal and check that you are signed in. |
| Not connected to the Chrome extension | See [Extension connection problems](./docs/chrome-extension.en.md#when-aiq-does-not-connect). |

## Uninstall

**macOS**

```sh
curl -fsSL https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.sh | sh -s -- --uninstall
```

**Windows**

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts/install-native-host.ps1))) -Uninstall
```

Your last saved values and settings stay in `~/.ai-quota`. On macOS, the PATH line added to `~/.zshrc` or `~/.bash_profile` during installation also stays.

## Documents

- [Chrome extension guide](./docs/chrome-extension.en.md)
- [Privacy policy](./PRIVACY.en.md)
