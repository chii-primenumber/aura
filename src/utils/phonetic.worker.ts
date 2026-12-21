import { pinyin } from 'pinyin-pro';

// The worker is created on the first Latin query and released with the dialog.
self.onmessage = (event: MessageEvent<string[]>) => {
  const result = event.data.map((name) => {
    const parts = pinyin(name.slice(0, 120), { toneType: 'none', type: 'array' });
    return [name, parts.join('') + ' ' + parts.map((p) => p[0]).join('')];
  });
  self.postMessage(result);
};
