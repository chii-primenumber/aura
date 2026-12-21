import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/Workspace.tsx', import.meta.url), 'utf8');
const js = ts.transpileModule(source, {
  fileName: 'Workspace.tsx',
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function harness() {
  const timers = new Map(), calls = [], frames = [], actions = [];
  const exports = {};
  const modules = {
    '@tauri-apps/api/core': { isTauri: () => true, invoke: async (cmd, args) => calls.push([cmd, args.force]) },
    '@tauri-apps/api/event': { emit: async (_, frame) => frames.push(frame) },
    './utils/displays': { blank: () => ({}) },
  };
  runInNewContext(js, {
    exports, require: name => modules[name] ?? {},
    window: { setTimeout(fn, ms) { timers.set(ms, fn); return ms; } },
    clearTimeout: id => timers.delete(id),
  });
  const ws = new exports.Workspace();
  ws.actions.set('screen', a => actions.push(a.type));
  const publish = id => {
    ws.publish('screen', { settings: { expandMode: 'bubble' }, expandedFolderId: id }, !!id);
    return frames.at(-1).requestId;
  };
  return { ws, publish, timers, calls, frames, actions };
}

test('only a matching visible frame completes a handoff, even when reopening the same folder', () => {
  const { ws, publish, timers, actions } = harness();
  const old = publish('A');
  publish(null);
  const requestId = publish('A');
  ws.receive({ type: 'overlay-painted', requestId: old });
  assert.deepEqual(actions, []);
  assert.ok(timers.size);
  ws.receive({ type: 'overlay-painted', requestId });
  assert.deepEqual(actions, ['overlay-painted']);
  assert.equal(timers.size, 0);
});

test('missing overlay retries the latest frame and fails without hiding the desktop card', () => {
  const { publish, timers, frames, actions, calls } = harness();
  const requestId = publish('A');
  const timeout = timers.get(4000);
  assert.equal(publish('A'), requestId);
  assert.equal(timers.get(4000), timeout);
  timers.get(450)();
  assert.equal(frames.at(-1).requestId, requestId);
  timers.get(1200)();
  assert.deepEqual(actions, []);
  timeout();
  assert.deepEqual(actions, ['overlay-failed']);
  assert.deepEqual(calls, [['recover_overlay', false], ['recover_overlay', true]]);
  assert.equal(timers.size, 0);
});

test('closed overlay receives one exit frame and reopens with fresh state', () => {
  const { ws, publish, frames } = harness();
  publish('A');
  publish(null);
  publish(null);
  ws.syncOverlay();
  assert.deepEqual(frames.map(f => f.expandedFolderId), ['A', null]);
  assert.equal(ws.snapshots.size, 0);
  publish('B');
  assert.equal(frames.at(-1).expandedFolderId, 'B');
});

test('one idle deadline survives movement and drag, then wakes once and cleans up', () => {
  const events = new Map(), pending = new Map(), calls = [], exports = {};
  let now = 0;
  const modules = {
    '@tauri-apps/api/core': {
      isTauri: () => true,
      invoke: async (name, args) => calls.push([name, args.idle]),
    },
    './utils/displays': { blank: () => ({}) },
  };
  runInNewContext(js, {
    exports, require: name => modules[name] ?? {},
    performance: { now: () => now },
    window: {
      addEventListener: (k, fn) => events.set(k, fn),
      removeEventListener: k => events.delete(k),
      setTimeout(fn, delay) { pending.set(now + delay, fn); return now + delay; },
    },
    clearTimeout: id => pending.delete(id),
  });
  const fire = time => {
    now = time;
    const fn = pending.get(time);
    pending.delete(time);
    fn();
  };
  const ws = new exports.Workspace();
  const stop = exports.watchDesktopActivity(ws);
  now = 10000;
  events.get('pointermove')();
  fire(15000);
  ws.drags.add('screen');
  fire(25000);
  assert.deepEqual(calls, []);
  ws.drags.clear();
  fire(40000);
  assert.equal(pending.size, 0);
  events.get('pointerover')();
  events.get('pointerdown')();
  assert.deepEqual(calls, [['set_desktop_idle', true], ['set_desktop_idle', false]]);
  assert.equal(pending.size, 1);
  stop();
  assert.equal(pending.size + events.size, 0);
});

test('covered display coalesces notifications while another screen keeps updating', () => {
  const exports = {}, raf = new Map();
  let id = 0;
  const src = readFileSync(new URL('../src/utils/displayPower.ts', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, cancelAnimationFrame: n => raf.delete(n),
    requestAnimationFrame: cb => { raf.set(++id, cb); return id; } });
  const a = new exports.DisplayPower(), b = new exports.DisplayPower();
  const attrs = new Set(), listeners = new Set();
  const el = { toggleAttribute: (k,on) => on ? attrs.add(k) : attrs.delete(k), removeAttribute: k => attrs.delete(k) };
  const subscribe = cb => { listeners.add(cb); return () => listeners.delete(cb); };
  const seenA = [], seenB = [];
  let value = 0;
  const stop = a.subscribe(subscribe, () => seenA.push(value));
  b.subscribe(subscribe, () => seenB.push(value));
  a.apply(el, true);
  for (const n of [1,2,3]) { value = n; listeners.forEach(cb => cb()); }
  assert.deepEqual(seenA, []);
  assert.deepEqual(seenB, [1,2,3]);
  assert.equal(listeners.size, 2);
  a.apply(el, false);
  assert.deepEqual(seenA, [3]);
  assert.equal(attrs.has('data-covered'), false);
  raf.get(1)(); raf.get(2)();
  assert.equal(attrs.size, 0);
  a.apply(el, true);
  listeners.forEach(cb => cb());
  stop();
  a.apply(el, false);
  assert.deepEqual(seenA, [3]);
});
