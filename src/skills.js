import * as fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { within, stat, readEntries, children, isCaseInsensitiveFs, plainParents, snapshot, assertSnapshot, ancestors, treeSnapshot, assertTree, removeTree, dependencySnapshot, mountPoints, assertNoMounts, requireCentral, withLock } from './safety.js';

export const catalog = JSON.parse(fs.readFileSync(new URL('../agents.json', import.meta.url), 'utf8'));
export const normName = name => name.normalize('NFC').toLowerCase();
const MISSING = new Set(['ENOENT', 'ENOTDIR']);
const toFilter = a => (a === undefined || (Array.isArray(a) && !a.length) ? undefined : (Array.isArray(a) ? a : [a]));
const correctLink = (file, src) => stat(file)?.isSymbolicLink() && fs.readlinkSync(file) === src;
const ALL_IDS = [...new Set([...catalog.directories, ...(catalog.project_only || [])].flatMap(r => r.ids))].sort();
const KNOWN_IDS = new Set(ALL_IDS);
const PROJECT_ONLY = new Map((catalog.project_only || []).flatMap(r => r.ids.map(id => [id, r])));
const statDetect = f => { try { return fs.lstatSync(f); } catch (e) { if (MISSING.has(e.code)) return undefined; throw e; } };
const editDist = (a, b) => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const curr = [i]; for (let j = 1; j <= b.length; j++) curr[j] = a[i - 1] === b[j - 1] ? prev[j - 1] : 1 + Math.min(prev[j], curr[j - 1], prev[j - 1]); prev = curr; }
  return prev[b.length];
};
export const allAgentIds = () => [...ALL_IDS];
export const findProjectOnly = id => PROJECT_ONLY.get(id);
export const isCentralOnlyAgent = id => { const m = catalog.directories.filter(r => r.ids.includes(id)); return m.length > 0 && m.every(r => r.mode === 'central'); };
export const agentReadsCentral = id => catalog.directories.some(r => (r.mode === 'central' || r.mode === 'legacy') && r.ids.includes(id));
export function suggestAgents(input, limit = 3) {
  const q = String(input || '').trim().toLowerCase();
  if (!q) return [];
  const map = new Map();
  for (const row of [...catalog.directories, ...(catalog.project_only || [])]) {
    const segs = row.path && row.mode !== 'central' ? row.path.split('/').filter(s => s && s !== '.config' && s !== 'skills').map(s => s.replace(/^\./, '').toLowerCase()) : [];
    const label = String(row.agents || '').toLowerCase();
    for (const id of row.ids) {
      const e = map.get(id) || map.set(id, { id, path: null, central: false, segs: [], labels: [] }).get(id);
      if (row.path && (!e.path || (e.central && row.mode !== 'central'))) { e.path = row.path; e.central = row.mode === 'central'; }
      for (const s of segs) if (!e.segs.includes(s)) e.segs.push(s);
      if (label && !e.labels.includes(label)) e.labels.push(label);
    }
  }
  return [...map.values()].map(e => {
    const id = e.id.toLowerCase();
    return { id: e.id, path: e.path, score: e.segs.includes(q) ? 0 : (id.startsWith(q) || q.startsWith(id)) ? 1 : (id.includes(q) || e.labels.some(l => l.includes(q))) ? 2 : editDist(q, id) <= 2 ? 3 : Infinity };
  }).filter(x => x.score < Infinity).sort((a, b) => a.score - b.score || a.id.length - b.id.length || a.id.localeCompare(b.id)).slice(0, limit).map(({ id, path: p }) => ({ id, path: p }));
}
export function unknownAgentError(id) {
  const hits = suggestAgents(id);
  return new Error(hits.length ? `未知 agent：${id}；你是不是想输入：${hits.map(h => (h.path ? `${h.id}（~/${h.path}）` : h.id)).join('、')}？使用 --help 查看全部平台。` : `未知 agent：${id}；使用 --help 查看支持的平台。`);
}
export function brokenLink(file) {
  if (!stat(file)?.isSymbolicLink()) return false;
  try { fs.statSync(file); return false; } catch (e) { if (MISSING.has(e.code) || e.code === 'ELOOP') return true; throw e; }
}
export const centralSources = central => readEntries(central).filter(({ name, file, dirent }) => name !== '.git' && (!dirent || dirent.isDirectory() || dirent.isSymbolicLink()) && (dirent?.isDirectory() || (!brokenLink(file) && stat(file, true)?.isDirectory()))).map(e => e.file);
export function platformRoots(home, agents, options = {}) {
  const filter = toFilter(agents);
  if (filter) for (const id of filter) if (!KNOWN_IDS.has(id)) throw unknownAgentError(id);
  const rows = filter ? catalog.directories.filter(r => r.ids.some(id => filter.includes(id))) : catalog.directories;
  const central = path.join(home, '.agents/skills'), map = new Map();
  for (const row of rows) {
    const parts = row.path.split('/');
    if (path.isAbsolute(row.path) || parts.includes('..') || parts.at(-1) !== 'skills') throw new Error(`目录表路径无效：${row.path}`);
    const root = path.join(home, row.path);
    if (row.mode === 'central' || root === central) continue;
    if (row.mode === 'link') { if (!(row.detect?.length ? row.detect : [parts.slice(0, parts[0] === '.config' ? 2 : 1).join('/')]).some(rel => statDetect(path.join(home, rel)))) continue; }
    else if (row.mode === 'legacy') { if (!statDetect(root)) continue; }
    else throw new Error(`目录表模式无效：${row.mode}（${row.path}）`);
    try { plainParents(root, home); } catch (e) { if (options.allowAnomaly) { map.set(root, { root, mode: row.mode, agents: row.agents, ids: row.ids, anomaly: e.message }); continue; } throw e; }
    map.set(root, { root, mode: row.mode, agents: row.agents, ids: row.ids });
  }
  return [...map.values()];
}
export function inspectPlatforms(home, agents) {
  home = fs.realpathSync(home);
  return platformRoots(home, agents, { allowAnomaly: true }).map(entry => {
    const rootExists = Boolean(statDetect(entry.root));
    if (entry.anomaly) return { ...entry, rootExists, folders: 0, symlinks: 0 };
    let folders = 0, symlinks = 0;
    for (const { file, dirent } of rootExists ? readEntries(entry.root) : []) {
      if (dirent ? dirent.isSymbolicLink() : stat(file)?.isSymbolicLink()) symlinks++;
      else if (dirent ? dirent.isDirectory() : stat(file)?.isDirectory()) folders++;
    }
    return { ...entry, rootExists, folders, symlinks };
  });
}
export function inspectCentral(home, options = {}) {
  home = fs.realpathSync(home);
  const root = path.join(home, '.agents/skills');
  try { plainParents(root, home); } catch (e) { if (options.allowAnomaly) return { root, rootExists: Boolean(statDetect(root)), folders: 0, anomaly: e.message }; throw e; }
  const rootExists = Boolean(stat(root));
  return { root, rootExists, folders: rootExists ? centralSources(root).length : 0 };
}
const failure = (err, done, active, remaining) => new Error(`${err.message}\n已完成：${done.length ? done.join('；') : '无'}\n失败步骤：${active}（可能部分完成）\n未处理：${remaining.length ? remaining.join('；') : '无'}\n已删除的内容无法恢复。`, { cause: err });
export function scanBrokenLinks(home, agents) {
  home = fs.realpathSync(home);
  const warnings = [], broken = []; let checked = 0;
  for (const entry of platformRoots(home, agents, { allowAnomaly: true })) {
    if (entry.anomaly) { warnings.push(`跳过异常目录 ${entry.root}：${entry.anomaly}`); continue; }
    if (!stat(entry.root)?.isDirectory()) continue;
    checked++;
    for (const { file, dirent } of readEntries(entry.root)) {
      if ((dirent && !dirent.isSymbolicLink()) || !brokenLink(file)) continue;
      try { broken.push({ file, root: entry.root, mode: entry.mode, target: fs.readlinkSync(file) }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
  }
  return { checked, broken, warnings };
}
export function cleanBrokenLinks(home, agents, log = console.log, dryRun = false) {
  home = fs.realpathSync(home);
  const central = requireCentral(home);
  const execute = () => {
    const centralId = snapshot(central, true), points = mountPoints(), centralAnc = ancestors(path.dirname(central), home);
    const roots = platformRoots(home, agents).map(e => e.root).filter(r => stat(r)?.isDirectory());
    const rootSnaps = new Map(roots.map(r => { assertNoMounts(r, points); ancestors(r, home).forEach(assertSnapshot); return [r, snapshot(r, true)]; }));
    const broken = roots.flatMap(root => readEntries(root).filter(({ file, dirent }) => (!dirent || dirent.isSymbolicLink()) && brokenLink(file)).map(({ file }) => ({ root, saved: snapshot(file) })));
    if (dryRun) {
      for (const { saved } of broken) log(`拟清理失效链接：${saved.file}`);
      log(`预览：检查了 ${roots.length} 个平台目录，发现 ${broken.length} 个失效链接。未修改文件。`);
      return { checked: roots.length, removed: 0 };
    }
    const done = [];
    for (let i = 0; i < broken.length; i++) {
      const { root, saved } = broken[i];
      try {
        centralAnc.forEach(assertSnapshot); assertSnapshot(centralId); assertSnapshot(rootSnaps.get(root)); assertSnapshot(saved);
        try { fs.statSync(saved.file); continue; } catch (e) { if (!MISSING.has(e.code) && e.code !== 'ELOOP') throw e; }
        fs.unlinkSync(saved.file); done.push(saved.file); log(`已清理失效链接：${saved.file}`);
      } catch (e) { throw failure(e, done, saved.file, broken.slice(i + 1).map(x => x.saved.file)); }
    }
    log(`检查了 ${roots.length} 个平台 Skills 目录，清理了 ${done.length} 个失效链接。`);
    return { checked: roots.length, removed: done.length };
  };
  return dryRun ? execute() : withLock(home, execute);
}
function buildPlan(home, agents, removeOnly = false) {
  home = fs.realpathSync(home);
  const central = requireCentral(home), sources = centralSources(central);
  if (!removeOnly) {
    if (!sources.length) throw new Error('中央仓库没有有效技能目录，禁止清空平台技能。');
    const names = sources.map(s => normName(path.basename(s)));
    if (new Set(names).size !== names.length) throw new Error('中央技能名称存在大小写或 Unicode 冲突');
  }
  const byExact = new Map(sources.map(s => [path.basename(s), s])), byNorm = new Map(sources.map(s => [normName(path.basename(s)), s]));
  const points = mountPoints(), fold = isCaseInsensitiveFs(home);
  const plans = platformRoots(home, agents).map(entry => {
    const { root, mode } = entry; assertNoMounts(root, points);
    const rootExists = Boolean(stat(root)), remove = [], kept = new Set(), entries = rootExists ? children(root) : [];
    for (const child of entries) {
      const base = path.basename(child);
      if (!removeOnly && mode === 'link') {
        if (byExact.has(base) && correctLink(child, byExact.get(base))) { kept.add(base); continue; }
        if (brokenLink(child) || stat(child, true)?.isDirectory()) remove.push(child);
        else if (byNorm.has(normName(base))) throw new Error(`普通文件与中央技能同名，停止处理：${child}`);
      } else if (stat(child)?.isSymbolicLink() || stat(child, true)?.isDirectory()) remove.push(child);
    }
    const links = !removeOnly && mode === 'link' ? sources.filter(s => !kept.has(path.basename(s))) : [];
    for (const c of remove) assertNoMounts(c, points, !stat(c)?.isSymbolicLink());
    const changed = !removeOnly && mode === 'link' ? (!rootExists || Boolean(remove.length || links.length)) : Boolean(remove.length);
    return { root, mode, agents: entry.agents, ids: entry.ids, rootExists, remove, links, changed, ...(removeOnly ? { removeOnly: true } : {}), identity: snapshot(root, true), parents: ancestors(path.dirname(root), home), entries: entries.map(f => snapshot(f)), trees: remove.map(treeSnapshot) };
  });
  const roots = plans.map(p => p.root);
  if (roots.some((r, i) => roots.some((o, j) => i !== j && within(o, r, fold)))) throw new Error('平台目录相互嵌套，停止处理');
  return Object.defineProperty({ home, central, sources, centralState: dependencySnapshot(central, plans.flatMap(p => p.remove)), centralParents: ancestors(path.dirname(central), home), plans }, '_points', { value: points });
}
export const makePlan = (home, agents) => buildPlan(home, agents, false);
export const makeRemovePlan = (home, agents) => {
  const filter = toFilter(agents);
  if (!filter?.length) throw new Error('请指定至少一个要清空的平台，例如：skillc rm opencode');
  return buildPlan(home, filter, true);
};
function cleanupStage(stage) {
  stage.parents.forEach(assertSnapshot); assertSnapshot(stage.identity);
  for (const [file, saved] of stage.owned) { stage.parents.forEach(assertSnapshot); assertSnapshot(stage.identity); assertSnapshot(saved); fs.unlinkSync(file); }
  stage.parents.forEach(assertSnapshot); assertSnapshot(stage.identity); fs.rmdirSync(stage.dir);
}
function prepareStage(item, realSources, home) {
  plainParents(path.dirname(item.root), home); fs.mkdirSync(path.dirname(item.root), { recursive: true });
  const parents = ancestors(path.dirname(item.root), home), dir = fs.mkdtempSync(path.join(path.dirname(item.root), '.skillc-stage-'));
  const stage = { dir, identity: snapshot(dir, true), parents, owned: new Map() };
  try {
    fs.chmodSync(dir, 0o700); stage.identity = snapshot(dir, true);
    const linkNames = new Set(item.links.map(s => path.basename(s))), removed = new Set(item.remove);
    for (const saved of item.entries) {
      const base = path.basename(saved.file);
      if (removed.has(saved.file) || linkNames.has(base)) continue;
      const reserved = path.join(dir, base);
      fs.closeSync(fs.openSync(reserved, 'wx', 0o600)); stage.owned.set(reserved, snapshot(reserved));
    }
    for (const source of item.links) {
      const staged = path.join(dir, path.basename(source));
      fs.symlinkSync(source, staged, 'dir'); stage.owned.set(staged, snapshot(staged, true));
      if (fs.realpathSync(staged) !== realSources.get(source)) throw new Error(`链接验证失败：${staged}`);
    }
    return stage;
  } catch (e) {
    try { cleanupStage(stage); } catch (ce) { throw new AggregateError([e, ce], `${e.message}；临时目录保留：${dir}；${ce.message}`); }
    throw e;
  }
}
function executePlan(home, agents, expected, planBuilder, log = console.log) {
  home = fs.realpathSync(home);
  const stages = new Map(), onAbort = () => { for (const s of stages.values()) try { cleanupStage(s); } catch { /* Best-effort cleanup. */ } };
  return withLock(home, () => {
    const current = planBuilder(home, agents);
    if (!isDeepStrictEqual(current, expected)) throw new Error('目录状态发生变化，请重新预览。');
    const points = current._points || mountPoints(), centralHops = current.centralState.hops || current.centralState;
    const realSources = new Map(current.sources.map(s => [s, fs.realpathSync(s)])), done = [];
    const actions = current.plans.flatMap(p => [...p.remove.map(f => `删除 ${f}`), ...p.links.map(s => `链接 ${path.join(p.root, path.basename(s))}`)]);
    let active = '准备和验证全部链接', attempted = false, error;
    try {
      for (const item of current.plans.filter(p => p.changed && p.links.length > 0)) {
        active = `准备链接：${item.root}`; item.parents.forEach(assertSnapshot); assertSnapshot(item.identity);
        stages.set(item.root, prepareStage(item, realSources, home));
      }
      for (const item of current.plans.filter(p => p.changed)) {
        active = `复查平台：${item.root}`; attempted = false;
        const stage = stages.get(item.root), platAnc = [...new Map([...item.parents, ...current.centralParents].map(s => [s.file, s])).values()];
        const baseGuard = () => { platAnc.forEach(assertSnapshot); if (stage) assertSnapshot(stage.identity); centralHops.forEach(assertSnapshot); };
        const fastGuard = () => { baseGuard(); assertSnapshot(item.identity); };
        fastGuard(); assertNoMounts(item.root, points);
        if (!item.rootExists && item.mode === 'link' && !item.removeOnly) { fs.mkdirSync(item.root); item.identity = snapshot(item.root, true); }
        if (stages.size > 0) item.trees.forEach(assertTree);
        let rootSnap = snapshot(item.root);
        const assertFast = () => { baseGuard(); assertSnapshot(rootSnap); };
        const linkByNorm = new Map(item.links.map(s => [normName(path.basename(s)), s])), installed = new Set();
        const install = source => {
          const base = path.basename(source), child = path.join(item.root, base), staged = path.join(stage.dir, base);
          active = `链接 ${child}`; attempted = true;
          assertFast(); assertSnapshot(stage.owned.get(staged));
          if (stat(child)) throw new Error(`目标已存在，拒绝覆盖：${child}`);
          fs.renameSync(staged, child); stage.owned.delete(staged); rootSnap = snapshot(item.root);
          if (fs.realpathSync(child) !== realSources.get(source)) throw new Error(`链接验证失败：${child}`);
          done.push(active); log(`已连接：${child} → ${source}`); installed.add(source);
        };
        for (const tree of item.trees) {
          const child = tree[0].file; active = `删除 ${child}`; attempted = true;
          assertFast(); assertNoMounts(item.root, points); assertNoMounts(child, points, !stat(child)?.isSymbolicLink());
          removeTree(tree, fastGuard, true); rootSnap = snapshot(item.root); done.push(active);
          const repl = linkByNorm.get(normName(path.basename(child)));
          if (repl && !installed.has(repl)) install(repl);
        }
        for (const s of item.links) if (!installed.has(s)) install(s);
        if (!item.links.length && item.trees.length) log(`已清空：${item.root}（删除 ${item.trees.length} 项）`);
      }
    } catch (cause) {
      error = failure(cause, done, active, actions.filter(a => !done.includes(a) && (!attempted || a !== active)));
    } finally {
      for (const s of stages.values()) try { cleanupStage(s); } catch (ce) { error = new Error(`${error ? error.message + '\n' : ''}临时目录保留：${s.dir}；${ce.message}`, { cause: ce }); }
      stages.clear();
    }
    if (error) throw error;
  }, { onAbort });
}
export const applyPlan = (home, agents, expected, log = console.log) => executePlan(home, agents, expected, makePlan, log);
export const applyRemovePlan = (home, agents, expected, log = console.log) => executePlan(home, agents, expected, makeRemovePlan, log);
