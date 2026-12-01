import json
import os
from pathlib import Path
import select
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from multiprocessing import Pipe

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'native-host'))
import aiq_windows


class PipeProtocolTests(unittest.TestCase):
    def exchange(self, request):
        client, server = Pipe()
        calls, saved = [], []

        def refresh(cmd):
            calls.append(cmd)
            return {'ok': True, 'snapshot': {'providers': {}}}

        worker = threading.Thread(target=aiq_windows.handle_pipe_client,
                                  args=(server, refresh, saved.append))
        worker.start()
        with client:
            client.send_bytes(json.dumps(request).encode())
            self.assertTrue(client.poll(2))
            response = json.loads(client.recv_bytes())
        worker.join(2)
        self.assertFalse(worker.is_alive())
        return response, calls, saved

    def test_refresh_and_cache_commands(self):
        for cmd in ('get', 'refresh'):
            response, calls, saved = self.exchange({'cmd': cmd})
            self.assertTrue(response['ok'])
            self.assertEqual(calls, [cmd])
            self.assertEqual(saved, [response])

    def test_invalid_command_never_reaches_extension(self):
        for request in ({'cmd': 'execute'}, [], {}):
            response, calls, saved = self.exchange(request)
            self.assertEqual(response['error'], 'unknown_command')
            self.assertEqual((calls, saved), ([], []))

    def test_pipe_key_and_local_address(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp)
            with self.assertRaises(FileNotFoundError):
                aiq_windows.pipe_settings(state)
            (state / 'pipe.key').write_bytes(b'x')
            with self.assertRaises(ValueError):
                aiq_windows.pipe_settings(state)
            (state / 'pipe.key').write_bytes(b'x' * 32)
            address, key = aiq_windows.pipe_settings(state)
            self.assertTrue(address.startswith('\\\\.\\pipe\\ai-quota-'))
            self.assertEqual(key, b'x' * 32)

    @unittest.skipUnless(os.name == 'nt', 'Requires Windows AF_PIPE')
    def test_windows_named_pipe_round_trip(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp)
            (state / 'pipe.key').write_bytes(os.urandom(32))
            listener = aiq_windows.open_pipe(state, lambda cmd: {'ok': True, 'cmd': cmd}, lambda r: None)
            try:
                self.assertEqual(aiq_windows.ask_pipe(state, 'get', 2), {'ok': True, 'cmd': 'get'})
            finally:
                listener.close()

    @unittest.skipIf(os.name == 'nt', 'Unix host regression test')
    def test_unix_cli_native_message_and_offline_cache(self):
        with tempfile.TemporaryDirectory(dir='/tmp') as tmp:
            env = dict(os.environ, AIQ_STATE_DIR=tmp)
            host = subprocess.Popen([sys.executable, str(ROOT / 'native-host/aiq_host.py')],
                                    stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, env=env)
            cli = None
            try:
                deadline = time.monotonic() + 3
                while not (Path(tmp) / 'aiq.sock').exists() and time.monotonic() < deadline:
                    if host.poll() is not None:
                        self.fail(host.stderr.read().decode())
                    time.sleep(.02)
                cli = subprocess.Popen([sys.executable, str(ROOT / 'native-host/aiq'), '--json'],
                                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
                self.assertTrue(select.select([host.stdout], [], [], 3)[0])
                length = struct.unpack('=I', host.stdout.read(4))[0]
                request = json.loads(host.stdout.read(length))
                self.assertEqual(request['cmd'], 'refresh')
                response = {'id': request['id'], 'ok': True, 'live': True,
                            'snapshot': {'providers': {}}, 'results': {}}
                payload = json.dumps(response).encode()
                host.stdin.write(struct.pack('=I', len(payload)) + payload)
                host.stdin.flush()
                out, err = cli.communicate(timeout=3)
                self.assertEqual(cli.returncode, 0, err)
                self.assertTrue(json.loads(out)['live'])
                host.stdin.close()
                host.wait(timeout=3)
                cached = subprocess.run([sys.executable, str(ROOT / 'native-host/aiq'), '--json'],
                                        capture_output=True, env=env, timeout=3)
                self.assertEqual(cached.returncode, 2)
                self.assertFalse(json.loads(cached.stdout)['live'])
            finally:
                if cli and cli.poll() is None:
                    cli.kill()
                    cli.communicate()
                if host.poll() is None:
                    host.kill()
                    host.wait()
                for stream in (host.stdin, host.stdout, host.stderr):
                    stream.close()


if __name__ == '__main__':
    unittest.main()
