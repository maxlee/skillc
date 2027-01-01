import * as fs from 'node:fs';
import path from 'node:path';
import { within, stat, children } from './safety.js';
import { agentReadsCentral, centralSources, inspectCentral, platformRoots } from './skills.js';

const UNREADABLE = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EISDIR']);
const CONFIDENCE_RANK = { high: 0, medium: 1, low: 2, unknown: 3 };
const PLACEHOLDER_OWNERS = new Set([
  'example', 'owner', 'user', 'username', 'org', 'your-org', 'your-user',
  'your-username', 'my-org', 'my-user', 'acme', 'foo', 'bar', 'placeholder', 'repo',
]);

function readTextSafe(file, maxBytes = 65536) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const info = fs.fstatSync(fd);
    if (!info.isFile()) return null;
    const size = Math.min(info.size, maxBytes);
    const buffer = Buffer.allocUnsafe(size);
    const read = fs.readSync(fd, buffer, 0, size, 0);
    return buffer.subarray(0, read).toString('utf8');
  } catch (error) {
    if (UNREADABLE.has(error.code)) return null;
    throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function readJsonSafe(file, warnings) {
  const text = readTextSafe(file, 4 * 1024 * 1024);
  if (text === null) return null;
  try { return JSON.parse(text); }
  catch (error) {
    warnings?.push(`无法解析 JSON 文件 ${file}：${error.message}`);
    return null;
  }
}

function realpathSafe(file) {
  try { return fs.realpathSync(file); }
  catch (error) {
    if (UNREADABLE.has(error.code) || error.code === 'ELOOP') return null;
    throw error;
  }
}

function stripQuotes(value) {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseGitHubRepo(raw) {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value) return null;
  value = value.replace(/^git\+/, '');
  let match = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(value);
  if (!match) match = /^(?:ssh:\/\/)?git@github\.com[:/]([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(value);
  if (!match) match = /^github:([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(value);
  if (!match) match = /^([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(value);
  if (!match) return null;
  const owner = match[1];
  const name = match[2].replace(/\.git$/i, '');
  if (!owner || !name || name === '.' || name === '..') return null;
  return { owner, repo: `${owner}/${name}` };
}

export function buildGitHubUrl(repo, skillPath, ref) {
  if (!repo) return null;
  const base = `https://github.com/${repo}`;
  if (!skillPath || typeof skillPath !== 'string') return base;
  const normalized = skillPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const dir = path.posix.basename(normalized).toLowerCase() === 'skill.md'
    ? path.posix.dirname(normalized)
    : normalized;
  if (!dir || dir === '.') return base;
  const encodedDir = dir.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return `${base}/tree/${encodeURIComponent(ref || 'main')}/${encodedDir}`;
}

export function parseFrontmatter(text) {
  if (typeof text !== 'string') return { fields: {}, metadata: {}, body: '' };
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return { fields: {}, metadata: {}, body: text };
  const raw = match[1];
  const body = text.slice(match[0].length);
  const fields = {};
  const metadata = {};
  let inMetadata = false;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = line.match(/^[ \t]*/)[0].length;
    if (inMetadata && indent >= 2) {
      const sub = /^[ \t]+([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
      if (sub) {
        const val = stripQuotes(sub[2]);
        if (val && val !== '|' && val !== '>') metadata[sub[1].toLowerCase()] = val;
      }
      continue;
    }
    if (indent === 0) {
      inMetadata = false;
      const top = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
      if (!top) continue;
      const key = top[1].toLowerCase();
      const val = stripQuotes(top[2]);
      if (key === 'metadata' && !val) {
        inMetadata = true;
      } else if (val && val !== '|' && val !== '>') {
        fields[key] = val;
      }
    }
  }
  return { fields, metadata, body };
}

function readGitRemote(dir) {
  const config = readTextSafe(path.join(dir, '.git/config'), 16384);
  if (!config) return null;
  let currentRemote = null;
  let originUrl = null;
  let fallbackUrl = null;
  for (const line of config.split(/\r?\n/)) {
    const section = /^\s*\[(.+?)\]\s*$/.exec(line);
    if (section) {
      const remoteMatch = /^remote\s+"([^"]+)"$/i.exec(section[1].trim());
      currentRemote = remoteMatch ? remoteMatch[1] : null;
      continue;
    }
    if (!currentRemote) continue;
    const urlMatch = /^\s*url\s*=\s*(.+?)\s*$/i.exec(line);
    if (!urlMatch) continue;
    const url = urlMatch[1].trim();
    if (currentRemote.toLowerCase() === 'origin') { originUrl = url; break; }
    if (!fallbackUrl) fallbackUrl = url;
  }
  return originUrl || fallbackUrl;
}

function readPackageMeta(dir) {
  const data = readJsonSafe(path.join(dir, 'package.json'));
  if (!data || typeof data !== 'object') return null;
  const repoRaw = typeof data.repository === 'string'
    ? data.repository
    : (typeof data.repository?.url === 'string' ? data.repository.url : null);
  const homepage = typeof data.homepage === 'string' ? data.homepage.trim() : null;
  const authorName = typeof data.author === 'string'
    ? data.author.trim()
    : (typeof data.author?.name === 'string' ? data.author.name.trim() : null);
  const authorUrl = typeof data.author === 'object' && typeof data.author?.url === 'string'
    ? data.author.url.trim()
    : null;
  if (!repoRaw && !homepage && !authorName && !authorUrl) return null;
  return { repoRaw, homepage, authorName, authorUrl };
}

function readPluginManifest(dir) {
  for (const rel of ['plugin.json', '.claude-plugin/plugin.json', '.gemini-plugin/plugin.json']) {
    const data = readJsonSafe(path.join(dir, rel));
    if (!data || typeof data !== 'object') continue;
    const repoRaw = typeof data.repository === 'string'
      ? data.repository
      : (typeof data.repository?.url === 'string' ? data.repository.url : null);
    const homepage = typeof data.homepage === 'string' ? data.homepage.trim() : null;
    const authorName = typeof data.author === 'string'
      ? data.author.trim()
      : (typeof data.author?.name === 'string' ? data.author.name.trim() : null);
    const authorUrl = typeof data.author === 'object' && typeof data.author?.url === 'string'
      ? data.author.url.trim()
      : null;
    const name = typeof data.name === 'string' ? data.name.trim() : null;
    return { name, repoRaw, homepage, authorName, authorUrl };
  }
  return null;
}

function fromMetaObject(meta, evidence, confidence) {
  if (!meta) return null;
  const gh = parseGitHubRepo(meta.repoRaw) || parseGitHubRepo(meta.homepage) || parseGitHubRepo(meta.authorUrl);
  if (gh) {
    return {
      confidence,
      evidence,
      owner: gh.owner,
      repo: gh.repo,
      installUrl: `https://github.com/${gh.repo}.git`,
      githubUrl: buildGitHubUrl(gh.repo),
    };
  }
  const url = meta.repoRaw || meta.homepage || meta.authorUrl || null;
  let owner = meta.authorName ? meta.authorName.replace(/<[^>]*>/g, '').trim() : null;
  if (!owner && url) {
    try { owner = new URL(url).hostname; } catch { owner = null; }
  }
  if (!owner && !url) return null;
  return { confidence, evidence, owner, repo: null, installUrl: url, githubUrl: null };
}

export function extractLicenseHolder(dir) {
  const lineRe = /^\s*(?:copyright\s+(?:\(c\)|©)\s*(?:\d{4}(?:\s*[-–,]\s*\d{4})*\s+)?|copyright\s+\d{4}(?:\s*[-–,]\s*\d{4})*\s+|©\s*\d{4}(?:\s*[-–,]\s*\d{4})*\s+)(.+)$/i;
  for (const name of ['LICENSE', 'LICENSE.txt', 'LICENSE.md']) {
    const text = readTextSafe(path.join(dir, name), 2048);
    if (!text) continue;
    for (const line of text.split(/\r?\n/)) {
      const match = lineRe.exec(line);
      if (!match) continue;
      const holder = match[1]
        .replace(/\ball\s+rights\s+reserved\.?/i, '')
        .replace(/<[^>]*>/g, '')
        .replace(/[.,;:\s]+$/, '')
        .trim();
      if (!holder || holder.length > 80 || /^\[.*\]$/.test(holder)) continue;
      if (/^(?:owner|holder|notice|law|license|permission|the\s+copyright|or\s+entity)/i.test(holder)) continue;
      if (/\bauthorized\s+by\b|\bsubject\s+to\b|\bshall\b/i.test(holder)) continue;
      return holder;
    }
  }
  return null;
}

function extractBodyRef(dir, bodyText) {
  const sources = [];
  if (bodyText) sources.push(bodyText.slice(0, 8192));
  const readme = readTextSafe(path.join(dir, 'README.md'), 8192);
  if (readme) sources.push(readme);
  for (const text of sources) {
    const cmdMatches = text.matchAll(/(?:npx\s+)?skills?\s+add\s+(?:https?:\/\/github\.com\/)?([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+)/gi);
    for (const m of cmdMatches) {
      const gh = parseGitHubRepo(m[1]);
      if (gh && !PLACEHOLDER_OWNERS.has(gh.owner.toLowerCase())) {
        return {
          confidence: 'low',
          evidence: 'body-url',
          owner: gh.owner,
          repo: gh.repo,
          installUrl: `https://github.com/${gh.repo}.git`,
          githubUrl: buildGitHubUrl(gh.repo),
        };
      }
    }
  }
  for (const text of sources) {
    const urlMatches = text.matchAll(/https?:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)/gi);
    for (const m of urlMatches) {
      const gh = parseGitHubRepo(`${m[1]}/${m[2]}`);
      if (gh && !PLACEHOLDER_OWNERS.has(gh.owner.toLowerCase())) {
        return {
          confidence: 'low',
          evidence: 'body-url',
          owner: gh.owner,
          repo: gh.repo,
          installUrl: `https://github.com/${gh.repo}.git`,
          githubUrl: buildGitHubUrl(gh.repo),
        };
      }
    }
  }
  return null;
}

export function loadProvenanceIndexes(home) {
  const warnings = [];
  const lock = new Map();
  const lockPath = path.join(home, '.agents/.skill-lock.json');
  const lockData = readJsonSafe(lockPath, warnings);
  if (lockData && typeof lockData.skills === 'object' && lockData.skills !== null) {
    for (const [name, entry] of Object.entries(lockData.skills)) {
      if (entry && typeof entry === 'object') lock.set(name, entry);
    }
  }

  const claudePlugins = new Map();
  const marketplacesPath = path.join(home, '.claude/plugins/known_marketplaces.json');
  const marketplaces = readJsonSafe(marketplacesPath, warnings) || {};
  const installedPath = path.join(home, '.claude/plugins/installed_plugins.json');
  const installed = readJsonSafe(installedPath, warnings);
  if (installed && typeof installed.plugins === 'object' && installed.plugins !== null) {
    for (const [pluginKey, records] of Object.entries(installed.plugins)) {
      const marketplace = pluginKey.includes('@') ? pluginKey.split('@').slice(1).join('@') : null;
      const mEntry = marketplace ? marketplaces[marketplace] : null;
      const mRepoRaw = mEntry?.source?.repo || mEntry?.source?.url || null;
      const mGh = parseGitHubRepo(mRepoRaw);
      for (const inst of Array.isArray(records) ? records : []) {
        if (!inst?.installPath) continue;
        const real = realpathSafe(inst.installPath);
        if (!real || !within(real, home)) continue;
        const skillsDir = path.join(real, 'skills');
        if (!stat(skillsDir)?.isDirectory()) continue;
        const manifest = readPluginManifest(real);
        const remoteGh = parseGitHubRepo(readGitRemote(real));
        const manifestGh = manifest ? (parseGitHubRepo(manifest.repoRaw) || parseGitHubRepo(manifest.homepage)) : null;
        const gh = remoteGh || manifestGh || mGh;
        for (const child of children(skillsDir)) {
          const skillName = path.basename(child);
          if (claudePlugins.has(skillName)) continue;
          claudePlugins.set(skillName, {
            pluginKey,
            marketplace,
            owner: gh?.owner || manifest?.authorName || marketplace || null,
            repo: gh?.repo || null,
            installUrl: gh ? `https://github.com/${gh.repo}.git` : (manifest?.homepage || null),
            githubUrl: gh ? buildGitHubUrl(gh.repo, null, inst.gitCommitSha) : null,
            commit: inst.gitCommitSha || null,
          });
        }
      }
    }
  }

  const geminiPlugins = new Map();
  const geminiDir = path.join(home, '.gemini/config/plugins');
  if (stat(geminiDir)?.isDirectory()) {
    for (const pluginDir of children(geminiDir)) {
      const realPlugin = realpathSafe(pluginDir);
      if (!realPlugin || !within(realPlugin, home)) continue;
      if (!stat(realPlugin)?.isDirectory()) continue;
      const skillsDir = path.join(realPlugin, 'skills');
      if (!stat(skillsDir)?.isDirectory()) continue;
      const pluginName = path.basename(pluginDir);
      const manifest = readPluginManifest(realPlugin);
      const pkgMeta = readPackageMeta(realPlugin);
      const remoteUrl = readGitRemote(realPlugin);
      const gh = parseGitHubRepo(remoteUrl)
        || (manifest ? (parseGitHubRepo(manifest.repoRaw) || parseGitHubRepo(manifest.homepage) || parseGitHubRepo(manifest.authorUrl)) : null)
        || (pkgMeta ? (parseGitHubRepo(pkgMeta.repoRaw) || parseGitHubRepo(pkgMeta.homepage)) : null);
      const owner = gh?.owner || manifest?.authorName || pkgMeta?.authorName || pluginName;
      const installUrl = gh ? `https://github.com/${gh.repo}.git` : (remoteUrl || manifest?.homepage || pkgMeta?.homepage || null);
      const githubUrl = gh ? buildGitHubUrl(gh.repo) : null;
      for (const child of children(skillsDir)) {
        const skillName = path.basename(child);
        if (geminiPlugins.has(skillName)) continue;
        geminiPlugins.set(skillName, { pluginName, owner, repo: gh?.repo || null, installUrl, githubUrl });
      }
    }
  }

  return { lock, claudePlugins, geminiPlugins, warnings };
}

function inspectAncestorRepoOrPlugin(realDir, home) {
  let current = realDir;
  for (let depth = 0; depth < 3; depth++) {
    if (!within(current, home)) break;
    const remote = readGitRemote(current);
    if (remote) {
      const gh = parseGitHubRepo(remote);
      return {
        confidence: 'high',
        evidence: 'symlink',
        owner: gh?.owner || null,
        repo: gh?.repo || null,
        installUrl: remote,
        githubUrl: gh ? buildGitHubUrl(gh.repo) : null,
      };
    }
    const manifest = fromMetaObject(readPluginManifest(current), 'symlink', 'high');
    if (manifest) return manifest;
    const pkg = fromMetaObject(readPackageMeta(current), 'symlink', 'high');
    if (pkg) return pkg;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

export function resolveSkillProvenance(skillDir, name, indexes, home) {
  const linfo = stat(skillDir);
  const isSymlink = Boolean(linfo?.isSymbolicLink());
  const rawTarget = isSymlink ? fs.readlinkSync(skillDir) : null;
  const realDir = realpathSafe(skillDir) || skillDir;

  // Tier 1 (high): .skill-lock.json
  const lockEntry = indexes.lock.get(name);
  if (lockEntry) {
    if (lockEntry.sourceType === 'github' || parseGitHubRepo(lockEntry.sourceUrl) || parseGitHubRepo(lockEntry.source)) {
      const gh = parseGitHubRepo(lockEntry.sourceUrl) || parseGitHubRepo(lockEntry.source);
      if (gh) {
        return {
          confidence: 'high',
          evidence: 'skill-lock',
          owner: gh.owner,
          repo: gh.repo,
          installUrl: lockEntry.sourceUrl || `https://github.com/${gh.repo}.git`,
          githubUrl: buildGitHubUrl(gh.repo, lockEntry.skillPath, lockEntry.commit || lockEntry.ref),
          skillPath: lockEntry.skillPath || null,
          commit: lockEntry.commit || null,
          installedAt: lockEntry.installedAt || null,
        };
      }
    }
    return {
      confidence: 'high',
      evidence: 'skill-lock',
      owner: lockEntry.source || null,
      repo: null,
      installUrl: lockEntry.sourceBaseUrl || lockEntry.sourceUrl || lockEntry.source || null,
      githubUrl: null,
      installedAt: lockEntry.installedAt || null,
    };
  }

  // Tier 1 (high): .git/config inside skill dir
  const remote = readGitRemote(realDir);
  if (remote) {
    const gh = parseGitHubRepo(remote);
    return {
      confidence: 'high',
      evidence: 'git-remote',
      owner: gh?.owner || null,
      repo: gh?.repo || null,
      installUrl: remote,
      githubUrl: gh ? buildGitHubUrl(gh.repo) : null,
    };
  }

  // Tier 1 (high): symlink target
  if (isSymlink) {
    const traced = within(realDir, home) ? inspectAncestorRepoOrPlugin(realDir, home) : null;
    if (traced) return traced;
    return {
      confidence: 'high',
      evidence: 'symlink',
      owner: 'local-symlink',
      repo: null,
      installUrl: rawTarget || realDir,
      githubUrl: null,
    };
  }

  // Tier 1 (high): Claude / Gemini plugin manifests
  const claude = indexes.claudePlugins.get(name);
  if (claude) {
    return {
      confidence: 'high',
      evidence: 'claude-plugin',
      owner: claude.owner,
      repo: claude.repo,
      installUrl: claude.installUrl || claude.pluginKey,
      githubUrl: claude.githubUrl,
      plugin: claude.pluginKey,
    };
  }
  const gemini = indexes.geminiPlugins.get(name);
  if (gemini) {
    return {
      confidence: 'high',
      evidence: 'gemini-plugin',
      owner: gemini.owner,
      repo: gemini.repo,
      installUrl: gemini.installUrl || `gemini-plugin:${gemini.pluginName}`,
      githubUrl: gemini.githubUrl,
      plugin: gemini.pluginName,
    };
  }

  // Tier 2 (medium): SKILL.md frontmatter
  const skillMdText = readTextSafe(path.join(realDir, 'SKILL.md'), 65536);
  const parsed = skillMdText ? parseFrontmatter(skillMdText) : { fields: {}, metadata: {}, body: '' };
  const lookup = keys => {
    for (const k of keys) {
      if (parsed.fields[k]) return parsed.fields[k];
      if (parsed.metadata[k]) return parsed.metadata[k];
    }
    return null;
  };
  const fmUrl = lookup(['source', 'repo', 'repository', 'github', 'homepage', 'url', 'origin']);
  const fmAuthor = lookup(['author', 'owner', 'maintainer']);
  if (fmUrl || fmAuthor) {
    const gh = parseGitHubRepo(fmUrl);
    if (gh) {
      return {
        confidence: 'medium',
        evidence: 'frontmatter',
        owner: fmAuthor || gh.owner,
        repo: gh.repo,
        installUrl: fmUrl.startsWith('http') || fmUrl.startsWith('git@') ? fmUrl : `https://github.com/${gh.repo}.git`,
        githubUrl: buildGitHubUrl(gh.repo),
      };
    }
    return {
      confidence: 'medium',
      evidence: 'frontmatter',
      owner: fmAuthor || (() => { try { return new URL(fmUrl).hostname; } catch { return null; } })(),
      repo: null,
      installUrl: fmUrl || null,
      githubUrl: null,
    };
  }

  // Tier 2 (medium): package.json
  const pkgResult = fromMetaObject(readPackageMeta(realDir), 'package-json', 'medium');
  if (pkgResult) return pkgResult;

  // Tier 3 (low): LICENSE copyright
  const holder = extractLicenseHolder(realDir);
  if (holder) {
    return {
      confidence: 'low',
      evidence: 'license',
      owner: holder,
      repo: null,
      installUrl: null,
      githubUrl: null,
    };
  }

  // Tier 3 (low): SKILL.md body / README.md install commands or GitHub URL
  const bodyRef = extractBodyRef(realDir, parsed.body);
  if (bodyRef) return bodyRef;

  // Tier 4: unknown
  return {
    confidence: 'unknown',
    evidence: 'none',
    owner: null,
    repo: null,
    installUrl: null,
    githubUrl: null,
  };
}

export function analyzeProvenance(home, agents) {
  home = fs.realpathSync(home);
  const filterList = agents === undefined || (Array.isArray(agents) && !agents.length)
    ? undefined
    : (Array.isArray(agents) ? agents : [agents]);
  const indexes = loadProvenanceIndexes(home);
  const warnings = [...indexes.warnings];
  const centralInfo = inspectCentral(home, { allowAnomaly: true });
  if (centralInfo.anomaly) warnings.push(`中央仓库异常 ${centralInfo.root}：${centralInfo.anomaly}`);

  const entries = platformRoots(home, filterList, { allowAnomaly: true });
  const includeAllCentral = !filterList || filterList.some(agentReadsCentral);

  const centralMap = new Map();
  if (centralInfo.rootExists && !centralInfo.anomaly) {
    for (const dir of centralSources(centralInfo.root)) {
      centralMap.set(path.basename(dir), dir);
    }
  }

  const linkedPlatformsBySkill = new Map();
  const duplicateCopiesByCentral = new Map();
  const includedCentralNames = new Set(includeAllCentral ? centralMap.keys() : []);
  const platformLocalMap = new Map();

  for (const entry of entries) {
    if (entry.anomaly) {
      warnings.push(`跳过异常目录 ${entry.root}：${entry.anomaly}`);
      continue;
    }
    if (!stat(entry.root)?.isDirectory()) continue;
    for (const child of children(entry.root)) {
      const info = stat(child);
      if (!info) continue;
      if (info.isSymbolicLink()) {
        const real = realpathSafe(child);
        if (real && centralInfo.rootExists && !centralInfo.anomaly && within(real, centralInfo.root)) {
          const name = path.basename(real);
          if (centralMap.has(name)) {
            if (filterList) includedCentralNames.add(name);
            const list = linkedPlatformsBySkill.get(name) || [];
            if (!list.includes(entry.root)) list.push(entry.root);
            linkedPlatformsBySkill.set(name, list);
          }
        }
      } else if (info.isDirectory()) {
        const name = path.basename(child);
        if (name === '.git') continue;
        if (centralMap.has(name)) {
          if (filterList) includedCentralNames.add(name);
          const copies = duplicateCopiesByCentral.get(name) || [];
          if (!copies.some(c => c.root === entry.root)) copies.push({ root: entry.root, dir: child });
          duplicateCopiesByCentral.set(name, copies);
        } else {
          const existing = platformLocalMap.get(name);
          if (!existing) {
            platformLocalMap.set(name, {
              name,
              dir: child,
              platformRoot: entry.root,
              platformRoots: [entry.root],
              platformMode: entry.mode,
              extraDirs: [],
            });
          } else if (!existing.platformRoots.includes(entry.root)) {
            existing.platformRoots.push(entry.root);
            existing.extraDirs.push(child);
          }
        }
      }
    }
  }

  const pickBestProvenance = (primary, candidates) => {
    let best = primary;
    for (const candidate of candidates) {
      if (CONFIDENCE_RANK[candidate.confidence] < CONFIDENCE_RANK[best.confidence]) {
        best = candidate;
      }
    }
    return best;
  };

  const skills = [];
  for (const name of [...includedCentralNames].sort()) {
    const dir = centralMap.get(name);
    const copies = duplicateCopiesByCentral.get(name) || [];
    const primaryProv = resolveSkillProvenance(dir, name, indexes, home);
    const bestProv = copies.length && primaryProv.confidence !== 'high'
      ? pickBestProvenance(primaryProv, copies.map(c => resolveSkillProvenance(c.dir, name, indexes, home)))
      : primaryProv;
    skills.push({
      name,
      location: 'central',
      path: dir,
      linkedPlatforms: linkedPlatformsBySkill.get(name) || [],
      duplicateCopies: copies.map(c => c.root).sort(),
      ...bestProv,
    });
  }
  for (const item of [...platformLocalMap.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const sortedRoots = [...item.platformRoots].sort();
    const primaryProv = resolveSkillProvenance(item.dir, item.name, indexes, home);
    const bestProv = item.extraDirs.length && primaryProv.confidence !== 'high'
      ? pickBestProvenance(primaryProv, item.extraDirs.map(d => resolveSkillProvenance(d, item.name, indexes, home)))
      : primaryProv;
    skills.push({
      name: item.name,
      location: 'platform',
      path: item.dir,
      platformRoot: sortedRoots[0],
      platformRoots: sortedRoots,
      platformMode: item.platformMode,
      duplicateCopies: [],
      ...bestProv,
    });
  }

  const groupMap = new Map();
  const byConfidence = { high: 0, medium: 0, low: 0, unknown: 0 };
  let duplicateCopyCount = 0;
  for (const skill of skills) {
    byConfidence[skill.confidence]++;
    duplicateCopyCount += skill.location === 'central'
      ? skill.duplicateCopies.length
      : Math.max(0, skill.platformRoots.length - 1);
    const key = skill.confidence === 'unknown'
      ? '__unknown__'
      : (skill.repo?.toLowerCase() || skill.owner?.toLowerCase() || skill.installUrl?.toLowerCase() || '__unknown__');
    const existing = groupMap.get(key);
    if (!existing) {
      groupMap.set(key, {
        key,
        label: skill.confidence === 'unknown'
          ? '未知（本地自建或手动安装）'
          : (skill.repo || skill.owner || skill.installUrl),
        confidence: skill.confidence,
        owner: skill.owner,
        repo: skill.repo,
        installUrl: skill.installUrl,
        githubUrl: skill.githubUrl,
        evidences: [skill.evidence],
        skills: [skill],
      });
    } else {
      if (CONFIDENCE_RANK[skill.confidence] < CONFIDENCE_RANK[existing.confidence]) {
        existing.confidence = skill.confidence;
      }
      if (!existing.installUrl && skill.installUrl) existing.installUrl = skill.installUrl;
      if (!existing.githubUrl && skill.githubUrl) existing.githubUrl = skill.githubUrl;
      if (!existing.repo && skill.repo) existing.repo = skill.repo;
      if (!existing.evidences.includes(skill.evidence)) existing.evidences.push(skill.evidence);
      existing.skills.push(skill);
    }
  }

  const groups = [...groupMap.values()]
    .map(g => {
      const groupDupCount = g.skills.reduce((sum, s) =>
        sum + (s.location === 'central' ? s.duplicateCopies.length : Math.max(0, s.platformRoots.length - 1)),
      0);
      const githubUrl = g.repo && g.skills.length > 1
        ? buildGitHubUrl(g.repo)
        : (g.githubUrl || (g.repo ? buildGitHubUrl(g.repo) : null));
      return { ...g, githubUrl, count: g.skills.length, duplicateCopyCount: groupDupCount };
    })
    .sort((a, b) =>
      CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence]
      || b.count - a.count
      || a.label.localeCompare(b.label)
    );

  return {
    central: centralInfo.root,
    centralExists: centralInfo.rootExists,
    centralAnomaly: centralInfo.anomaly || null,
    summary: {
      total: skills.length,
      centralCount: skills.filter(s => s.location === 'central').length,
      platformLocalCount: skills.filter(s => s.location === 'platform').length,
      duplicateCopyCount,
      byConfidence,
      groupCount: groups.length,
    },
    groups,
    skills,
    warnings: [...new Set(warnings)],
  };
}
