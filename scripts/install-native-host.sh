#!/bin/sh
set -eu

HOST_NAME="com.aiquotabar.host"
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
STATE_DIR="${AIQ_STATE_DIR:-$HOME/.ai-quota}"
BIN_DIR="$STATE_DIR/bin"
CHROME_HOSTS_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
CLI_LINK_DIR="$HOME/.local/bin"
MANIFEST_PATH="$CHROME_HOSTS_DIR/$HOST_NAME.json"

usage() {
  echo "사용법: $0 <확장 프로그램 ID>"
  echo "       $0 --uninstall"
  echo "확장 ID는 chrome://extensions 에서 AI Quota Bar 카드의 ID 값입니다."
}

if [ "$#" -ne 1 ]; then
  usage
  exit 1
fi

if [ "$1" = "--uninstall" ]; then
  rm -f "$MANIFEST_PATH" "$BIN_DIR/aiq-host" "$CLI_LINK_DIR/aiq"
  echo "제거했습니다. 저장된 값은 $STATE_DIR 에 남아 있습니다."
  exit 0
fi

EXTENSION_ID="$1"
if ! printf '%s' "$EXTENSION_ID" | grep -Eq '^[a-p]{32}$'; then
  echo "확장 ID 형식이 아닙니다: $EXTENSION_ID"
  usage
  exit 1
fi

PYTHON_BIN="$(command -v python3 || true)"
if [ -z "$PYTHON_BIN" ]; then
  echo "python3를 찾을 수 없습니다."
  exit 1
fi

mkdir -p "$BIN_DIR" "$CHROME_HOSTS_DIR" "$CLI_LINK_DIR"
chmod 700 "$STATE_DIR"

cat > "$BIN_DIR/aiq-host" <<EOF
#!/bin/sh
exec "$PYTHON_BIN" "$ROOT_DIR/native-host/aiq_host.py" "\$@"
EOF
chmod 700 "$BIN_DIR/aiq-host"

cat > "$MANIFEST_PATH" <<EOF
{
  "name": "$HOST_NAME",
  "description": "AI Quota Bar local bridge for the aiq CLI",
  "path": "$BIN_DIR/aiq-host",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXTENSION_ID/"]
}
EOF
chmod 644 "$MANIFEST_PATH"

chmod 755 "$ROOT_DIR/native-host/aiq"
ln -sf "$ROOT_DIR/native-host/aiq" "$CLI_LINK_DIR/aiq"

echo "설치했습니다."
echo "- 호스트 등록: $MANIFEST_PATH"
echo "- CLI: $CLI_LINK_DIR/aiq"
echo "chrome://extensions 에서 확장을 새로고침하면 연결됩니다."
case ":$PATH:" in
  *":$CLI_LINK_DIR:"*) ;;
  *) echo "PATH에 $CLI_LINK_DIR 이 없습니다. ~/.zshrc 에 export PATH=\"\$HOME/.local/bin:\$PATH\" 를 추가하세요." ;;
esac
