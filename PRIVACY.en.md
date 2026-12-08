# AI Quota Bar Privacy Policy

[한국어](./PRIVACY.md) · **English** · [日本語](./PRIVACY.ja.md)

Last updated: December 8, 2026 · Applies to version: 1.0.3

AI Quota Bar is an independent browser extension that reads the usage provided by Gemini, Claude and ChatGPT and shows the percentage left and the time until it resets. This document also covers the `aiq` terminal tool, which is installed separately. Send privacy questions to **dlworhks94@gmail.com**.

## Information processed and why

| Information | Purpose and method |
| --- | --- |
| 5-hour and weekly usage or remaining percentage for each service, and reset times | Shows usage bars and countdowns. Values that are not provided are shown as unknown. |
| Metadata such as update time, collection path, parser version and error status | Handles usage sync and display. |
| Which services are enabled, card order, language, display mode and sync interval | Keeps the settings you choose. |
| Sign-in sessions and authentication information | Requests usage from each service you are signed in to. For Gemini, the extension temporarily reads a request security token and session identifier from the HTML of the `/app` page and uses them only for the Gemini usage request. For ChatGPT, it temporarily reads an access token from the session response and uses it in the authorization header of the ChatGPT usage request. It does not ask for your password and does not save tokens in extension storage. |
| Claude organization identifier | Reads the response to choose which organization's usage to fetch, and keeps the identifier in page memory. |
| Page URLs, DOM elements and usage page content of supported services | Finds the target tab and decides where to place the widget. If you open the Gemini usage page yourself, the extension also reads the usage shown on screen. It has no feature that collects or stores your general browsing history. |

Authentication and organization responses and the page DOM may contain information that identifies your account. The extension processes the tokens, session identifiers, organization identifiers, usage and on-screen position information it needs, and does not permanently store full responses or DOM content. It has no feature for collecting your conversations.

## Where data is stored and for how long

Usage and settings are stored in `chrome.storage.local` of the browser profile you use. The storage keys are `ai_quota_data_v1` and `ai_quota_settings_v1`. They are not sent to our own servers, a cloud database or Chrome sync storage. The extension does not apply its own encryption to locally stored values, so please protect access to your device and browser profile.

Stored usage is replaced by new sync results and has no automatic expiry. The last saved values may remain even if you sign out of a service or turn off its display. If you switch between accounts, the last value for each service may be shown. Removing the extension removes its locally stored data. This does not delete account, conversation or usage records held by the service providers.

## External communication and sharing

To fetch usage, the extension connects to `https://gemini.google.com`, `https://claude.ai` and `https://chatgpt.com`. Requests use the browser session or authentication information needed to sign in to that service, and each service may process the request and connection information under its own policies.

The extension contains no feature that sends information to a developer server, and no analytics SDK, advertising or tracking code. The developer does not receive your usage or authentication information through the extension, and does not sell it or provide it for advertising.

If you choose to install the terminal tool (`aiq`) and its local host, the extension uses Native Messaging to communicate only with the local host program on the same computer. It passes only the remaining percentage, reset time, update time, collection path and error code for each service, and the display mode and language settings. It does not pass cookies, tokens or account information. The local host saves these values in `.ai-quota/quota.json` in your home folder. On macOS, access is restricted with file permission 0600 and a local socket. The Windows install script restricts access to the state folder to the current user, and local pipe communication is authenticated with a random key saved in `pipe.key` in that folder. This key is not a service sign-in token. No network port is opened between the CLI and the local host, and no data is sent to a developer server.

The `aiq` install command downloads files from this project's GitHub repository. The extension only copies the install command to your clipboard; it does not run it or download anything itself.

When `aiq` cannot connect to the extension, or is used without it, it fetches usage by running the Claude Code and Codex CLIs installed on the same computer. If the `agy` CLI is installed, `aiq` runs it as well. Each CLI makes requests to its service with its own sign-in. `aiq` does not read the CLIs' sign-in tokens. Only `agy` results are saved, in `.ai-quota/agy.json`; results from Claude Code and Codex are not saved. The language and display mode you change in `aiq` are saved in `.ai-quota/config.json`.

## Permissions

- `storage`: Stores usage and settings locally.
- `alarms`: Schedules periodic Gemini sync and, if installed, periodically rechecks the connection to the local `aiq` host.
- `nativeMessaging`: Exchanges usage numbers with the `aiq` terminal tool on the same computer, only if you have installed the local host. If it is not installed, only the connection attempt fails and nothing else is affected.
- Host access to the three services: Used to fetch usage while signed in and to show the widget on the page. Usage for all three services can be fetched in the background even when no tab for that service is open.

## Your choices and contact

In the popup you can change which services are shown, the language and the display mode. Turning off a service's display does not delete stored data or revoke access to all pages. To stop all activity, disable or remove the extension on Chrome's extension management page. If you restrict host access, features for that service may not work.

If you contact us by email, your sender address and the content you send are used to handle your inquiry. Please do not send passwords, sign-in tokens, cookies or sensitive conversations.

## Limited Use and changes

AI Quota Bar's use of user data complies with the Limited Use requirements of the Chrome Web Store User Data Policy. Data is used only for the usage display and sync features described here, and not for advertising, credit assessment, data brokerage or unrelated purposes.

If the way data is processed changes, this document and its last updated date will be revised. Gemini, Claude and ChatGPT are trademarks of their respective owners, and this extension is not an official product of Google, Anthropic or OpenAI.
