#!/usr/bin/env python3
import json
import os
import socket
import stat
import struct
import sys
import threading
import time
import uuid
import tempfile
from pathlib import Path

STATE_DIR = Path(os.environ.get('AIQ_STATE_DIR', '~/.ai-quota')).expanduser()
SOCKET_PATH = STATE_DIR / 'aiq.sock'
SNAPSHOT_PATH = STATE_DIR / 'quota.json'
EXTENSION_MARKER_PATH = STATE_DIR / 'extension-connected'
REQUEST_TIMEOUT_S = 45
CLIENT_READ_TIMEOUT_S = 5
MAX_MESSAGE_BYTES = 1024 * 1024
MAX_REQUEST_BYTES = 4096
ALLOWED_COMMANDS = ('get', 'refresh')

pending = {}
pending_lock = threading.Lock()
stdout_lock = threading.Lock()
socket_inode = None


def log(message):
    sys.stderr.write(f'[aiq-host] {message}\n')
    sys.stderr.flush()


def read_exact(stream, size):
    chunks = []
    remaining = size
    while remaining > 0:
        chunk = stream.read(remaining)
        if not chunk:
            return None
        chunks.append(chunk)
        remaining -= len(chunk)
    return b''.join(chunks)


def read_chrome_message():
    header = read_exact(sys.stdin.buffer, 4)
    if header is None:
        return None
    (length,) = struct.unpack('=I', header)
    if length > MAX_MESSAGE_BYTES:
        raise ValueError('message_too_large')
    body = read_exact(sys.stdin.buffer, length)
    if body is None:
        return None
    return json.loads(body.decode('utf-8'))


def send_chrome_message(message):
    data = json.dumps(message, ensure_ascii=False).encode('utf-8')
    with stdout_lock:
        sys.stdout.buffer.write(struct.pack('=I', len(data)))
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()


def write_snapshot(response):
    snapshot = response.get('snapshot')
    if not response.get('ok') or not isinstance(snapshot, dict):
        return
    payload = {
        'savedAt': int(time.time() * 1000),
        'live': bool(response.get('live')),
        'snapshot': snapshot,
        'results': response.get('results') or {},
    }
    fd, tmp_name = tempfile.mkstemp(dir=str(STATE_DIR), suffix='.json.tmp')
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2)
        os.replace(str(tmp_path), str(SNAPSHOT_PATH))
    finally:
        tmp_path.unlink(missing_ok=True)


def request_extension(cmd):
    request_id = uuid.uuid4().hex
    slot = {'event': threading.Event(), 'response': None}
    with pending_lock:
        pending[request_id] = slot
    try:
        send_chrome_message({'id': request_id, 'cmd': cmd})
        if not slot['event'].wait(REQUEST_TIMEOUT_S):
            return {'ok': False, 'error': 'extension_timeout'}
        return slot['response']
    finally:
        with pending_lock:
            pending.pop(request_id, None)


def read_client_request(conn):
    conn.settimeout(CLIENT_READ_TIMEOUT_S)
    buffer = b''
    while b'\n' not in buffer:
        chunk = conn.recv(1024)
        if not chunk:
            break
        buffer += chunk
        if len(buffer) > MAX_REQUEST_BYTES:
            raise ValueError('request_too_large')
    line = buffer.split(b'\n', 1)[0].strip()
    return json.loads(line.decode('utf-8')) if line else {}


def handle_client(conn):
    with conn:
        try:
            request = read_client_request(conn)
            cmd = request.get('cmd', 'refresh') if isinstance(request, dict) else None
            if cmd not in ALLOWED_COMMANDS:
                response = {'ok': False, 'error': 'unknown_command'}
            else:
                response = request_extension(cmd)
                try:
                    write_snapshot(response)
                except OSError as err:
                    log(f'snapshot write failed: {err}')
        except (ValueError, OSError) as err:
            response = {'ok': False, 'error': str(err)}
        try:
            conn.settimeout(CLIENT_READ_TIMEOUT_S)
            conn.sendall((json.dumps(response, ensure_ascii=False) + '\n').encode('utf-8'))
        except OSError:
            pass


def prepare_state_dir():
    STATE_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(str(STATE_DIR), 0o700)
    EXTENSION_MARKER_PATH.touch()


def open_server_socket():
    global socket_inode
    if SOCKET_PATH.exists() or SOCKET_PATH.is_symlink():
        SOCKET_PATH.unlink()
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    old_umask = os.umask(0o177)
    try:
        server.bind(str(SOCKET_PATH))
    finally:
        os.umask(old_umask)
    os.chmod(str(SOCKET_PATH), stat.S_IRUSR | stat.S_IWUSR)
    socket_inode = os.stat(str(SOCKET_PATH)).st_ino
    server.listen(8)
    return server


def serve_clients(server):
    while True:
        try:
            conn, _ = server.accept()
        except OSError:
            return
        threading.Thread(target=handle_client, args=(conn,), daemon=True).start()


def remove_own_socket():
    try:
        if socket_inode is not None and os.stat(str(SOCKET_PATH)).st_ino == socket_inode:
            SOCKET_PATH.unlink()
    except OSError:
        pass


def main():
    prepare_state_dir()
    if os.name == 'nt':
        import msvcrt
        from aiq_windows import open_pipe
        msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
        server = open_pipe(STATE_DIR, request_extension, write_snapshot)
        log('listening on Windows named pipe')
    else:
        server = open_server_socket()
        threading.Thread(target=serve_clients, args=(server,), daemon=True).start()
        log(f'listening on {SOCKET_PATH}')
    try:
        while True:
            message = read_chrome_message()
            if message is None:
                break
            if not isinstance(message, dict):
                continue
            with pending_lock:
                slot = pending.get(message.get('id'))
            if slot:
                slot['response'] = message
                slot['event'].set()
    except (ValueError, OSError) as err:
        log(f'chrome channel closed: {err}')
    finally:
        server.close()
        remove_own_socket()


if __name__ == '__main__':
    main()
