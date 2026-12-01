import hashlib
import json
from multiprocessing import AuthenticationError
from multiprocessing.connection import Client, Listener
import threading


def pipe_settings(state_dir):
    key = (state_dir / 'pipe.key').read_bytes()
    if len(key) != 32:
        raise ValueError('invalid_pipe_key: reinstall the native host')
    name = hashlib.sha256(str(state_dir.resolve()).casefold().encode('utf-8')).hexdigest()[:32]
    return '\\\\.\\pipe\\ai-quota-' + name, key


def ask_pipe(state_dir, cmd, timeout):
    address, key = pipe_settings(state_dir)
    try:
        with Client(address, family='AF_PIPE', authkey=key) as conn:
            conn.send_bytes(json.dumps({'cmd': cmd}).encode('utf-8'))
            if not conn.poll(timeout):
                raise TimeoutError('extension_timeout')
            return json.loads(conn.recv_bytes(1024 * 1024).decode('utf-8'))
    except (AuthenticationError, EOFError) as err:
        raise OSError('pipe_authentication_or_connection_failed') from err


def handle_pipe_client(conn, request_extension, write_snapshot):
    with conn:
        try:
            if not conn.poll(5):
                return
            request = json.loads(conn.recv_bytes(4096).decode('utf-8'))
            cmd = request.get('cmd') if isinstance(request, dict) else None
            if cmd not in ('get', 'refresh'):
                response = {'ok': False, 'error': 'unknown_command'}
            else:
                response = request_extension(cmd)
                write_snapshot(response)
            conn.send_bytes(json.dumps(response, ensure_ascii=False).encode('utf-8'))
        except (ValueError, OSError, EOFError):
            return


def serve_pipe(listener, request_extension, write_snapshot):
    while True:
        try:
            conn = listener.accept()
        except AuthenticationError:
            continue
        except OSError:
            return
        threading.Thread(target=handle_pipe_client,
                         args=(conn, request_extension, write_snapshot), daemon=True).start()


def open_pipe(state_dir, request_extension, write_snapshot):
    address, key = pipe_settings(state_dir)
    listener = Listener(address, family='AF_PIPE', authkey=key)
    threading.Thread(target=serve_pipe,
                     args=(listener, request_extension, write_snapshot), daemon=True).start()
    return listener
