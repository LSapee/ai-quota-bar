import json
import io
from datetime import datetime, timezone
from contextlib import redirect_stderr, redirect_stdout
import runpy
from unittest import mock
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


class CliTests(unittest.TestCase):
    def setUp(self):
        self.cli = runpy.run_path(str(ROOT / 'native-host/aiq'))
        self.globals = self.cli['load'].__globals__
        env = mock.patch.dict(os.environ, AIQ_CLAUDE_BIN='', AIQ_CODEX_BIN='')
        env.start()
        self.addCleanup(env.stop)

    def test_cli_matches_dashboard_display_mode(self):
        window = {'remainingPct': 75}
        for mode, expected, heading in [('used', '25%', '사용량'), ('remaining', '75%', '남은 양')]:
            with self.subTest(mode=mode):
                output = io.StringIO()
                response = {'snapshot': {'displayMode': mode, 'providers': {'gemini': {'fiveHour': window}}}}
                with redirect_stdout(output):
                    self.cli['print_table'](response, None)
                self.assertIn(expected, output.getvalue())
                self.assertIn('Gemini (web)', output.getvalue())
                self.assertTrue(output.getvalue().startswith(heading))
        self.assertIn('75%', self.cli['format_window']('5h', window))
        self.assertIn('--%', self.cli['format_window']('1w', None, 'used'))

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
        lines = output.getvalue().strip().splitlines()
        self.assertTrue(lines[1].startswith('Gemini (web) '))
        self.assertTrue(lines[2].startswith('Claude       '))
        self.assertTrue(lines[3].startswith('Gemini (agy) '))
        self.assertIn(' 48%', lines[3])
        self.assertIn(' 86%', lines[3])
        self.assertTrue(lines[4].startswith('Claude (agy) '))
        self.assertIn('100% 초기화 미정', lines[4])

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
                lines = output.getvalue().strip().splitlines()
                self.assertTrue(lines[3].startswith('Gemini (agy) ' + text))
                self.assertTrue(lines[4].startswith('Claude (agy) ' + text))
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
        self.assertIn('(방금, Claude Code)', out)
        self.assertIn('(방금, Codex)', out)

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
