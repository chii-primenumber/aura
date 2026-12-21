import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/finder.ts', import.meta.url), 'utf8');
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const { flagDuplicates, category, matchesGroup, indexHit } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('smart file groups use size and time boundaries without opening files', () => {
  const file = { path: 'D:/notes.PDF', name: 'notes.PDF', size: 104857600, modified: 1 };
  assert.equal(category(file), '文档');
  assert.equal(matchesGroup(file, '大文件', 0), true);
  assert.equal(matchesGroup(file, '近 7 天', 604800001), true);
  assert.equal(matchesGroup(file, '近 7 天', 604800002), false);
  assert.equal(matchesGroup({ ...file, folder: true }, '大文件', 0), false);
  assert.equal(matchesGroup({ ...file, collected: true }, '未收纳', 0), false);
});
test('possible duplicates require distinct paths, nonzero matching size and matching filename', () => {
  const row = (name, size) => ({ name, path: 'D:/' + name, size });
  const rows = [
    row('a.pdf', 22),
    row('A (1).pdf', 22),
    row('a (2).pdf', 20),
    row('a.txt', 22),
    row('b.pdf', 0),
    row('b (1).pdf', 0),
  ];
  flagDuplicates(rows);
  assert.deepEqual(
    rows.map((h) => !!h.duplicate),
    [true, true, false, false, false, false],
  );
});
test('search ranks titles before phonetic and path matches and combines keywords', () => {
  const h = indexHit({ name: '文件', source: '工作', path: 'C:/File/report.pdf' });
  const phonetic = () => 'wenjian wj';
  assert.ok(h.score(['文件']) > h.score(['wj'], phonetic));
  assert.ok(h.score(['wj'], phonetic) > h.score(['file']));
  assert.ok(h.score(['wenjian', '工作'], phonetic) > 0);
  assert.equal(h.score(['wj', 'other'], phonetic), -1);
});
