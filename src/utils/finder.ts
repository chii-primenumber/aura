import type { DesktopCommand } from '../types';

export type Hit = {
  name: string;
  source: string;
  path?: string;
  body?: string;
  folder?: boolean;
  app?: boolean;
  modified?: number;
  size?: number;
  collected?: boolean;
  duplicate?: boolean;
  action?: Exclude<DesktopCommand, { action: 'collect' }>['action'];
};
export function category(h: Hit) {
  if (h.action) return '操作';
  if (!h.path) return h.source;
  if (h.folder) return '文件夹';
  if (h.app) return '应用';
  const ext = h.path.split('.').pop()?.toLowerCase() ?? '';
  if (/^(lnk|exe|url|cmd|bat|appref-ms)$/.test(ext)) return '应用';
  if (/^(docx?|pdf|xlsx?|pptx?|csv|md|txt|rtf|odt|epub|wps|et|dps)$/.test(ext)) return '文档';
  if (/^(png|jpe?g|bmp|gif|tiff?|webp|svg|heic|avif)$/.test(ext)) return '图片';
  if (/^(mkv|mp4|mov|avi|mp3|wav|flac|m4a|webm|ogg|aac|wmv)$/.test(ext)) return '影音';
  if (/^(zip|rar|7z|tar|gz|bz2|xz|iso)$/.test(ext)) return '压缩包';
  if (/^(msi|msix|appx|apk)$/.test(ext)) return '安装包';
  return '其他';
}
// Candidates only. Identical stem and size do not establish identical content.
export function flagDuplicates(rows: Hit[]) {
  const groups = new Map<string, Hit>();
  for (const h of rows) {
    if (!h.path || h.folder || !h.size) continue;
    const key = h.size + '|' + h.name.toLowerCase().replace(/\s*[(（]\d+[)）](?=\.[^.]+$)/, '');
    const prior = groups.get(key);
    if (prior && prior.path !== h.path) prior.duplicate = h.duplicate = true;
    else groups.set(key, h);
  }
}
export function matchesGroup(h: Hit, group: string, now: number) {
  if (group === '全部') return true;
  if (group === '未收纳') return !h.collected;
  if (group === '疑似重复') return !!h.duplicate;
  if (group === '近 7 天') return !!h.modified && h.modified >= now - 7 * 86400000;
  if (group === '大文件') return !h.folder && (h.size ?? 0) >= 100 * 1024 * 1024;
  if (group === '文件') return !!h.path && !h.folder && category(h) !== '应用';
  return category(h) === group;
}
export type Transliterator = (name: string) => string;
export function indexHit(hit: Hit) {
  const name = hit.name.toLowerCase();
  const other = [hit.source, hit.body, hit.path, category(hit)].join(' ').toLowerCase();

  return {
    hit,
    score(words: string[], romanize?: Transliterator) {
      let value = 0;
      for (const w of words) {
        if (name === w) value += 10;
        else if (name.startsWith(w)) value += 8;
        else if (name.includes(w)) value += 6;
        else if (romanize && /^[a-z]+$/.test(w) && /\p{Script=Han}/u.test(name) && romanize(name).includes(w))
          value += 4;
        else if (other.includes(w)) value += 1;
        else return -1;
      }
      return value;
    },
  };
}
