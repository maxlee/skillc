import path from 'node:path';

const ANSI_RE = /\x1b\[[0-9;]*m/g, ANSI_TOK = /(\x1b\[[0-9;]*m)/g;
const ZERO_RANGES = [[0x0300, 0x036f], [0x200b, 0x200f], [0xfe00, 0xfe0f]], WIDE_RANGES = [[0x1100, 0x115f], [0x2e80, 0xa4cf], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe10, 0xfe6f], [0xff00, 0xff60], [0xffe0, 0xffe6], [0x1f300, 0x1faff], [0x20000, 0x3fffd]];
const inRanges = (cp, rs) => rs.some(([a, b]) => cp >= a && cp <= b);
const CODES = { bold: '1', dim: '2', red: '31', green: '32', yellow: '33', blue: '34', magenta: '35', cyan: '36', gray: '90', boldCyan: '1;36', boldGreen: '1;32', boldYellow: '1;33', boldRed: '1;31' };
export const shouldUseColor = ({ color, isDefaultLog = true } = {}) => typeof color === 'boolean' ? color : (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0' ? true : (process.env.NO_COLOR || process.env.TERM === 'dumb' ? false : isDefaultLog && Boolean(process.stdout.isTTY)));
export const createTheme = enabled => ({ enabled, ...Object.fromEntries(Object.entries(CODES).map(([k, v]) => [k, t => (enabled ? `\x1b[${v}m${t}\x1b[0m` : String(t))])), badge: (t, fn) => (enabled ? fn(t) : String(t)) });
export const stripAnsi = text => String(text).replace(ANSI_RE, '');
export const charWidth = cp => (inRanges(cp, ZERO_RANGES) ? 0 : (inRanges(cp, WIDE_RANGES) ? 2 : 1));
export const displayWidth = text => { let w = 0; for (const ch of stripAnsi(text)) w += charWidth(ch.codePointAt(0)); return w; };
const padVisual = (t, target, start) => { const s = String(t), gap = target - displayWidth(s); return gap > 0 ? (start ? ' '.repeat(gap) + s : s + ' '.repeat(gap)) : s; };
export const padEndVisual = (text, targetWidth) => padVisual(text, targetWidth, false);
export const padStartVisual = (text, targetWidth) => padVisual(text, targetWidth, true);
export function truncateVisual(text, maxWidth) {
  if (maxWidth <= 0) return '';
  const str = String(text);
  if (displayWidth(str) <= maxWidth) return str;
  if (maxWidth === 1) return '…';
  let w = 0, out = '', sawAnsi = false, done = false;
  for (const part of str.split(ANSI_TOK)) {
    if (!part) continue;
    if (part.startsWith('\x1b[')) { sawAnsi = true; out += part; continue; }
    if (done) continue;
    for (const ch of part) { const cw = charWidth(ch.codePointAt(0)); if (w + cw > maxWidth - 1) { done = true; break; } out += ch; w += cw; }
  }
  return `${out}…${sawAnsi ? '\x1b[0m' : ''}`;
}
export const termWidth = (o = {}) => Math.max(68, Math.min(108, o.width || (process.stdout.isTTY && process.stdout.columns) || 88));
export const shortPath = (file, home) => (!file ? '' : (!home ? file : (file === home ? '~' : (file.startsWith(`${home}${path.sep}`) ? `~${file.slice(home.length)}` : file))));
export function renderBox(title, rows, theme, width = 88) {
  const maxRow = rows.reduce((m, r) => Math.max(m, displayWidth(r)), 0), boxWidth = Math.max(width, Math.min(120, maxRow + 6), 14), inner = boxWidth - 6;
  const safeTitle = truncateVisual(title, inner), topFill = Math.max(1, boxWidth - 5 - displayWidth(safeTitle));
  const body = rows.map(r => `${theme.dim('│')}  ${padEndVisual(displayWidth(r) > inner ? truncateVisual(r, inner) : r, inner)}  ${theme.dim('│')}`);
  return [`${theme.dim('╭─ ')}${theme.boldCyan(safeTitle)}${theme.dim(` ${'─'.repeat(topFill)}╮`)}`, ...body, theme.dim(`╰${'─'.repeat(boxWidth - 2)}╯`)].join('\n');
}
export const renderSection = (title, meta, theme, width = 88) => `${theme.dim('── ')}${theme.bold(title)}${meta ? `  ${theme.dim(meta)}` : ''} ${theme.dim('─'.repeat(Math.max(2, width - displayWidth(meta ? `── ${title}  ${meta} ` : `── ${title} `))))}`;
export function renderBar(segments, barWidth = 24, theme) {
  if (barWidth <= 0) return '';
  const total = segments.reduce((s, seg) => s + seg.count, 0);
  if (total <= 0) return theme.dim('░'.repeat(barWidth));
  const nonZero = segments.filter(s => s.count > 0).length;
  const raw = segments.map(s => (s.count <= 0 ? 0 : (barWidth >= nonZero ? Math.max(1, Math.round((s.count / total) * barWidth)) : Math.round((s.count / total) * barWidth))));
  let diff = barWidth - raw.reduce((s, v) => s + v, 0);
  while (diff !== 0) {
    let idx = -1;
    if (diff > 0) {
      for (let i = 0; i < raw.length; i++) if (segments[i].count > 0 && (idx === -1 || segments[i].count > segments[idx].count)) idx = i;
    } else {
      for (let i = 0; i < raw.length; i++) if (raw[i] > 1 && (idx === -1 || raw[i] > raw[idx])) idx = i;
      if (idx === -1) for (let i = 0; i < raw.length; i++) if (raw[i] > 0 && (idx === -1 || segments[i].count < segments[idx].count)) idx = i;
    }
    if (idx === -1) break;
    raw[idx] += diff > 0 ? 1 : -1; diff += diff > 0 ? -1 : 1;
  }
  return segments.map((s, i) => (raw[i] > 0 ? s.color('█'.repeat(raw[i])) : '')).join('');
}
export function wrapTokens(tokens, maxWidth = 88, indent = '    ', separator = ' · ') {
  const indentW = displayWidth(indent), sepW = displayWidth(separator), lines = [];
  let cur = '', curW = indentW;
  for (const tok of tokens) {
    const tw = displayWidth(tok);
    if (!cur) { cur = `${indent}${tok}`; curW = indentW + tw; }
    else if (curW + sepW + tw <= maxWidth) { cur += `${separator}${tok}`; curW += sepW + tw; }
    else { lines.push(cur); cur = `${indent}${tok}`; curW = indentW + tw; }
  }
  if (cur) lines.push(cur);
  return lines;
}
export function renderGrid(tokens, maxWidth = 88, prefix = '  │ ', gap = 3) {
  if (!tokens.length) return [];
  const usable = Math.max(20, maxWidth - displayWidth(prefix));
  let cols = 1, widths = [Math.max(...tokens.map(displayWidth))];
  for (let c = Math.min(4, tokens.length); c >= 1; c--) {
    const ws = Array(c).fill(0); tokens.forEach((t, i) => { ws[i % c] = Math.max(ws[i % c], displayWidth(t)); });
    if (ws.reduce((s, w) => s + w, 0) + gap * (c - 1) <= usable) { cols = c; widths = ws; break; }
  }
  const lines = [], spacer = ' '.repeat(gap);
  for (let i = 0; i < tokens.length; i += cols) lines.push(prefix + tokens.slice(i, i + cols).map((cell, c, arr) => (c === arr.length - 1 ? String(cell) : padEndVisual(cell, widths[c]))).join(spacer));
  return lines;
}
export function renderTable(headers, rows, aligns = [], theme, prefix = '') {
  const widths = headers.map((h, i) => Math.max(displayWidth(h), ...rows.map(r => displayWidth(r[i] ?? ''))));
  const fmt = cells => prefix + cells.map((cell, i) => (aligns[i] === 'right' ? padStartVisual(cell ?? '', widths[i]) : (i === headers.length - 1 ? String(cell ?? '') : padEndVisual(cell ?? '', widths[i])))).join('  ');
  return [fmt(headers.map(h => theme.dim(h))), `${prefix}${theme.dim(widths.map(w => '─'.repeat(w)).join('──'))}`, ...rows.map(fmt)].join('\n');
}
