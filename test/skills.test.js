import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import fsDefault from 'node:fs';
import cpDefault from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { within, withLock, parseMounts, assertNoMounts } from '../src/safety.js';
import { catalog, allAgentIds, suggestAgents, makePlan, applyPlan, makeRemovePlan, applyRemovePlan, platformRoots, brokenLink, inspectPlatforms } from '../src/skills.js';
import { parseGitRepo, parseGitHubRepo, parseFrontmatter, buildGitHubUrl, buildRepoUrl, extractLicenseHolder, gitTreeSha, analyzeProvenance } from '../src/provenance.js';
import { displayWidth, shortPath, renderBox, renderBar, truncateVisual, wrapTokens, renderGrid, renderTable, createTheme, shouldUseColor, stripAnsi } from '../src/ui.js';
import { run } from '../src/cli.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8'));
const bin = Object.keys(pkg.bin)[0];

function fixture(t) {
  const base = fs.realpathSync(tmpdir());
  const home = fs.mkdtempSync(path.join(base, 'skillc-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const central = path.join(home, '.agents/skills');
  const target = path.join(home, '.trae/skills');
  fs.mkdirSync(central, { recursive: true });
  fs.mkdirSync(target, { recursive: true });
  for (const name of ['skill-a', 'skill-b']) fs.mkdirSync(path.join(central, name));
  fs.writeFileSync(path.join(central, 'skill-a/SKILL.md'), 'content');
  fs.writeFileSync(path.join(central, 'notes.txt'), 'central notes');
  const output = [];
  const cli = (args, options = {}) => run(args, { home, log: text => output.push(text), ...options });
  return { home, central, target, cli, output };
}

const lexists = file => {
  try { fs.lstatSync(file); return true; }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
};

test('default summary counts directories and symlinks separately and labels link vs legacy', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.target, 'local/nested'), { recursive: true });
  fs.mkdirSync(path.join(f.target, '.hidden'));
  fs.writeFileSync(path.join(f.target, 'notes'), 'keep');
  fs.symlinkSync(path.join(f.central, 'skill-a'), path.join(f.target, 'valid'));
  fs.symlinkSync('notes', path.join(f.target, 'file-link'));
  fs.symlinkSync('missing', path.join(f.target, 'broken'));
  fs.symlinkSync('loop', path.join(f.target, 'loop'));
  fs.mkdirSync(path.join(f.home, '.claude'));
  fs.mkdirSync(path.join(f.home, '.cursor')); // legacy without skills/ should not appear
  fs.mkdirSync(path.join(f.home, '.codex/skills/old'), { recursive: true }); // legacy with skills/ should appear
  const before = fs.readdirSync(f.target);
  await f.cli([]);
  const text = f.output.join('\n');
  assert.match(text, /中央仓库.*~\/\.agents\/skills.*2 个技能/);
  assert.match(text, /发现平台\s+3 个（2 个同步链接 · 1 个历史遗留）/);
  assert.match(text, /平台 ID\s+平台目录\s+模式\s+文件夹\s+软链接\s+状态/);
  assert.match(text, /trae\s+~\/\.trae\/skills\s+同步链接\s+2\s+4\s+正常/);
  assert.match(text, /claude-code\s+~\/\.claude\/skills\s+同步链接\s+0\s+0\s+未创建/);
  assert.match(text, /codex\s+~\/\.codex\/skills\s+历史遗留\s+1\s+0\s+有残留/);
  assert.doesNotMatch(text, /\.cursor/);
  assert.doesNotMatch(text, /建立软链接|\/nested|\/valid/);
  assert.deepEqual(fs.readdirSync(f.target), before);
  assert.equal(lexists(path.join(f.home, '.claude/skills')), false);
});

test('statistics work independently of central repository and apply conflicts', async t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.target, 'skill-a'), 'conflicting file');
  await f.cli([]);
  assert.match(f.output.join('\n'), /~\/\.trae\/skills\s+同步链接\s+0\s+0\s+正常/);
  fs.renameSync(f.central, `${f.central}-moved`);
  f.output.length = 0;
  await f.cli([]);
  const moved = f.output.join('\n');
  assert.match(moved, /中央仓库.*~\/\.agents\/skills.*尚未创建/);
  assert.match(moved, /发现平台\s+1 个/);
  assert.equal(fs.readFileSync(path.join(f.target, 'skill-a'), 'utf8'), 'conflicting file');
});

test('central count and apply ignore .git, files, broken links and nested directories', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.central, '.git/objects'), { recursive: true });
  fs.mkdirSync(path.join(f.central, '.hidden'));
  fs.mkdirSync(path.join(f.central, 'skill-a/nested'));
  fs.symlinkSync('skill-a', path.join(f.central, 'linked-skill'));
  fs.symlinkSync('notes.txt', path.join(f.central, 'file-link'));
  fs.symlinkSync('missing', path.join(f.central, 'broken'));
  fs.symlinkSync('loop', path.join(f.central, 'loop'));
  await f.cli([]);
  assert.match(f.output.join('\n'), /中央仓库.*~\/\.agents\/skills.*4 个技能/);
  fs.unlinkSync(path.join(f.central, 'loop'));
  await f.cli(['sync', 'trae', '--yes']);
  assert.equal(lexists(path.join(f.target, '.git')), false);
  assert.equal(lexists(path.join(f.target, '.hidden')), true);
});

test('preview, root preservation, cleanup, individual links and idempotence', async t => {
  const f = fixture(t);
  const inode = fs.statSync(f.target).ino;
  fs.mkdirSync(path.join(f.target, '.old/nested'), { recursive: true });
  fs.writeFileSync(path.join(f.target, '.old/nested/data'), 'old');
  fs.writeFileSync(path.join(f.target, 'local.txt'), 'keep');
  await f.cli([]);
  assert.ok(lexists(path.join(f.target, '.old')));
  await f.cli(['sync', 'trae', '--yes']);
  assert.equal(fs.statSync(f.target).ino, inode);
  assert.equal(fs.lstatSync(f.target).isSymbolicLink(), false);
  assert.equal(lexists(path.join(f.target, '.old')), false);
  assert.equal(lexists(path.join(f.target, 'notes.txt')), false);
  assert.equal(fs.readFileSync(path.join(f.target, 'local.txt'), 'utf8'), 'keep');
  for (const name of ['skill-a', 'skill-b']) {
    assert.equal(fs.readlinkSync(path.join(f.target, name)), path.join(f.central, name));
  }
  assert.equal(fs.readFileSync(path.join(f.target, 'skill-a/SKILL.md'), 'utf8'), 'content');
  const linkInode = fs.lstatSync(path.join(f.target, 'skill-a')).ino;
  await f.cli(['sync', 'trae', '--yes']);
  assert.equal(fs.lstatSync(path.join(f.target, 'skill-a')).ino, linkInode);
});

test('legacy directories are cleaned without rebuilding symlinks or creating absent dirs', async t => {
  const f = fixture(t);
  const legacyPaths = [
    '.codex/skills',
    '.cursor/skills',
    '.kilocode/skills',
    '.clawdbot/skills',
  ];
  for (const rel of legacyPaths) {
    const dir = path.join(f.home, rel);
    fs.mkdirSync(path.join(dir, 'old-skill'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'old-skill/file'), 'remove');
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'stay');
    fs.symlinkSync(path.join(f.central, 'skill-a'), path.join(dir, 'skill-a'));
  }
  fs.mkdirSync(path.join(f.home, '.opencode')); // no skills/ subdir
  await f.cli(['sync', '--dry-run']);
  assert.match(f.output.join('\n'), /历史遗留 ~\/\.codex\/skills （仅清理，不重建软链）/);
  await f.cli(['sync', '--yes']);
  for (const rel of legacyPaths) {
    const dir = path.join(f.home, rel);
    assert.deepEqual(fs.readdirSync(dir), ['keep.txt']);
    assert.equal(fs.readFileSync(path.join(dir, 'keep.txt'), 'utf8'), 'stay');
  }
  assert.equal(lexists(path.join(f.home, '.config/opencode/skills')), false);
  // Active link platform still gets symlinks
  assert.equal(fs.readlinkSync(path.join(f.target, 'skill-a')), path.join(f.central, 'skill-a'));
});

test('confirmation cancellation, acceptance, and non-TTY rejection', async t => {
  const f = fixture(t);
  await f.cli(['sync'], { ask: async () => false });
  assert.equal(lexists(path.join(f.target, 'skill-a')), false);
  await f.cli(['sync'], { ask: async () => true });
  assert.ok(lexists(path.join(f.target, 'skill-a')));
  if (!process.stdin.isTTY) {
    fs.mkdirSync(path.join(f.target, 'extra'));
    await assert.rejects(f.cli(['sync']), /非交互终端无法确认/);
  }
});

test('check is strictly read-only while check --clean removes broken links across agents', async t => {
  const f = fixture(t);
  const other = path.join(f.home, '.claude/skills');
  fs.mkdirSync(other, { recursive: true });
  await f.cli(['sync', '--yes']);
  fs.rmdirSync(path.join(f.central, 'skill-b'));
  fs.mkdirSync(path.join(f.central, 'new'));
  fs.mkdirSync(path.join(f.target, 'local'));
  fs.symlinkSync('missing', path.join(f.target, 'local/nested'));
  fs.writeFileSync(path.join(f.target, 'file'), 'keep');
  fs.symlinkSync('file', path.join(f.target, 'file-link'));
  fs.symlinkSync('missing', path.join(f.central, 'central-broken'));

  // Default check is read-only: reports broken links, creates no lock, deletes nothing
  const report = await f.cli(['check']);
  assert.equal(report.broken.broken.length, 2);
  assert.equal(lexists(path.join(f.target, 'skill-b')), true);
  assert.equal(lexists(path.join(f.home, '.agents/.skillc.lock')), false);
  assert.match(f.output.join('\n'), /skillc rm --broken/);

  // Explicit clean removes only broken direct links
  assert.deepEqual(await f.cli(['rm', '--broken']), { checked: 2, removed: 2 });
  for (const root of [f.target, other]) {
    assert.equal(lexists(path.join(root, 'skill-b')), false);
    assert.ok(lexists(path.join(root, 'skill-a')));
    assert.equal(lexists(path.join(root, 'new')), false);
  }
  assert.ok(lexists(path.join(f.target, 'local/nested')));
  assert.ok(lexists(path.join(f.central, 'central-broken')));
  assert.equal(fs.readFileSync(path.join(f.target, 'file-link'), 'utf8'), 'keep');
  assert.deepEqual(await f.cli(['rm', '--broken']), { checked: 2, removed: 0 });
});

test('exact agent selection, multiple --agent flags, relative broken links, cycles and no match', async t => {
  const f = fixture(t);
  const other = path.join(f.home, '.trae-cn/skills');
  const third = path.join(f.home, '.claude/skills');
  fs.mkdirSync(other, { recursive: true });
  fs.mkdirSync(third, { recursive: true });
  fs.symlinkSync('missing', path.join(other, 'broken'));
  fs.symlinkSync('../../.agents/skills/deleted', path.join(f.target, 'relative'));
  fs.symlinkSync('b', path.join(f.target, 'a'));
  fs.symlinkSync('a', path.join(f.target, 'b'));
  assert.deepEqual(await f.cli(['rm', '--broken', 'trae']), { checked: 1, removed: 3 });
  await f.cli(['sync', 'trae', 'claude-code', '--yes']);
  assert.deepEqual(fs.readdirSync(other), ['broken']);
  assert.equal(fs.readlinkSync(path.join(third, 'skill-a')), path.join(f.central, 'skill-a'));
  assert.deepEqual(await f.cli(['rm', '--broken', 'cursor']), { checked: 0, removed: 0 });
  await f.cli(['sync', 'codex', '--yes']);
  assert.equal(fs.readFileSync(path.join(f.central, 'notes.txt'), 'utf8'), 'central notes');
  await f.cli(['sync', 'eve', '--dry-run']);
  assert.match(f.output.join('\n'), /仅项目级平台/);
});

test('exact detect prevents creating antigravity dir when only ~/.gemini exists', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.home, '.gemini'));
  await f.cli(['sync', 'antigravity', '--yes']);
  assert.equal(lexists(path.join(f.home, '.gemini/config/skills')), false);
  fs.mkdirSync(path.join(f.home, '.gemini/antigravity'));
  await f.cli(['sync', 'antigravity', '--yes']);
  assert.equal(fs.readlinkSync(path.join(f.home, '.gemini/config/skills/skill-a')), path.join(f.central, 'skill-a'));
});

test('old and dangling links removed without touching external targets', async t => {
  const f = fixture(t);
  const external = path.join(f.home, 'external');
  fs.mkdirSync(external);
  fs.writeFileSync(path.join(external, 'keep'), 'keep');
  fs.symlinkSync(external, path.join(f.target, 'old'));
  fs.symlinkSync('missing', path.join(f.target, 'skill-a'));
  fs.symlinkSync(external, path.join(f.central, 'external-skill'));
  await f.cli(['sync', '--yes']);
  assert.equal(fs.readFileSync(path.join(external, 'keep'), 'utf8'), 'keep');
  assert.equal(fs.readlinkSync(path.join(f.target, 'external-skill')), path.join(f.central, 'external-skill'));
  assert.equal(fs.readlinkSync(path.join(f.target, 'skill-a')), path.join(f.central, 'skill-a'));
});

test('file collisions (including case-variant names) block in makePlan and dry-run', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.target, 'old'));
  fs.writeFileSync(path.join(f.target, 'skill-a'), 'important');
  await assert.rejects(f.cli(['sync', '--yes']), /同名/);
  assert.ok(lexists(path.join(f.target, 'old')));
  fs.unlinkSync(path.join(f.target, 'skill-a'));
  fs.writeFileSync(path.join(f.target, 'SKILL-A'), 'important');
  await assert.rejects(f.cli(['sync', 'trae', '--dry-run']), /同名/);
  assert.equal(fs.readFileSync(path.join(f.target, 'SKILL-A'), 'utf8'), 'important');
});

test('case-variant symlink is replaced with exact canonical name instead of being dropped', async t => {
  const f = fixture(t);
  fs.symlinkSync(path.join(f.central, 'skill-a'), path.join(f.target, 'SKILL-A'));
  await f.cli(['sync', 'trae', '--yes']);
  const names = fs.readdirSync(f.target);
  assert.ok(names.includes('skill-a'), `expected exact skill-a in ${JSON.stringify(names)}`);
  assert.ok(names.includes('skill-b'));
  assert.equal(names.includes('SKILL-A'), false);
  assert.equal(fs.readlinkSync(path.join(f.target, 'skill-a')), path.join(f.central, 'skill-a'));
});

test('central dependencies block destructive cleanup', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.target, 'unique'));
  fs.symlinkSync(path.join(f.target, 'unique'), path.join(f.central, 'dependency'));
  await assert.rejects(f.cli(['sync', '--yes']), /中央仓库依赖/);
  assert.ok(lexists(path.join(f.target, 'unique')));
});

test('symlinked root degrades gracefully in read-only modes but blocks writes', async t => {
  const f = fixture(t);
  fs.rmdirSync(f.target);
  fs.symlinkSync(f.central, f.target);
  await f.cli([]);
  assert.match(f.output.join('\n'), /!.*软链接/);
  f.output.length = 0;
  const report = await f.cli(['check']);
  assert.ok(report.broken.warnings.some(w => w.includes('跳过异常目录')));
  await assert.rejects(f.cli(['sync', '--yes']), /软链接/);
  await assert.rejects(f.cli(['rm', '--broken']), /软链接/);
  fs.unlinkSync(f.target);
  fs.rmdirSync(path.dirname(f.target));
  fs.symlinkSync(path.dirname(f.central), path.dirname(f.target));
  await assert.rejects(f.cli(['rm', '--broken']), /软链接/);
});

test('central symlink rejected and missing central handled explicitly', async t => {
  const f = fixture(t);
  await f.cli(['sync', '--yes']);
  fs.renameSync(f.central, `${f.central}-moved`);
  await assert.rejects(f.cli(['sync', '--yes']), /中央仓库不存在/);
  await assert.rejects(f.cli(['rm', '--broken']), /中央仓库不存在/);
  assert.ok(lexists(path.join(f.target, 'skill-a')));
  fs.symlinkSync(`${f.central}-moved`, f.central);
  await assert.rejects(f.cli(['sync', '--yes']), /软链接/);
});

test('missing nested parent is created for detected link platform and absent platforms stay absent', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.home, '.gemini/antigravity'), { recursive: true });
  await f.cli(['sync', 'antigravity', '--yes']);
  assert.equal(fs.readlinkSync(path.join(f.home, '.gemini/config/skills/skill-a')), path.join(f.central, 'skill-a'));
  assert.equal(lexists(path.join(f.home, '.cursor')), false);
});

test('changed plan and regular file root rejected', t => {
  const f = fixture(t);
  const plan = makePlan(f.home, 'trae');
  fs.rmdirSync(f.target);
  assert.throws(() => applyPlan(f.home, 'trae', plan), /状态发生变化/);
  fs.writeFileSync(f.target, 'keep');
  assert.throws(() => makePlan(f.home, 'trae'), /不是目录/);
});

test('all catalog paths are unique and every agent ID maps to expected roots', t => {
  const f = fixture(t);
  const paths = catalog.directories.map(row => row.path);
  assert.equal(new Set(paths).size, paths.length);
  const expectedIds = new Set([
    ...catalog.directories.flatMap(row => row.ids),
    ...catalog.project_only.flatMap(row => row.ids),
  ]);
  assert.deepEqual(new Set(allAgentIds()), expectedIds);
  for (const row of catalog.directories) {
    fs.mkdirSync(path.join(f.home, row.path), { recursive: true });
  }
  for (const id of allAgentIds()) {
    const expected = catalog.directories
      .filter(row => row.mode !== 'central' && row.ids.includes(id))
      .map(row => path.join(f.home, row.path))
      .sort();
    const actual = platformRoots(f.home, id).map(e => e.root).sort();
    assert.deepEqual(actual, expected, `mismatch for agent ${id}`);
  }
});

test('bad options and commands cannot mutate anything', async t => {
  const f = fixture(t);
  const invalid = [
    ['--agent', 'trae'],
    ['--apply'],
    ['--clean'],
    ['--detail'],
    ['--dry-run'],
    ['--yes'],
    ['--broken'],
    ['--json'],
    ['unknown'],
    ['check', '--dry-run'],
    ['check', '--yes'],
    ['check', '--broken'],
    ['check', 'extra-unknown'],
    ['sync', '--broken'],
    ['sync', '--json'],
    ['sync', '--dry-run', '--yes'],
    ['rm', '--broken', '--yes'],
    ['rm', '--json'],
    ['--typo'],
  ];
  for (const args of invalid) {
    await assert.rejects(f.cli(args), `expected rejection for ${args.join(' ')}`);
  }
  assert.deepEqual(fs.readdirSync(f.target), []);
});

test('permission failures are not interpreted as dangling links', t => {
  const f = fixture(t);
  const locked = path.join(f.home, 'locked');
  fs.mkdirSync(locked);
  fs.writeFileSync(path.join(locked, 'file'), 'keep');
  const link = path.join(f.target, 'protected');
  fs.symlinkSync(path.join(locked, 'file'), link);
  fs.chmodSync(locked, 0);
  try {
    if (process.getuid?.() !== 0) assert.throws(() => brokenLink(link), { code: 'EACCES' });
    assert.ok(lexists(link));
  } finally { fs.chmodSync(locked, 0o700); }
});

test('real npm tarball works through offline npx, with no Python or dependencies', t => {
  const f = fixture(t);
  const cache = path.join(f.home, 'npm-cache');
  function exec(command, args, cwd = f.home) {
    const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 60000 });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return result.stdout;
  }
  const packed = Object.values(JSON.parse(exec('npm', ['pack', '--json', '--ignore-scripts', '--cache', cache, '--pack-destination', f.home], project)))[0];
  assert.equal(packed.name, 'skillc');
  assert.ok(packed.files.some(file => file.path === pkg.bin[bin]));
  assert.ok(packed.files.some(file => file.path === 'src/provenance.js'));
  assert.equal(packed.files.some(file => /\.py$|^test\/|skillss/.test(file.path)), false);
  const tarball = path.join(f.home, packed.filename);
  const args = ['--offline', '--yes', '--ignore-scripts', '--cache', cache, '--package', tarball, bin];
  assert.equal(exec('npx', [...args, '--version']).trim(), pkg.version);
  assert.match(exec('npx', [...args, '--help']), /rm --broken/);
});

function patchBuiltin(t, object, name, implementation) {
  t.mock.method(object, name, implementation);
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

test('empty central blocks apply but check --clean cleans broken links; yes cannot override', async t => {
  const f = fixture(t);
  fs.rmSync(path.join(f.central, 'skill-a'), { recursive: true });
  fs.rmdirSync(path.join(f.central, 'skill-b'));
  fs.mkdirSync(path.join(f.target, 'local'));
  fs.symlinkSync('missing', path.join(f.target, 'stale'));
  await assert.rejects(f.cli(['sync', '--yes']), /没有有效技能/);
  assert.ok(lexists(path.join(f.target, 'local')));
  assert.deepEqual(await f.cli(['rm', '--broken']), { checked: 1, removed: 1 });
});

test('dry-run variants create no lock, stage, links or directories', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.target, 'unique'));
  fs.symlinkSync('missing', path.join(f.target, 'stale'));
  const roots = [path.join(f.home, '.agents'), path.dirname(f.target), f.target];
  const before = roots.map(root => fs.readdirSync(root));
  await f.cli(['sync', 'trae', '--dry-run']);
  assert.match(f.output.join('\n'), /永久删除目录\s+unique\s+\[中央无同名\]/);
  assert.match(f.output.join('\n'), /删除旧链接\s+stale/);
  await f.cli(['rm', '--broken', '--dry-run']);
  assert.match(f.output.join('\n'), /拟清理失效链接/);
  assert.deepEqual(roots.map(root => fs.readdirSync(root)), before);
  for (const args of [['sync', '--dry-run', '--yes'], ['rm', 'trae', '--dry-run', '--yes']]) {
    await assert.rejects(f.cli(args), /不能与/);
  }
  await assert.rejects(f.cli(['rm', '--broken', '--yes']), /无需 --yes/);
});

test('multihop central dependency through a doomed link is rejected', async t => {
  const f = fixture(t);
  const external = path.join(f.home, 'external');
  fs.mkdirSync(external);
  const old = path.join(f.target, 'old');
  fs.symlinkSync(external, old);
  fs.symlinkSync(old, path.join(f.home, 'hop'));
  fs.symlinkSync(path.join(f.home, 'hop'), path.join(f.central, 'dependency'));
  await assert.rejects(f.cli(['sync', '--yes']), /中央仓库依赖待清理/);
  assert.ok(lexists(old));
});

test('intermediate ancestor symlinks in central paths are checked', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.home, 'external/child'), { recursive: true });
  fs.symlinkSync(path.join(f.home, 'external'), path.join(f.target, 'old'));
  fs.symlinkSync(path.join(f.target, 'old'), path.join(f.home, 'hop'));
  fs.symlinkSync(path.join(f.home, 'hop/child'), path.join(f.central, 'dependency'));
  await assert.rejects(f.cli(['sync', '--yes']), /中央仓库依赖待清理/);
});

test('central cycles fail before deletion', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.target, 'keep'));
  fs.symlinkSync('loop', path.join(f.central, 'loop'));
  await assert.rejects(f.cli(['sync', '--yes']), /循环|层数/);
  assert.ok(lexists(path.join(f.target, 'keep')));
});

test('same-path replacement, nested edits and central edits after preview abort', t => {
  const f = fixture(t);
  const local = path.join(f.target, 'local');
  fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'file'), 'before');
  let plan = makePlan(f.home, 'trae');
  fs.renameSync(local, path.join(f.home, 'moved'));
  fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'file'), 'before');
  assert.throws(() => applyPlan(f.home, 'trae', plan), /状态发生变化/);
  plan = makePlan(f.home, 'trae');
  fs.writeFileSync(path.join(local, 'file'), 'after');
  assert.throws(() => applyPlan(f.home, 'trae', plan), /状态发生变化/);
  plan = makePlan(f.home, 'trae');
  fs.writeFileSync(path.join(f.central, 'skill-a/SKILL.md'), 'changed');
  assert.throws(() => applyPlan(f.home, 'trae', plan), /状态发生变化/);
  assert.equal(fs.readFileSync(path.join(local, 'file'), 'utf8'), 'after');
});

test('stage creation failure leaves all old content intact and cleans owned temporary files', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.target, 'old'));
  const symlink = fsDefault.symlinkSync;
  let created = 0;
  patchBuiltin(t, fsDefault, 'symlinkSync', (source, target, type) => {
    if (target.includes('.skillc-stage-') && ++created === 2) throw new Error('模拟链接创建失败');
    return symlink(source, target, type);
  });
  await assert.rejects(f.cli(['sync', '--yes']), /模拟链接创建失败[\s\S]*已完成：无/);
  assert.deepEqual(fs.readdirSync(f.target), ['old']);
  assert.deepEqual(fs.readdirSync(path.dirname(f.target)), ['skills']);
  assert.equal(lexists(path.join(f.home, '.agents/.skillc.lock')), false);
});

test('partial deletion stops, reports progress and preserves changed or unprocessed entries', async t => {
  const f = fixture(t);
  const old = path.join(f.target, 'old');
  fs.mkdirSync(old);
  fs.writeFileSync(path.join(old, 'a'), 'first');
  fs.writeFileSync(path.join(old, 'b'), 'second');
  const unlink = fsDefault.unlinkSync;
  patchBuiltin(t, fsDefault, 'unlinkSync', file => {
    unlink(file);
    if (file === path.join(old, 'a')) fs.writeFileSync(path.join(old, 'b'), 'new user content');
  });
  await assert.rejects(f.cli(['sync', '--yes']), /状态发生变化[\s\S]*失败步骤：[\s\S]*未处理：[\s\S]*链接/);
  assert.equal(fs.readFileSync(path.join(old, 'b'), 'utf8'), 'new user content');
  assert.equal(lexists(path.join(f.target, 'skill-a')), false);
});

test('check --clean refuses replacement of a pending link by a normal file', async t => {
  const f = fixture(t);
  const a = path.join(f.target, 'a');
  const b = path.join(f.target, 'b');
  fs.symlinkSync('missing', a);
  fs.symlinkSync('missing', b);
  await assert.rejects(f.cli(['rm', '--broken'], { log: line => {
    if (line.includes(`已清理失效链接：${a}`)) {
      fs.unlinkSync(b);
      fs.writeFileSync(b, 'user data');
    }
  } }), /状态发生变化[\s\S]*已完成：[\s\S]*失败步骤/);
  assert.equal(fs.readFileSync(b, 'utf8'), 'user data');
});

test('root replaced during apply is not followed', async t => {
  const f = fixture(t);
  const external = path.join(f.home, 'external');
  fs.mkdirSync(external);
  fs.writeFileSync(path.join(external, 'skill-b'), 'keep');
  let moved = false;
  await assert.rejects(f.cli(['sync', '--yes'], { log: line => {
    if (!moved && line.startsWith('已连接：')) {
      moved = true;
      fs.renameSync(f.target, `${f.target}-moved`);
      fs.symlinkSync(external, f.target);
    }
  } }), /软链接|状态发生变化/);
  assert.equal(fs.readFileSync(path.join(external, 'skill-b'), 'utf8'), 'keep');
});

test('lock blocks a second process and crash leaves a lock requiring manual review', async t => {
  const f = fixture(t);
  const safety = new URL('../src/safety.js', import.meta.url).href;
  const skills = new URL('../src/skills.js', import.meta.url).href;
  withLock(f.home, () => {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `import { cleanBrokenLinks } from ${JSON.stringify(skills)}; cleanBrokenLinks(process.argv[1]);`, f.home], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /已有运行锁.*PID/);
  });
  assert.equal(lexists(path.join(f.home, '.agents/.skillc.lock')), false);
  const crash = spawnSync(process.execPath, ['--input-type=module', '-e', `import { withLock } from ${JSON.stringify(safety)}; withLock(process.argv[1], () => process.exit(7));`, f.home]);
  assert.equal(crash.status, 7);
  await assert.rejects(f.cli(['sync', '--yes']), /已有运行锁/);
  await assert.rejects(f.cli(['rm', '--broken']), /已有运行锁/);
  await f.cli(['sync', '--dry-run']);
  await f.cli(['check']);
  assert.ok(lexists(path.join(f.home, '.agents/.skillc.lock')));
});

test('mount parsers detect same-filesystem bind mounts and reject malformed data', () => {
  const points = parseMounts('12 3 8:1 /source /virtual/skills/old rw - ext4 /dev/a rw\n13 3 8:1 / /path\\040with\\040spaces rw - ext4 /dev/a rw\n', 'linux');
  assert.deepEqual(points, ['/virtual/skills/old', '/path with spaces']);
  assert.throws(() => assertNoMounts('/virtual/skills', points, true), /挂载点/);
  assert.deepEqual(parseMounts('/dev/disk on / (apfs, local)\nmap auto_home on /home (autofs, automounted)\n', 'darwin'), ['/', '/home']);
  for (const platform of ['linux', 'darwin']) assert.throws(() => parseMounts('garbage', platform), /无法解析/);
});

test('mount list failure aborts before mutation', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.target, 'old'));
  if (process.platform === 'darwin') patchBuiltin(t, cpDefault, 'execFileSync', () => { throw new Error('模拟挂载读取失败'); });
  else {
    const read = fsDefault.readFileSync;
    patchBuiltin(t, fsDefault, 'readFileSync', (file, ...args) => {
      if (file === '/proc/self/mountinfo') throw new Error('模拟挂载读取失败');
      return read(file, ...args);
    });
  }
  await assert.rejects(f.cli(['sync', '--yes']), /模拟挂载读取失败/);
  assert.ok(lexists(path.join(f.target, 'old')));
});

test('case or Unicode name collision is rejected before cleanup', async t => {
  const f = fixture(t);
  const read = fsDefault.readdirSync;
  patchBuiltin(t, fsDefault, 'readdirSync', (dir, ...args) => dir === f.central ? ['skill-a', 'SKILL-A'] : read(dir, ...args));
  const lstat = fsDefault.lstatSync;
  patchBuiltin(t, fsDefault, 'lstatSync', (file, ...args) => lstat(file === path.join(f.central, 'SKILL-A') ? path.join(f.central, 'skill-a') : file, ...args));
  const stat = fsDefault.statSync;
  patchBuiltin(t, fsDefault, 'statSync', (file, ...args) => stat(file === path.join(f.central, 'SKILL-A') ? path.join(f.central, 'skill-a') : file, ...args));
  await assert.rejects(f.cli(['sync', '--yes']), /名称存在大小写或 Unicode 冲突/);
});

test('replacement links are installed one at a time and failure leaves later skills intact', async t => {
  const f = fixture(t);
  for (const name of ['skill-a', 'skill-b']) {
    fs.mkdirSync(path.join(f.target, name));
    fs.writeFileSync(path.join(f.target, name, 'old'), 'original');
  }
  const rename = fsDefault.renameSync;
  patchBuiltin(t, fsDefault, 'renameSync', (source, dest) => {
    if (source.includes('.skillc-stage-') && dest === path.join(f.target, 'skill-a')) throw new Error('模拟接入链接失败');
    return rename(source, dest);
  });
  await assert.rejects(f.cli(['sync', '--yes']), /模拟接入链接失败[\s\S]*已完成：删除[\s\S]*失败步骤：链接[\s\S]*未处理：删除/);
  assert.equal(lexists(path.join(f.target, 'skill-a')), false);
  assert.equal(fs.readFileSync(path.join(f.target, 'skill-b/old'), 'utf8'), 'original');
});

test('check --clean preserves a link whose target reappeared during the run', async t => {
  const f = fixture(t);
  fs.symlinkSync('missing', path.join(f.target, 'a'));
  fs.symlinkSync('restored', path.join(f.target, 'b'));
  const result = await f.cli(['rm', '--broken'], { log: line => {
    if (line.startsWith('已清理失效链接：')) fs.mkdirSync(path.join(f.target, 'restored'));
  } });
  assert.deepEqual(result, { checked: 1, removed: 1 });
  assert.ok(fs.lstatSync(path.join(f.target, 'b')).isSymbolicLink());
});

test('unknown temporary files are preserved instead of recursively cleaned', async t => {
  const f = fixture(t);
  let foreign;
  const rename = fsDefault.renameSync;
  patchBuiltin(t, fsDefault, 'renameSync', (source, dest) => {
    rename(source, dest);
    if (!foreign && source.includes('.skillc-stage-')) {
      foreign = path.join(path.dirname(source), 'unknown-user-file');
      fs.writeFileSync(foreign, 'keep');
    }
  });
  await assert.rejects(f.cli(['sync', '--yes']), /临时目录保留/);
  assert.equal(fs.readFileSync(foreign, 'utf8'), 'keep');
});

test('mount root and nested bind mount preflight stop before deleting files', async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.target, 'old'));
  let point = f.target;
  if (process.platform === 'darwin') {
    const exec = cpDefault.execFileSync;
    patchBuiltin(t, cpDefault, 'execFileSync', (command, ...args) => command === '/sbin/mount'
      ? `/dev/mock on / (apfs, local)\n/dev/mock on ${point} (apfs, local)\n` : exec(command, ...args));
  } else {
    const read = fsDefault.readFileSync;
    patchBuiltin(t, fsDefault, 'readFileSync', (file, ...args) => file === '/proc/self/mountinfo'
      ? `12 3 8:1 /source ${point} rw - ext4 /dev/a rw\n` : read(file, ...args));
  }
  await assert.rejects(f.cli(['sync', '--yes']), /挂载点/);
  point = path.join(f.target, 'old');
  await assert.rejects(f.cli(['sync', '--yes']), /挂载点/);
  assert.ok(fs.statSync(point).isDirectory());
});

test('all deletion trees are rechecked before starting a platform', async t => {
  const f = fixture(t);
  for (const name of ['old-a', 'old-b']) {
    fs.mkdirSync(path.join(f.target, name));
    fs.writeFileSync(path.join(f.target, name, 'file'), 'before');
  }
  const link = fsDefault.symlinkSync;
  patchBuiltin(t, fsDefault, 'symlinkSync', (source, dest, type) => {
    link(source, dest, type);
    if (dest.includes('.skillc-stage-')) fs.writeFileSync(path.join(f.target, 'old-b/file'), 'after');
  });
  await assert.rejects(f.cli(['sync', '--yes']), /状态发生变化[\s\S]*已完成：无/);
  assert.equal(fs.readFileSync(path.join(f.target, 'old-a/file'), 'utf8'), 'before');
  assert.equal(fs.readFileSync(path.join(f.target, 'old-b/file'), 'utf8'), 'after');
});

test('link verification failure does not record step as completed', async t => {
  const f = fixture(t);
  const realpath = fsDefault.realpathSync;
  patchBuiltin(t, fsDefault, 'realpathSync', file => {
    if (file === path.join(f.target, 'skill-a')) return path.join(f.home, 'wrong-target');
    return realpath(file);
  });
  await assert.rejects(f.cli(['sync', '--yes']), error => {
    assert.match(error.message, /链接验证失败/);
    assert.match(error.message, /已完成：无/);
    assert.match(error.message, /失败步骤：链接/);
    return true;
  });
});

test('provenance helpers normalize GitHub refs and YAML frontmatter', () => {
  assert.deepEqual(parseGitHubRepo('https://github.com/vercel-labs/skills.git'), { owner: 'vercel-labs', repo: 'vercel-labs/skills' });
  assert.deepEqual(parseGitHubRepo('git@github.com:cloudflare/skills.git'), { owner: 'cloudflare', repo: 'cloudflare/skills' });
  assert.deepEqual(parseGitHubRepo('mattpocock/skills'), { owner: 'mattpocock', repo: 'mattpocock/skills' });
  assert.equal(parseGitHubRepo('archify.si'), null);
  assert.equal(buildGitHubUrl('cloudflare/skills', 'skills/agents-sdk/SKILL.md', 'abc123'), 'https://github.com/cloudflare/skills/tree/abc123/skills/agents-sdk');
  const fm = parseFrontmatter('---\nname: demo\nmetadata:\n  author: "Google LLC"\n  source: https://github.com/google/demo\n---\nbody');
  assert.equal(fm.fields.name, 'demo');
  assert.equal(fm.metadata.author, 'Google LLC');
  assert.equal(fm.metadata.source, 'https://github.com/google/demo');
});

test('check analyzes offline provenance across all 4 tiers, platform-local skills, detail, json and agent filter', async t => {
  const f = fixture(t);
  fs.rmSync(path.join(f.central, 'skill-a'), { recursive: true });
  fs.rmSync(path.join(f.central, 'skill-b'), { recursive: true });

  // Tier 1: skill-lock (github + well-known)
  fs.mkdirSync(path.join(f.central, 'gh-lock'));
  fs.mkdirSync(path.join(f.central, 'wk-lock'));
  fs.writeFileSync(path.join(f.home, '.agents/.skill-lock.json'), JSON.stringify({
    version: 3,
    skills: {
      'gh-lock': {
        source: 'acme-real/gh-skills',
        sourceType: 'github',
        sourceUrl: 'https://github.com/acme-real/gh-skills.git',
        skillPath: 'skills/gh-lock/SKILL.md',
        commit: 'deadbeef',
      },
      'wk-lock': {
        source: 'archify.si',
        sourceType: 'well-known',
        sourceBaseUrl: 'https://archify.si',
        sourceUrl: 'https://archify.si/.well-known/agent-skills/wk-lock.zip',
      },
    },
  }));

  // Tier 1: .git/config (SSH remote)
  fs.mkdirSync(path.join(f.central, 'git-skill/.git'), { recursive: true });
  fs.writeFileSync(path.join(f.central, 'git-skill/.git/config'), '[remote "origin"]\n\turl = git@github.com:octocat/hello-skills.git\n');

  // Tier 1: symlink pointing into a git repo inside home
  const repoDir = path.join(f.home, 'dev/my-repo');
  fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, '.git/config'), '[remote "origin"]\n\turl = https://github.com/devuser/my-repo.git\n');
  fs.mkdirSync(path.join(repoDir, 'linked-skill'));
  fs.symlinkSync(path.join(repoDir, 'linked-skill'), path.join(f.central, 'linked-skill'));

  // Tier 1: Claude plugin manifest
  const claudePluginDir = path.join(f.home, '.claude/plugins/cache/demo-mkt/p1/1.0.0');
  fs.mkdirSync(path.join(claudePluginDir, 'skills/claude-plug'), { recursive: true });
  fs.mkdirSync(path.join(f.central, 'claude-plug'));
  fs.writeFileSync(path.join(f.home, '.claude/plugins/known_marketplaces.json'), JSON.stringify({
    'demo-mkt': { source: { source: 'github', repo: 'anthropics/demo-plugins' } },
  }));
  fs.writeFileSync(path.join(f.home, '.claude/plugins/installed_plugins.json'), JSON.stringify({
    version: 1,
    plugins: { 'p1@demo-mkt': [{ installPath: claudePluginDir, gitCommitSha: 'cafebabe' }] },
  }));

  // Tier 1: Gemini plugin manifest
  const geminiPluginDir = path.join(f.home, '.gemini/config/plugins/g1');
  fs.mkdirSync(path.join(geminiPluginDir, 'skills/gem-plug'), { recursive: true });
  fs.mkdirSync(path.join(f.central, 'gem-plug'));
  fs.writeFileSync(path.join(geminiPluginDir, 'plugin.json'), JSON.stringify({
    name: 'g1',
    homepage: 'https://github.com/google/gemini-plugins',
  }));

  // Tier 2: frontmatter metadata.author
  fs.mkdirSync(path.join(f.central, 'fm-skill'));
  fs.writeFileSync(path.join(f.central, 'fm-skill/SKILL.md'), '---\nname: fm-skill\nmetadata:\n  author: Google LLC\n---\nHello');

  // Tier 2: package.json
  fs.mkdirSync(path.join(f.central, 'pkg-skill'));
  fs.writeFileSync(path.join(f.central, 'pkg-skill/package.json'), JSON.stringify({ repository: 'https://github.com/pkgorg/pkg-skill.git' }));

  // Tier 3: LICENSE copyright
  fs.mkdirSync(path.join(f.central, 'lic-skill'));
  fs.writeFileSync(path.join(f.central, 'lic-skill/LICENSE'), 'MIT License\nCopyright (c) 2026 Jane Doe\n');

  // Tier 3: body URL (placeholder skipped, real URL captured)
  fs.mkdirSync(path.join(f.central, 'body-skill'));
  fs.writeFileSync(path.join(f.central, 'body-skill/SKILL.md'), 'Use https://github.com/example/ignored then npx skills add realorg/real-skills');

  // Tier 4: unknown
  fs.mkdirSync(path.join(f.central, 'mystery'));

  // Platform-local standalone skill + broken link
  fs.mkdirSync(path.join(f.target, 'local-only'));
  fs.symlinkSync('missing', path.join(f.target, 'dangling'));
  fs.symlinkSync(path.join(f.central, 'gh-lock'), path.join(f.target, 'gh-lock'));

  // Default grouped output
  await f.cli(['check']);
  const grouped = f.output.join('\n');
  assert.match(grouped, /12 个唯一技能（中央 11 · 仅平台 1）/);
  assert.match(grouped, /高 6\s+中 2\s+低 2\s+未知 2/);
  assert.match(grouped, /● acme-real\/gh-skills\s+1 个技能/);
  assert.match(grouped, /● anthropics\/demo-plugins\s+1 个技能/);
  assert.match(grouped, /● google\/gemini-plugins\s+1 个技能/);
  assert.match(grouped, /所在平台目录/);
  assert.match(grouped, /local-only\s+~\/\.trae\/skills/);
  assert.match(grouped, /失效链接\s+1 个/);

  // --json output
  f.output.length = 0;
  await f.cli(['check', '--json']);
  const parsed = JSON.parse(f.output.join('\n'));
  const byName = Object.fromEntries(parsed.skills.map(s => [s.name, s]));
  assert.equal(byName['gh-lock'].githubUrl, 'https://github.com/acme-real/gh-skills/tree/deadbeef/skills/gh-lock');
  assert.equal(byName['wk-lock'].installUrl, 'https://archify.si');
  assert.equal(byName['git-skill'].repo, 'octocat/hello-skills');
  assert.equal(byName['linked-skill'].repo, 'devuser/my-repo');
  assert.equal(byName['claude-plug'].repo, 'anthropics/demo-plugins');
  assert.equal(byName['gem-plug'].repo, 'google/gemini-plugins');
  assert.equal(byName['fm-skill'].owner, 'Google LLC');
  assert.equal(byName['pkg-skill'].repo, 'pkgorg/pkg-skill');
  assert.equal(byName['lic-skill'].owner, 'Jane Doe');
  assert.equal(byName['body-skill'].repo, 'realorg/real-skills');
  assert.equal(byName['mystery'].confidence, 'unknown');
  assert.equal(byName['local-only'].location, 'platform');
  assert.equal(parsed.brokenLinks.length, 1);

  // Positional filter on link platform only includes linked central skills + its local skills
  f.output.length = 0;
  await f.cli(['check', 'trae', '--json']);
  const traeReport = JSON.parse(f.output.join('\n'));
  assert.deepEqual(traeReport.skills.map(s => s.name).sort(), ['gh-lock', 'local-only']);

  // Positional filter on agent reading central repo includes all central skills
  f.output.length = 0;
  await f.cli(['check', 'codex', '--json']);
  const codexReport = JSON.parse(f.output.join('\n'));
  assert.equal(codexReport.summary.centralCount, 11);
  assert.equal(codexReport.summary.platformLocalCount, 0);
});

test('ui helpers handle CJK widths, ANSI stripping, box alignment, wrapping and color toggle', () => {
  assert.equal(displayWidth('中文abc'), 7);
  assert.equal(displayWidth('\x1b[32m高可信\x1b[0m'), 6);
  assert.equal(shortPath('/Users/demo/.agents/skills', '/Users/demo'), '~/.agents/skills');
  assert.equal(shortPath('/Users/other/x', '/Users/demo'), '/Users/other/x');
  assert.equal(shouldUseColor({ color: false }), false);
  assert.equal(shouldUseColor({ color: true }), true);
  const theme = createTheme(true);
  const box = renderBox('skillc 标题', ['中央仓库  ~/.agents/skills', '计数  12 个'], theme, 68);
  const widths = box.split('\n').map(line => displayWidth(line));
  assert.equal(new Set(widths).size, 1, `box border widths mismatched: ${JSON.stringify(widths)}`);
  assert.match(box, /\x1b\[/);
  const plain = stripAnsi(box);
  assert.doesNotMatch(plain, /\x1b\[/);
  const wrapped = wrapTokens(['alpha', 'beta', 'gamma', 'delta'], 20, '  ', ' · ');
  assert.ok(wrapped.length >= 2);
  assert.ok(wrapped.every(line => displayWidth(line) <= 20));
  const grid = renderGrid(['a', 'longer-name', 'c', '中文', 'e', 'f'], 40, '  │ ', 3);
  assert.ok(grid.length >= 2);
  assert.ok(grid.every(line => line.startsWith('  │ ') && displayWidth(line) <= 40));
  const col2Start = grid.map(line => line.indexOf(line.trimStart().split(/\s{3,}/)[1]));
  assert.equal(new Set(col2Start).size, 1, `grid columns misaligned: ${JSON.stringify(grid)}`);
  const singleCol = renderGrid(['very-long-skill-name-exceeding-half', 'second'], 40, '  │ ', 3);
  assert.equal(singleCol.length, 2);
  const prefixedTable = renderTable(['技能', '位置'], [['alpha', '~/.trae/skills']], ['left', 'left'], createTheme(false), '  │ ');
  assert.ok(prefixedTable.split('\n').every(line => line.startsWith('  │ ')));
});

test('extractLicenseHolder rejects Apache 2.0 prose and keeps real copyright holders', t => {
  const f = fixture(t);
  const apacheDir = path.join(f.home, 'apache-skill');
  const mitDir = path.join(f.home, 'mit-skill');
  const googleDir = path.join(f.home, 'google-skill');
  fs.mkdirSync(apacheDir);
  fs.mkdirSync(mitDir);
  fs.mkdirSync(googleDir);
  fs.writeFileSync(path.join(apacheDir, 'LICENSE'), '"Licensor" shall mean the copyright owner or entity authorized by\nthe copyright owner that is granting the License.\n');
  fs.writeFileSync(path.join(mitDir, 'LICENSE'), 'MIT License\n\nCopyright (c) 2026 Jane Doe\n');
  fs.writeFileSync(path.join(googleDir, 'LICENSE.txt'), 'Copyright 2026 Google LLC\nAll rights reserved.\n');
  assert.equal(extractLicenseHolder(apacheDir), null);
  assert.equal(extractLicenseHolder(mitDir), 'Jane Doe');
  assert.equal(extractLicenseHolder(googleDir), 'Google LLC');
});

test('analyzeProvenance deduplicates platform copies and uses repo root URL for multi-skill groups', async t => {
  const f = fixture(t);
  const claude = path.join(f.home, '.claude/skills');
  const codex = path.join(f.home, '.codex/skills');
  fs.mkdirSync(path.join(claude, 'skill-a'), { recursive: true });
  fs.mkdirSync(path.join(codex, 'skill-a'), { recursive: true });
  fs.mkdirSync(path.join(claude, 'only-local'), { recursive: true });
  fs.mkdirSync(path.join(codex, 'only-local'), { recursive: true });
  fs.writeFileSync(path.join(f.home, '.agents/.skill-lock.json'), JSON.stringify({
    version: 3,
    skills: {
      'skill-a': {
        source: 'org/multi',
        sourceType: 'github',
        sourceUrl: 'https://github.com/org/multi.git',
        skillPath: 'skills/skill-a/SKILL.md',
        commit: 'abc123',
      },
      'skill-b': {
        source: 'org/multi',
        sourceType: 'github',
        sourceUrl: 'https://github.com/org/multi.git',
        skillPath: 'skills/skill-b/SKILL.md',
        commit: 'abc123',
      },
    },
  }));
  const report = analyzeProvenance(f.home);
  assert.equal(report.summary.total, 3);
  assert.equal(report.summary.centralCount, 2);
  assert.equal(report.summary.platformLocalCount, 1);
  assert.equal(report.summary.duplicateCopyCount, 3); // 2 copies of skill-a + 1 extra copy of only-local
  const multiGroup = report.groups.find(g => g.repo === 'org/multi');
  assert.equal(multiGroup.count, 2);
  assert.equal(multiGroup.duplicateCopyCount, 2);
  assert.equal(multiGroup.githubUrl, 'https://github.com/org/multi');
  const skillA = report.skills.find(s => s.name === 'skill-a');
  assert.equal(skillA.githubUrl, 'https://github.com/org/multi/tree/abc123/skills/skill-a');

  // Ensure check --json never emits ANSI escapes even when FORCE_COLOR=1
  const prevForce = process.env.FORCE_COLOR;
  process.env.FORCE_COLOR = '1';
  try {
    await f.cli(['check', '--json']);
  } finally {
    if (prevForce === undefined) delete process.env.FORCE_COLOR;
    else process.env.FORCE_COLOR = prevForce;
  }
  const raw = f.output.join('\n');
  assert.doesNotMatch(raw, /\x1b\[/);
  const parsed = JSON.parse(raw);
  assert.equal(parsed.summary.total, 3);
  assert.equal(parsed.summary.duplicateCopyCount, 3);
});

test('rm empties legacy platforms, preserves roots and regular files, and marks inventory 已清空', async t => {
  const f = fixture(t);
  const opencode = path.join(f.home, '.config/opencode/skills');
  const codex = path.join(f.home, '.codex/skills');
  for (const dir of [opencode, codex]) {
    fs.mkdirSync(path.join(dir, 'old-skill'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'old-skill/SKILL.md'), 'old');
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'preserve');
    fs.symlinkSync(path.join(f.central, 'skill-a'), path.join(dir, 'skill-a'));
  }
  const opencodeIno = fs.statSync(opencode).ino;
  const codexIno = fs.statSync(codex).ino;
  await f.cli(['rm', 'opencode', 'codex', '--yes']);
  assert.equal(fs.statSync(opencode).ino, opencodeIno);
  assert.equal(fs.statSync(codex).ino, codexIno);
  assert.deepEqual(fs.readdirSync(opencode), ['keep.txt']);
  assert.deepEqual(fs.readdirSync(codex), ['keep.txt']);
  assert.equal(fs.readFileSync(path.join(opencode, 'keep.txt'), 'utf8'), 'preserve');
  // Empty legacy dir shows 已清空 in inventory
  fs.unlinkSync(path.join(codex, 'keep.txt'));
  f.output.length = 0;
  await f.cli([]);
  assert.match(f.output.join('\n'), /~\/\.codex\/skills\s+历史遗留\s+0\s+0\s+已清空/);
});

test('rm on link platform warns, does not rebuild symlinks, works with empty central, and never creates missing root', async t => {
  const f = fixture(t);
  fs.rmSync(path.join(f.central, 'skill-a'), { recursive: true });
  fs.rmdirSync(path.join(f.central, 'skill-b'));
  fs.mkdirSync(path.join(f.target, 'local-only'), { recursive: true });
  fs.writeFileSync(path.join(f.target, 'notes.md'), 'keep');
  fs.symlinkSync('missing', path.join(f.target, 'stale'));
  fs.mkdirSync(path.join(f.home, '.claude')); // parent exists, skills/ does not
  const targetIno = fs.statSync(f.target).ino;
  await f.cli(['rm', 'trae', 'claude-code', '--yes']);
  const text = f.output.join('\n');
  assert.match(text, /警告：Trae 为独立目录平台/);
  assert.equal(fs.statSync(f.target).ino, targetIno);
  assert.deepEqual(fs.readdirSync(f.target), ['notes.md']);
  assert.equal(lexists(path.join(f.home, '.claude/skills')), false);
});

test('rm dry-run previews shared platforms without locking, and cancel/non-TTY do not delete', async t => {
  const f = fixture(t);
  const shared = path.join(f.home, '.config/agents/skills');
  fs.mkdirSync(path.join(shared, 'unique-skill'), { recursive: true });
  fs.writeFileSync(path.join(shared, 'keep.txt'), 'stay');
  await f.cli(['rm', 'amp', '--dry-run']);
  const preview = f.output.join('\n');
  assert.match(preview, /关联平台：Amp, Replit, Universal/);
  assert.match(preview, /永久删除目录\s+unique-skill\s+\[中央无同名\]/);
  assert.match(preview, /保留普通文件：1 个/);
  assert.equal(lexists(path.join(f.home, '.agents/.skillc.lock')), false);
  assert.ok(lexists(path.join(shared, 'unique-skill')));
  await f.cli(['rm', 'amp'], { ask: async () => false });
  assert.ok(lexists(path.join(shared, 'unique-skill')));
  if (!process.stdin.isTTY) {
    await assert.rejects(f.cli(['rm', 'amp']), /非交互终端无法确认/);
  }
});

test('rm enforces safety invariants and handles invalid/noop invocations', async t => {
  const f = fixture(t);
  for (const args of [
    ['rm'],
    ['rm', 'unknown'],
    ['rm', '--agent', 'opencode'],
    ['rm', 'opencode', '--apply'],
    ['rm', 'opencode', '--dry-run', '--yes'],
    ['rm', 'opencode', '--json'],
  ]) {
    await assert.rejects(f.cli(args), `expected rejection for ${args.join(' ')}`);
  }

  // Noop agents: project_only, central-only, absent legacy
  await f.cli(['rm', 'eve', 'zed', 'opencode', '--yes']);
  const noopText = f.output.join('\n');
  assert.match(noopText, /仅项目级平台/);
  assert.match(noopText, /直接使用中央仓库/);
  assert.match(noopText, /未发现可清空的平台目录/);
  assert.equal(lexists(path.join(f.home, '.config/opencode/skills')), false);

  // Changed plan between preview and apply aborts
  fs.mkdirSync(path.join(f.target, 'old'));
  const plan = makeRemovePlan(f.home, ['trae']);
  fs.writeFileSync(path.join(f.target, 'new-file'), 'changed');
  assert.throws(() => applyRemovePlan(f.home, ['trae'], plan), /状态发生变化/);
  fs.unlinkSync(path.join(f.target, 'new-file'));

  // Central dependency blocks rm
  fs.symlinkSync(path.join(f.target, 'old'), path.join(f.central, 'dep'));
  await assert.rejects(f.cli(['rm', 'trae', '--yes']), /中央仓库依赖/);
  fs.unlinkSync(path.join(f.central, 'dep'));

  // Lock blocks rm
  withLock(f.home, () => {
    assert.throws(() => applyRemovePlan(f.home, ['trae'], makeRemovePlan(f.home, ['trae'])), /已有运行锁/);
  });

  // Symlinked platform root blocks rm
  fs.rmSync(path.join(f.target, 'old'), { recursive: true });
  fs.rmdirSync(f.target);
  fs.symlinkSync(f.central, f.target);
  await assert.rejects(f.cli(['rm', 'trae', '--yes']), /软链接/);

  // Missing central blocks rm
  fs.unlinkSync(f.target);
  fs.mkdirSync(f.target);
  fs.renameSync(f.central, `${f.central}-moved`);
  await assert.rejects(f.cli(['rm', 'trae', '--yes']), /中央仓库不存在/);
});

test('unknown agent errors suggest closest official IDs with paths', async t => {
  const f = fixture(t);
  assert.equal(suggestAgents('minimax')[0].id, 'minimax-code');
  assert.equal(suggestAgents('copilot')[0].id, 'github-copilot');
  assert.equal(suggestAgents('claude')[0].id, 'claude-code');
  assert.equal(suggestAgents('tra')[0].id, 'trae');
  assert.deepEqual(suggestAgents('zzzzzz'), []);
  await assert.rejects(f.cli(['rm', 'minimax']), /未知 agent：minimax；你是不是想输入：minimax-code（~\/\.minimax\/skills）/);
  await assert.rejects(f.cli(['check', 'zzzzzz']), /未知 agent：zzzzzz；使用 --help 查看支持的平台。/);
});

test('counterexample regressions CE-1..CE-11 are permanently fixed', async t => {
  const f = fixture(t);
  // CE-2: within root slash
  assert.equal(within('/a/b', '/'), true);
  // CE-1: case-variant central dependency blocked on case-insensitive FS
  const victim = path.join(f.target, 'victim');
  fs.mkdirSync(victim);
  const victimUpper = path.join(f.home, '.TRAE/skills/victim');
  if (lexists(victimUpper)) {
    fs.symlinkSync(victimUpper, path.join(f.central, 'dep-ci'));
    await assert.rejects(f.cli(['sync', 'trae', '--yes']), /中央仓库依赖/);
    fs.unlinkSync(path.join(f.central, 'dep-ci'));
  }
  // CE-3: legacy cleanup removes valid file symlinks and converges to 已清空
  const codex = path.join(f.home, '.codex/skills');
  const extNote = path.join(f.home, 'external-note.txt');
  fs.mkdirSync(codex, { recursive: true });
  fs.writeFileSync(extNote, 'preserve');
  fs.symlinkSync(extNote, path.join(codex, 'file-sym'));
  await f.cli(['sync', 'codex', '--yes']);
  const codexInv = inspectPlatforms(f.home, ['codex'])[0];
  assert.equal(codexInv.folders, 0);
  assert.equal(codexInv.symlinks, 0);
  assert.equal(fs.readFileSync(extNote, 'utf8'), 'preserve');
  // CE-4: parseMounts rejects empty and handles macOS parentheses
  assert.throws(() => parseMounts('   ', 'darwin'), /无法解析/);
  assert.deepEqual(parseMounts('/dev/disk2 on /Volumes/Data (1) (apfs, local)', 'darwin'), ['/Volumes/Data (1)']);
  // CE-6/7/8: UI narrow renderBar, renderBox, truncateVisual with ANSI
  const theme = createTheme(true);
  const bar = renderBar([{ count: 1, color: theme.green }, { count: 1, color: theme.cyan }, { count: 1, color: theme.yellow }, { count: 1, color: theme.gray }], 2, theme);
  assert.equal(displayWidth(bar), 2);
  const box = renderBox('非常非常非常长的标题超过宽度限制', ['ok'], theme, 16);
  assert.equal(new Set(box.split('\n').map(displayWidth)).size, 1);
  assert.equal(truncateVisual('abc', 0), '');
  const truncAnsi = truncateVisual(theme.cyan('abcdefg'), 4);
  assert.ok(displayWidth(truncAnsi) <= 4 && truncAnsi.includes('\x1b[36m') && truncAnsi.endsWith('\x1b[0m'));
  // CE-9: parseFrontmatter BOM + inline comment + block scalar `---`
  const fm = parseFrontmatter('\uFEFF---\nname: sk # note\ndesc: |\n  a\n  ---\n  b\n---\nREAL BODY');
  assert.equal(fm.fields.name, 'sk');
  assert.equal(fm.body, 'REAL BODY');
  // CE-10: LICENSE beyond 2KB + NOTICE fallback
  const noticeDir = path.join(f.home, 'notice-skill');
  fs.mkdirSync(noticeDir);
  fs.writeFileSync(path.join(noticeDir, 'NOTICE'), `${'line\n'.repeat(600)}Copyright 2027 Builder Labs\n`);
  assert.equal(extractLicenseHolder(noticeDir), 'Builder Labs');
});

test('multi-source offline provenance: marketplaces, Trae, Cursor, Codex builtin, lock normalization, gitTreeSha, multi-forge & conflicts', async t => {
  const f = fixture(t);
  // Multi-forge URL parsing
  assert.equal(parseGitRepo('git@gitlab.com:team/proj.git').host, 'gitlab.com');
  assert.equal(buildRepoUrl('gitlab.com', 'team/proj', 'skills/a/SKILL.md', 'main'), 'https://gitlab.com/team/proj/-/tree/main/skills/a');
  assert.equal(parseGitRepo('https://codeberg.org/u/r.git').host, 'codeberg.org');
  assert.equal(parseGitRepo('https://gitee.com/u/r.git').host, 'gitee.com');

  // Lockfile `::` normalization (stitch::demo matched by stitch-demo dir) + gitTreeSha renamed match
  const stitchDir = path.join(f.central, 'stitch-demo');
  const renamedDir = path.join(f.central, 'renamed-copy');
  fs.mkdirSync(stitchDir);
  fs.mkdirSync(renamedDir);
  fs.writeFileSync(path.join(stitchDir, 'SKILL.md'), '---\nname: stitch::demo\n---\n');
  fs.writeFileSync(path.join(renamedDir, 'SKILL.md'), 'unique-body-for-tree-hash');
  const treeHash = gitTreeSha(renamedDir);
  fs.writeFileSync(path.join(f.home, '.agents/.skill-lock.json'), JSON.stringify({
    version: 3,
    skills: {
      'stitch::demo': { source: 'google-labs-code/stitch-skills', sourceType: 'github', sourceUrl: 'https://github.com/google-labs-code/stitch-skills.git' },
      'orig-name': { source: 'hashorg/hashrepo', sourceType: 'github', skillFolderHash: treeHash },
    },
  }));

  // Claude local marketplace (with README.md inside skills/ to verify CE-11) + directory bindings
  const mktSkills = path.join(f.home, '.claude/plugins/marketplaces/m1/skills');
  fs.mkdirSync(path.join(mktSkills, 'mkt-skill'), { recursive: true });
  fs.writeFileSync(path.join(mktSkills, 'README.md'), 'not a dir');
  fs.writeFileSync(path.join(mktSkills, 'mkt-skill/SKILL.md'), 'mkt-unique-content-123');
  fs.mkdirSync(path.join(f.central, 'mkt-skill'));
  fs.writeFileSync(path.join(f.home, '.claude/plugins/known_marketplaces.json'), JSON.stringify({
    m1: { source: { source: 'github', repo: 'anthropics/skills' }, installLocation: path.join(f.home, '.claude/plugins/marketplaces/m1') },
  }));
  // Hash-matched skill copied under a different name
  fs.mkdirSync(path.join(f.central, 'mkt-renamed'));
  fs.writeFileSync(path.join(f.central, 'mkt-renamed/SKILL.md'), 'mkt-unique-content-123');

  // Trae marketplaceSkills + Cursor plugin + Codex builtin
  fs.mkdirSync(path.join(f.home, '.trae'), { recursive: true });
  fs.writeFileSync(path.join(f.home, '.trae/skill-config.json'), JSON.stringify({ marketplaceSkills: { 'trae-sk': 'openai/skills/trae-sk' } }));
  fs.mkdirSync(path.join(f.central, 'trae-sk'));
  const curPlugin = path.join(f.home, '.cursor/plugins/local/mycur');
  fs.mkdirSync(path.join(curPlugin, 'skills/cur-sk'), { recursive: true });
  fs.writeFileSync(path.join(curPlugin, 'plugin.json'), JSON.stringify({ repository: 'https://github.com/cursor-org/cur-repo.git' }));
  fs.mkdirSync(path.join(f.central, 'cur-sk'));
  fs.mkdirSync(path.join(f.central, '.system'));
  fs.writeFileSync(path.join(f.central, '.system/.codex-system-skills.marker'), '');

  // Conflict: lock says repo A, frontmatter says repo B
  fs.mkdirSync(path.join(f.central, 'conflict-sk'));
  fs.writeFileSync(path.join(f.central, 'conflict-sk/SKILL.md'), '---\nname: conflict-sk\nrepo: other-org/other-repo\n---\n');
  const lock = JSON.parse(fs.readFileSync(path.join(f.home, '.agents/.skill-lock.json'), 'utf8'));
  lock.skills['conflict-sk'] = { source: 'primary-org/primary-repo', sourceType: 'github' };
  fs.writeFileSync(path.join(f.home, '.agents/.skill-lock.json'), JSON.stringify(lock));

  // CE-5: two-hop central symlink + platform-local external symlink
  const extRepo = path.join(f.home, 'ext-repo');
  fs.mkdirSync(path.join(extRepo, 'two-hop'), { recursive: true });
  fs.symlinkSync(path.join(extRepo, 'two-hop'), path.join(f.central, 'two-hop'));
  fs.symlinkSync(path.join(f.central, 'two-hop'), path.join(f.target, 'two-hop'));
  const extLocal = path.join(f.home, 'ext-local');
  fs.mkdirSync(extLocal);
  fs.symlinkSync(extLocal, path.join(f.target, 'plat-sym'));

  const rep = analyzeProvenance(f.home);
  const byName = Object.fromEntries(rep.skills.map(s => [s.name, s]));
  assert.equal(byName['stitch-demo'].repo, 'google-labs-code/stitch-skills');
  assert.equal(byName['renamed-copy'].repo, 'hashorg/hashrepo');
  assert.equal(byName['mkt-skill'].repo, 'anthropics/skills');
  assert.equal(byName['mkt-renamed'].evidence, 'skill-hash');
  assert.equal(byName['mkt-renamed'].repo, 'anthropics/skills');
  assert.equal(byName['trae-sk'].repo, 'openai/skills');
  assert.equal(byName['cur-sk'].repo, 'cursor-org/cur-repo');
  assert.equal(byName['.system'].repo, 'openai/codex');
  assert.ok(byName['two-hop'].linkedPlatforms.includes(f.target));
  assert.equal(byName['plat-sym'].location, 'platform');
  assert.ok(byName['conflict-sk'].conflict);
  assert.equal(rep.conflicts.length, 1);

  await f.cli(['check']);
  assert.match(f.output.join('\n'), /多源仓库冲突/);
});
