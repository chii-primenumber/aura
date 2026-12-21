"""Verify installer contents without installing or changing the user's desktop."""
import hashlib
import json
from pathlib import Path
import re
import struct
import zlib

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'installer/src-tauri/tauri.conf.json').read_bytes())['version']
installer = root / f'release/Aura-Setup-{version}.exe'
data = installer.read_bytes()
assert data[:2] == b'MZ'
pos = data.index(b'AURAPKG1')
while True:
    length = struct.unpack_from('<I', data, pos+8)[0]
    start = pos+12
    if 0 < length < 8192 and data[start:start+1] == b'{':
        break
    pos = data.index(b'AURAPKG1', pos+1)
manifest = json.loads(data[start:start+length])
assert manifest['version'] == version == '1.0.0'
assert [entry['name'] for entry in manifest['files']] == [
    'Aura.exe', 'AuraFoldersMenu.dll', 'AuraFoldersMenu.msix', 'AuraFoldersMenu.cer']
for entry in manifest['files']:
    i = start+length+entry['offset']
    blob = zlib.decompress(data[i:i+entry['compressedSize']], -15)
    assert len(blob) == entry['rawSize']
    assert blob == (root/entry['name']).read_bytes()
    assert not re.search(rb'GOCSPX-[\w-]{15,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|ghp_[A-Za-z0-9]{25,}',blob)
    print(entry['name'],len(blob),'OK')
for target in ('package.json','src-tauri/tauri.conf.json'):
    assert json.loads((root/target).read_bytes())['version']==version
menu = re.findall(r'--action=([\w-]+)',(root/'shell/menu.cpp').read_text('utf-8'))
classic = re.findall(r', "([\w-]+)"\),',(root/'shell/menu_items.rs').read_text('utf-8'))
assert menu == classic and len(set(menu))==18 and menu[-1]=='open-settings'
for target in ['src/App.tsx','src/components/TrayMenu.tsx','src-tauri/src/main.rs']:
    content=(root/target).read_text('utf-8')
    missing=[name for name in menu if name not in content]
    assert not missing, (target,missing)
print('18 menu entries match')
readme=(root/'README.md').read_text('utf-8')
for image in re.findall(r'!\[.*?\]\((.*?)\)',readme):
    assert (root/image).read_bytes().startswith(b'\x89PNG')
sha=hashlib.sha256(data).hexdigest()
installer.with_suffix('.exe.sha256').write_text(f'{sha}  {installer.name}\n',encoding='ascii')
print(installer.name, len(data), sha)
