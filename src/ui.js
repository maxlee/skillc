import path from 'node:path';

const ANSI_RE = /\x1b\[[0-9;]*m/g;

export function shouldUseColor({ color, isDefaultLog = true } = {}) {
  if (color === true) return true;
  if (color === false) return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  if (process.env.NO_COLOR || process.env.TERM === 'dumb') return false;
  return isDefaultLog && Boolean(process.stdout.isTTY);
}

export function createTheme(enabled) {
  const wrap = code => text => (enabled ? `\x1b[${code}m${text}\x1b[0m` : String(text));
  return {
    enabled,
    bold: wrap('1'),
    dim: wrap('2'),
    red: wrap('31'),
    green: wrap('32'),
    yellow: wrap('33'),
    blue: wrap('34'),
    magenta: wrap('35'),
    cyan: wrap('36'),
    gray: wrap('90'),
    boldCyan: wrap('1;36'),
    boldGreen: wrap('1;32'),
    boldYellow: wrap('1;33'),
    boldRed: wrap('1;31'),
    badge: (text, colorFn) => (enabled ? colorFn(text) : String(text)),
  };
}

export function stripAnsi(text) {
  return String(text).replace(ANSI_RE, '');
}

export function charWidth(codePoint) {
  if (
    (codePoint >= 0x0300 && codePoint <= 0x036F) ||
    (codePoint >= 0x200B && codePoint <= 0x200F) ||
    (codePoint >= 0xFE00 && codePoint <= 0xFE0F)
  ) {
    return 0;
  }
  if (
    (codePoint >= 0x1100 && codePoint <= 0x115F) ||
    (codePoint >= 0x2E80 && codePoint <= 0xA4CF) ||
    (codePoint >= 0xAC00 && codePoint <= 0xD7A3) ||
    (codePoint >= 0xF900 && codePoint <= 0xFAFF) ||
    (codePoint >= 0xFE10 && codePoint <= 0xFE6F) ||
    (codePoint >= 0xFF00 && codePoint <= 0xFF60) ||
    (codePoint >= 0xFFE0 && codePoint <= 0xFFE6) ||
    (codePoint >= 0x1F300 && codePoint <= 0x1FAFF) ||
    (codePoint >= 0x20000 && codePoint <= 0x3FFFD)
  ) {
    return 2;
  }
  return 1;
}

export function displayWidth(text) {
  let width = 0;
  for (const ch of stripAnsi(text)) {
    width += charWidth(ch.codePointAt(0));
  }
  return width;
}

export function padEndVisual(text, targetWidth) {
  const str = String(text);
  const gap = targetWidth - displayWidth(str);
  return gap > 0 ? str + ' '.repeat(gap) : str;
}

export function padStartVisual(text, targetWidth) {
  const str = String(text);
  const gap = targetWidth - displayWidth(str);
  return gap > 0 ? ' '.repeat(gap) + str : str;
}

export function truncateVisual(text, maxWidth) {
  const str = String(text);
  if (displayWidth(str) <= maxWidth) return str;
  if (maxWidth <= 1) return '…';
  const plain = stripAnsi(str);
  let width = 0;
  let out = '';
  for (const ch of plain) {
    const w = charWidth(ch.codePointAt(0));
    if (width + w > maxWidth - 1) break;
    out += ch;
    width += w;
  }
  return `${out}…`;
}

export function termWidth(options = {}) {
  const raw = options.width || (process.stdout.isTTY && process.stdout.columns) || 88;
  return Math.max(68, Math.min(108, raw));
}

export function shortPath(file, home) {
  if (!file) return '';
  if (!home) return file;
  if (file === home) return '~';
  if (file.startsWith(`${home}${path.sep}`)) return `~${file.slice(home.length)}`;
  return file;
}

export function renderBox(title, rows, theme, width = 88) {
  const safeTitle = truncateVisual(title, Math.max(10, width - 8));
  const maxRow = rows.reduce((max, row) => Math.max(max, displayWidth(row)), 0);
  const boxWidth = Math.max(width, Math.min(120, maxRow + 6));
  const innerWidth = boxWidth - 6;
  const titleVisual = displayWidth(safeTitle);
  const topFill = Math.max(1, boxWidth - 5 - titleVisual);
  const lines = [
    `${theme.dim('╭─ ')}${theme.boldCyan(safeTitle)}${theme.dim(` ${'─'.repeat(topFill)}╮`)}`,
  ];
  for (const row of rows) {
    const fitted = displayWidth(row) > innerWidth ? truncateVisual(row, innerWidth) : row;
    lines.push(`${theme.dim('│')}  ${padEndVisual(fitted, innerWidth)}  ${theme.dim('│')}`);
  }
  lines.push(theme.dim(`╰${'─'.repeat(boxWidth - 2)}╯`));
  return lines.join('\n');
}

export function renderSection(title, meta, theme, width = 88) {
  const prefix = meta ? `── ${title}  ${meta} ` : `── ${title} `;
  const fill = Math.max(2, width - displayWidth(prefix));
  const styledMeta = meta ? `  ${theme.dim(meta)}` : '';
  return `${theme.dim('── ')}${theme.bold(title)}${styledMeta} ${theme.dim('─'.repeat(fill))}`;
}

export function renderBar(segments, barWidth = 24, theme) {
  const total = segments.reduce((sum, seg) => sum + seg.count, 0);
  if (total <= 0) return theme.dim('░'.repeat(barWidth));
  const nonZero = segments.filter(seg => seg.count > 0);
  const raw = segments.map(seg => {
    if (seg.count <= 0) return 0;
    const scaled = Math.round((seg.count / total) * barWidth);
    return barWidth >= nonZero.length ? Math.max(1, scaled) : scaled;
  });
  let diff = barWidth - raw.reduce((sum, v) => sum + v, 0);
  while (diff !== 0) {
    let targetIdx = -1;
    for (let i = 0; i < raw.length; i++) {
      if (diff > 0 && segments[i].count > 0) {
        if (targetIdx === -1 || segments[i].count > segments[targetIdx].count) targetIdx = i;
      } else if (diff < 0 && raw[i] > 1) {
        if (targetIdx === -1 || raw[i] > raw[targetIdx]) targetIdx = i;
      }
    }
    if (targetIdx === -1) break;
    raw[targetIdx] += diff > 0 ? 1 : -1;
    diff += diff > 0 ? -1 : 1;
  }
  return segments.map((seg, i) => (raw[i] > 0 ? seg.color('█'.repeat(raw[i])) : '')).join('');
}

export function wrapTokens(tokens, maxWidth = 88, indent = '    ', separator = ' · ') {
  if (!tokens.length) return [];
  const indentWidth = displayWidth(indent);
  const sepWidth = displayWidth(separator);
  const lines = [];
  let current = '';
  let currentWidth = indentWidth;
  for (const token of tokens) {
    const tokenWidth = displayWidth(token);
    if (!current) {
      current = `${indent}${token}`;
      currentWidth = indentWidth + tokenWidth;
    } else if (currentWidth + sepWidth + tokenWidth <= maxWidth) {
      current += `${separator}${token}`;
      currentWidth += sepWidth + tokenWidth;
    } else {
      lines.push(current);
      current = `${indent}${token}`;
      currentWidth = indentWidth + tokenWidth;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function renderGrid(tokens, maxWidth = 88, prefix = '  │ ', gap = 3) {
  if (!tokens.length) return [];
  const usableWidth = Math.max(20, maxWidth - displayWidth(prefix));
  let chosenCols = 1;
  let chosenWidths = [Math.max(...tokens.map(t => displayWidth(t)))];
  const maxCols = Math.min(4, tokens.length);
  for (let cols = maxCols; cols >= 1; cols--) {
    const colWidths = Array(cols).fill(0);
    for (let i = 0; i < tokens.length; i++) {
      const c = i % cols;
      colWidths[c] = Math.max(colWidths[c], displayWidth(tokens[i]));
    }
    const total = colWidths.reduce((sum, w) => sum + w, 0) + gap * (cols - 1);
    if (total <= usableWidth) {
      chosenCols = cols;
      chosenWidths = colWidths;
      break;
    }
  }
  const spacer = ' '.repeat(gap);
  const lines = [];
  for (let i = 0; i < tokens.length; i += chosenCols) {
    const row = tokens.slice(i, i + chosenCols);
    const formatted = row.map((cell, c) =>
      c === row.length - 1 ? String(cell) : padEndVisual(cell, chosenWidths[c])
    ).join(spacer);
    lines.push(`${prefix}${formatted}`);
  }
  return lines;
}

export function renderTable(headers, rows, aligns = [], theme, prefix = '') {
  const colCount = headers.length;
  const widths = Array.from({ length: colCount }, (_, i) =>
    Math.max(displayWidth(headers[i]), ...rows.map(row => displayWidth(row[i] ?? '')))
  );
  const formatRow = cells =>
    `${prefix}${cells.map((cell, i) => {
      const value = cell ?? '';
      if (aligns[i] === 'right') return padStartVisual(value, widths[i]);
      if (i === colCount - 1) return String(value);
      return padEndVisual(value, widths[i]);
    }).join('  ')}`;
  const headerLine = formatRow(headers.map(h => theme.dim(h)));
  const divider = `${prefix}${theme.dim(widths.map(w => '─'.repeat(w)).join('──'))}`;
  return [headerLine, divider, ...rows.map(formatRow)].join('\n');
}
