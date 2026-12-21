import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/lunar.ts', import.meta.url), 'utf8');
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const { getLunarInfo, formatDateKey, addDays, isChineseWorkday } = await import(
  'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
);

test('lunar dates and festivals are accurate for 2025–2026', () => {
  // 2025-01-29 is 2025 Spring Festival (正月初一)
  const sf2025 = getLunarInfo(new Date(2025, 0, 29));
  assert.equal(sf2025.lunarMonth, 1);
  assert.equal(sf2025.lunarDay, 1);
  assert.equal(sf2025.lunarFestival, '春节');
  assert.equal(sf2025.zodiac, '蛇');
  assert.equal(sf2025.holiday?.kind, 'rest');

  // 2026-02-17 is 2026 Spring Festival (丙午马年 正月初一)
  const sf2026 = getLunarInfo(new Date(2026, 1, 17));
  assert.equal(sf2026.lunarMonth, 1);
  assert.equal(sf2026.lunarDay, 1);
  assert.equal(sf2026.yearGanZhi, '丙午');
  assert.equal(sf2026.zodiac, '马');
  assert.equal(sf2026.holiday?.kind, 'rest');

  // 2026-02-14 is Saturday makeup workday
  const workSat = getLunarInfo(new Date(2026, 1, 14));
  assert.equal(workSat.holiday?.kind, 'work');
  assert.equal(isChineseWorkday('2026-02-14'), true);
  assert.equal(isChineseWorkday('2026-02-17'), false);
});

test('date helpers format and shift safely', () => {
  assert.equal(formatDateKey(new Date(2026, 11, 20)), '2026-12-20');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
});
