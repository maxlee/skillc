import * as fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';

export const within = (file, root) => file === root || file.startsWith(`${root}${path.sep}`);
export function stat(file, follow = false) {
  try { return follow ? fs.statSync(file) : fs.lstatSync(file); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
export const children = dir => fs.readdirSync(dir).sort().map(name => path.join(dir, name));
export function plainParents(file, home) {
  for (let parent = file; ; parent = path.dirname(parent)) {
    if (!within(parent, home)) throw new Error(`路径超出主目录：${file}`);
    const info = stat(parent);
    if (info?.isSymbolicLink()) throw new Error(`目录本身或父目录是软链接：${parent}`);
    if (info && !info.isDirectory()) throw new Error(`路径不是目录：${parent}`);
    if (parent === home) break;
  }
}
export function snapshot(file, identityOnly = false) {
  let info;
  try { info = fs.lstatSync(file, { bigint: true }); }
  catch (error) { if (error.code === 'ENOENT') return { file, absent: true }; throw error; }
  const value = { file, dev: String(info.dev), ino: String(info.ino), mode: String(info.mode) };
  if (!identityOnly) Object.assign(value, { size: String(info.size), mtime: String(info.mtimeNs), ctime: String(info.ctimeNs) });
  if (info.isSymbolicLink()) value.target = fs.readlinkSync(file);
  if (identityOnly) value.identityOnly = true;
  return value;
}
export function assertSnapshot(saved) {
  if (!isDeepStrictEqual(snapshot(saved.file, saved.identityOnly), saved)) {
    throw new Error(`目录状态发生变化，停止处理：${saved.file}`);
  }
}
export function ancestors(file, home) {
  plainParents(file, home);
  const result = [];
  for (let p = file; ; p = path.dirname(p)) {
    if (stat(p)) result.push(snapshot(p, true));
    if (p === home) return result;
  }
}
export function treeSnapshot(file) {
  const result = [snapshot(file)];
  if (stat(file)?.isDirectory()) for (const child of children(file)) result.push(...treeSnapshot(child));
  return result;
}
export function assertTree(saved) {
  if (!isDeepStrictEqual(treeSnapshot(saved[0].file), saved)) {
    throw new Error(`目录状态发生变化，停止处理：${saved[0].file}`);
  }
}
// Check each entry again, without following directory links. New children cause
// rmdir to fail rather than being swept up by an unbounded recursive rm.
export function removeTree(saved, guard) {
  assertTree(saved);
  const records = new Map(saved.map(item => [item.file, item]));
  function remove(file) {
    guard();
    assertSnapshot(records.get(file));
    if (stat(file)?.isDirectory()) {
      const identity = snapshot(file, true);
      for (const child of children(file)) {
        if (!records.has(child)) throw new Error(`发现新增文件，停止处理：${child}`);
        remove(child);
      }
      guard();
      assertSnapshot(identity);
      fs.rmdirSync(file);
    } else {
      fs.unlinkSync(file);
    }
  }
  remove(saved[0].file);
}

// Resolve component by component: preserve every intermediate symlink, including
// links in ancestor components and relative targets containing "..".
export function tracePath(file, doomed = []) {
  let pending = path.resolve(file).split(path.sep).filter(Boolean);
  let current = path.parse(file).root;
  const hops = [];
  let followed = 0;
  while (pending.length) {
    const part = pending.shift();
    if (part === '.') continue;
    if (part === '..') { current = path.dirname(current); continue; }
    const candidate = path.join(current, part);
    if (doomed.some(root => within(candidate, root))) throw new Error(`中央仓库依赖待清理内容：${candidate}`);
    const info = stat(candidate);
    if (!info) return { resolved: candidate, exists: false, hops };
    if (info.isSymbolicLink()) {
      if (++followed > 40) throw new Error(`软链接循环或层数过多：${file}`);
      const saved = snapshot(candidate);
      hops.push(saved);
      const target = saved.target;
      if (path.isAbsolute(target)) current = path.parse(target).root;
      pending = [...target.split(path.sep).filter(Boolean), ...pending];
    } else {
      if (pending.length && !info.isDirectory()) throw new Error(`链接中间路径不是目录：${candidate}`);
      current = candidate;
    }
  }
  return { resolved: current, exists: true, hops };
}

export function dependencySnapshot(central, doomed, ignoreTopNames = new Set(['.git'])) {
  const records = new Map();
  const visited = new Set();
  function visit(file, isRoot = false) {
    const traced = tracePath(file, doomed);
    for (const hop of traced.hops) records.set(hop.file, hop);
    const own = snapshot(file);
    records.set(file, own);
    const resolved = traced.resolved;
    records.set(resolved, snapshot(resolved));
    if (!traced.exists) return;
    if (!stat(resolved)?.isDirectory() || visited.has(resolved)) return;
    visited.add(resolved);
    for (const child of children(resolved)) {
      if (isRoot && ignoreTopNames.has(path.basename(child))) continue;
      visit(child, false);
    }
  }
  visit(central, true);
  return [...records.values()];
}

export function parseMounts(text, platform) {
  const lines = text.trim().split('\n');
  return lines.map(line => {
    let point;
    if (platform === 'linux') {
      const fields = line.split(' ');
      if (!/^\d+$/.test(fields[0]) || !line.includes(' - ') || fields.length < 10) throw new Error('无法解析挂载列表');
      point = fields[4].replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8)));
    } else if (platform === 'darwin') {
      point = /^.+? on (\/.*) \([^()]*\)$/.exec(line)?.[1];
    }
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
  if (points.some(point => point === root || (recursive && within(point, root)))) throw new Error(`待处理路径包含挂载点：${root}`);
  const info = stat(root);
  if (!info || info.isSymbolicLink()) return;
  const parent = fs.statSync(path.dirname(root));
  if (info.isDirectory() && (info.dev !== parent.dev || info.ino === parent.ino && info.dev === parent.dev)) throw new Error(`待处理路径是挂载点：${root}`);
}

export function requireCentral(home) {
  const central = path.join(home, '.agents/skills');
  plainParents(central, home);
  if (!stat(central)?.isDirectory()) throw new Error(`中央仓库不存在，请先准备：${central}`);
  return central;
}
export function withLock(home, work, options = {}) {
  requireCentral(home);
  const lock = path.join(home, '.agents/.skillc.lock');
  const parents = ancestors(path.dirname(lock), home);
  let fd;
  try { fd = fs.openSync(lock, 'wx', 0o600); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let owner = '持有进程未知';
    if (stat(lock)?.isFile()) {
      try { const saved = JSON.parse(fs.readFileSync(lock, 'utf8')); owner = `PID ${saved.pid}，开始时间 ${saved.started}`; } catch { /* Preserve unreadable locks. */ }
    }
    throw new Error(`已有运行锁：${lock}（${owner}）。确认无运行中的 skillc 后，人工处理遗留锁。`);
  }
  let identity;
  let result;
  let failure;
  let fdOpen = true;
  let released = false;
  const closeFd = () => {
    if (fdOpen) { fdOpen = false; fs.closeSync(fd); }
  };
  const releaseLock = () => {
    if (released) return;
    released = true;
    closeFd();
    if (identity) {
      parents.forEach(assertSnapshot);
      assertSnapshot(identity);
      fs.unlinkSync(lock);
    }
  };
  const onSignal = code => {
    try { options.onAbort?.(); } catch (abortError) { console.error(`中断清理失败：${abortError.message}`); }
    try { releaseLock(); } catch (lockError) { console.error(`运行锁保留：${lock}；${lockError.message}`); }
    process.exit(code);
  };
  const onSigint = () => onSignal(130);
  const onSigterm = () => onSignal(143);
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, started: new Date().toISOString() }) + '\n');
    identity = snapshot(lock);
    const opened = fs.fstatSync(fd, { bigint: true });
    if (identity.dev !== String(opened.dev) || identity.ino !== String(opened.ino)) {
      identity = undefined;
      throw new Error(`运行锁被替换，停止处理：${lock}`);
    }
    process.once('SIGINT', onSigint);
    process.once('SIGTERM', onSigterm);
    result = work();
  } catch (error) { failure = error; }
  finally {
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
    try {
      releaseLock();
    } catch (error) {
      failure = new Error(`${failure ? failure.message + '\n' : ''}运行锁保留：${lock}；${error.message}`, { cause: error });
    }
  }
  if (failure) throw failure;
  return result;
}
