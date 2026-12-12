import hashlib
import json
from pathlib import Path
import re
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    'manifest.json', 'background.js',
    'popup.html', 'popup.css', 'popup.js', 'content.css',
    'shared/i18n.js', 'shared/format.js', 'shared/ui.js',
    'shared/provider-api.js', 'shared/provider-runtime.js',
    'shared/gemini-api.js', 'shared/claude-api.js', 'shared/chatgpt-api.js',
    'providers/gemini.js', 'providers/claude.js', 'providers/chatgpt.js',
    'icons/icon16.png', 'icons/icon48.png', 'icons/icon128.png',
    '_locales/ko/messages.json', '_locales/en/messages.json', '_locales/ja/messages.json',
)
MESSAGE_PATTERN = re.compile(r'__MSG_(\w+)__')


def validate_release():
    manifest = json.loads((ROOT / 'manifest.json').read_text())
    if manifest['manifest_version'] != 3:
        raise ValueError('Manifest V3 required')
    if not re.fullmatch(r'\d+(?:\.\d+){0,3}', manifest['version']):
        raise ValueError('Invalid version')
    references = [manifest['background']['service_worker'], manifest['action']['default_popup']]
    references.extend(manifest['icons'].values())
    references.extend(manifest['action']['default_icon'].values())
    for entry in manifest['content_scripts']:
        references.extend(entry.get('js', []) + entry.get('css', []))
    worker = (ROOT / manifest['background']['service_worker']).read_text()
    imports = re.search(r'importScripts\(([^)]*)\)', worker)
    references.extend(re.findall(r"'([^']+)'", imports.group(1)) if imports else ())
    default_locale = manifest.get('default_locale')
    used_messages = set(MESSAGE_PATTERN.findall(json.dumps(manifest)))
    if used_messages and not default_locale:
        raise ValueError('default_locale required for __MSG_ keys')
    locales = [name for name in FILES if name.startswith('_locales/')]
    if default_locale and f'_locales/{default_locale}/messages.json' not in locales:
        raise ValueError(f'Missing default locale: {default_locale}')
    for name in locales:
        messages = json.loads((ROOT / name).read_text())
        missing = used_messages - set(messages)
        if missing:
            raise ValueError(f'{name} is missing messages: {sorted(missing)}')
        if len(messages.get('extDescription', {}).get('message', '')) > 132:
            raise ValueError(f'{name}: description longer than 132 characters')
    for name in FILES:
        path = ROOT / name
        if not path.is_file() or path.is_symlink():
            raise ValueError(f'Missing file or unsupported symlink: {name}')
        if name.endswith('.html'):
            references.extend(re.findall(r'(?:src|href)="([^"#:]+)"', path.read_text()))
        if name.endswith('.js'):
            subprocess.run(['node', '--check', str(path)], check=True)
    for name in references:
        if name not in FILES:
            raise ValueError(f'Referenced file not packaged: {name}')
    return manifest


def package_release():
    manifest = validate_release()
    output = ROOT / 'release'
    output.mkdir(exist_ok=True)
    archive = output / f"ai-quota-bar-{manifest['version']}.zip"
    with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED) as bundle:
        for name in sorted(FILES):
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            bundle.writestr(info, (ROOT / name).read_bytes())
    with zipfile.ZipFile(archive) as bundle:
        if bundle.testzip() is not None or set(bundle.namelist()) != set(FILES):
            raise ValueError('Archive validation failed')
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    (output / f'{archive.name}.sha256').write_text(f'{digest}  {archive.name}\n')
    (output / 'CONTENTS.txt').write_text('\n'.join(sorted(FILES)) + '\n')
    print(f'Created {archive.name}: {len(FILES)} files, {archive.stat().st_size} bytes')
    print(f'SHA-256: {digest}')


if __name__ == '__main__':
    package_release()
