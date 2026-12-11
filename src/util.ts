export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** Local calendar day, YYYY-MM-DD. */
export function dayOf(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const today = () => dayOf(Date.now());

export function dayRange(day: string): [number, number] {
  const [y, m, d] = day.split('-').map(Number);
  const start = new Date(y, m - 1, d).getTime();
  const end = new Date(y, m - 1, d + 1).getTime();
  return [start, end];
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return dayOf(new Date(y, m - 1, d + n).getTime());
}

/** cents → "¥12.50" */
export const yuan = (cents: number) => {
  const neg = cents < 0;
  const s = (Math.abs(Math.round(cents)) / 100).toFixed(2);
  return (neg ? '-¥' : '¥') + s;
};

/** cents → "12.50" */
export const yuanPlain = (cents: number) => (Math.round(cents) / 100).toFixed(2);

/** "12.5" → 1250; returns NaN on bad input. */
export function toCents(v: string | number): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v).trim());
  if (!isFinite(n)) return NaN;
  return Math.round(n * 100);
}

export const fmtTime = (ts: number) =>
  new Date(ts).toLocaleString('zh-CN', { hour12: false });

export const fmtHM = (ts: number) =>
  new Date(ts).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });

export const fmtDate = (ts: number) => dayOf(ts);

export const pct = (a: number, b: number) => (b ? ((a / b) * 100).toFixed(1) + '%' : '—');

/** 90 → "9折", 85 → "8.5折" */
export const rateLabel = (rate: number) => `${+(rate / 10).toFixed(1)}折`;

export function csv(rows: (string | number)[][]): string {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // BOM so Excel opens UTF-8 Chinese correctly.
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\n');
}

declare global {
  interface Window {
    native?: {
      platform: string;
      saveFile: (name: string, content: string) => Promise<{ ok: boolean; path?: string }>;
      cloudPost?: (url: string, body: string) => Promise<{ status?: number; text?: string; error?: string }>;
    };
  }
}

/** Save text through the native dialog in the desktop app, or as a browser download. */
export async function saveText(name: string, content: string): Promise<boolean> {
  if (window.native) {
    const r = await window.native.saveFile(name, content);
    return r.ok;
  }
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return true;
}
