import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createModuleLoader } from './helpers/modules.mjs';

const notificationState = 1;

function notificationEffect(open) {
  const effects = [];
  const refs = [];
  const changes = [];
  let stateIndex = 0;
  const entry = new URL('../src/app/App.tsx', import.meta.url);
  const load = createModuleLoader((specifier, path) => {
    if (path.href !== entry.href) return;
    if (specifier === 'react')
      return {
        ...React,
        useState(initial) {
          const index = stateIndex++;
          return [
            index === notificationState ? open : initial,
            (value) => changes.push({ index, value }),
          ];
        },
        useEffect: (effect, deps) => effects.push({ effect, deps }),
        useRef(initial) {
          const ref = { current: initial };
          refs.push(ref);
          return ref;
        },
      };
    if (specifier === 'react-router-dom')
      return {
        useLocation: () => ({ pathname: '/leads' }),
        useNavigate: () => () => {},
      };
    if (specifier === './WorkspaceProvider') return { useWorkspace: () => ({ notify() {} }) };
    if (specifier.startsWith('../pages/')) return {};
  });
  load(entry).App();
  return { effect: effects[1].effect, refs, changes };
}

test('测试加载器读取当前环境与模块 URL，缓存不混用环境或改写字符串', () => {
  const folder = mkdtempSync(join(tmpdir(), 'ui-import-meta-'));
  const entry = pathToFileURL(join(folder, 'entry.ts'));
  writeFileSync(
    entry,
    'export const dev = import.meta.env.DEV; export const url = import.meta.url; export const literal = "import.meta.env.DEV";',
  );
  try {
    for (const DEV of [false, true, false]) {
      const value = createModuleLoader(undefined, { env: { DEV } })(entry);
      assert.equal(value.dev, DEV);
      assert.equal(value.url, entry.href);
      assert.equal(value.literal, 'import.meta.env.DEV');
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('通知仅在点击外部或按 Escape 时收起，关闭和卸载后清理监听', () => {
  const listeners = new Map();
  const originalDocument = globalThis.document;
  const originalNode = globalThis.Node;
  class TestNode {
    contains(target) {
      return target === this || target.parent === this;
    }
  }
  globalThis.Node = TestNode;
  globalThis.document = {
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name, handler) => {
      assert.equal(listeners.get(name), handler);
      listeners.delete(name);
    },
  };
  try {
    const { effect, refs, changes } = notificationEffect(true);
    let focused = false;
    let panelFocused = false;
    refs[1].current = Object.assign(new TestNode(), {
      focus: () => {
        focused = true;
      },
    });
    refs[2].current = Object.assign(new TestNode(), {
      focus: () => {
        panelFocused = true;
      },
    });
    const cleanup = effect();
    assert.equal(panelFocused, true);
    const pointer = listeners.get('pointerdown');
    pointer({ target: refs[1].current });
    pointer({ target: Object.assign(new TestNode(), { parent: refs[2].current }) });
    assert.deepEqual(changes, [], '铃铛和通知内容不触发外部关闭');
    pointer({ target: new TestNode() });
    assert.deepEqual(changes, [{ index: notificationState, value: false }]);
    listeners.get('keydown')({ key: 'Enter' });
    assert.equal(changes.length, 1);
    listeners.get('keydown')({ key: 'Escape' });
    assert.deepEqual(changes[1], { index: notificationState, value: false });
    assert.equal(focused, true);
    cleanup();
    assert.equal(listeners.size, 0);
    assert.equal(notificationEffect(false).effect(), undefined);
    assert.equal(listeners.size, 0);
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
    if (originalNode === undefined) delete globalThis.Node;
    else globalThis.Node = originalNode;
  }
});
