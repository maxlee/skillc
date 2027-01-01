import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { within, stat, readEntries } from './safety.js';
import { agentReadsCentral, centralSources, inspectCentral, platformRoots } from './skills.js';

const UNREADABLE = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EISDIR']);
const CONF_RANK = { high: 0, medium: 1, low: 2, unknown: 3 };
const PLACEHOLDERS = new Set(['example', 'owner', 'user', 'username', 'org', 'your-org', 'your-user', 'your-username', 'my-org', 'my-user', 'acme', 'foo', 'bar', 'placeholder', 'repo']);
const HOSTS = 'github\\.com|gitlab\\.com|bitbucket\\.org|codeberg\\.org|gitee\\.com';
const REPO_RES = [
  [new RegExp(`^https?:\\/\\/(?:www\\.)?(${HOSTS})\\/([A-Za-z0-9-]+)\\/([A-Za-z0-9_.-]+?)(?:\\.git)?(?:[/?#].*)?$`, 'i'), true],
  [new RegExp(`^(?:ssh:\\/\\/)?git@(${HOSTS})[:/]([A-Za-z0-9-]+)\\/([A-Za-z0-9_.-]+?)(?:\\.git)?(?:[/?#].*)?$`, 'i'), true],
  [/^github:([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/i, false],
  [/^([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/, false],
];
const URL_SCAN_RE = new RegExp(`https?:\\/\\/(${HOSTS})\\/([A-Za-z0-9-]+)\\/([A-Za-z0-9_.-]+)`, 'gi');
const CMD_SCAN_RE = /(?:npx\s+)?skills?\s+add\s+(?:https?:\/\/github\.com\/)?([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+)/gi;
const LICENSE_FILES = ['LICENSE', 'LICENSE.txt', 'LICENSE.md', 'NOTICE', 'NOTICE.txt'];
const MANIFEST_FILES = ['plugin.json', '.claude-plugin/plugin.json', '.gemini-plugin/plugin.json', '.cursor-plugin/plugin.json', '.agy-install.json'];
const normKey = name => String(name || '').replace(/::/g, '-').trim().toLowerCase();
const sha256 = text => createHash('sha256').update(text).digest('hex');
const statSafe = (f, follow = false) => { try { return stat(f, follow); } catch (e) { if (UNREADABLE.has(e.code)) return undefined; throw e; } };
const realpathSafe = f => { try { return fs.realpathSync(f); } catch (e) { if (UNREADABLE.has(e.code) || e.code === 'ELOOP') return null; throw e; } };
const readTextSafe = (file, maxBytes = 65536) => {
  let fd;
  try {
    fd = fs.openSync(file, 'r'); const info = fs.fstatSync(fd);
    if (!info.isFile()) return null;
    const size = Math.min(info.size, maxBytes), buf = Buffer.allocUnsafe(size);
    return buf.subarray(0, fs.readSync(fd, buf, 0, size, 0)).toString('utf8');
  } catch (e) { if (UNREADABLE.has(e.code)) return null; throw e; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
};
const readJsonSafe = (file, warnings) => {
  const text = readTextSafe(file, 4 * 1024 * 1024);
  if (text === null) return null;
  try { return JSON.parse(text); } catch (e) { warnings?.push(`无法解析 JSON 文件 ${file}：${e.message}`); return null; }
};
const stripQuotes = v => { const t = v.trim(); return ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) ? t.slice(1, -1).trim() : t.replace(/\s+#.*$/, '').trim(); };
export function buildRepoUrl(host, repo, skillPath, ref) {
  if (!repo) return null;
  const base = `https://${host || 'github.com'}/${repo}`;
  if (!skillPath || typeof skillPath !== 'string') return base;
  const norm = skillPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const dir = path.posix.basename(norm).toLowerCase() === 'skill.md' ? path.posix.dirname(norm) : norm;
  if (!dir || dir === '.') return base;
  const seg = host === 'gitlab.com' ? '-/tree' : host === 'bitbucket.org' ? 'src' : host === 'codeberg.org' ? 'src/branch' : 'tree';
  return `${base}/${seg}/${encodeURIComponent(ref || 'main')}/${dir.split('/').filter(Boolean).map(encodeURIComponent).join('/')}`;
}
export const buildGitHubUrl = (repo, skillPath, ref) => buildRepoUrl('github.com', repo, skillPath, ref);
export function parseGitRepo(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().replace(/^git\+/, '');
  if (!value) return null;
  for (const [re, hasHost] of REPO_RES) {
    const m = re.exec(value); if (!m) continue;
    const host = hasHost ? m[1].toLowerCase() : 'github.com', owner = hasHost ? m[2] : m[1], name = (hasHost ? m[3] : m[2]).replace(/\.git$/i, '');
    if (!owner || !name || name === '.' || name === '..') return null;
    const repo = `${owner}/${name}`;
    return { host, owner, repo, url: `https://${host}/${repo}.git`, webUrl: buildRepoUrl(host, repo) };
  }
  return null;
}
export const parseGitHubRepo = raw => { const p = parseGitRepo(raw); return p?.host === 'github.com' ? { owner: p.owner, repo: p.repo } : null; };
export function gitTreeSha(dir, budget = null, depth = 0) {
  if (depth > 16) return null;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { if (UNREADABLE.has(e.code)) return null; throw e; }
  const chunks = [];
  for (const e of entries.filter(x => x.name !== '.git').sort((a, b) => ((a.isDirectory() ? `${a.name}/` : a.name) < (b.isDirectory() ? `${b.name}/` : b.name) ? -1 : 1))) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const sub = gitTreeSha(full, budget, depth + 1); if (!sub) return null;
      chunks.push(Buffer.from(`40000 ${e.name}\0`), Buffer.from(sub, 'hex'));
    } else if (e.isSymbolicLink()) {
      const t = Buffer.from(fs.readlinkSync(full));
      chunks.push(Buffer.from(`120000 ${e.name}\0`), createHash('sha1').update(`blob ${t.length}\0`).update(t).digest());
    } else if (e.isFile()) {
      if (budget) { const st = statSafe(full); if (!st || ++budget.files > budget.maxFiles || (budget.bytes += st.size) > budget.maxBytes) return null; }
      const data = fs.readFileSync(full), mode = fs.statSync(full).mode & 0o111 ? '100755' : '100644';
      chunks.push(Buffer.from(`${mode} ${e.name}\0`), createHash('sha1').update(`blob ${data.length}\0`).update(data).digest());
    }
  }
  const body = Buffer.concat(chunks);
  return createHash('sha1').update(`tree ${body.length}\0`).update(body).digest('hex');
}
export function parseFrontmatter(text) {
  if (typeof text !== 'string') return { fields: {}, metadata: {}, body: '' };
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text, lines = src.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { fields: {}, metadata: {}, body: src };
  const fields = {}, metadata = {}, isBlock = v => /^[|>][+-]?\d*(?:\s+#.*)?$/.test(v.trim());
  let inMeta = false, blockIndent = -1;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i], indent = line.match(/^[ \t]*/)[0].length;
    if (blockIndent >= 0) { if (!line.trim() || indent > blockIndent) continue; blockIndent = -1; }
    if (indent === 0 && /^(?:---|\.\.\.)\s*$/.test(line)) return { fields, metadata, body: lines.slice(i + 1).join('\n') };
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const match = (inMeta && indent >= 2 ? /^[ \t]+([A-Za-z0-9_-]+)\s*:\s*(.*)$/ : (indent === 0 ? /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/ : null))?.exec(line);
    if (!match) { if (indent === 0) inMeta = false; continue; }
    const key = match[1].toLowerCase(), rawVal = match[2].trim();
    if (indent === 0 && key === 'metadata' && !rawVal) inMeta = true;
    else if (isBlock(rawVal)) blockIndent = indent;
    else { if (indent === 0) inMeta = false; const val = stripQuotes(rawVal); if (val) (indent === 0 ? fields : metadata)[key] = val; }
  }
  return { fields: {}, metadata: {}, body: src };
}
function readGitRemote(dir, home) {
  let cfg = path.join(dir, '.git/config');
  if (statSafe(path.join(dir, '.git'))?.isFile()) {
    const ptr = readTextSafe(path.join(dir, '.git'), 1024)?.match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
    const gd = ptr && realpathSafe(path.resolve(dir, ptr));
    if (!gd || (home && !within(gd, home))) return null;
    cfg = path.join(gd, 'config');
    if (!statSafe(cfg)?.isFile()) {
      const cm = readTextSafe(path.join(gd, 'commondir'), 1024)?.trim(), cd = cm && realpathSafe(path.resolve(gd, cm));
      if (cd && (!home || within(cd, home))) cfg = path.join(cd, 'config');
    }
  }
  const text = readTextSafe(cfg, 16384);
  if (!text) return null;
  let cur = null, fallback = null;
  for (const line of text.split(/\r?\n/)) {
    const sec = /^\s*\[(.+?)\]\s*$/.exec(line);
    if (sec) { cur = /^remote\s+"([^"]+)"$/i.exec(sec[1].trim())?.[1] || null; continue; }
    const url = cur && /^\s*url\s*=\s*(.+?)\s*$/i.exec(line)?.[1]?.trim();
    if (url) { if (cur.toLowerCase() === 'origin') return url; fallback ||= url; }
  }
  return fallback;
}
const pickMeta = d => {
  if (!d || typeof d !== 'object') return null;
  const repoRaw = typeof d.repository === 'string' ? d.repository : (typeof d.repository?.url === 'string' ? d.repository.url : (typeof d.repo === 'string' ? d.repo : null));
  const homepage = typeof d.homepage === 'string' ? d.homepage.trim() : (typeof d.sourceUrl === 'string' ? d.sourceUrl.trim() : null);
  const authorName = typeof d.author === 'string' ? d.author.trim() : (typeof d.author?.name === 'string' ? d.author.name.trim() : null);
  const authorUrl = typeof d.author === 'object' && typeof d.author?.url === 'string' ? d.author.url.trim() : null;
  return (repoRaw || homepage || authorName || authorUrl) ? { repoRaw, homepage, authorName, authorUrl } : null;
};
const readMeta = (dir, incPkg = true) => { for (const rel of incPkg ? [...MANIFEST_FILES, 'package.json'] : MANIFEST_FILES) { const m = pickMeta(readJsonSafe(path.join(dir, rel))); if (m) return m; } return null; };
const metaToEv = (meta, evidence, confidence) => {
  if (!meta) return null;
  const p = parseGitRepo(meta.repoRaw) || parseGitRepo(meta.homepage) || parseGitRepo(meta.authorUrl);
  if (p) return { confidence, evidence, owner: p.owner, repo: p.repo, installUrl: p.url, githubUrl: p.webUrl };
  const url = meta.repoRaw || meta.homepage || meta.authorUrl || null;
  let owner = meta.authorName ? meta.authorName.replace(/<[^>]*>/g, '').trim() : null;
  if (!owner && url) try { owner = new URL(url).hostname; } catch { owner = null; }
  return owner || url ? { confidence, evidence, owner, repo: null, installUrl: url, githubUrl: null } : null;
};
export function extractLicenseHolder(dir) {
  const re = /^\s*(?:copyright\s+(?:\(c\)|©)\s*(?:\d{4}(?:\s*[-–,]\s*\d{4})*\s+)?|copyright\s+\d{4}(?:\s*[-–,]\s*\d{4})*\s+|©\s*\d{4}(?:\s*[-–,]\s*\d{4})*\s+)(.+)$/i;
  for (const name of LICENSE_FILES) {
    const text = readTextSafe(path.join(dir, name), 32768);
    if (!text) continue;
    for (const line of text.split(/\r?\n/)) {
      const m = re.exec(line); if (!m) continue;
      const h = m[1].replace(/\ball\s+rights\s+reserved\.?/i, '').replace(/<[^>]*>/g, '').replace(/[.,;:\s]+$/, '').trim();
      if (h && h.length <= 80 && !/^\[.*\]$/.test(h) && !/^(?:owner|holder|notice|law|license|permission|the\s+copyright|or\s+entity)/i.test(h) && !/\bauthorized\s+by\b|\bsubject\s+to\b|\bshall\b/i.test(h)) return h;
    }
  }
  return null;
}
function extractBodyRef(dir, bodyText, hasReadme) {
  const sources = [...(bodyText ? [bodyText.slice(0, 8192)] : []), ...(hasReadme ? [readTextSafe(path.join(dir, 'README.md'), 8192)].filter(Boolean) : [])];
  for (const re of [CMD_SCAN_RE, URL_SCAN_RE]) for (const text of sources) for (const m of text.matchAll(re)) {
    const p = parseGitRepo(re === CMD_SCAN_RE ? m[1] : m[0]);
    if (p && !PLACEHOLDERS.has(p.owner.toLowerCase())) return { confidence: 'low', evidence: 'body-url', owner: p.owner, repo: p.repo, installUrl: p.url, githubUrl: p.webUrl };
  }
  return null;
}
const makeLockEv = e => {
  const p = parseGitRepo(e.sourceUrl) || parseGitRepo(e.source);
  return p
    ? { confidence: 'high', evidence: 'skill-lock', owner: p.owner, repo: p.repo, installUrl: e.sourceUrl || p.url, githubUrl: buildRepoUrl(p.host, p.repo, e.skillPath, e.commit || e.ref), skillPath: e.skillPath || null, commit: e.commit || null, installedAt: e.installedAt || null }
    : { confidence: 'high', evidence: 'skill-lock', owner: e.source || null, repo: null, installUrl: e.sourceBaseUrl || e.sourceUrl || e.source || null, githubUrl: null, installedAt: e.installedAt || null };
};
function lookupSkillHash(indexes, skillMd) {
  if (!indexes.lazyDirs?.length) return null;
  if (!indexes.sizeBuckets) {
    indexes.sizeBuckets = new Map();
    for (const item of indexes.lazyDirs) {
      const f = path.join(item.dir, 'SKILL.md'), st = statSafe(f);
      if (st?.isFile()) (indexes.sizeBuckets.get(st.size) || indexes.sizeBuckets.set(st.size, []).get(st.size)).push({ file: f, ev: item.ev });
    }
  }
  const bucket = indexes.sizeBuckets.get(Buffer.byteLength(skillMd, 'utf8'));
  if (!bucket) return null;
  const target = sha256(skillMd);
  for (const item of bucket) {
    if (item.hash === undefined) { const t = readTextSafe(item.file, 65536); item.hash = t ? sha256(t) : null; }
    if (item.hash === target) return { ...item.ev, confidence: 'high', evidence: 'skill-hash' };
  }
  return null;
}
export function loadProvenanceIndexes(home) {
  const warnings = [], lock = new Map(), lockByNorm = new Map(), lockByHash = new Map();
  const claudePlugins = new Map(), geminiPlugins = new Map(), pluginIndex = new Map(), lazyDirs = [];
  const pushKey = (k, ev) => { if (!k) return; const l = pluginIndex.get(k) || []; if (!l.some(x => x.evidence === ev.evidence && x.repo === ev.repo && x.owner === ev.owner)) l.push(ev); pluginIndex.set(k, l); };
  const recordPlugin = (name, ev, skillDir, legacyMap) => { pushKey(name, ev); pushKey(normKey(name), ev); if (legacyMap && !legacyMap.has(name)) legacyMap.set(name, ev); if (skillDir) lazyDirs.push({ dir: skillDir, ev }); };
  const indexSkills = (dir, ev, legacyMap) => {
    if (!statSafe(dir)?.isDirectory()) return;
    for (const c of readEntries(dir)) if (c.dirent ? (c.dirent.isDirectory() || c.dirent.isSymbolicLink()) : statSafe(c.file, true)?.isDirectory()) recordPlugin(c.name, ev, c.file, legacyMap);
  };
  const indexPluginDir = (dir, evidence, fallbackOwner, legacyMap, ref) => {
    const real = realpathSafe(dir), skillsDir = real && within(real, home) && path.join(real, 'skills');
    if (!skillsDir || !statSafe(skillsDir)?.isDirectory()) return;
    const remote = readGitRemote(real, home), meta = readMeta(real);
    const p = parseGitRepo(remote) || (meta && (parseGitRepo(meta.repoRaw) || parseGitRepo(meta.homepage) || parseGitRepo(meta.authorUrl)));
    indexSkills(skillsDir, { confidence: 'high', evidence, owner: p?.owner || meta?.authorName || fallbackOwner, repo: p?.repo || null, installUrl: p?.url || remote || meta?.homepage || `${evidence}:${fallbackOwner}`, githubUrl: p ? buildRepoUrl(p.host, p.repo, null, ref) : null, plugin: fallbackOwner }, legacyMap);
  };
  for (const [name, entry] of Object.entries(readJsonSafe(path.join(home, '.agents/.skill-lock.json'), warnings)?.skills || {})) {
    if (!entry || typeof entry !== 'object') continue;
    lock.set(name, entry); if (!lockByNorm.has(normKey(name))) lockByNorm.set(normKey(name), entry);
    const dn = typeof entry.skillPath === 'string' && path.posix.basename(path.posix.dirname(entry.skillPath.replace(/\\/g, '/')));
    if (dn && dn !== '.' && dn !== 'skills' && !lockByNorm.has(normKey(dn))) lockByNorm.set(normKey(dn), entry);
    if (entry.skillFolderHash && !lockByHash.has(entry.skillFolderHash)) lockByHash.set(entry.skillFolderHash, entry);
  }
  const markets = readJsonSafe(path.join(home, '.claude/plugins/known_marketplaces.json'), warnings) || {};
  const bindings = readJsonSafe(path.join(home, '.claude/plugins/plugin-directory-bindings.json'), warnings)?.bindings || {};
  for (const [key, records] of Object.entries(readJsonSafe(path.join(home, '.claude/plugins/installed_plugins.json'), warnings)?.plugins || {})) {
    const mkt = key.includes('@') ? key.split('@').slice(1).join('@') : null, bRaw = bindings[key]?.repositoryKey;
    const mParsed = parseGitRepo(markets[mkt]?.source?.repo || markets[mkt]?.source?.url) || (bRaw ? parseGitRepo(`https://${bRaw.split('#')[0]}`) : null);
    for (const inst of Array.isArray(records) ? records : []) {
      const real = inst?.installPath && realpathSafe(inst.installPath); if (!real || !within(real, home)) continue;
      const meta = readMeta(real, false), p = parseGitRepo(readGitRemote(real, home)) || (meta && (parseGitRepo(meta.repoRaw) || parseGitRepo(meta.homepage))) || mParsed;
      indexSkills(path.join(real, 'skills'), { confidence: 'high', evidence: 'claude-plugin', pluginKey: key, marketplace: mkt, plugin: key, owner: p?.owner || meta?.authorName || mkt || null, repo: p?.repo || null, installUrl: p?.url || meta?.homepage || key, githubUrl: p ? buildRepoUrl(p.host, p.repo, null, inst.gitCommitSha) : null, commit: inst.gitCommitSha || null }, claudePlugins);
    }
  }
  const mktDirs = new Set(Object.values(markets).map(m => m?.installLocation).filter(Boolean));
  const mktBase = path.join(home, '.claude/plugins/marketplaces');
  if (statSafe(mktBase)?.isDirectory()) for (const d of readEntries(mktBase)) if (d.dirent ? d.dirent.isDirectory() : statSafe(d.file)?.isDirectory()) mktDirs.add(d.file);
  for (const mktDir of mktDirs) {
    const real = realpathSafe(mktDir); if (!real || !within(real, home) || !statSafe(real)?.isDirectory()) continue;
    const mktJson = readJsonSafe(path.join(real, '.claude-plugin/marketplace.json')), entry = Object.values(markets).find(m => realpathSafe(m?.installLocation) === real);
    const p = parseGitRepo(entry?.source?.repo || entry?.source?.url) || parseGitRepo(readGitRemote(real, home)) || parseGitRepo(mktJson?.owner?.url);
    indexSkills(path.join(real, 'skills'), { confidence: 'high', evidence: 'claude-marketplace', owner: p?.owner || mktJson?.owner?.name || path.basename(real), repo: p?.repo || null, installUrl: p?.url || null, githubUrl: p?.webUrl || null });
    for (const sub of ['plugins', 'external_plugins']) { const sd = path.join(real, sub); if (statSafe(sd)?.isDirectory()) for (const c of readEntries(sd)) indexPluginDir(c.file, 'claude-marketplace', p?.owner || c.name); }
  }
  for (const root of ['.trae', '.trae-cn']) {
    for (const [name, slug] of Object.entries(readJsonSafe(path.join(home, root, 'skill-config.json'), warnings)?.marketplaceSkills || {})) {
      const parts = String(slug).split('/'), p = parts.length >= 2 ? parseGitRepo(`${parts[0]}/${parts[1]}`) : null;
      if (p) recordPlugin(name, { confidence: 'high', evidence: 'trae-marketplace', owner: p.owner, repo: p.repo, installUrl: p.url, githubUrl: p.webUrl });
    }
    indexSkills(path.join(home, root, 'builtin_skills'), { confidence: 'high', evidence: 'trae-builtin', owner: 'trae-builtin', repo: null, installUrl: null, githubUrl: null });
  }
  indexSkills(path.join(home, '.gemini/antigravity/builtin/skills'), { confidence: 'high', evidence: 'antigravity-builtin', owner: 'antigravity-builtin', repo: null, installUrl: null, githubUrl: null });
  const curCache = path.join(home, '.cursor/plugins/cache');
  if (statSafe(curCache)?.isDirectory()) for (const m of readEntries(curCache)) if (statSafe(m.file)?.isDirectory()) for (const p of readEntries(m.file)) if (statSafe(p.file)?.isDirectory()) for (const v of readEntries(p.file)) indexPluginDir(v.file, 'cursor-plugin', p.name);
  for (const [rel, ev, legacy] of [['.gemini/config/plugins', 'gemini-plugin', geminiPlugins], ['.cursor/plugins/local', 'cursor-plugin'], ['.config/opencode/plugins', 'opencode-plugin'], ['.copilot/installed-plugins', 'copilot-plugin']]) {
    const dir = path.join(home, rel); if (statSafe(dir)?.isDirectory()) for (const d of readEntries(dir)) indexPluginDir(d.file, ev, d.name, legacy);
  }
  return { lock, lockByNorm, lockByHash, claudePlugins, geminiPlugins, pluginIndex, lazyDirs, warnings };
}
function inspectAncestor(realDir, home) {
  for (let cur = realDir, d = 0; d < 3 && within(cur, home); d++, cur = path.dirname(cur)) {
    const remote = readGitRemote(cur, home);
    if (remote) { const p = parseGitRepo(remote); return { confidence: 'high', evidence: 'symlink', owner: p?.owner || null, repo: p?.repo || null, installUrl: remote, githubUrl: p?.webUrl || null }; }
    const meta = metaToEv(readMeta(cur), 'symlink', 'high'); if (meta) return meta;
    if (path.dirname(cur) === cur) break;
  }
  return null;
}
export function resolveSkillProvenance(skillDir, name, indexes, home) {
  const isLink = Boolean(statSafe(skillDir)?.isSymbolicLink()), rawTarget = isLink ? fs.readlinkSync(skillDir) : null, realDir = realpathSafe(skillDir) || skillDir;
  let names = new Set(); try { names = new Set(fs.readdirSync(realDir)); } catch { /* Unreadable dir falls through. */ }
  const cands = [], pushLock = e => { if (e) cands.push(makeLockEv(e)); };
  pushLock(indexes.lock.get(name) || indexes.lockByNorm?.get(normKey(name)));
  if (names.has('.git')) { const remote = readGitRemote(realDir, home), p = remote && parseGitRepo(remote); if (remote) cands.push({ confidence: 'high', evidence: 'git-remote', owner: p?.owner || null, repo: p?.repo || null, installUrl: remote, githubUrl: p?.webUrl || null }); }
  if (isLink) cands.push((within(realDir, home) && inspectAncestor(realDir, home)) || { confidence: 'high', evidence: 'symlink', owner: 'local-symlink', repo: null, installUrl: rawTarget || realDir, githubUrl: null });
  for (const k of new Set([name, normKey(name)])) for (const ev of indexes.pluginIndex?.get(k) || []) cands.push(ev);
  if (names.has('.codex-system-skills.marker')) cands.push({ confidence: 'high', evidence: 'codex-builtin', owner: 'openai', repo: 'openai/codex', installUrl: 'https://github.com/openai/codex.git', githubUrl: buildGitHubUrl('openai/codex') });
  let hasHigh = cands.some(c => c.confidence === 'high');
  const skillMd = names.has('SKILL.md') ? readTextSafe(path.join(realDir, 'SKILL.md'), hasHigh ? 2048 : 65536) : null;
  const parsed = skillMd ? parseFrontmatter(skillMd) : { fields: {}, metadata: {}, body: '' }, fmName = parsed.fields.name || null;
  if (!hasHigh && fmName) {
    pushLock(indexes.lock.get(fmName) || indexes.lockByNorm?.get(normKey(fmName)));
    for (const k of new Set([fmName, normKey(fmName)])) for (const ev of indexes.pluginIndex?.get(k) || []) cands.push(ev);
    hasHigh = cands.some(c => c.confidence === 'high');
  }
  if (!hasHigh) {
    const hashHit = skillMd && lookupSkillHash(indexes, skillMd);
    if (hashHit) cands.push(hashHit);
    else if (indexes.lockByHash?.size) { const sha = gitTreeSha(realDir, { files: 0, bytes: 0, maxFiles: 64, maxBytes: 2 * 1024 * 1024 }); if (sha && indexes.lockByHash.has(sha)) cands.push({ ...makeLockEv(indexes.lockByHash.get(sha)), matchedBy: 'git-tree-sha1' }); }
    hasHigh = cands.some(c => c.confidence === 'high');
  }
  const look = ks => { for (const k of ks) if (parsed.fields[k] || parsed.metadata[k]) return parsed.fields[k] || parsed.metadata[k]; return null; };
  const fmUrl = look(['source', 'repo', 'repository', 'github', 'homepage', 'url', 'origin']), fmAuthor = look(['author', 'owner', 'maintainer']);
  if (fmUrl || fmAuthor) {
    const p = parseGitRepo(fmUrl);
    if (p) cands.push({ confidence: 'medium', evidence: 'frontmatter', owner: fmAuthor || p.owner, repo: p.repo, installUrl: fmUrl.startsWith('http') || fmUrl.startsWith('git@') ? fmUrl : p.url, githubUrl: p.webUrl });
    else { let owner = fmAuthor; if (!owner && fmUrl) try { owner = new URL(fmUrl).hostname; } catch { owner = null; } cands.push({ confidence: 'medium', evidence: 'frontmatter', owner, repo: null, installUrl: fmUrl || null, githubUrl: null }); }
  }
  if (names.has('package.json')) { const ev = metaToEv(pickMeta(readJsonSafe(path.join(realDir, 'package.json'))), 'package-json', 'medium'); if (ev) cands.push(ev); }
  if (!cands.some(c => c.confidence === 'high' || c.confidence === 'medium')) {
    if (LICENSE_FILES.some(f => names.has(f))) { const holder = extractLicenseHolder(realDir); if (holder) cands.push({ confidence: 'low', evidence: 'license', owner: holder, repo: null, installUrl: null, githubUrl: null }); }
    const bodyRef = extractBodyRef(realDir, parsed.body, names.has('README.md')); if (bodyRef) cands.push(bodyRef);
  }
  if (!cands.length) return { confidence: 'unknown', evidence: 'none', owner: null, repo: null, installUrl: null, githubUrl: null, evidences: [] };
  cands.sort((a, b) => CONF_RANK[a.confidence] - CONF_RANK[b.confidence]);
  const seen = new Set(), evidences = [];
  for (const c of cands) { const k = `${c.evidence}|${c.repo || ''}|${c.owner || ''}|${c.installUrl || ''}`; if (!seen.has(k)) { seen.add(k); evidences.push({ confidence: c.confidence, evidence: c.evidence, owner: c.owner, repo: c.repo, installUrl: c.installUrl }); } }
  const best = cands[0], strong = [...new Set(cands.filter(c => (c.confidence === 'high' || c.confidence === 'medium') && c.repo).map(c => c.repo.toLowerCase()))];
  const others = best.repo ? strong.filter(r => r !== best.repo.toLowerCase()) : [];
  return { ...best, evidences, ...(others.length ? { conflict: { primary: best.repo, others, message: `多源仓库冲突：${best.repo} vs ${others.join(', ')}` } } : {}) };
}
export function analyzeProvenance(home, agents) {
  home = fs.realpathSync(home);
  const filter = agents === undefined || (Array.isArray(agents) && !agents.length) ? undefined : (Array.isArray(agents) ? agents : [agents]);
  const indexes = loadProvenanceIndexes(home), warnings = [...indexes.warnings], brokenWarnings = [], brokenLinks = [];
  const centralInfo = inspectCentral(home, { allowAnomaly: true });
  if (centralInfo.anomaly) warnings.push(`中央仓库异常 ${centralInfo.root}：${centralInfo.anomaly}`);
  const centralMap = new Map(), centralRealMap = new Map();
  if (centralInfo.rootExists && !centralInfo.anomaly) for (const dir of centralSources(centralInfo.root)) { const n = path.basename(dir), r = realpathSafe(dir); centralMap.set(n, dir); if (r) centralRealMap.set(r, n); }
  const linkedBy = new Map(), dupBy = new Map(), localMap = new Map(), included = new Set(!filter || filter.some(agentReadsCentral) ? centralMap.keys() : []);
  const addLocal = (name, child, entry) => { const ex = localMap.get(name); if (!ex) localMap.set(name, { name, dir: child, platformRoots: [entry.root], platformMode: entry.mode, extraDirs: [] }); else if (!ex.platformRoots.includes(entry.root)) { ex.platformRoots.push(entry.root); ex.extraDirs.push(child); } };
  let checked = 0;
  for (const entry of platformRoots(home, filter, { allowAnomaly: true })) {
    if (entry.anomaly) { const msg = `跳过异常目录 ${entry.root}：${entry.anomaly}`; warnings.push(msg); brokenWarnings.push(msg); continue; }
    if (!statSafe(entry.root)?.isDirectory()) continue;
    checked++;
    for (const { name, file: child, dirent } of readEntries(entry.root)) {
      if (dirent ? dirent.isSymbolicLink() : statSafe(child)?.isSymbolicLink()) {
        let target; try { target = fs.readlinkSync(child); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
        const real = realpathSafe(child);
        if (!real) { brokenLinks.push({ file: child, root: entry.root, mode: entry.mode, target }); continue; }
        const direct = path.resolve(path.dirname(child), target), cName = (centralInfo.rootExists && !centralInfo.anomaly && within(direct, centralInfo.root)) ? path.relative(centralInfo.root, direct).split(path.sep)[0] : centralRealMap.get(real);
        if (cName && centralMap.has(cName)) { if (filter) included.add(cName); const l = linkedBy.get(cName) || []; if (!l.includes(entry.root)) l.push(entry.root); linkedBy.set(cName, l); }
        else if (statSafe(child, true)?.isDirectory() && name !== '.git') addLocal(name, child, entry);
      } else if ((dirent ? dirent.isDirectory() : statSafe(child)?.isDirectory()) && name !== '.git') {
        if (centralMap.has(name)) { if (filter) included.add(name); const l = dupBy.get(name) || []; if (!l.some(c => c.root === entry.root)) l.push({ root: entry.root, dir: child }); dupBy.set(name, l); }
        else addLocal(name, child, entry);
      }
    }
  }
  const memo = new Map(), resolveWithExtras = (dir, name, extraDirs) => {
    const get = d => { const k = `${realpathSafe(d) || d}|${name}`; if (!memo.has(k)) memo.set(k, resolveSkillProvenance(d, name, indexes, home)); return memo.get(k); };
    const pri = get(dir);
    return extraDirs.length && pri.confidence === 'unknown' ? extraDirs.map(get).reduce((b, c) => (CONF_RANK[c.confidence] < CONF_RANK[b.confidence] ? c : b), pri) : pri;
  };
  const skills = [
    ...[...included].sort().map(name => { const dir = centralMap.get(name), copies = dupBy.get(name) || []; return { name, location: 'central', path: dir, linkedPlatforms: linkedBy.get(name) || [], duplicateCopies: copies.map(c => c.root).sort(), ...resolveWithExtras(dir, name, copies.map(c => c.dir)) }; }),
    ...[...localMap.values()].sort((a, b) => a.name.localeCompare(b.name)).map(item => { const sortedRoots = [...item.platformRoots].sort(); return { name: item.name, location: 'platform', path: item.dir, platformRoot: sortedRoots[0], platformRoots: sortedRoots, platformMode: item.platformMode, duplicateCopies: [], ...resolveWithExtras(item.dir, item.name, item.extraDirs) }; }),
  ];
  const groupMap = new Map(), byConfidence = { high: 0, medium: 0, low: 0, unknown: 0 }; let duplicateCopyCount = 0;
  for (const s of skills) {
    byConfidence[s.confidence]++; duplicateCopyCount += s.location === 'central' ? s.duplicateCopies.length : Math.max(0, s.platformRoots.length - 1);
    const key = s.confidence === 'unknown' ? '__unknown__' : (s.repo?.toLowerCase() || s.owner?.toLowerCase() || s.installUrl?.toLowerCase() || '__unknown__'), g = groupMap.get(key);
    if (!g) groupMap.set(key, { key, label: s.confidence === 'unknown' ? '未知（本地自建或手动安装）' : (s.repo || s.owner || s.installUrl), confidence: s.confidence, owner: s.owner, repo: s.repo, installUrl: s.installUrl, githubUrl: s.githubUrl, evidences: [s.evidence], skills: [s] });
    else { if (CONF_RANK[s.confidence] < CONF_RANK[g.confidence]) g.confidence = s.confidence; g.installUrl ||= s.installUrl; g.githubUrl ||= s.githubUrl; g.repo ||= s.repo; if (!g.evidences.includes(s.evidence)) g.evidences.push(s.evidence); g.skills.push(s); }
  }
  const groups = [...groupMap.values()].map(g => ({ ...g, count: g.skills.length, githubUrl: g.repo && g.skills.length > 1 ? buildGitHubUrl(g.repo) : (g.githubUrl || (g.repo ? buildGitHubUrl(g.repo) : null)), duplicateCopyCount: g.skills.reduce((sum, s) => sum + (s.location === 'central' ? s.duplicateCopies.length : Math.max(0, s.platformRoots.length - 1)), 0) })).sort((a, b) => CONF_RANK[a.confidence] - CONF_RANK[b.confidence] || b.count - a.count || a.label.localeCompare(b.label));
  const conflicts = skills.filter(s => s.conflict).map(s => ({ skill: s.name, ...s.conflict }));
  return { central: centralInfo.root, centralExists: centralInfo.rootExists, centralAnomaly: centralInfo.anomaly || null, summary: { total: skills.length, centralCount: skills.filter(s => s.location === 'central').length, platformLocalCount: skills.filter(s => s.location === 'platform').length, duplicateCopyCount, byConfidence, groupCount: groups.length, conflictCount: conflicts.length }, groups, skills, conflicts, warnings: [...new Set(warnings)], broken: { checked, broken: brokenLinks, warnings: brokenWarnings } };
}
