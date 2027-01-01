import * as fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  stat, children, plainParents, snapshot, assertSnapshot, ancestors,
  treeSnapshot, assertTree, removeTree, dependencySnapshot,
  mountPoints, assertNoMounts, requireCentral, withLock,
} from './safety.js';

export const catalog = JSON.parse(fs.readFileSync(new URL('../agents.json', import.meta.url), 'utf8'));
export const normName = name => name.normalize('NFC').toLowerCase();

const missing = new Set(['ENOENT', 'ENOTDIR']);
const correctLink = (file, source) => stat(file)?.isSymbolicLink() && fs.readlinkSync(file) === source;

function statDetect(file) {
  try { return fs.lstatSync(file); }
  catch (error) {
    if (missing.has(error.code)) return undefined;
    throw error;
  }
}

export function allAgentIds() {
  const ids = new Set();
  for (const row of catalog.directories) for (const id of row.ids) ids.add(id);
  for (const row of catalog.project_only || []) for (const id of row.ids) ids.add(id);
  return [...ids].sort();
}

function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[a.length][b.length];
}

export function suggestAgents(input, limit = 3) {
  const q = String(input || '').trim().toLowerCase();
  if (!q) return [];
  const candidates = new Map();
  const ensure = id => {
    let entry = candidates.get(id);
    if (!entry) {
      entry = { id, path: null, isCentral: false, segments: [], labels: [] };
      candidates.set(id, entry);
    }
    return entry;
  };
  for (const row of catalog.directories) {
    const segs = row.mode === 'central'
      ? []
      : row.path.split('/').filter(s => s && s !== '.config' && s !== 'skills').map(s => s.replace(/^\./, '').toLowerCase());
    const label = String(row.agents || '').toLowerCase();
    for (const id of row.ids) {
      const entry = ensure(id);
      if (!entry.path || (entry.isCentral && row.mode !== 'central')) {
        entry.path = row.path;
        entry.isCentral = row.mode === 'central';
      }
      for (const seg of segs) if (!entry.segments.includes(seg)) entry.segments.push(seg);
      if (label && !entry.labels.includes(label)) entry.labels.push(label);
    }
  }
  for (const row of catalog.project_only || []) {
    const label = String(row.agents || '').toLowerCase();
    for (const id of row.ids) {
      const entry = ensure(id);
      if (label && !entry.labels.includes(label)) entry.labels.push(label);
    }
  }

  const scored = [];
  for (const entry of candidates.values()) {
    const id = entry.id.toLowerCase();
    let score = Infinity;
    if (entry.segments.includes(q)) score = 0;
    else if (id.startsWith(q) || q.startsWith(id)) score = 1;
    else if (id.includes(q) || entry.labels.some(l => l.includes(q))) score = 2;
    else if (editDistance(q, id) <= 2) score = 3;
    if (score < Infinity) scored.push({ id: entry.id, path: entry.path, score });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.id.length - b.id.length || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map(({ id, path: p }) => ({ id, path: p }));
}

export function unknownAgentError(id) {
  const hits = suggestAgents(id);
  if (hits.length) {
    const list = hits.map(h => (h.path ? `${h.id}（~/${h.path}）` : h.id)).join('、');
    return new Error(`未知 agent：${id}；你是不是想输入：${list}？使用 --help 查看全部平台。`);
  }
  return new Error(`未知 agent：${id}；使用 --help 查看支持的平台。`);
}

export function findProjectOnly(id) {
  return (catalog.project_only || []).find(row => row.ids.includes(id));
}

export function isCentralOnlyAgent(id) {
  const matching = catalog.directories.filter(row => row.ids.includes(id));
  return matching.length > 0 && matching.every(row => row.mode === 'central');
}

export function agentReadsCentral(id) {
  return catalog.directories.some(row => (row.mode === 'central' || row.mode === 'legacy') && row.ids.includes(id));
}

export function centralSources(central) {
  return children(central).filter(file =>
    path.basename(file) !== '.git' && !brokenLink(file) && stat(file, true)?.isDirectory()
  );
}

export function platformRoots(home, agents, options = {}) {
  const filterList = agents === undefined || (Array.isArray(agents) && !agents.length)
    ? undefined
    : (Array.isArray(agents) ? agents : [agents]);
  if (filterList) {
    const known = new Set(allAgentIds());
    for (const id of filterList) {
      if (!known.has(id)) throw unknownAgentError(id);
    }
  }
  const rows = filterList
    ? catalog.directories.filter(row => row.ids.some(id => filterList.includes(id)))
    : catalog.directories;
  const central = path.join(home, '.agents/skills');
  const map = new Map();
  for (const row of rows) {
    const parts = row.path.split('/');
    if (path.isAbsolute(row.path) || parts.includes('..') || parts.at(-1) !== 'skills') {
      throw new Error(`目录表路径无效：${row.path}`);
    }
    const root = path.join(home, row.path);
    if (row.mode === 'central' || root === central) continue;
    if (row.mode === 'link') {
      const detectPaths = row.detect?.length
        ? row.detect
        : [parts.slice(0, parts[0] === '.config' ? 2 : 1).join('/')];
      if (!detectPaths.some(rel => statDetect(path.join(home, rel)))) continue;
    } else if (row.mode === 'legacy') {
      if (!statDetect(root)) continue;
    } else {
      throw new Error(`目录表模式无效：${row.mode}（${row.path}）`);
    }
    try {
      plainParents(root, home);
    } catch (error) {
      if (options.allowAnomaly) {
        map.set(root, { root, mode: row.mode, agents: row.agents, ids: row.ids, anomaly: error.message });
        continue;
      }
      throw error;
    }
    map.set(root, { root, mode: row.mode, agents: row.agents, ids: row.ids });
  }
  return [...map.values()];
}

export function brokenLink(file) {
  if (!stat(file)?.isSymbolicLink()) return false;
  try { fs.statSync(file); return false; }
  catch (error) {
    if (missing.has(error.code) || error.code === 'ELOOP') return true;
    throw error;
  }
}

export function inspectPlatforms(home, agents) {
  home = fs.realpathSync(home);
  return platformRoots(home, agents, { allowAnomaly: true }).map(entry => {
    const rootExists = Boolean(statDetect(entry.root));
    if (entry.anomaly) {
      return { ...entry, rootExists, folders: 0, symlinks: 0 };
    }
    let folders = 0;
    let symlinks = 0;
    for (const child of rootExists ? children(entry.root) : []) {
      const info = stat(child);
      if (info?.isSymbolicLink()) symlinks++;
      else if (info?.isDirectory()) folders++;
    }
    return { ...entry, rootExists, folders, symlinks };
  });
}

export function inspectCentral(home, options = {}) {
  home = fs.realpathSync(home);
  const root = path.join(home, '.agents/skills');
  try {
    plainParents(root, home);
  } catch (error) {
    if (options.allowAnomaly) {
      return { root, rootExists: Boolean(statDetect(root)), folders: 0, anomaly: error.message };
    }
    throw error;
  }
  const rootExists = Boolean(stat(root));
  const folders = rootExists ? centralSources(root).length : 0;
  return { root, rootExists, folders };
}

function failure(error, done, active, remaining) {
  return new Error(`${error.message}\n已完成：${done.length ? done.join('；') : '无'}\n失败步骤：${active}（可能部分完成）\n未处理：${remaining.length ? remaining.join('；') : '无'}\n已删除的内容无法恢复。`, { cause: error });
}

export function scanBrokenLinks(home, agents) {
  home = fs.realpathSync(home);
  const entries = platformRoots(home, agents, { allowAnomaly: true });
  const warnings = [];
  const broken = [];
  let checked = 0;
  for (const entry of entries) {
    if (entry.anomaly) {
      warnings.push(`跳过异常目录 ${entry.root}：${entry.anomaly}`);
      continue;
    }
    if (!stat(entry.root)?.isDirectory()) continue;
    checked++;
    for (const file of children(entry.root)) {
      if (!brokenLink(file)) continue;
      try {
        broken.push({ file, root: entry.root, mode: entry.mode, target: fs.readlinkSync(file) });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
  return { checked, broken, warnings };
}

export function cleanBrokenLinks(home, agents, log = console.log, dryRun = false) {
  home = fs.realpathSync(home);
  const central = requireCentral(home);
  const execute = () => {
    const centralIdentity = snapshot(central, true);
    const points = mountPoints();
    const roots = platformRoots(home, agents).map(e => e.root).filter(root => stat(root)?.isDirectory());
    for (const root of roots) assertNoMounts(root, points);
    const guards = [...ancestors(path.dirname(central), home), ...roots.flatMap(root => ancestors(root, home))];
    const broken = roots.flatMap(root => children(root).filter(brokenLink)).map(file => snapshot(file));
    if (dryRun) {
      for (const saved of broken) log(`拟清理失效链接：${saved.file}`);
      log(`预览：检查了 ${roots.length} 个平台目录，发现 ${broken.length} 个失效链接。未修改文件。`);
      return { checked: roots.length, removed: 0 };
    }
    const done = [];
    for (let index = 0; index < broken.length; index++) {
      const saved = broken[index];
      try {
        guards.forEach(assertSnapshot);
        assertSnapshot(centralIdentity);
        plainParents(path.dirname(saved.file), home);
        assertNoMounts(path.dirname(saved.file), mountPoints());
        assertSnapshot(saved);
        if (brokenLink(saved.file)) {
          fs.unlinkSync(saved.file);
          done.push(saved.file);
          log(`已清理失效链接：${saved.file}`);
        }
      } catch (error) { throw failure(error, done, saved.file, broken.slice(index + 1).map(s => s.file)); }
    }
    log(`检查了 ${roots.length} 个平台 Skills 目录，清理了 ${done.length} 个失效链接。`);
    return { checked: roots.length, removed: done.length };
  };
  return dryRun ? execute() : withLock(home, execute);
}

export function makePlan(home, agents) {
  home = fs.realpathSync(home);
  const central = requireCentral(home);
  const sources = centralSources(central);
  if (!sources.length) throw new Error('中央仓库没有有效技能目录，禁止清空平台技能。');
  // Conservative across case-insensitive and Unicode-normalizing filesystems.
  const names = sources.map(source => normName(path.basename(source)));
  if (new Set(names).size !== names.length) throw new Error('中央技能名称存在大小写或 Unicode 冲突');
  const wantedByExact = new Map(sources.map(source => [path.basename(source), source]));
  const wantedByNorm = new Map(sources.map(source => [normName(path.basename(source)), source]));
  const points = mountPoints();
  const plans = platformRoots(home, agents).map(entry => {
    const { root, mode } = entry;
    assertNoMounts(root, points);
    const rootExists = Boolean(stat(root));
    const remove = [];
    const keptNames = new Set();
    const entries = rootExists ? children(root) : [];
    for (const child of entries) {
      const base = path.basename(child);
      if (mode === 'link') {
        const exact = wantedByExact.get(base);
        if (exact && correctLink(child, exact)) {
          keptNames.add(base);
          continue;
        }
        if (brokenLink(child) || stat(child, true)?.isDirectory()) remove.push(child);
        else if (wantedByNorm.has(normName(base))) throw new Error(`普通文件与中央技能同名，停止处理：${child}`);
      } else {
        if (brokenLink(child) || stat(child, true)?.isDirectory()) remove.push(child);
      }
    }
    const links = mode === 'link' ? sources.filter(source => !keptNames.has(path.basename(source))) : [];
    for (const child of remove) assertNoMounts(child, points, !stat(child)?.isSymbolicLink());
    const changed = mode === 'link'
      ? (!rootExists || Boolean(remove.length || links.length))
      : Boolean(remove.length);
    return {
      root, mode, agents: entry.agents, ids: entry.ids, rootExists, remove, links, changed,
      identity: snapshot(root, true), parents: ancestors(path.dirname(root), home),
      entries: entries.map(file => snapshot(file)), trees: remove.map(treeSnapshot),
    };
  });
  const roots = plans.map(p => p.root);
  if (roots.some((root, i) => roots.some((other, j) => i !== j && other.startsWith(root + path.sep)))) throw new Error('平台目录相互嵌套，停止处理');
  const doomed = plans.flatMap(item => item.remove);
  const centralState = dependencySnapshot(central, doomed);
  return { home, central, sources, centralState, centralParents: ancestors(path.dirname(central), home), plans };
}

function prepareStage(item, sources, home) {
  plainParents(path.dirname(item.root), home);
  fs.mkdirSync(path.dirname(item.root), { recursive: true });
  const parents = ancestors(path.dirname(item.root), home);
  const dir = fs.mkdtempSync(path.join(path.dirname(item.root), '.skillc-stage-'));
  const identity = snapshot(dir, true);
  const owned = new Map();
  const stage = { dir, identity, parents, owned };
  try {
    fs.chmodSync(dir, 0o700);
    stage.identity = snapshot(dir, true);
    // Include retained names to detect target-volume alias collisions before deletion.
    const sourceNames = new Set(sources.map(source => path.basename(source)));
    for (const saved of item.entries) {
      if (item.remove.includes(saved.file) || sourceNames.has(path.basename(saved.file))) continue;
      const reserved = path.join(dir, path.basename(saved.file));
      const fd = fs.openSync(reserved, 'wx', 0o600);
      fs.closeSync(fd);
      owned.set(reserved, snapshot(reserved));
    }
    for (const source of sources) {
      const staged = path.join(dir, path.basename(source));
      fs.symlinkSync(source, staged, 'dir');
      owned.set(staged, snapshot(staged));
      if (fs.realpathSync(staged) !== fs.realpathSync(source)) throw new Error(`链接验证失败：${staged}`);
    }
    return stage;
  } catch (error) {
    try { cleanupStage(stage); } catch (cleanup) { throw new AggregateError([error, cleanup], `${error.message}；临时目录保留：${dir}；${cleanup.message}`); }
    throw error;
  }
}

function cleanupStage(stage) {
  stage.parents.forEach(assertSnapshot);
  assertSnapshot(stage.identity);
  for (const [file, saved] of stage.owned) {
    stage.parents.forEach(assertSnapshot);
    assertSnapshot(stage.identity);
    assertSnapshot(saved);
    fs.unlinkSync(file);
  }
  stage.parents.forEach(assertSnapshot);
  assertSnapshot(stage.identity);
  fs.rmdirSync(stage.dir); // Unknown files are never recursively removed.
}

export function makeRemovePlan(home, agents) {
  const filterList = agents === undefined || (Array.isArray(agents) && !agents.length)
    ? undefined
    : (Array.isArray(agents) ? agents : [agents]);
  if (!filterList?.length) throw new Error('请指定至少一个要清空的平台，例如：skillc rm opencode');
  home = fs.realpathSync(home);
  const central = requireCentral(home);
  const sources = centralSources(central);
  const points = mountPoints();
  const plans = platformRoots(home, filterList).map(entry => {
    const { root, mode } = entry;
    assertNoMounts(root, points);
    const rootExists = Boolean(stat(root));
    const entries = rootExists ? children(root) : [];
    const remove = entries.filter(child => brokenLink(child) || stat(child, true)?.isDirectory());
    for (const child of remove) assertNoMounts(child, points, !stat(child)?.isSymbolicLink());
    return {
      root, mode, agents: entry.agents, ids: entry.ids, rootExists, remove,
      links: [], changed: Boolean(remove.length), removeOnly: true,
      identity: snapshot(root, true), parents: ancestors(path.dirname(root), home),
      entries: entries.map(file => snapshot(file)), trees: remove.map(treeSnapshot),
    };
  });
  const roots = plans.map(p => p.root);
  if (roots.some((root, i) => roots.some((other, j) => i !== j && other.startsWith(root + path.sep)))) throw new Error('平台目录相互嵌套，停止处理');
  const doomed = plans.flatMap(item => item.remove);
  const centralState = dependencySnapshot(central, doomed);
  return { home, central, sources, centralState, centralParents: ancestors(path.dirname(central), home), plans };
}

function executePlan(home, agents, expected, planBuilder, log = console.log) {
  home = fs.realpathSync(home);
  const stages = new Map();
  const onAbort = () => {
    for (const stage of stages.values()) {
      try { cleanupStage(stage); } catch { /* Best-effort cleanup on signal interrupt. */ }
    }
  };
  return withLock(home, () => {
    const current = planBuilder(home, agents);
    if (!isDeepStrictEqual(current, expected)) throw new Error('目录状态发生变化，请重新预览。');
    const done = [];
    const actions = current.plans.flatMap(item => [
      ...item.remove.map(file => `删除 ${file}`),
      ...item.links.map(source => `链接 ${path.join(item.root, path.basename(source))}`),
    ]);
    let active = '准备和验证全部链接';
    let attempted = false;
    let error;
    try {
      for (const item of current.plans.filter(p => p.changed && p.links.length > 0)) {
        active = `准备链接：${item.root}`;
        item.parents.forEach(assertSnapshot);
        assertSnapshot(item.identity);
        stages.set(item.root, prepareStage(item, current.sources, home));
      }
      for (const item of current.plans.filter(p => p.changed)) {
        active = `复查平台：${item.root}`;
        attempted = false;
        const stage = stages.get(item.root);
        const guard = () => {
          item.parents.forEach(assertSnapshot);
          if (stage) {
            stage.parents.forEach(assertSnapshot);
            assertSnapshot(stage.identity);
          }
          plainParents(item.root, home);
          assertSnapshot(item.identity);
          current.centralParents.forEach(assertSnapshot);
          current.centralState.forEach(assertSnapshot);
        };
        guard();
        assertNoMounts(item.root, mountPoints());
        if (!item.rootExists && item.mode === 'link' && !item.removeOnly) {
          fs.mkdirSync(item.root);
          item.identity = snapshot(item.root, true);
        }
        const remainingEntries = new Map(item.entries.map(saved => [saved.file, saved]));
        const assertLayout = () => {
          guard();
          if (!isDeepStrictEqual(children(item.root), [...remainingEntries.keys()].sort())) throw new Error(`目录状态发生变化：${item.root}`);
          remainingEntries.forEach(assertSnapshot);
        };
        assertLayout();
        item.trees.forEach(assertTree);
        const installed = new Set();
        const install = source => {
          const child = path.join(item.root, path.basename(source));
          const staged = path.join(stage.dir, path.basename(source));
          active = `链接 ${child}`;
          attempted = true;
          assertLayout();
          assertNoMounts(item.root, mountPoints());
          assertSnapshot(stage.owned.get(staged));
          if (stat(child)) throw new Error(`目标已存在，拒绝覆盖：${child}`);
          if (fs.realpathSync(staged) !== fs.realpathSync(source)) throw new Error(`中央技能已变化：${source}`);
          fs.renameSync(staged, child);
          stage.owned.delete(staged);
          remainingEntries.set(child, snapshot(child));
          if (fs.realpathSync(child) !== fs.realpathSync(source)) throw new Error(`链接验证失败：${child}`);
          done.push(active);
          log(`已连接：${child} → ${source}`);
          installed.add(source);
        };
        for (const tree of item.trees) {
          const child = tree[0].file;
          active = `删除 ${child}`;
          attempted = true;
          assertLayout();
          assertNoMounts(item.root, mountPoints());
          assertNoMounts(child, mountPoints(), !stat(child)?.isSymbolicLink());
          removeTree(tree, guard);
          remainingEntries.delete(child);
          done.push(active);
          const replacement = item.links.find(source => path.basename(source) === path.basename(child));
          if (replacement) install(replacement);
        }
        for (const source of item.links) if (!installed.has(source)) install(source);
        if (item.links.length === 0 && item.trees.length > 0) {
          log(`已清空：${item.root}（删除 ${item.trees.length} 项）`);
        }
      }
    } catch (cause) {
      const remaining = actions.filter(action => !done.includes(action) && (!attempted || action !== active));
      error = failure(cause, done, active, remaining);
    } finally {
      for (const stage of stages.values()) {
        try { cleanupStage(stage); }
        catch (cleanup) { error = new Error(`${error ? error.message + '\n' : ''}临时目录保留：${stage.dir}；${cleanup.message}`, { cause: cleanup }); }
      }
      stages.clear();
    }
    if (error) throw error;
  }, { onAbort });
}

export function applyPlan(home, agents, expected, log = console.log) {
  return executePlan(home, agents, expected, makePlan, log);
}

export function applyRemovePlan(home, agents, expected, log = console.log) {
  return executePlan(home, agents, expected, makeRemovePlan, log);
}
