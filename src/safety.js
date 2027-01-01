import * as fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const foldKey = p => p.normalize('NFC').toLowerCase();
const isDirMode = mode => (Number(mode) & 0o170000) === 0o040000;
const bigId = info => `${info.dev}:${info.ino}`;
const ciCache = new Map();

export function within(file, root, fold = false) {
  const f = fold ? foldKey(file) : file, r = fold ? foldKey(root) : root;
  return f === r || f.startsWith(r.endsWith(path.sep) ? r : `${r}${path.sep}`);
}
export function stat(file, follow = false, big = false) {
  try { return follow ? fs.statSync(file, big ? { bigint: true } : undefined) : fs.lstatSync(file, big ? { bigint: true } : undefined); }
  catch (e) { if (e.code === 'ENOENT') return undefined; throw e; }
}
export const readEntries = dir => fs.readdirSync(dir, { withFileTypes: true }).map(entry => {
  const name = typeof entry === 'string' ? entry : entry.name;
  return { name, file: path.join(dir, name), dirent: typeof entry === 'string' ? null : entry };
}).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
export const children = dir => fs.readdirSync(dir).sort().map(name => path.join(dir, name));

export function isCaseInsensitiveFs(dir) {
  const info = stat(dir);
  if (!info) return false;
  if (ciCache.has(info.dev)) return ciCache.get(info.dev);
  let res = false;
  for (const probe of [path.resolve(dir), path.dirname(path.resolve(dir))]) {
    const base = path.basename(probe), flipped = base.replace(/[A-Za-z]/, c => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
    if (flipped === base) continue;
    const a = stat(probe), b = stat(path.join(path.dirname(probe), flipped));
    res = Boolean(a && b && a.dev === b.dev && a.ino === b.ino);
    break;
  }
  ciCache.set(info.dev, res);
  return res;
}
export function plainParents(file, home) {
  for (let p = file; ; p = path.dirname(p)) {
    if (!within(p, home)) throw new Error(`路径超出主目录：${file}`);
    const info = stat(p);
    if (info?.isSymbolicLink()) throw new Error(`目录本身或父目录是软链接：${p}`);
    if (info && !info.isDirectory()) throw new Error(`路径不是目录：${p}`);
    if (p === home) break;
  }
}
export function snapshot(file, identityOnly = false) {
  const info = stat(file, false, true);
  if (!info) return { file, absent: true };
  const val = { file, dev: String(info.dev), ino: String(info.ino), mode: String(info.mode) };
  if (!identityOnly) Object.assign(val, { size: String(info.size), mtime: String(info.mtimeNs), ctime: String(info.ctimeNs) });
  if (info.isSymbolicLink()) val.target = fs.readlinkSync(file);
  if (identityOnly) val.identityOnly = true;
  return val;
}
export function assertSnapshot(saved) {
  const info = stat(saved.file, false, true);
  if (!info) { if (!saved.absent) throw new Error(`目录状态发生变化，停止处理：${saved.file}`); return; }
  const ok = !saved.absent
    && String(info.dev) === saved.dev && String(info.ino) === saved.ino && String(info.mode) === saved.mode
    && (saved.identityOnly || (String(info.size) === saved.size && String(info.mtimeNs) === saved.mtime && String(info.ctimeNs) === saved.ctime))
    && (info.isSymbolicLink() ? fs.readlinkSync(saved.file) === saved.target : saved.target === undefined);
  if (!ok) throw new Error(`目录状态发生变化，停止处理：${saved.file}`);
}
export function ancestors(file, home) {
  plainParents(file, home);
  const res = [];
  for (let p = file; ; p = path.dirname(p)) {
    if (stat(p)) res.push(snapshot(p, true));
    if (p === home) return res;
  }
}
export function treeSnapshot(file) {
  const own = snapshot(file), res = [own];
  if (!own.absent && own.target === undefined && isDirMode(own.mode)) for (const c of children(file)) res.push(...treeSnapshot(c));
  return res;
}
export function assertTree(saved) {
  const cur = treeSnapshot(saved[0].file);
  const diff = cur.length !== saved.length || cur.some((c, i) => {
    const s = saved[i];
    return c.file !== s.file || c.absent !== s.absent || c.dev !== s.dev || c.ino !== s.ino || c.mode !== s.mode || c.size !== s.size || c.mtime !== s.mtime || c.ctime !== s.ctime || c.target !== s.target;
  });
  if (diff) throw new Error(`目录状态发生变化，停止处理：${saved[0].file}`);
}
export function removeTree(saved, guard, skipPrecheck = false) {
  if (!skipPrecheck) assertTree(saved);
  const records = new Map(saved.map(item => [item.file, item]));
  const remove = file => {
    const rec = records.get(file);
    if (rec && rec.target === undefined && isDirMode(rec.mode)) {
      guard(); assertSnapshot(rec);
      const id = snapshot(file, true);
      for (const c of children(file)) { if (!records.has(c)) throw new Error(`发现新增文件，停止处理：${c}`); remove(c); }
      guard(); assertSnapshot(id); fs.rmdirSync(file);
    } else { assertSnapshot(rec); fs.unlinkSync(file); }
  };
  remove(saved[0].file);
}
const preFold = (doomed, fold) => doomed.map(r => (fold ? foldKey(r) : r));
const hitDoomed = (cand, info, pre, fold, ids) => {
  if (pre.length) {
    const k = fold ? foldKey(cand) : cand;
    if (pre.some(r => k === r || k.startsWith(r.endsWith(path.sep) ? r : `${r}${path.sep}`))) return true;
  }
  return Boolean(info && ids?.size && ids.has(bigId(info)));
};
export function tracePath(file, doomed = [], opts = {}) {
  const fold = opts.fold ?? (doomed.length ? isCaseInsensitiveFs(path.dirname(file)) : false);
  const pre = opts.pre ?? preFold(doomed, fold), ids = opts.doomedIds, hops = [];
  let pending = path.resolve(file).split(path.sep).filter(Boolean), current = path.parse(file).root, followed = 0;
  while (pending.length) {
    const part = pending.shift();
    if (part === '.') continue;
    if (part === '..') { current = path.dirname(current); continue; }
    const cand = path.join(current, part), info = stat(cand, false, true);
    if (hitDoomed(cand, info, pre, fold, ids)) throw new Error(`中央仓库依赖待清理内容：${cand}`);
    if (!info) return { resolved: cand, exists: false, hops };
    if (info.isSymbolicLink()) {
      if (++followed > 40) throw new Error(`软链接循环或层数过多：${file}`);
      const saved = snapshot(cand);
      hops.push(saved);
      if (path.isAbsolute(saved.target)) current = path.parse(saved.target).root;
      pending = [...saved.target.split(path.sep).filter(Boolean), ...pending];
    } else {
      if (pending.length && !info.isDirectory()) throw new Error(`链接中间路径不是目录：${cand}`);
      current = cand;
    }
  }
  return { resolved: current, exists: true, hops };
}
export function dependencySnapshot(central, doomed, ignoreTop = new Set(['.git'])) {
  const fold = isCaseInsensitiveFs(central), pre = preFold(doomed, fold);
  const doomedIds = new Set(doomed.map(r => stat(r, false, true)).filter(Boolean).map(bigId));
  const overlap = doomed.some(d => within(central, d, fold) || within(d, central, fold));
  const records = new Map(), hops = new Map(), visited = new Set(), opts = { fold, pre, doomedIds };
  const addHop = s => { records.set(s.file, s); hops.set(s.file, s); };
  const visit = (file, isRoot = false, isLink = null) => {
    const needTrace = isRoot || overlap || isLink === true || (isLink === null && stat(file)?.isSymbolicLink());
    const traced = needTrace ? tracePath(file, doomed, opts) : null;
    if (traced) traced.hops.forEach(addHop);
    const own = snapshot(file);
    if (!needTrace && !own.absent && doomedIds.has(`${own.dev}:${own.ino}`)) throw new Error(`中央仓库依赖待清理内容：${file}`);
    const target = traced ? traced.resolved : file, res = traced ? snapshot(target) : own;
    if (traced) { addHop(own); addHop(res); } else records.set(file, own);
    if ((traced && !traced.exists) || res.absent || res.target !== undefined || !isDirMode(res.mode) || visited.has(target)) return;
    visited.add(target);
    for (const e of readEntries(target)) if (!isRoot || !ignoreTop.has(e.name)) visit(e.file, false, e.dirent ? e.dirent.isSymbolicLink() : null);
  };
  visit(central, true, null);
  return Object.defineProperty([...records.values()], 'hops', { value: [...hops.values()] });
}
export function parseMounts(text, platform) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) throw new Error('无法解析挂载列表');
  return trimmed.split('\n').map(line => {
    const f = platform === 'linux' ? line.split(' ') : null;
    const point = f ? (/^\d+$/.test(f[0]) && line.includes(' - ') && f.length >= 10 ? f[4].replace(/\\([0-7]{3})/g, (_, c) => String.fromCharCode(parseInt(c, 8))) : null) : (platform === 'darwin' ? /^.+? on (\/.*) \([^()]*\)$/.exec(line)?.[1] : null);
    if (!point || !path.isAbsolute(point)) throw new Error('无法解析挂载列表');
    return path.normalize(point);
  });
}
export function mountPoints() {
  if (process.platform === 'linux') return parseMounts(fs.readFileSync('/proc/self/mountinfo', 'utf8'), 'linux');
  if (process.platform === 'darwin') return parseMounts(execFileSync('/sbin/mount', { encoding: 'utf8', timeout: 5000, maxBuffer: 4 * 1024 * 1024 }), 'darwin');
  throw new Error('只支持 macOS 和 Linux，无法确认挂载点');
}
export function assertNoMounts(root, points, recursive = false) {
  if (points.some(p => p === root || (recursive && within(p, root)))) throw new Error(`待处理路径包含挂载点：${root}`);
  const info = stat(root);
  if (!info || info.isSymbolicLink()) return;
  const parent = fs.statSync(path.dirname(root));
  if (info.isDirectory() && (info.dev !== parent.dev || info.ino === parent.ino)) throw new Error(`待处理路径是挂载点：${root}`);
}
export function requireCentral(home) {
  const central = path.join(home, '.agents/skills');
  plainParents(central, home);
  if (!stat(central)?.isDirectory()) throw new Error(`中央仓库不存在，请先准备：${central}`);
  return central;
}
export function withLock(home, work, options = {}) {
  requireCentral(home);
  const lock = path.join(home, '.agents/.skillc.lock'), parents = ancestors(path.dirname(lock), home);
  let fd, identity, result, failure, closed = false;
  try { fd = fs.openSync(lock, 'wx', 0o600); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    let owner = '持有进程未知';
    if (stat(lock)?.isFile()) try { const s = JSON.parse(fs.readFileSync(lock, 'utf8')); owner = `PID ${s.pid}，开始时间 ${s.started}`; } catch { /* Preserve unreadable locks. */ }
    throw new Error(`已有运行锁：${lock}（${owner}）。确认无运行中的 skillc 后，人工处理遗留锁。`);
  }
  const release = () => {
    if (!closed) { closed = true; fs.closeSync(fd); }
    if (identity) { const s = identity; identity = undefined; parents.forEach(assertSnapshot); assertSnapshot(s); fs.unlinkSync(lock); }
  };
  const onSig = code => () => { try { options.onAbort?.(); } catch (err) { console.error(`中断清理失败：${err.message}`); } try { release(); } catch (err) { console.error(`运行锁保留：${lock}；${err.message}`); } process.exit(code); };
  const onInt = onSig(130), onTerm = onSig(143);
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, started: new Date().toISOString() }) + '\n');
    identity = snapshot(lock);
    const opened = fs.fstatSync(fd, { bigint: true });
    if (identity.dev !== String(opened.dev) || identity.ino !== String(opened.ino)) { identity = undefined; throw new Error(`运行锁被替换，停止处理：${lock}`); }
    process.once('SIGINT', onInt); process.once('SIGTERM', onTerm);
    result = work();
  } catch (e) { failure = e; } finally {
    process.off('SIGINT', onInt); process.off('SIGTERM', onTerm);
    try { release(); } catch (e) { failure = new Error(`${failure ? failure.message + '\n' : ''}运行锁保留：${lock}；${e.message}`, { cause: e }); }
  }
  if (failure) throw failure;
  return result;
}
