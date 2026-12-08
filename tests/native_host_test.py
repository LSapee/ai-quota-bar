import hashlib
import json
import io
from datetime import datetime, timezone
from contextlib import redirect_stderr, redirect_stdout
import runpy
from string import Formatter
from unittest import mock
import os
from pathlib import Path
import select
import struct
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import unittest
from multiprocessing import Pipe

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'native-host'))
import aiq_messages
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
            env = dict(os.environ, AIQ_STATE_DIR=tmp, AIQ_AGY_BIN='', AIQ_CLAUDE_BIN='', AIQ_CODEX_BIN='')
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
                offline = subprocess.run([sys.executable, str(ROOT / 'native-host/aiq'), '--json'],
                                         capture_output=True, env=env, timeout=5)
                self.assertEqual(offline.returncode, 1)
                self.assertFalse(json.loads(offline.stdout)['ok'])
                cached = subprocess.run([sys.executable, str(ROOT / 'native-host/aiq'), '--json', '--cached'],
                                        capture_output=True, env=env, timeout=5)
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


@unittest.skipUnless(sys.platform == 'darwin', 'macOS installer')
class InstallerTests(unittest.TestCase):
    EXTENSION_ID = 'abcdefghijklmnop' * 2
    STORE_ORIGIN = 'chrome-extension://ichlhjfankdhehghcggkfbleepcogoml/'

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir='/tmp')
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name) / 'home dir'
        self.home.mkdir()
        self.archive = Path(tmp.name) / 'source.tar.gz'
        with tarfile.open(str(self.archive), 'w:gz') as bundle:
            bundle.add(str(ROOT / 'native-host'), arcname='ai-quota-bar-main/native-host')
        self.state = self.home / '.ai-quota'
        self.cli = self.home / '.local/bin/aiq'
        self.manifest = (self.home / 'Library/Application Support/Google/Chrome/NativeMessagingHosts'
                         / 'com.aiquotabar.host.json')
        self.env = {'HOME': str(self.home), 'PATH': '/usr/bin:/bin', 'SHELL': '/bin/zsh', 'LANG': 'en_US.UTF-8',
                    'AIQ_ARCHIVE_URL': self.archive.as_uri(), 'AIQ_AGY_BIN': '', 'AIQ_CLAUDE_BIN': '',
                    'AIQ_CODEX_BIN': '', 'PYTHONDONTWRITEBYTECODE': '1'}

    def install(self, *args, **env):
        script = (ROOT / 'scripts/install-native-host.sh').read_text()
        return subprocess.run(['/bin/sh', '-s', '--', *args], input=script, capture_output=True, text=True,
                              cwd=str(self.home), env={**self.env, **env}, timeout=30)

    def origins(self):
        return set(json.loads(self.manifest.read_text())['allowed_origins'])

    def test_piped_install_connects_updates_and_uninstalls(self):
        for _ in range(2):
            result = self.install(self.EXTENSION_ID)
            self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Installed.', result.stdout)
        manifest = json.loads(self.manifest.read_text())
        self.assertEqual(self.origins(), {self.STORE_ORIGIN, f'chrome-extension://{self.EXTENSION_ID}/'})
        self.assertEqual(self.cli.resolve(), (self.state / 'app/aiq').resolve())
        self.assertEqual((self.home / '.zshrc').read_text().count('.local/bin'), 1)
        self.assertEqual(list(self.state.glob('download.*')), [])

        host = subprocess.Popen([manifest['path']], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, env=self.env)
        try:
            deadline = time.monotonic() + 5
            while not (self.state / 'aiq.sock').exists() and time.monotonic() < deadline:
                time.sleep(.02)
            cli = subprocess.Popen([str(self.cli), '--json'], stdout=subprocess.PIPE, text=True, env=self.env)
            length = struct.unpack('=I', host.stdout.read(4))[0]
            request = json.loads(host.stdout.read(length))
            payload = json.dumps({'id': request['id'], 'ok': True, 'live': True,
                                  'snapshot': {'providers': {}}, 'results': {}}).encode()
            host.stdin.write(struct.pack('=I', len(payload)) + payload)
            host.stdin.flush()
            out, _ = cli.communicate(timeout=5)
            self.assertTrue(json.loads(out)['live'])
        finally:
            host.stdin.close()
            host.wait(timeout=5)
            host.stdout.close()

        self.assertEqual(self.install('--uninstall').returncode, 0)
        self.assertFalse(self.manifest.exists() or self.cli.is_symlink() or (self.state / 'app').exists())
        self.assertTrue((self.state / 'quota.json').exists())

    def test_standalone_install_lets_store_extension_connect_later(self):
        result = self.install()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.origins(), {self.STORE_ORIGIN})
        marker = self.state / 'extension-connected'
        self.assertFalse(marker.exists())
        run = subprocess.run([str(self.cli)], capture_output=True, text=True, env=self.env, timeout=10)
        self.assertEqual(run.returncode, 1)
        self.assertIn('No usage source found', run.stderr)

        host = subprocess.run([json.loads(self.manifest.read_text())['path'], self.STORE_ORIGIN],
                              stdin=subprocess.DEVNULL, capture_output=True, env=self.env, timeout=10)
        self.assertEqual(host.returncode, 0, host.stderr)
        self.assertTrue(marker.exists())

    def test_update_without_id_keeps_registered_extensions(self):
        self.assertEqual(self.install(self.EXTENSION_ID).returncode, 0)
        registered = self.origins()
        self.assertEqual(self.install().returncode, 0)
        self.assertEqual(self.origins(), registered)

    def test_failed_download_keeps_existing_install(self):
        self.assertEqual(self.install(self.EXTENSION_ID).returncode, 0)
        result = self.install(self.EXTENSION_ID, AIQ_ARCHIVE_URL='file:///missing.tar.gz')
        self.assertEqual(result.returncode, 1)
        self.assertIn('Download failed', result.stderr)
        self.assertTrue((self.state / 'app/aiq').exists())
        self.assertEqual(list(self.state.glob('download.*')), [])

    def test_invalid_id_changes_nothing_and_local_checkout_is_used_directly(self):
        result = self.install('not-an-id', LANG='ko_KR.UTF-8')
        self.assertEqual(result.returncode, 1)
        self.assertIn('확장 ID 형식이 아닙니다', result.stderr)
        self.assertEqual(list(self.home.iterdir()), [])
        local = subprocess.run(['/bin/sh', str(ROOT / 'scripts/install-native-host.sh')],
                               capture_output=True, text=True, env=self.env, timeout=30)
        self.assertEqual(local.returncode, 0, local.stderr)
        self.assertEqual(self.cli.resolve(), ROOT / 'native-host/aiq')
        self.assertFalse((self.state / 'app').exists())
        digest = hashlib.sha256(str(ROOT).encode()).hexdigest()[:32]
        unpacked_id = digest.translate(str.maketrans('0123456789abcdef', 'abcdefghijklmnop'))
        self.assertEqual(self.origins(), {self.STORE_ORIGIN, f'chrome-extension://{unpacked_id}/'})


class CliTests(unittest.TestCase):
    def setUp(self):
        state = tempfile.TemporaryDirectory()
        self.addCleanup(state.cleanup)
        env = mock.patch.dict(os.environ, AIQ_STATE_DIR=state.name, AIQ_CLAUDE_BIN='', AIQ_CODEX_BIN='',
                              LC_ALL='', LC_MESSAGES='', LANG='ko_KR.UTF-8')
        env.start()
        self.addCleanup(env.stop)
        self.cli = runpy.run_path(str(ROOT / 'native-host/aiq'))
        self.globals = self.cli['load'].__globals__
        self.marker = self.globals['EXTENSION_MARKER_PATH']
        self.marker.touch()

    def test_cli_matches_dashboard_display_mode(self):
        window = {'remainingPct': 75}
        for mode, expected, heading in [('used', '25%', '5시간 사용'), ('remaining', '75%', '5시간 잔여')]:
            with self.subTest(mode=mode):
                output = io.StringIO()
                response = {'snapshot': {'displayMode': mode, 'providers': {'gemini': {'fiveHour': window}}}}
                with redirect_stdout(output):
                    self.cli['print_table'](response, None)
                self.assertIn(expected, output.getvalue())
                self.assertIn('Gemini (web)', output.getvalue())
                self.assertIn(heading, output.getvalue().splitlines()[0])
        self.assertIn('75%', self.cli['format_window']('5h', window)[0])
        self.assertIn('--%', self.cli['format_window']('1w', None, 'used')[0])

    def test_agy_usage_parsed_and_rendered_below_web_providers(self):
        sample_payload = {
            'status': 'SUCCESS',
            'command': {
                'name': 'usage',
                'data': {
                    'groups': [
                        {
                            'name': 'Gemini Models',
                            'buckets': [
                                {
                                    'id': 'gemini-weekly',
                                    'name': 'Weekly Limit Remaining',
                                    'window': 'weekly',
                                    'remaining_fraction': 0.8649,
                                    'reset_time': '2026-12-15T05:57:31.123456789Z',
                                },
                                {
                                    'id': 'gemini-5h',
                                    'name': 'Five Hour Limit Remaining',
                                    'window': '5h',
                                    'remaining_fraction': 0.4773,
                                    'reset_time': '2026-12-08T10:57:31Z',
                                },
                            ],
                        },
                        {
                            'name': 'Claude and GPT models',
                            'buckets': [
                                {
                                    'id': '3p-weekly',
                                    'name': 'Weekly Limit Remaining',
                                    'window': 'weekly',
                                    'remaining_fraction': 1,
                                    'reset_time': '1970-01-01T00:00:00Z',
                                },
                                {
                                    'id': '3p-5h',
                                    'name': 'Five Hour Limit Remaining',
                                    'window': '5h',
                                    'remaining_fraction': 1,
                                    'reset_time': '0001-01-01T00:00:00Z',
                                },
                            ],
                        },
                    ]
                },
            },
        }
        providers = self.cli['parse_agy_usage'](sample_payload, updated_at=1700000000000)
        self.assertEqual(providers['agy_gemini']['fiveHour']['remainingPct'], 48)
        self.assertEqual(providers['agy_gemini']['weekly']['remainingPct'], 86)
        self.assertIsNotNone(providers['agy_gemini']['fiveHour']['resetAt'])
        self.assertEqual(providers['agy_claude']['fiveHour'], {'remainingPct': 100, 'resetAt': None})
        self.assertEqual(providers['agy_claude']['weekly'], {'remainingPct': 100, 'resetAt': None})

        response = {
            'snapshot': {
                'displayMode': 'remaining',
                'providers': {
                    'gemini': {'fiveHour': {'remainingPct': 99, 'resetAt': None}, 'updatedAt': 1700000000000},
                    'claude': {'fiveHour': {'remainingPct': 92, 'resetAt': None}, 'updatedAt': 1700000000000},
                },
            },
            'results': {},
        }
        self.cli['attach_agy'](response, providers, {
            'agy_gemini': {'ok': True, 'via': 'agy_cli', 'error': None},
            'agy_claude': {'ok': True, 'via': 'agy_cli', 'error': None},
        })
        output = io.StringIO()
        with redirect_stdout(output):
            self.cli['print_table'](response, None)
        lines = [line.strip() for line in output.getvalue().splitlines()]
        self.assertTrue(lines[1].startswith('Gemini (web) '))
        self.assertTrue(lines[2].startswith('Claude        5h'))
        self.assertTrue(lines[3].startswith('Gemini (agy) '))
        self.assertIn(' 48%', lines[3])
        self.assertIn(' 86%', lines[3])
        self.assertTrue(lines[4].startswith('Claude (agy) '))
        self.assertIn('100%  초기화 미정', lines[4])

    def test_load_agy_saves_cache_and_falls_back_on_failure(self):
        payload = {
            'command': {
                'data': {
                    'groups': [
                        {
                            'name': 'Gemini Models',
                            'buckets': [{'id': 'gemini-5h', 'window': '5h', 'remaining_fraction': 0.6, 'reset_time': '1970-01-01T00:00:00Z'}],
                        },
                        {
                            'name': 'Claude and GPT models',
                            'buckets': [{'id': '3p-5h', 'window': '5h', 'remaining_fraction': 0.8, 'reset_time': '1970-01-01T00:00:00Z'}],
                        },
                    ]
                }
            }
        }
        with tempfile.TemporaryDirectory() as tmp:
            agy_cache = Path(tmp) / 'agy.json'
            proc = mock.Mock(returncode=0, stdout=json.dumps(payload))
            with mock.patch.dict(self.globals, STATE_DIR=Path(tmp), AGY_SNAPSHOT_PATH=agy_cache,
                                 find_agy_bin=lambda: '/usr/local/bin/agy'), \
                    mock.patch.object(self.globals['subprocess'], 'run', return_value=proc):
                providers, results = self.cli['load_agy']('refresh')
                self.assertTrue(results['agy_gemini']['ok'])
                self.assertEqual(providers['agy_gemini']['fiveHour']['remainingPct'], 60)
                self.assertEqual(providers['agy_claude']['fiveHour']['remainingPct'], 80)
                cached_providers, cached_results = self.cli['load_agy']('get')
                self.assertEqual(cached_results, {})
                self.assertEqual(cached_providers['agy_gemini']['fiveHour']['remainingPct'], 60)

            failed = mock.Mock(returncode=3, stdout='', stderr='unexpected')
            with mock.patch.dict(self.globals, STATE_DIR=Path(tmp), AGY_SNAPSHOT_PATH=agy_cache,
                                 find_agy_bin=lambda: '/usr/local/bin/agy'), \
                    mock.patch.object(self.globals['subprocess'], 'run', return_value=failed):
                fallback_providers, fallback_results = self.cli['load_agy']('refresh')
                self.assertFalse(fallback_results['agy_gemini']['ok'])
                self.assertEqual(fallback_results['agy_gemini']['error'], 'agy_exit_3')
                self.assertEqual(fallback_providers['agy_gemini']['fiveHour']['remainingPct'], 60)

            with mock.patch.dict(self.globals, STATE_DIR=Path(tmp), AGY_SNAPSHOT_PATH=agy_cache,
                                 find_agy_bin=lambda: None):
                missing_providers, missing_results = self.cli['load_agy']('refresh')
                self.assertEqual(missing_results['agy_gemini']['status'], 'not_installed')
                self.assertEqual(missing_providers['agy_gemini']['status'], 'not_installed')
                self.assertIsNone(missing_providers['agy_gemini']['fiveHour'])
                cached_providers, _ = self.cli['load_agy']('get')
                self.assertEqual(cached_providers['agy_claude']['status'], 'not_installed')

            signin = mock.Mock(returncode=1, stdout='',
                               stderr='Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.')
            with mock.patch.dict(self.globals, STATE_DIR=Path(tmp), AGY_SNAPSHOT_PATH=agy_cache,
                                 find_agy_bin=lambda: '/usr/local/bin/agy'), \
                    mock.patch.object(self.globals['subprocess'], 'run', return_value=signin):
                login_providers, login_results = self.cli['load_agy']('refresh')
                self.assertEqual(login_results['agy_claude']['status'], 'not_logged_in')
                self.assertEqual(login_providers['agy_claude']['error'], 'agy_not_logged_in')

    def test_unavailable_agy_rows_move_to_bottom_with_status_text(self):
        for status, text in [('not_installed', '미설치'), ('not_logged_in', '미로그인')]:
            with self.subTest(status=status):
                snapshot = {
                    'displayMode': 'remaining',
                    'providers': {
                        'agy_gemini': {'status': status, 'fiveHour': None, 'weekly': None},
                        'gemini': {'fiveHour': {'remainingPct': 70, 'resetAt': None}, 'updatedAt': 1700000000000},
                        'agy_claude': {'status': status, 'fiveHour': None, 'weekly': None},
                        'claude': {'fiveHour': {'remainingPct': 50, 'resetAt': None}, 'updatedAt': 1700000000000},
                    },
                }
                self.cli['order_providers'](snapshot)
                self.assertEqual(list(snapshot['providers']), ['gemini', 'claude', 'agy_gemini', 'agy_claude'])
                output = io.StringIO()
                with redirect_stdout(output):
                    self.cli['print_table']({'snapshot': snapshot, 'results': {}}, None)
                lines = [line.strip() for line in output.getvalue().splitlines()]
                self.assertTrue(lines[3].startswith('Gemini (agy)  ' + text))
                self.assertTrue(lines[4].startswith('Claude (agy)  ' + text))
                self.assertNotIn('━', lines[3])

    def test_chrome_disconnected_still_renders_agy_when_available(self):
        agy_providers = {
            'agy_gemini': {'fiveHour': {'remainingPct': 42, 'resetAt': None}, 'weekly': {'remainingPct': 80, 'resetAt': None}, 'updatedAt': 1700000000000},
            'agy_claude': {'fiveHour': {'remainingPct': 100, 'resetAt': None}, 'weekly': {'remainingPct': 100, 'resetAt': None}, 'updatedAt': 1700000000000},
        }
        agy_results = {
            'agy_gemini': {'ok': True, 'via': 'agy_cli', 'error': None},
            'agy_claude': {'ok': True, 'via': 'agy_cli', 'error': None},
        }
        chrome_warn = '크롬 브라우저가 열려있지 않아서 받아오지 못합니다'
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(self.globals,
                             load=lambda cmd: (None, chrome_warn),
                             load_agy=lambda cmd: (dict(agy_providers), dict(agy_results)),
                             read_saved_display_mode=lambda: 'remaining'), \
                mock.patch.object(self.globals['sys'], 'argv', ['aiq']), \
                redirect_stdout(out), redirect_stderr(err):
            code = self.cli['main']()
        self.assertEqual(code, 0)
        self.assertIn('Gemini (agy)', out.getvalue())
        self.assertIn('Claude (agy)', out.getvalue())
        self.assertNotIn('Gemini (web)', out.getvalue())
        self.assertEqual(err.getvalue().strip(), f'⚠ {chrome_warn}')

        json_out = io.StringIO()
        with mock.patch.dict(self.globals,
                             load=lambda cmd: (None, chrome_warn),
                             load_agy=lambda cmd: (dict(agy_providers), dict(agy_results)),
                             read_saved_display_mode=lambda: 'used'), \
                mock.patch.object(self.globals['sys'], 'argv', ['aiq', '--json']), \
                redirect_stdout(json_out):
            json_code = self.cli['main']()
        self.assertEqual(json_code, 0)
        parsed = json.loads(json_out.getvalue())
        self.assertTrue(parsed['ok'])
        self.assertTrue(parsed['live'])
        self.assertEqual(parsed['displayMode'], 'used')
        self.assertEqual(parsed['warning'], chrome_warn)
        self.assertEqual(set(parsed['providers'].keys()), {'agy_gemini', 'agy_claude'})

        fail_out, fail_err = io.StringIO(), io.StringIO()
        failed_results = {
            'agy_gemini': {'ok': False, 'via': 'agy_cli', 'error': 'agy_not_found'},
            'agy_claude': {'ok': False, 'via': 'agy_cli', 'error': 'agy_not_found'},
        }
        with mock.patch.dict(self.globals,
                             load=lambda cmd: (None, chrome_warn),
                             load_agy=lambda cmd: ({}, failed_results)), \
                mock.patch.object(self.globals['sys'], 'argv', ['aiq']), \
                redirect_stdout(fail_out), redirect_stderr(fail_err):
            fail_code = self.cli['main']()
        self.assertEqual(fail_code, 1)
        self.assertEqual(fail_out.getvalue(), '')
        self.assertIn(chrome_warn, fail_err.getvalue())

    def run_main(self, argv, **patches):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(self.globals, **patches), \
                mock.patch.object(self.globals['sys'], 'argv', ['aiq', *argv]), \
                redirect_stdout(out), redirect_stderr(err):
            code = self.cli['main']()
        return code, out.getvalue(), err.getvalue()

    def test_cli_messages_match_across_languages(self):
        fields = lambda text: sorted(name for _, name, _, _ in Formatter().parse(text) if name)
        korean = aiq_messages.MESSAGES['ko']
        for language, messages in aiq_messages.MESSAGES.items():
            with self.subTest(language=language):
                self.assertEqual(set(messages), set(korean))
                for key in korean:
                    self.assertEqual(fields(messages[key]), fields(korean[key]), key)

    def test_cli_follows_dashboard_language(self):
        window = {'remainingPct': 60, 'resetAt': None}
        for language, heading, age in [('en', 'Model', '(not synced)'), ('ja', 'モデル', '(未同期)'),
                                       (None, '모델', '(미동기화)'), ('xx', '모델', '(미동기화)')]:
            with self.subTest(language=language):
                web = {'ok': True, 'live': True, 'results': {}, 'snapshot': {
                    'language': language,
                    'providers': {'claude': {'fiveHour': window, 'updatedAt': None}}}}
                code, out, _ = self.run_main([], load=lambda cmd: (web, None), load_agy=lambda cmd: ({}, {}))
                self.assertEqual(code, 0)
                self.assertTrue(out.startswith(heading))
                self.assertIn(age, out)

    def test_model_is_left_aligned_and_other_columns_right_aligned(self):
        width = self.cli['display_width']
        now = self.cli['now_ms']()
        providers = {
            'claude': {'fiveHour': {'remainingPct': 5, 'resetAt': now + 60000},
                       'weekly': {'remainingPct': 100, 'resetAt': now + 167 * 3600000},
                       'updatedAt': 1700000000000, 'source': 'claude_code'},
            'gemini': {'fiveHour': {'remainingPct': 100, 'resetAt': None}, 'weekly': None, 'updatedAt': None},
        }
        for language in aiq_messages.MESSAGES:
            for mode in ('remaining', 'used'):
                with self.subTest(language=language, mode=mode):
                    self.cli['set_language'](language)
                    out = io.StringIO()
                    with redirect_stdout(out):
                        self.cli['print_table']({'snapshot': {'providers': providers, 'displayMode': mode}}, None)
                    header, *rows = out.getvalue().splitlines()
                    self.assertTrue(header.startswith(self.cli['tr']('col_model')))
                    edges = [width(header[:header.index(cell) + len(cell)])
                             for cell in self.cli['header_cells'](mode)]
                    for row, entry, label in zip(rows, providers.values(), ('Claude', 'Gemini (web)')):
                        self.assertTrue(row.startswith(label))
                        cells = [*self.cli['format_window']('5h', entry['fiveHour'], mode),
                                 *self.cli['format_window']('1w', entry['weekly'], mode),
                                 f"({self.cli['format_updated_at'](entry['updatedAt'])})"]
                        start = 0
                        for cell, edge in zip(cells, edges[1:]):
                            start = row.index(cell, start) + len(cell)
                            self.assertEqual(width(row[:start]), edge, cell)

    def test_bar_colors_follow_meaning_in_both_modes(self):
        green, red, reset = '\033[32m', '\033[31m', '\033[0m'
        bar = self.cli['format_bar']
        remaining = self.cli['format_window']('5h', {'remainingPct': 71}, 'remaining', True)[0]
        used = self.cli['format_window']('5h', {'remainingPct': 71}, 'used', True)[0]
        self.assertIn(f"{green}{'━' * 5}{reset}{red}{'━' * 2}{reset}  71%", remaining)
        self.assertIn(f"{red}{'━' * 2}{reset}{green}{'━' * 5}{reset}  29%", used)
        self.assertEqual(bar(100, 'remaining', True), f"{green}{'━' * 7}{reset}")
        self.assertEqual(bar(100, 'used', True), f"{red}{'━' * 7}{reset}")
        green_cells = lambda text: sum(part.split(reset)[0].count('━') for part in text.split(green)[1:])
        for pct in range(101):
            self.assertEqual(green_cells(bar(pct, 'remaining', True)), green_cells(bar(100 - pct, 'used', True)), pct)
        self.assertEqual(bar(None, 'used', True), '·' * 7)
        self.assertEqual(bar(71), '━━━━━──')
        self.assertEqual(self.cli['display_width'](remaining), 15)

    def test_colors_are_only_used_in_a_terminal(self):
        terminal = mock.Mock(isatty=lambda: True)
        with mock.patch.object(self.globals['sys'], 'stdout', terminal), \
                mock.patch.dict(self.globals, enable_windows_colors=lambda: True):
            for env, expected in [({'NO_COLOR': '', 'TERM': 'xterm'}, True), ({'NO_COLOR': '1', 'TERM': 'xterm'}, False),
                                  ({'NO_COLOR': '', 'TERM': 'dumb'}, False)]:
                with self.subTest(env=env), mock.patch.dict(os.environ, env):
                    self.assertIs(self.cli['supports_color'](), expected)
        with redirect_stdout(io.StringIO()):
            self.assertFalse(self.cli['supports_color']())

    def test_mode_and_language_options_persist_until_auto(self):
        web = lambda cmd: ({'ok': True, 'live': True, 'results': {}, 'snapshot': {
            'language': 'ko', 'displayMode': 'remaining',
            'providers': {'claude': {'fiveHour': {'remainingPct': 75}, 'updatedAt': None}}}}, None)
        run = lambda *argv: self.run_main(list(argv), load=web, load_agy=lambda cmd: ({}, {}))[1]
        for argv, heading, pct in [
            (['--mode', 'used'], '5시간 사용', '25%'),
            ([], '5시간 사용', '25%'),
            (['--lang', 'jp'], '5時間 使用量', '25%'),
            (['--lang', 'EN', '--mode', 'remaining'], '5h left', '75%'),
            ([], '5h left', '75%'),
            (['--lang', 'auto', '--mode', 'auto'], '5시간 잔여', '75%'),
        ]:
            with self.subTest(argv=argv):
                out = run(*argv)
                self.assertIn(heading, out.splitlines()[0])
                self.assertIn(pct, out)
        self.assertEqual(self.cli['read_config'](), {})
        parsed = json.loads(run('--json', '--mode', 'used'))
        self.assertEqual(parsed['displayMode'], 'used')
        self.assertEqual(parsed['providers']['claude']['fiveHour']['remainingPct'], 75)

    def test_invalid_options_and_broken_config_are_ignored(self):
        config = self.globals['CONFIG_PATH']
        for argv in (['--lang', 'fr'], ['--mode', 'all']):
            with self.subTest(argv=argv), self.assertRaises(SystemExit) as raised:
                self.run_main(argv)
            self.assertEqual(raised.exception.code, 2)
        self.assertFalse(config.exists())
        for text in ('{', '[]', '{"language": ["ko"], "displayMode": "all"}'):
            config.write_text(text)
            self.assertEqual(self.cli['read_config'](), {})

    @unittest.skipIf(os.name == 'nt', 'Requires time.tzset')
    def test_updated_time_is_local_and_24_hour(self):
        updated_at = int(datetime(2026, 12, 8, 14, 5, tzinfo=timezone.utc).timestamp() * 1000)
        self.addCleanup(time.tzset)
        for zone, expected in [('Asia/Seoul', '12-08 23:05'), ('America/New_York', '12-08 09:05'),
                               ('Pacific/Auckland', '12-09 03:05')]:
            with self.subTest(zone=zone), mock.patch.dict(os.environ, TZ=zone):
                time.tzset()
                self.assertEqual(self.cli['format_updated_at'](updated_at), expected)

    def test_standalone_mode_never_asks_for_chrome(self):
        self.marker.unlink()
        window = {'remainingPct': 60, 'resetAt': None}
        claude = {'claude': {'fiveHour': window, 'updatedAt': self.cli['now_ms'](), 'source': 'claude_code'}}
        offline = {'ask_host': mock.Mock(side_effect=FileNotFoundError), 'load_agy': lambda cmd: ({}, {}),
                   'chrome_is_running': mock.Mock()}
        code, out, err = self.run_main([], load_local_clis=lambda: (claude, {}), **offline)
        self.assertEqual((code, err), (0, ''))
        self.assertIn('Claude Code', out)
        code, out, err = self.run_main([], **offline)
        self.assertEqual((code, out), (1, ''))
        self.assertIn('Claude Code, Codex, agy', err)
        self.assertNotIn('크롬', err)
        offline['chrome_is_running'].assert_not_called()

    def test_system_language_is_used_before_extension_settings_exist(self):
        for lang, expected in [('ko_KR.UTF-8', 'ko'), ('ja_JP.UTF-8', 'ja'), ('en_US.UTF-8', 'en'),
                               ('fr_FR.UTF-8', 'en'), ('C.UTF-8', 'ko'), ('', 'ko')]:
            with self.subTest(lang=lang):
                self.assertEqual(aiq_messages.detect_language(lang), expected)

    def test_offline_message_uses_last_saved_language(self):
        self.globals['SNAPSHOT_PATH'].write_text(json.dumps({'snapshot': {'language': 'en', 'providers': {}}}))
        code, out, err = self.run_main([], ask_host=mock.Mock(side_effect=FileNotFoundError),
                                       chrome_is_running=lambda: False, load_agy=lambda cmd: ({}, {}))
        self.assertEqual((code, out, err.strip()), (1, '', '⚠ Cannot fetch usage because Chrome is not open'))

    def test_claude_code_usage_text_is_parsed(self):
        text = ('You are currently using your subscription to power your Claude Code usage\n\n'
                'Current session: 6% used · resets Dec 8 at 9:30pm (UTC)\n'
                'Current week (all models): 18% used · resets Dec 11 at 2pm (UTC)\n'
                'Current week (Opus): 70% used · resets Dec 11 at 2pm (UTC)\n\n'
                'Last 24h · 15 requests · 3 sessions\n  45%  Start fresh\n')
        quota = self.cli['parse_claude_usage'](text)
        self.assertEqual(quota['fiveHour']['remainingPct'], 94)
        self.assertEqual(quota['weekly']['remainingPct'], 82)
        self.assertIsNotNone(quota['weekly']['resetAt'])
        self.assertEqual(self.cli['parse_claude_usage']('Current session: 0% used')['fiveHour'],
                         {'remainingPct': 100, 'resetAt': None})
        self.assertEqual(self.cli['parse_claude_usage']('Please log in'), {'fiveHour': None, 'weekly': None})

    def test_claude_code_reset_time_handles_zone_year_and_missing_date(self):
        now = datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc)
        for text, expected in [
            ('Dec 30 at 9:30pm (UTC)', datetime(2026, 12, 30, 21, 30, tzinfo=timezone.utc)),
            ('Jan 2 at 12am (UTC)', datetime(2027, 1, 2, 0, 0, tzinfo=timezone.utc)),
            ('3pm (UTC)', datetime(2026, 12, 30, 15, 0, tzinfo=timezone.utc)),
            ('11am (UTC)', datetime(2026, 12, 31, 11, 0, tzinfo=timezone.utc)),
        ]:
            with self.subTest(text=text):
                self.assertEqual(self.cli['parse_claude_reset'](text, now), int(expected.timestamp() * 1000))
        for text in ('', 'soon', 'Feb 31 at 2pm (UTC)'):
            with self.subTest(text=text):
                self.assertIsNone(self.cli['parse_claude_reset'](text, now))

    def test_codex_limits_map_by_window_length(self):
        parse = self.cli['parse_codex_limits']
        five = {'usedPercent': 100, 'windowDurationMins': 300, 'resetsAt': 1796731901}
        week = {'usedPercent': 47, 'windowDurationMins': 10080, 'resetsAt': 1797035513}
        self.assertEqual(parse({'rateLimits': {'primary': five, 'secondary': week}}), {
            'fiveHour': {'remainingPct': 0, 'resetAt': 1796731901000},
            'weekly': {'remainingPct': 53, 'resetAt': 1797035513000},
        })
        self.assertIsNone(parse({'rateLimits': {'primary': week, 'secondary': None}})['fiveHour'])
        month = {'usedPercent': 10, 'windowDurationMins': 43200}
        self.assertEqual(parse({'rateLimits': {'primary': month}}), {'fiveHour': None, 'weekly': None})
        with self.assertRaises(ValueError):
            parse({})

    @unittest.skipIf(os.name == 'nt', 'Uses an executable script')
    def test_codex_app_server_exchange_and_login_error(self):
        script = '''#!{python}
import json, sys
for line in sys.stdin:
    m = json.loads(line)
    if m.get('id') == 1:
        print(json.dumps({{'method': 'status/changed'}}), flush=True)
        print(json.dumps({{'id': 1, 'result': {{}}}}), flush=True)
    elif m.get('id') == 2:
        assert m['method'] == 'account/rateLimits/read'
        print(json.dumps({{'id': 2, {reply}}}), flush=True)
'''
        with tempfile.TemporaryDirectory() as tmp:
            fake = Path(tmp) / 'codex'
            for reply, ok in [("'result': {'rateLimits': {'primary': {'usedPercent': 20}}}", True),
                              ("'error': {'message': 'login required'}", False)]:
                fake.write_text(script.format(python=sys.executable, reply=reply))
                fake.chmod(0o755)
                with self.subTest(ok=ok), mock.patch.dict(os.environ, AIQ_CODEX_BIN=str(fake)):
                    entry, result = self.cli['load_local_cli']('chatgpt')
                    self.assertEqual(result['ok'], ok)
                    if ok:
                        self.assertEqual(entry['fiveHour']['remainingPct'], 80)
                    else:
                        self.assertIsNone(entry)
                        self.assertEqual(result['error'], 'codex_rpc_error')

    def test_local_clis_replace_web_only_when_disconnected(self):
        warn = '크롬 브라우저가 열려있지 않아서 받아오지 못합니다'
        window = {'remainingPct': 60, 'resetAt': None}
        entries = {key: {'fiveHour': window, 'weekly': window, 'updatedAt': self.cli['now_ms'](), 'source': source}
                   for key, source in (('claude', 'claude_code'), ('chatgpt', 'codex_cli'))}
        offline = {'load': lambda cmd: (None, warn), 'load_agy': lambda cmd: ({}, {}),
                   'read_saved_display_mode': lambda: 'remaining'}

        code, out, err = self.run_main([], load_local_clis=lambda: (dict(entries), {}), **offline)
        self.assertEqual((code, err), (0, ''))
        self.assertRegex(out, r'\(\d\d-\d\d \d\d:\d\d\)  Claude Code')
        self.assertRegex(out, r'\(\d\d-\d\d \d\d:\d\d\)  Codex')

        only_claude = {'claude': entries['claude']}
        code, out, err = self.run_main([], load_local_clis=lambda: (only_claude, {}), **offline)
        self.assertEqual((code, err.strip()), (0, f'⚠ {warn}'))
        self.assertNotIn('ChatGPT', out)

        code, out, err = self.run_main([], **offline)
        self.assertEqual((code, out, err.strip()), (1, '', f'⚠ {warn}'))

        unused = mock.Mock()
        self.run_main(['--cached'], load_local_clis=unused, **offline)
        web = {'ok': True, 'live': True, 'snapshot': {'providers': {}}, 'results': {}}
        self.run_main([], load_local_clis=unused, **{**offline, 'load': lambda cmd: (web, None)})
        unused.assert_not_called()

    def test_closed_chrome_reports_error_without_cached_fallback(self):
        with mock.patch.dict(self.globals, ask_host=mock.Mock(side_effect=FileNotFoundError),
                             chrome_is_running=lambda: False,
                             read_saved_snapshot=mock.Mock()) as patched:
            response, warning = self.cli['load']('refresh')
            self.assertIsNone(response)
            self.assertEqual(warning, '크롬 브라우저가 열려있지 않아서 받아오지 못합니다')
            patched['read_saved_snapshot'].assert_not_called()

    def test_open_chrome_connection_failure_is_not_reported_as_closed(self):
        with mock.patch.dict(self.globals, ask_host=mock.Mock(side_effect=FileNotFoundError),
                             chrome_is_running=lambda: True):
            response, warning = self.cli['load']('refresh')
            self.assertIsNone(response)
            self.assertIn('확장', warning)
            self.assertNotIn('열려있지 않아서', warning)

    def test_explicit_cache_mode_can_read_saved_snapshot(self):
        saved = {'ok': True, 'live': False, 'snapshot': {}}
        with mock.patch.dict(self.globals, ask_host=mock.Mock(side_effect=FileNotFoundError),
                             chrome_is_running=lambda: False, read_saved_snapshot=lambda: saved):
            response, warning = self.cli['load']('get')
            self.assertEqual(response, saved)
            self.assertIsNotNone(warning)

    def test_running_chrome_probe_handles_unknown_and_closed_states(self):
        for code, expected in [(0, True), (1, False), (2, None)]:
            with self.subTest(code=code), mock.patch.object(self.globals['os'], 'name', 'posix'), \
                    mock.patch.object(self.globals['subprocess'], 'run', return_value=mock.Mock(returncode=code)):
                self.assertIs(self.cli['chrome_is_running'](), expected)


if __name__ == '__main__':
    unittest.main()
