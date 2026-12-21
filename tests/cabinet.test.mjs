import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/cabinet.ts', import.meta.url), 'utf8');
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const {
  buildMappedCabinetPatch,
  getCabinetConfig,
  getItemTypeBadge,
  getMappedFolderName,
  getParentFolderLabel,
  sortCabinetItems, shortcutKeys, pathKey,
} = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('getCabinetConfig safely falls back to defaults for partial configs', () => {
  const cfg = getCabinetConfig({ id: 'c1', kind: 'file-cabinet', x: 0, y: 0, cols: 3, rows: 3 });
  assert.deepEqual(cfg, { title: '文件柜', layout: 'list', items: [] });
});

test('getItemTypeBadge identifies folders, extensions, links, and apps cleanly', () => {
  assert.equal(getItemTypeBadge({ kind: 'folder', name: '项目资料', targetPath: 'D:\\项目资料' }), '文件夹');
  assert.equal(getItemTypeBadge({ kind: 'file', name: '设计规范.pdf', targetPath: 'D:\\Docs\\设计规范.pdf' }), 'PDF');
  assert.equal(getItemTypeBadge({ kind: 'file', name: 'README.md', targetPath: 'D:\\Repo\\README.md' }), 'MD');
  assert.equal(getItemTypeBadge({ kind: 'url', name: '文档', targetPath: 'C:\\a.url' }), '链接');
  assert.equal(getItemTypeBadge({ kind: 'app', name: 'VS Code', targetPath: 'C:\\code.lnk' }), '应用');
});

test('getParentFolderLabel maps common directories cleanly', () => {
  assert.equal(getParentFolderLabel('C:\\Users\\Demo\\Desktop\\需求.docx'), '桌面');
  assert.equal(getParentFolderLabel('D:\\Work\\毕业设计\\开题报告.pdf'), '毕业设计');
});

test('sortCabinetItems supports natural name sort and kind-grouped sort', () => {
  const items = [
    { id: '1', name: '第10章.docx', targetPath: 'D:\\第10章.docx', iconUrl: '', kind: 'file' },
    { id: '2', name: '第2章.docx', targetPath: 'D:\\第2章.docx', iconUrl: '', kind: 'file' },
    { id: '3', name: '参考资料', targetPath: 'D:\\参考资料', iconUrl: '', kind: 'folder' },
    { id: '4', name: '预算表.xlsx', targetPath: 'D:\\预算表.xlsx', iconUrl: '', kind: 'file' },
  ];
  const byName = sortCabinetItems(items, 'name').map((i) => i.id);
  assert.deepEqual(byName, ['3', '2', '1', '4']);
  const byKind = sortCabinetItems(items, 'kind').map((i) => i.id);
  assert.equal(byKind[0], '3'); // folder first
  assert.equal(byKind[1], '2'); // DOCX before XLSX, natural 2 before 10
  assert.equal(byKind[2], '1');
  assert.equal(byKind[3], '4');
});

test('mapping preserves manual references and can be cleared', () => {
  const items = [{ id: 'existing', name: '文档' }];
  const config = { items, mappedPath: 'D:\\项目', layout: 'compact' };
  const mapped = getCabinetConfig({ config });
  assert.equal(mapped.mappedPath, config.mappedPath);
  const restored = getCabinetConfig({ config: { ...mapped, mappedPath: '' } });
  assert.equal(restored.mappedPath, undefined);
  assert.deepEqual(restored.items, items);
  assert.equal(restored.layout, 'compact');
});

test('getMappedFolderName extracts leaf names across Windows path formats', () => {
  assert.equal(getMappedFolderName('E:\\I NEED WORK\\Olist'), 'Olist');
  assert.equal(getMappedFolderName('E:\\I NEED WORK\\Olist\\'), 'Olist');
  assert.equal(getMappedFolderName('E:\\'), 'E:');
  assert.equal(getMappedFolderName('\\\\server\\share\\docs\\'), 'docs');
  assert.equal(getMappedFolderName('\\\\?\\E:\\Work'), 'Work');
  assert.equal(getMappedFolderName('   '), '');
});

test('buildMappedCabinetPatch auto-names valid mapped paths and omits empty title', () => {
  assert.deepEqual(buildMappedCabinetPatch('E:\\I NEED WORK\\Olist'), {
    mappedPath: 'E:\\I NEED WORK\\Olist',
    title: 'Olist',
  });
  assert.deepEqual(buildMappedCabinetPatch('   '), { mappedPath: '   ' });
});

test('cabinet keeps manual order and places unavailable metadata last in both directions', () => {
  const items = [{name:'A',size:7,modified:2},{name:'B',size:3,modified:4},{name:'C'}];
  assert.deepEqual(sortCabinetItems(items,'size').map(i=>i.name),['B','A','C']);
  assert.deepEqual(sortCabinetItems(items,'modified',true).map(i=>i.name),['B','A','C']);
  assert.deepEqual(sortCabinetItems(items,'name',true).map(i=>i.name),['C','B','A']);
  assert.equal(sortCabinetItems(items,'manual'),items);
  assert.equal(getCabinetConfig({config:{sort:'size',descending:true}}).descending,true);
});

test('desktop filtering uses full shortcut paths across monitors and never hides regular files', () => {
  const keys = shortcutKeys({
    a:{folders:[{items:[{targetPath:'C:/desk/A.LNK'}, {targetPath:'C:/desk/t.txt'}]}],icons:[],widgets:[]},
    b:{folders:[],icons:[{item:{targetPath:'D:/desk/B.url'}}],widgets:[{kind:'file-cabinet',config:{items:[{targetPath:'D:/desk/C.lnk'}]}}]},
  });
  assert.equal(keys.size,3);
  assert.ok(keys.has(pathKey('c:\\desk\\a.lnk')));
  assert.ok(!keys.has(pathKey('d:\\desk\\a.lnk')));
  assert.ok(!keys.has(pathKey('C:/desk/t.txt')));
});
