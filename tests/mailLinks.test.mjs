import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMailPlainText, reflowMailPlainText } from '../src/widgets/mailLinks.ts';

test('parseMailPlainText handles plain text without links', () => {
  assert.deepEqual(parseMailPlainText('你好，这是一封普通邮件。'), [
    { kind: 'text', text: '你好，这是一封普通邮件。' },
  ]);
});

test('parseMailPlainText unwraps multiline angle-bracketed Google alert URLs', () => {
  const raw =
    '查看活动\n<https://accounts.google.com/AccountChooser?\nEmail=user@gmail.com&continue=https://myaccount.google.com/alert/nt/123?\nrfn%3D325>\n完成。';
  const parts = parseMailPlainText(raw);
  const links = parts.filter((p) => p.kind === 'link');
  assert.equal(links.length, 1);
  assert.equal(
    links[0].href,
    'https://accounts.google.com/AccountChooser?Email=user@gmail.com&continue=https://myaccount.google.com/alert/nt/123?rfn%3D325',
  );
  assert.equal(links[0].text, links[0].href);
});

test('parseMailPlainText detects bare URLs and trims trailing punctuation', () => {
  const parts = parseMailPlainText('访问 https://myaccount.google.com/notifications. 或 (https://example.com/a_(b))!');
  assert.deepEqual(
    parts.filter((p) => p.kind === 'link').map((p) => p.href),
    ['https://myaccount.google.com/notifications', 'https://example.com/a_(b)'],
  );
});

test('reflowMailPlainText unwraps hard-wrapped Chinese alert sentences while preserving structure', () => {
  const raw = [
    '这是发送给 user@gmail.com 的安全提醒的副本。',
    '12345@qq.com 是该账',
    '号的辅助邮箱。',
    '[image: Google]',
    '在 Windows 设备上有新的登录活动',
    '',
    '',
    'user@gmail.com',
    '我们发现您的 Google 账号在一部 Windows',
    '设备上有新的登录活动。如果这是您本人的操作，那么您无需采取任何',
    '行动。如果这不',
    '是您本人的操作，我们会帮助您保护您的账号。',
    '查看活动',
    'https://accounts.google.com/AccountChooser?a=1',
  ].join('\n');

  const out = reflowMailPlainText(raw);
  assert.ok(out.includes('12345@qq.com 是该账号的辅助邮箱。'));
  assert.ok(out.includes('我们发现您的 Google 账号在一部 Windows 设备上有新的登录活动。如果这是您本人的操作，那么您无需采取任何行动。如果这不是您本人的操作，我们会帮助您保护您的账号。'));
  assert.ok(out.includes('[image: Google]\n在 Windows 设备上有新的登录活动'));
  assert.ok(out.includes('\n\nuser@gmail.com\n'));
  assert.ok(out.includes('查看活动\nhttps://accounts.google.com/AccountChooser?a=1'));
});
