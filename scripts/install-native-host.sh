#!/bin/sh
set -eu

HOST_NAME="com.aiquotabar.host"
STORE_EXTENSION_ID="ichlhjfankdhehghcggkfbleepcogoml"
ARCHIVE_URL="${AIQ_ARCHIVE_URL:-https://codeload.github.com/LSapee/ai-quota-bar/tar.gz/refs/heads/main}"
STATE_DIR="${AIQ_STATE_DIR:-$HOME/.ai-quota}"
APP_DIR="$STATE_DIR/app"
BIN_DIR="$STATE_DIR/bin"
CHROME_HOSTS_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
CLI_LINK_DIR="$HOME/.local/bin"
MANIFEST_PATH="$CHROME_HOSTS_DIR/$HOST_NAME.json"
EXTENSION_MARKER="$STATE_DIR/extension-connected"
PATH_LINE='export PATH="$HOME/.local/bin:$PATH"'

say() {
  case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in
    ko*) printf '%s\n' "$1" ;;
    *) printf '%s\n' "$2" ;;
  esac
}

fail() {
  say "$1" "$2" >&2
  exit 1
}

uninstall() {
  rm -f "$MANIFEST_PATH" "$BIN_DIR/aiq-host" "$CLI_LINK_DIR/aiq" "$EXTENSION_MARKER"
  rm -rf "$APP_DIR"
  say "제거했습니다. 저장된 값은 $STATE_DIR 에 남아 있습니다." \
      "Uninstalled. Saved values remain in $STATE_DIR."
}

find_python() {
  PYTHON_BIN="$(command -v python3 || true)"
  if [ -z "$PYTHON_BIN" ] || ! "$PYTHON_BIN" -c 'import sys; sys.exit(sys.version_info < (3, 9))' 2>/dev/null; then
    fail "Python 3.9 이상이 필요합니다. xcode-select --install 을 실행해 설치한 뒤 다시 시도하세요." \
         "Python 3.9 or newer is required. Run xcode-select --install, then try again."
  fi
}

download_app() {
  TMP_DIR="$(mktemp -d "$STATE_DIR/download.XXXXXX")"
  trap 'rm -rf "$TMP_DIR"' EXIT
  say "aiq를 다운로드하는 중..." "Downloading aiq..."
  curl -fsSL "$ARCHIVE_URL" -o "$TMP_DIR/source.tar.gz" ||
    fail "다운로드하지 못했습니다. 인터넷 연결을 확인하세요." "Download failed. Check your internet connection."
  mkdir "$TMP_DIR/source"
  tar -xzf "$TMP_DIR/source.tar.gz" -C "$TMP_DIR/source" --strip-components=1
  for name in aiq aiq_host.py aiq_messages.py; do
    [ -f "$TMP_DIR/source/native-host/$name" ] ||
      fail "다운로드한 파일이 올바르지 않습니다: $name" "The downloaded files are incomplete: $name"
  done
  rm -rf "$APP_DIR"
  mv "$TMP_DIR/source/native-host" "$APP_DIR"
}

unpacked_extension_id() {
  printf '%s' "$1" | shasum -a 256 | cut -c1-32 | tr '0-9a-f' 'a-p'
}

collect_origins() {
  {
    printf '%s\n' "$@"
    grep -oE 'chrome-extension://[a-p]{32}' "$MANIFEST_PATH" 2>/dev/null | cut -d/ -f3 || true
  } | grep -E '^[a-p]{32}$' | sort -u | sed 's#.*#"chrome-extension://&/"#' | paste -sd, - || true
}

register_host() {
  mkdir -p "$BIN_DIR" "$CHROME_HOSTS_DIR"
  cat > "$BIN_DIR/aiq-host" <<EOF
#!/bin/sh
exec "$PYTHON_BIN" "$SOURCE_DIR/aiq_host.py" "\$@"
EOF
  chmod 700 "$BIN_DIR/aiq-host"
  cat > "$MANIFEST_PATH" <<EOF
{
  "name": "$HOST_NAME",
  "description": "AI Quota Bar local bridge for the aiq CLI",
  "path": "$BIN_DIR/aiq-host",
  "type": "stdio",
  "allowed_origins": [$ORIGINS]
}
EOF
  chmod 644 "$MANIFEST_PATH"
}

add_to_path() {
  case ":$PATH:" in
    *":$CLI_LINK_DIR:"*) return ;;
  esac
  case "${SHELL:-}" in
    */zsh) PROFILE="${ZDOTDIR:-$HOME}/.zshrc" ;;
    */bash) PROFILE="$HOME/.bash_profile" ;;
    *)
      say "PATH에 $CLI_LINK_DIR 을 추가하세요." "Add $CLI_LINK_DIR to your PATH."
      return
      ;;
  esac
  if ! grep -qsF "$PATH_LINE" "$PROFILE"; then
    printf '\n# aiq (AI Quota Bar)\n%s\n' "$PATH_LINE" >> "$PROFILE"
    say "- PATH 추가: $PROFILE" "- Added to PATH in: $PROFILE"
  fi
  say "새 터미널을 열면 aiq 명령을 쓸 수 있습니다." "Open a new terminal to use the aiq command."
}

main() {
  if [ "$#" -gt 1 ]; then
    fail "사용법: install-native-host.sh [확장 프로그램 ID | --uninstall]" \
         "Usage: install-native-host.sh [extension ID | --uninstall]"
  fi
  EXTENSION_ID="${1:-}"
  if [ "$EXTENSION_ID" = "--uninstall" ]; then
    uninstall
    return
  fi
  if [ -n "$EXTENSION_ID" ] && ! printf '%s' "$EXTENSION_ID" | grep -Eq '^[a-p]{32}$'; then
    fail "확장 ID 형식이 아닙니다: $EXTENSION_ID (AI Quota Bar 팝업에서 설치 명령을 복사하세요)" \
         "Invalid extension ID: $EXTENSION_ID (copy the install command from the AI Quota Bar popup)"
  fi
  find_python

  mkdir -p "$STATE_DIR" "$CLI_LINK_DIR"
  chmod 700 "$STATE_DIR"

  ROOT_DIR=""
  LOCAL_EXTENSION_ID=""
  case "$0" in
    *install-native-host.sh) ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd -P)" ;;
  esac
  if [ -n "$ROOT_DIR" ] && [ -f "$ROOT_DIR/native-host/aiq_host.py" ]; then
    SOURCE_DIR="$ROOT_DIR/native-host"
    LOCAL_EXTENSION_ID="$(unpacked_extension_id "$ROOT_DIR")"
  else
    SOURCE_DIR="$APP_DIR"
    download_app
  fi

  ORIGINS="$(collect_origins "$EXTENSION_ID" "$STORE_EXTENSION_ID" "$LOCAL_EXTENSION_ID")"
  register_host
  if [ -n "$EXTENSION_ID" ]; then
    touch "$EXTENSION_MARKER"
  fi

  chmod 755 "$SOURCE_DIR/aiq"
  ln -sf "$SOURCE_DIR/aiq" "$CLI_LINK_DIR/aiq"

  if [ -n "$EXTENSION_ID" ]; then
    say "설치했습니다. AI Quota Bar 팝업을 다시 열면 연결됩니다." \
        "Installed. Reopen the AI Quota Bar popup to connect."
  else
    say "설치했습니다. 로그인된 Claude Code, Codex, agy의 사용량을 조회합니다." \
        "Installed. aiq reads usage from Claude Code, Codex and agy when they are signed in."
    say "Chrome 웹 스토어의 AI Quota Bar를 설치하면 자동으로 연결됩니다." \
        "It connects automatically if you install AI Quota Bar from the Chrome Web Store."
  fi
  say "- 명령: $CLI_LINK_DIR/aiq" "- Command: $CLI_LINK_DIR/aiq"
  add_to_path
}

main "$@"
