/**
 * Pure TypeScript Chinese Lunar Calendar (1900–2100), 24 Solar Terms,
 * Traditional & Gregorian Festivals, and Statutory Holidays (2024–2027).
 * Zero external dependencies.
 */

export interface HolidayBadge {
  name: string;
  kind: 'rest' | 'work';
}

export interface LunarDateInfo {
  lunarYear: number;
  lunarMonth: number;
  lunarDay: number;
  isLeap: boolean;
  yearGanZhi: string;
  zodiac: string;
  monthCn: string;
  dayCn: string;
  solarTerm: string | null;
  lunarFestival: string | null;
  solarFestival: string | null;
  holiday: HolidayBadge | null;
  /** Best compact label for calendar grid cells (priority: holiday name > festival > solar term > lunar day/month). */
  displayLabel: string;
  /** True when displayLabel is a festival, solar term, or holiday (accent styling). */
  isHighlight: boolean;
}

// 1900..=2100 packed bitmask table (standard lunar encoding):
// bit 16 (0x10000): leap month has 30 days (1) or 29 days (0)
// bits 4..=15: months 1..=12 have 30 days (1) or 29 days (0)
// bits 0..=3: leap month number (0 if none)
const LUNAR_INFO: readonly number[] = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2, // 1900-1909
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977, // 1910-1919
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970, // 1920-1929
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950, // 1930-1939
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557, // 1940-1949
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0, // 1950-1959
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0, // 1960-1969
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6, // 1970-1979
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570, // 1980-1989
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0, // 1990-1999
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5, // 2000-2009
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930, // 2010-2019
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530, // 2020-2029
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45, // 2030-2039
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0, // 2040-2049
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0, // 2050-2059
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4, // 2060-2069
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0, // 2070-2079
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160, // 2080-2089
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252, // 2090-2099
  0x0d520, // 2100
];

const GAN = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
const ZODIAC = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪'];
const LUNAR_MONTHS = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'];
const LUNAR_DAYS_PREFIX = ['初', '十', '廿', '三'];
const LUNAR_NUMS = ['日', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

const SOLAR_TERMS = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分',
  '清明', '谷雨', '立夏', '小满', '芒种', '夏至',
  '小暑', '大暑', '立秋', '处暑', '白露', '秋分',
  '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
];

const SOLAR_TERM_INFO = [
  0, 21208, 42467, 63836, 85337, 107014,
  128867, 150921, 173149, 195551, 218072, 240693,
  263343, 285989, 308563, 331033, 353350, 375494,
  397447, 419210, 440795, 462224, 483532, 504758,
];

const SOLAR_FESTIVALS: Record<string, string> = {
  '01-01': '元旦',
  '02-14': '情人节',
  '03-08': '妇女节',
  '03-12': '植树节',
  '05-01': '劳动节',
  '05-04': '青年节',
  '06-01': '儿童节',
  '07-01': '建党节',
  '08-01': '建军节',
  '09-10': '教师节',
  '10-01': '国庆节',
  '12-25': '圣诞节',
};

const LUNAR_FESTIVALS: Record<string, string> = {
  '1-1': '春节',
  '1-15': '元宵',
  '2-2': '龙抬头',
  '5-5': '端午',
  '7-7': '七夕',
  '7-15': '中元',
  '8-15': '中秋',
  '9-9': '重阳',
  '12-8': '腊八',
  '12-23': '小年',
};

// Chinese State Council official statutory holidays & makeup workdays (2024–2027)
const HOLIDAY_TABLE: Record<string, HolidayBadge> = {
  // 2024
  '2024-01-01': { name: '元旦', kind: 'rest' },
  '2024-02-04': { name: '春节调休', kind: 'work' },
  '2024-02-10': { name: '春节', kind: 'rest' },
  '2024-02-11': { name: '春节', kind: 'rest' },
  '2024-02-12': { name: '春节', kind: 'rest' },
  '2024-02-13': { name: '春节', kind: 'rest' },
  '2024-02-14': { name: '春节', kind: 'rest' },
  '2024-02-15': { name: '春节', kind: 'rest' },
  '2024-02-16': { name: '春节', kind: 'rest' },
  '2024-02-17': { name: '春节', kind: 'rest' },
  '2024-02-18': { name: '春节调休', kind: 'work' },
  '2024-04-04': { name: '清明', kind: 'rest' },
  '2024-04-05': { name: '清明', kind: 'rest' },
  '2024-04-06': { name: '清明', kind: 'rest' },
  '2024-04-07': { name: '清明调休', kind: 'work' },
  '2024-04-28': { name: '劳动节调休', kind: 'work' },
  '2024-05-01': { name: '劳动节', kind: 'rest' },
  '2024-05-02': { name: '劳动节', kind: 'rest' },
  '2024-05-03': { name: '劳动节', kind: 'rest' },
  '2024-05-04': { name: '劳动节', kind: 'rest' },
  '2024-05-05': { name: '劳动节', kind: 'rest' },
  '2024-05-11': { name: '劳动节调休', kind: 'work' },
  '2024-06-08': { name: '端午', kind: 'rest' },
  '2024-06-09': { name: '端午', kind: 'rest' },
  '2024-06-10': { name: '端午', kind: 'rest' },
  '2024-09-14': { name: '中秋调休', kind: 'work' },
  '2024-09-15': { name: '中秋', kind: 'rest' },
  '2024-09-16': { name: '中秋', kind: 'rest' },
  '2024-09-17': { name: '中秋', kind: 'rest' },
  '2024-09-29': { name: '国庆调休', kind: 'work' },
  '2024-10-01': { name: '国庆节', kind: 'rest' },
  '2024-10-02': { name: '国庆节', kind: 'rest' },
  '2024-10-03': { name: '国庆节', kind: 'rest' },
  '2024-10-04': { name: '国庆节', kind: 'rest' },
  '2024-10-05': { name: '国庆节', kind: 'rest' },
  '2024-10-06': { name: '国庆节', kind: 'rest' },
  '2024-10-07': { name: '国庆节', kind: 'rest' },
  '2024-10-12': { name: '国庆调休', kind: 'work' },
  // 2025
  '2025-01-01': { name: '元旦', kind: 'rest' },
  '2025-01-26': { name: '春节调休', kind: 'work' },
  '2025-01-28': { name: '除夕', kind: 'rest' },
  '2025-01-29': { name: '春节', kind: 'rest' },
  '2025-01-30': { name: '春节', kind: 'rest' },
  '2025-01-31': { name: '春节', kind: 'rest' },
  '2025-02-01': { name: '春节', kind: 'rest' },
  '2025-02-02': { name: '春节', kind: 'rest' },
  '2025-02-03': { name: '春节', kind: 'rest' },
  '2025-02-04': { name: '春节', kind: 'rest' },
  '2025-02-08': { name: '春节调休', kind: 'work' },
  '2025-04-04': { name: '清明', kind: 'rest' },
  '2025-04-05': { name: '清明', kind: 'rest' },
  '2025-04-06': { name: '清明', kind: 'rest' },
  '2025-04-27': { name: '劳动节调休', kind: 'work' },
  '2025-05-01': { name: '劳动节', kind: 'rest' },
  '2025-05-02': { name: '劳动节', kind: 'rest' },
  '2025-05-03': { name: '劳动节', kind: 'rest' },
  '2025-05-04': { name: '劳动节', kind: 'rest' },
  '2025-05-05': { name: '劳动节', kind: 'rest' },
  '2025-05-31': { name: '端午', kind: 'rest' },
  '2025-06-01': { name: '端午', kind: 'rest' },
  '2025-06-02': { name: '端午', kind: 'rest' },
  '2025-09-28': { name: '国庆调休', kind: 'work' },
  '2025-10-01': { name: '国庆节', kind: 'rest' },
  '2025-10-02': { name: '国庆节', kind: 'rest' },
  '2025-10-03': { name: '国庆节', kind: 'rest' },
  '2025-10-04': { name: '国庆节', kind: 'rest' },
  '2025-10-05': { name: '国庆节', kind: 'rest' },
  '2025-10-06': { name: '中秋', kind: 'rest' },
  '2025-10-07': { name: '国庆节', kind: 'rest' },
  '2025-10-08': { name: '国庆节', kind: 'rest' },
  '2025-10-11': { name: '国庆调休', kind: 'work' },
  // 2026
  '2026-01-01': { name: '元旦', kind: 'rest' },
  '2026-01-02': { name: '元旦', kind: 'rest' },
  '2026-01-03': { name: '元旦', kind: 'rest' },
  '2026-01-04': { name: '元旦调休', kind: 'work' },
  '2026-02-14': { name: '春节调休', kind: 'work' },
  '2026-02-15': { name: '春节', kind: 'rest' },
  '2026-02-16': { name: '除夕', kind: 'rest' },
  '2026-02-17': { name: '春节', kind: 'rest' },
  '2026-02-18': { name: '春节', kind: 'rest' },
  '2026-02-19': { name: '春节', kind: 'rest' },
  '2026-02-20': { name: '春节', kind: 'rest' },
  '2026-02-21': { name: '春节', kind: 'rest' },
  '2026-02-22': { name: '春节', kind: 'rest' },
  '2026-02-23': { name: '春节', kind: 'rest' },
  '2026-02-28': { name: '春节调休', kind: 'work' },
  '2026-04-04': { name: '清明', kind: 'rest' },
  '2026-04-05': { name: '清明', kind: 'rest' },
  '2026-04-06': { name: '清明', kind: 'rest' },
  '2026-05-01': { name: '劳动节', kind: 'rest' },
  '2026-05-02': { name: '劳动节', kind: 'rest' },
  '2026-05-03': { name: '劳动节', kind: 'rest' },
  '2026-05-04': { name: '劳动节', kind: 'rest' },
  '2026-05-05': { name: '劳动节', kind: 'rest' },
  '2026-05-09': { name: '劳动节调休', kind: 'work' },
  '2026-06-19': { name: '端午', kind: 'rest' },
  '2026-06-20': { name: '端午', kind: 'rest' },
  '2026-06-21': { name: '端午', kind: 'rest' },
  '2026-09-20': { name: '国庆调休', kind: 'work' },
  '2026-09-25': { name: '中秋', kind: 'rest' },
  '2026-09-26': { name: '中秋', kind: 'rest' },
  '2026-09-27': { name: '中秋', kind: 'rest' },
  '2026-10-01': { name: '国庆节', kind: 'rest' },
  '2026-10-02': { name: '国庆节', kind: 'rest' },
  '2026-10-03': { name: '国庆节', kind: 'rest' },
  '2026-10-04': { name: '国庆节', kind: 'rest' },
  '2026-10-05': { name: '国庆节', kind: 'rest' },
  '2026-10-06': { name: '国庆节', kind: 'rest' },
  '2026-10-07': { name: '国庆节', kind: 'rest' },
  '2026-10-10': { name: '国庆调休', kind: 'work' },
  // 2027 (statutory baseline dates)
  '2027-01-01': { name: '元旦', kind: 'rest' },
  '2027-01-02': { name: '元旦', kind: 'rest' },
  '2027-01-03': { name: '元旦', kind: 'rest' },
  '2027-02-05': { name: '除夕', kind: 'rest' },
  '2027-02-06': { name: '春节', kind: 'rest' },
  '2027-02-07': { name: '春节', kind: 'rest' },
  '2027-02-08': { name: '春节', kind: 'rest' },
  '2027-02-09': { name: '春节', kind: 'rest' },
  '2027-02-10': { name: '春节', kind: 'rest' },
  '2027-02-11': { name: '春节', kind: 'rest' },
  '2027-04-03': { name: '清明', kind: 'rest' },
  '2027-04-04': { name: '清明', kind: 'rest' },
  '2027-04-05': { name: '清明', kind: 'rest' },
  '2027-05-01': { name: '劳动节', kind: 'rest' },
  '2027-05-02': { name: '劳动节', kind: 'rest' },
  '2027-05-03': { name: '劳动节', kind: 'rest' },
  '2027-05-04': { name: '劳动节', kind: 'rest' },
  '2027-05-05': { name: '劳动节', kind: 'rest' },
  '2027-06-09': { name: '端午', kind: 'rest' },
  '2027-09-15': { name: '中秋', kind: 'rest' },
  '2027-10-01': { name: '国庆节', kind: 'rest' },
  '2027-10-02': { name: '国庆节', kind: 'rest' },
  '2027-10-03': { name: '国庆节', kind: 'rest' },
  '2027-10-04': { name: '国庆节', kind: 'rest' },
  '2027-10-05': { name: '国庆节', kind: 'rest' },
  '2027-10-06': { name: '国庆节', kind: 'rest' },
  '2027-10-07': { name: '国庆节', kind: 'rest' },
};

function leapMonth(year: number): number {
  return LUNAR_INFO[year - 1900] & 0xf;
}

function leapDays(year: number): number {
  if (leapMonth(year) === 0) return 0;
  return LUNAR_INFO[year - 1900] & 0x10000 ? 30 : 29;
}

function monthDays(year: number, month: number): number {
  return LUNAR_INFO[year - 1900] & (0x10000 >> month) ? 30 : 29;
}

function lunarYearDays(year: number): number {
  let sum = 348;
  const info = LUNAR_INFO[year - 1900];
  for (let mask = 0x8000; mask > 0x8; mask >>= 1) {
    sum += info & mask ? 1 : 0;
  }
  return sum + leapDays(year);
}

function formatLunarDay(day: number): string {
  if (day === 10) return '初十';
  if (day === 20) return '二十';
  if (day === 30) return '三十';
  return LUNAR_DAYS_PREFIX[Math.floor(day / 10)] + LUNAR_NUMS[day % 10];
}

function getSolarTerm(year: number, month: number, day: number): string | null {
  const baseMs = Date.UTC(1900, 0, 6, 2, 5);
  const idx1 = month * 2;
  const idx2 = month * 2 + 1;
  const d1 = new Date(31556925974.7 * (year - 1900) + SOLAR_TERM_INFO[idx1] * 60000 + baseMs);
  if (d1.getUTCDate() === day) return SOLAR_TERMS[idx1];
  const d2 = new Date(31556925974.7 * (year - 1900) + SOLAR_TERM_INFO[idx2] * 60000 + baseMs);
  if (d2.getUTCDate() === day) return SOLAR_TERMS[idx2];
  return null;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function formatDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1);
}

export function addDays(dateStr: string, days: number): string {
  const d = parseDateKey(dateStr);
  d.setDate(d.getDate() + days);
  return formatDateKey(d);
}

export function diffDays(a: string, b: string): number {
  const da = parseDateKey(a);
  const db = parseDateKey(b);
  const ua = Date.UTC(da.getFullYear(), da.getMonth(), da.getDate());
  const ub = Date.UTC(db.getFullYear(), db.getMonth(), db.getDate());
  return Math.round((ub - ua) / 86400000);
}

const cache = new Map<string, LunarDateInfo>();

export function getLunarInfo(date: Date): LunarDateInfo {
  const y = date.getFullYear();
  const m = date.getMonth();
  const d = date.getDate();
  const key = `${y}-${pad2(m + 1)}-${pad2(d)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  if (y < 1900 || y > 2100) {
    const mmdd = `${pad2(m + 1)}-${pad2(d)}`;
    const sf = SOLAR_FESTIVALS[mmdd] ?? null;
    return {
      lunarYear: y,
      lunarMonth: m + 1,
      lunarDay: d,
      isLeap: false,
      yearGanZhi: '',
      zodiac: '',
      monthCn: '',
      dayCn: '',
      solarTerm: null,
      lunarFestival: null,
      solarFestival: sf,
      holiday: null,
      displayLabel: sf ?? `${d}`,
      isHighlight: !!sf,
    };
  }

  let offset = Math.round((Date.UTC(y, m, d) - Date.UTC(1900, 0, 31)) / 86400000);
  let lunarYear = 1900;
  let daysInYear = 0;
  while (lunarYear < 2101 && offset > 0) {
    daysInYear = lunarYearDays(lunarYear);
    if (offset < daysInYear) break;
    offset -= daysInYear;
    lunarYear++;
  }
  if (offset < 0) {
    offset += daysInYear;
    lunarYear--;
  }

  const leap = leapMonth(lunarYear);
  let isLeap = false;
  let lunarMonth = 1;
  let daysInMonth = 0;
  for (let i = 1; i < 13 && offset >= 0; i++) {
    if (leap > 0 && i === leap + 1 && !isLeap) {
      --i;
      isLeap = true;
      daysInMonth = leapDays(lunarYear);
    } else {
      daysInMonth = monthDays(lunarYear, i);
    }
    if (offset < daysInMonth) {
      lunarMonth = i;
      break;
    }
    offset -= daysInMonth;
    if (isLeap && i === leap) {
      isLeap = false;
    }
    lunarMonth = i + 1;
  }
  const lunarDay = offset + 1;
  const gzIdx = (lunarYear - 1864 + 600) % 60;
  const yearGanZhi = GAN[gzIdx % 10] + ZHI[gzIdx % 12];
  const zodiac = ZODIAC[gzIdx % 12];
  const monthCn = `${isLeap ? '闰' : ''}${LUNAR_MONTHS[(lunarMonth - 1) % 12]}月`;
  const dayCn = formatLunarDay(lunarDay);
  const solarTerm = getSolarTerm(y, m, d);

  let lunarFestival: string | null = null;
  if (!isLeap) {
    if (lunarMonth === 12 && lunarDay === monthDays(lunarYear, 12)) {
      lunarFestival = '除夕';
    } else {
      lunarFestival = LUNAR_FESTIVALS[`${lunarMonth}-${lunarDay}`] ?? null;
    }
  }
  const solarFestival = SOLAR_FESTIVALS[`${pad2(m + 1)}-${pad2(d)}`] ?? null;
  const holiday = HOLIDAY_TABLE[key] ?? null;

  const displayLabel =
    lunarFestival ??
    solarFestival ??
    solarTerm ??
    (lunarDay === 1 ? monthCn : dayCn);
  const isHighlight = !!(lunarFestival || solarFestival || solarTerm);

  const info: LunarDateInfo = {
    lunarYear,
    lunarMonth,
    lunarDay,
    isLeap,
    yearGanZhi,
    zodiac,
    monthCn,
    dayCn,
    solarTerm,
    lunarFestival,
    solarFestival,
    holiday,
    displayLabel,
    isHighlight,
  };
  if (cache.size > 4000) cache.clear();
  cache.set(key, info);
  return info;
}

export function isChineseWorkday(dateKey: string): boolean {
  const d = parseDateKey(dateKey);
  const info = getLunarInfo(d);
  if (info.holiday?.kind === 'rest') return false;
  if (info.holiday?.kind === 'work') return true;
  const dow = d.getDay();
  return dow >= 1 && dow <= 5;
}
