import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { forAll, runModel, array, bool, int, nat, oneOf, record, string, unicodeString, ansiString, skillName, tuple, DEFAULT_SEED } from './pbt.js';
import { within, parseMounts, tracePath, dependencySnapshot, removeTree, withLock, snapshot, assertNoMounts } from '../src/safety.js';
import { catalog, allAgentIds, suggestAgents, platformRoots, inspectPlatforms, brokenLink, makePlan, applyPlan, makeRemovePlan, applyRemovePlan, cleanBrokenLinks, normName } from '../src/skills.js';
import { parseGitRepo, parseGitHubRepo, buildRepoUrl, parseFrontmatter, extractLicenseHolder, gitTreeSha, loadProvenanceIndexes, analyzeProvenance } from '../src/provenance.js';
import { displayWidth, stripAnsi, truncateVisual, renderBox, renderBar, wrapTokens, renderGrid, createTheme } from '../src/ui.js';
import { run } from '../src/cli.js';

const BASE = fs.realpathSync(tmpdir());
const mkHome = () => fs.mkdtempSync(path.join(BASE, 'skillc-pbt-'));
const rmHome = h => fs.rmSync(h, { recursive: true, force: true });
const lexists = f => { try { fs.lstatSync(f); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } };
const uniqNorm = names => {
  const seen = new Set(), out = [];
  for (const n of names) { const k = normName(n); if (!seen.has(k)) { seen.add(k); out.push(n); } }
  return out;
};
const setupBasic = (centralNames, linkAgents = ['.trae/skills'], legacyAgents = ['.codex/skills']) => {
  const home = mkHome(), central = path.join(home, '.agents/skills');
  fs.mkdirSync(central, { recursive: true });
  for (const n of centralNames) { fs.mkdirSync(path.join(central, n), { recursive: true }); fs.writeFileSync(path.join(central, n, 'SKILL.md'), `# ${n}`); }
  for (const rel of [...linkAgents, ...legacyAgents]) fs.mkdirSync(path.join(home, rel), { recursive: true });
  return { home, central, cleanup: () => rmHome(home) };
};

test('P1: sync is idempotent, preserves root inode and regular files byte-for-byte', () => {
  forAll(
    record({
      central: array(skillName({ min: 2, max: 7 }), { min: 1, max: 5 }),
      oldDirs: array(skillName({ min: 2, max: 7 }), { min: 0, max: 4 }),
      notes: array(record({ name: skillName({ min: 2, max: 6 }), content: string('abc123 ', { min: 1, max: 12 }) }), { min: 0, max: 3 }),
    }),
    ({ central: rawCentral, oldDirs, notes }) => {
      const centralNames = uniqNorm(rawCentral);
      const { home, central, cleanup } = setupBasic(centralNames, ['.trae/skills'], []);
      try {
        const root = path.join(home, '.trae/skills'), rootIno = fs.statSync(root).ino;
        for (const d of uniqNorm(oldDirs)) fs.mkdirSync(path.join(root, d), { recursive: true });
        const kept = new Map(), centralNorm = new Set(centralNames.map(normName));
        for (const n of notes) {
          const fname = `${n.name}.txt`;
          if (centralNorm.has(normName(fname)) || kept.has(normName(fname))) continue;
          fs.writeFileSync(path.join(root, fname), n.content);
          kept.set(normName(fname), { file: fname, content: n.content });
        }
        const p1 = makePlan(home, ['trae']); applyPlan(home, ['trae'], p1, () => {});
        assert.equal(fs.statSync(root).ino, rootIno);
        for (const n of centralNames) assert.equal(fs.readlinkSync(path.join(root, n)), path.join(central, n));
        for (const { file, content } of kept.values()) assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), content);
        const inosBefore = new Map(centralNames.map(n => [n, fs.lstatSync(path.join(root, n)).ino]));
        const p2 = makePlan(home, ['trae']);
        assert.equal(p2.plans.every(p => !p.changed), true);
        applyPlan(home, ['trae'], p2, () => {});
        for (const n of centralNames) assert.equal(fs.lstatSync(path.join(root, n)).ino, inosBefore.get(n));
      } finally { cleanup(); }
    },
    { runs: 16, label: 'P1-sync-idempotence' },
  );
});

test('P2: legacy cleanup converges to 已清空 (including valid file symlinks) and never creates absent dirs', () => {
  forAll(
    record({
      dirs: array(skillName({ min: 2, max: 6 }), { min: 0, max: 3 }),
      fileLinks: array(skillName({ min: 2, max: 6 }), { min: 0, max: 3 }),
      brokenLinks: array(skillName({ min: 2, max: 6 }), { min: 0, max: 3 }),
    }),
    ({ dirs, fileLinks, brokenLinks }) => {
      const { home, cleanup } = setupBasic(['base-skill'], [], ['.codex/skills']);
      try {
        const root = path.join(home, '.codex/skills'), ext = path.join(home, 'note.txt');
        fs.writeFileSync(ext, 'keep-external');
        const used = new Set();
        const add = (n, fn) => { const k = normName(n); if (!used.has(k)) { used.add(k); fn(n); } };
        for (const d of dirs) add(d, n => fs.mkdirSync(path.join(root, n), { recursive: true }));
        for (const f of fileLinks) add(`fl-${f}`, n => fs.symlinkSync(ext, path.join(root, n)));
        for (const b of brokenLinks) add(`bl-${b}`, n => fs.symlinkSync('nonexistent', path.join(root, n)));
        fs.mkdirSync(path.join(home, '.cursor'));
        const plan = makePlan(home); applyPlan(home, undefined, plan, () => {});
        const codex = inspectPlatforms(home).find(i => i.ids.includes('codex'));
        assert.equal(codex.folders, 0);
        assert.equal(codex.symlinks, 0);
        assert.equal(fs.readFileSync(ext, 'utf8'), 'keep-external');
        assert.equal(lexists(path.join(home, '.cursor/skills')), false);
      } finally { cleanup(); }
    },
    { runs: 14, label: 'P2-legacy-convergence' },
  );
});

test('P3: rm preserves roots and regular files, works with empty central, never creates absent roots', () => {
  forAll(
    record({
      mode: oneOf(['trae', 'codex']),
      dirs: array(skillName({ min: 2, max: 6 }), { min: 0, max: 3 }),
      fileLinks: array(skillName({ min: 2, max: 6 }), { min: 0, max: 2 }),
      files: array(skillName({ min: 2, max: 6 }), { min: 0, max: 2 }),
    }),
    ({ mode, dirs, fileLinks, files }) => {
      const { home, cleanup } = setupBasic([], mode === 'trae' ? ['.trae/skills'] : [], mode === 'codex' ? ['.codex/skills'] : []);
      try {
        const root = path.join(home, mode === 'trae' ? '.trae/skills' : '.codex/skills'), ext = path.join(home, 'ext.txt');
        fs.writeFileSync(ext, 'ext');
        const rootIno = fs.statSync(root).ino, used = new Set(), keptFiles = [];
        const add = (n, fn) => { const k = normName(n); if (!used.has(k)) { used.add(k); fn(n); return true; } return false; };
        for (const d of dirs) add(`d-${d}`, n => fs.mkdirSync(path.join(root, n)));
        for (const f of fileLinks) add(`l-${f}`, n => fs.symlinkSync(ext, path.join(root, n)));
        for (const f of files) add(`f-${f}.txt`, n => { fs.writeFileSync(path.join(root, n), n); keptFiles.push(n); });
        fs.mkdirSync(path.join(home, '.claude'));
        const plan = makeRemovePlan(home, [mode, 'claude-code']);
        applyRemovePlan(home, [mode, 'claude-code'], plan, () => {});
        assert.equal(fs.statSync(root).ino, rootIno);
        assert.deepEqual(fs.readdirSync(root).sort(), keptFiles.sort());
        assert.equal(lexists(path.join(home, '.claude/skills')), false);
      } finally { cleanup(); }
    },
    { runs: 14, label: 'P3-rm-invariants' },
  );
});

test('P4: rm --broken removes only direct broken/cyclic symlinks and is idempotent', () => {
  forAll(
    record({
      absBroken: int(0, 4),
      relBroken: int(0, 4),
      cycleLen: int(0, 5),
      validCount: int(0, 3),
    }),
    ({ absBroken, relBroken, cycleLen, validCount }) => {
      const { home, central, cleanup } = setupBasic(['valid-skill'], ['.trae/skills'], []);
      try {
        const root = path.join(home, '.trae/skills');
        const localFile = path.join(root, 'keep.txt'); fs.writeFileSync(localFile, 'ok');
        const nestedDir = path.join(root, 'nested'); fs.mkdirSync(nestedDir);
        const nestedBroken = path.join(nestedDir, 'inner-broken'); fs.symlinkSync('missing', nestedBroken);
        const centralBroken = path.join(central, 'c-broken'); fs.symlinkSync('missing', centralBroken);
        let expectedRemoved = 0;
        for (let i = 0; i < absBroken; i++) { fs.symlinkSync(path.join(home, `missing-abs-${i}`), path.join(root, `ab-${i}`)); expectedRemoved++; }
        for (let i = 0; i < relBroken; i++) { fs.symlinkSync(`missing-rel-${i}`, path.join(root, `rb-${i}`)); expectedRemoved++; }
        if (cycleLen >= 2) {
          for (let i = 0; i < cycleLen; i++) { fs.symlinkSync(`cyc-${(i + 1) % cycleLen}`, path.join(root, `cyc-${i}`)); expectedRemoved++; }
        }
        for (let i = 0; i < validCount; i++) fs.symlinkSync('keep.txt', path.join(root, `vl-${i}`));
        const r1 = cleanBrokenLinks(home, ['trae'], () => {});
        assert.equal(r1.removed, expectedRemoved);
        const r2 = cleanBrokenLinks(home, ['trae'], () => {});
        assert.equal(r2.removed, 0);
        assert.equal(lexists(nestedBroken), true);
        assert.equal(lexists(centralBroken), true);
        for (let i = 0; i < validCount; i++) assert.equal(lexists(path.join(root, `vl-${i}`)), true);
      } finally { cleanup(); }
    },
    { runs: 16, label: 'P4-rm-broken-surgical' },
  );
});

test('P5: case/Unicode collisions block file overwrite and replace variant symlinks canonically', () => {
  forAll(
    skillName({ min: 3, max: 8 }).gen ? record({ base: skillName({ min: 3, max: 8 }), useFile: bool() }) : null,
    ({ base, useFile }) => {
      const name = /^[0-9-]+$/.test(base) ? `sk-${base}` : base;
      const lower = name.toLowerCase(), upper = lower.toUpperCase();
      if (lower === upper) return;
      const { home, central, cleanup } = setupBasic([lower], ['.trae/skills'], []);
      try {
        const root = path.join(home, '.trae/skills');
        if (useFile) {
          fs.writeFileSync(path.join(root, upper), 'user-file');
          assert.throws(() => makePlan(home, ['trae']), /同名/);
          assert.equal(fs.readFileSync(path.join(root, upper), 'utf8'), 'user-file');
        } else {
          fs.symlinkSync(path.join(central, lower), path.join(root, upper));
          const p = makePlan(home, ['trae']); applyPlan(home, ['trae'], p, () => {});
          assert.ok(fs.readdirSync(root).includes(lower));
          assert.equal(fs.readlinkSync(path.join(root, lower)), path.join(central, lower));
        }
      } finally { cleanup(); }
    },
    { runs: 16, label: 'P5-case-collisions' },
  );
});

test('P6: central dependency closure blocks multihop, case-variant (CE-1), root within (CE-2), and cycles', () => {
  assert.equal(within('/alpha/beta', '/'), true);
  assert.equal(within('/alpha', '/alpha'), true);
  assert.equal(within('/alphabet', '/alpha'), false);
  forAll(int(1, 5), hops => {
    const { home, central, cleanup } = setupBasic(['s1'], ['.trae/skills'], []);
    try {
      const doomed = path.join(home, '.trae/skills/victim');
      fs.mkdirSync(doomed, { recursive: true });
      let prev = doomed;
      for (let i = 0; i < hops; i++) {
        const link = path.join(home, `hop-${i}`);
        fs.symlinkSync(prev, link);
        prev = link;
      }
      fs.symlinkSync(prev, path.join(central, 'dep'));
      assert.throws(() => makePlan(home, ['trae']), /中央仓库依赖/);
      // Cycle check
      fs.unlinkSync(path.join(central, 'dep'));
      fs.symlinkSync('cyc-b', path.join(central, 'cyc-a'));
      fs.symlinkSync('cyc-a', path.join(central, 'cyc-b'));
      assert.throws(() => tracePath(path.join(central, 'cyc-a'), []), /循环|层数/);
    } finally { cleanup(); }
  }, { runs: 12, label: 'P6-dependency-closure' });
  // Explicit CE-1 case-variant dependency check on case-insensitive FS
  const { home, central, cleanup } = setupBasic(['s1'], ['.trae/skills'], []);
  try {
    const doomed = path.join(home, '.trae/skills/victim'); fs.mkdirSync(doomed, { recursive: true });
    const upper = path.join(home, '.TRAE/skills/victim');
    if (lexists(upper)) {
      fs.symlinkSync(upper, path.join(central, 'dep-ci'));
      assert.throws(() => dependencySnapshot(central, [doomed]), /中央仓库依赖/);
    }
  } finally { cleanup(); }
});

test('P7: TOCTOU edits, root swap, and stage foreign files abort without collateral loss', () => {
  forAll(oneOf(['edit-nested', 'swap-root', 'central-edit', 'foreign-stage']), kind => {
    const { home, central, cleanup } = setupBasic(['s1'], ['.trae/skills'], []);
    try {
      const root = path.join(home, '.trae/skills'), old = path.join(root, 'old');
      fs.mkdirSync(old); fs.writeFileSync(path.join(old, 'data.txt'), 'before');
      if (kind === 'foreign-stage') {
        const p = makePlan(home, ['trae']), stage = path.join(path.dirname(root), '.skillc-stage-keep');
        fs.mkdirSync(stage); fs.writeFileSync(path.join(stage, 'foreign.txt'), 'keep');
        applyPlan(home, ['trae'], p, () => {});
        assert.equal(fs.readFileSync(path.join(stage, 'foreign.txt'), 'utf8'), 'keep');
        return;
      }
      const plan = makePlan(home, ['trae']);
      if (kind === 'edit-nested') fs.writeFileSync(path.join(old, 'data.txt'), 'after');
      else if (kind === 'central-edit') fs.writeFileSync(path.join(central, 's1/SKILL.md'), 'changed');
      else { fs.renameSync(root, `${root}-bak`); fs.symlinkSync(central, root); }
      assert.throws(() => applyPlan(home, ['trae'], plan, () => {}), /状态发生变化|软链接/);
    } finally { cleanup(); }
  }, { runs: 16, label: 'P7-toctou-safety' });
});

test('P8: parseMounts handles Linux octals, macOS spaces/parens (CE-4), and rejects malformed/empty input', () => {
  forAll(oneOf(['Volume', 'My Disk (1)', 'Data (Ext 2)']), label => {
    const darwinLine = `/dev/disk3s1 on /Volumes/${label} (apfs, local, journaled)`;
    assert.deepEqual(parseMounts(darwinLine, 'darwin'), [`/Volumes/${label}`]);
    const linuxPath = `/mnt/${label.replace(/ /g, '\\040')}`;
    const linuxLine = `42 1 8:1 / ${linuxPath} rw - ext4 /dev/sda1 rw`;
    assert.deepEqual(parseMounts(linuxLine, 'linux'), [`/mnt/${label}`]);
    assert.throws(() => assertNoMounts(`/Volumes/${label}`, [`/Volumes/${label}`]), /挂载点/);
  }, { runs: 12, label: 'P8-mount-parsers' });
  for (const bad of ['', '   ', '\n', 'not-a-mount']) {
    assert.throws(() => parseMounts(bad, 'linux'), /无法解析/);
    assert.throws(() => parseMounts(bad, 'darwin'), /无法解析/);
  }
});

test('P9: lock exclusivity and read-only / dry-run / invalid commands cause zero mutations', async () => {
  const { home, cleanup } = setupBasic(['s1'], ['.trae/skills'], ['.codex/skills']);
  try {
    const lockFile = path.join(home, '.agents/.skillc.lock');
    fs.mkdirSync(path.join(home, '.trae/skills/old'));
    fs.symlinkSync('missing', path.join(home, '.trae/skills/dangling'));
    const before = fs.readdirSync(path.join(home, '.trae/skills')).sort();
    await run([], { home, log: () => {} });
    await run(['check'], { home, log: () => {} });
    await run(['sync', '--dry-run'], { home, log: () => {} });
    await run(['rm', 'trae', '--dry-run'], { home, log: () => {} });
    await run(['rm', '--broken', '--dry-run'], { home, log: () => {} });
    await assert.rejects(run(['--bogus'], { home, log: () => {} }));
    assert.equal(lexists(lockFile), false);
    assert.deepEqual(fs.readdirSync(path.join(home, '.trae/skills')).sort(), before);
    withLock(home, () => {
      assert.throws(() => withLock(home, () => {}), /已有运行锁/);
      assert.throws(() => applyPlan(home, ['trae'], makePlan(home, ['trae']), () => {}), /已有运行锁/);
    });
    assert.equal(lexists(lockFile), false);
  } finally { cleanup(); }
});

test('P10: catalog uniqueness, non-nested roots, and suggestAgents determinism/bounds', () => {
  const paths = catalog.directories.map(r => r.path);
  assert.equal(new Set(paths).size, paths.length);
  const ids = allAgentIds();
  assert.equal(new Set(ids).size, ids.length);
  for (const r of catalog.directories) assert.ok(r.path.endsWith('/skills') && !r.path.includes('..'));
  forAll(record({ q: string('abcdefghijklmnopqrstuvwxyz-', { min: 0, max: 10 }), limit: int(1, 5) }), ({ q, limit }) => {
    const a = suggestAgents(q, limit), b = suggestAgents(q, limit);
    assert.deepEqual(a, b);
    assert.ok(a.length <= limit);
    assert.ok(a.every(h => ids.includes(h.id)));
  }, { runs: 40, label: 'P10-suggest-determinism' });
});

test('P11: multi-forge URLs, BOM/block-scalar frontmatter (CE-9), full-file license (CE-10), order-independent gitTreeSha', () => {
  forAll(record({
    host: oneOf(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org', 'gitee.com']),
    owner: skillName({ min: 2, max: 8 }),
    name: skillName({ min: 2, max: 8 }),
  }), ({ host, owner, name }) => {
    const https = `https://${host}/${owner}/${name}.git`;
    const ssh = `git@${host}:${owner}/${name}.git`;
    const p1 = parseGitRepo(https), p2 = parseGitRepo(ssh);
    assert.deepEqual(p1, p2);
    assert.equal(p1.host, host);
    assert.equal(p1.repo, `${owner}/${name}`);
    assert.equal(Boolean(parseGitHubRepo(https)), host === 'github.com');
    assert.ok(buildRepoUrl(host, p1.repo, 'skills/x/SKILL.md', 'main').startsWith(`https://${host}/${owner}/${name}/`));
  }, { runs: 25, label: 'P11-multi-forge' });
  // CE-9: BOM, inline comment, and `---` inside block scalar
  const fm = parseFrontmatter('\uFEFF---\nname: demo # trailing comment\ndescription: |\n  line1\n  ---\n  line2\nmetadata:\n  author: "Acme Org"\n---\nbody text');
  assert.equal(fm.fields.name, 'demo');
  assert.equal(fm.metadata.author, 'Acme Org');
  assert.equal(fm.body.trim(), 'body text');
  // CE-10 & gitTreeSha order independence
  const h = mkHome();
  try {
    const d1 = path.join(h, 'd1'), d2 = path.join(h, 'd2');
    fs.mkdirSync(d1); fs.mkdirSync(d2);
    fs.writeFileSync(path.join(d1, 'LICENSE'), `${'x\n'.repeat(3000)}Copyright 2027 Late Holder\n`);
    assert.equal(extractLicenseHolder(d1), 'Late Holder');
    fs.writeFileSync(path.join(d1, 'a.txt'), 'A'); fs.writeFileSync(path.join(d1, 'b.txt'), 'B');
    fs.writeFileSync(path.join(d2, 'b.txt'), 'B'); fs.writeFileSync(path.join(d2, 'a.txt'), 'A');
    fs.writeFileSync(path.join(d2, 'LICENSE'), `${'x\n'.repeat(3000)}Copyright 2027 Late Holder\n`);
    assert.equal(gitTreeSha(d1), gitTreeSha(d2));
  } finally { rmHome(h); }
});

test('P12: provenance conservation laws, CE-5/CE-11 resilience, hash matching, conflicts, and pure JSON', async () => {
  forAll(record({ nCentral: int(0, 4), nLocal: int(0, 3), withConflict: bool() }), ({ nCentral, nLocal, withConflict }) => {
    const { home, central, cleanup } = setupBasic(Array.from({ length: nCentral }, (_, i) => `c-${i}`), ['.trae/skills'], []);
    try {
      const lockSkills = {};
      for (let i = 0; i < nCentral; i++) {
        if (i % 2 === 0) lockSkills[`c-${i}`] = { source: `org/repo-${i}`, sourceType: 'github', sourceUrl: `https://github.com/org/repo-${i}.git` };
      }
      fs.writeFileSync(path.join(home, '.agents/.skill-lock.json'), JSON.stringify({ version: 3, skills: lockSkills }));
      if (withConflict && nCentral > 0) fs.writeFileSync(path.join(central, 'c-0/SKILL.md'), '---\nname: c-0\nrepo: other/conflict\n---\n');
      for (let i = 0; i < nLocal; i++) fs.mkdirSync(path.join(home, `.trae/skills/l-${i}`));
      const extSkill = path.join(home, 'ext-local'); fs.mkdirSync(extSkill);
      fs.symlinkSync(extSkill, path.join(home, '.trae/skills/ext-link'));
      // CE-11: regular file README.md inside plugin skills/ must never trigger ENOTDIR
      const mktSkills = path.join(home, '.claude/plugins/marketplaces/m1/skills');
      fs.mkdirSync(mktSkills, { recursive: true }); fs.writeFileSync(path.join(mktSkills, 'README.md'), 'docs');
      const rep = analyzeProvenance(home);
      const { summary: s, groups } = rep;
      assert.equal(s.total, s.centralCount + s.platformLocalCount);
      assert.equal(s.total, s.byConfidence.high + s.byConfidence.medium + s.byConfidence.low + s.byConfidence.unknown);
      assert.equal(s.total, groups.reduce((acc, g) => acc + g.count, 0));
      assert.ok(rep.skills.some(sk => sk.name === 'ext-link' && sk.location === 'platform'));
      if (withConflict && nCentral > 0) assert.ok(rep.conflicts.some(c => c.skill === 'c-0'));
    } finally { cleanup(); }
  }, { runs: 10, label: 'P12-provenance-laws' });
  const { home, cleanup } = setupBasic(['s1'], ['.trae/skills'], []);
  try {
    const out = [], prev = process.env.FORCE_COLOR; process.env.FORCE_COLOR = '1';
    try { await run(['check', '--json'], { home, log: t => out.push(t) }); }
    finally { if (prev === undefined) delete process.env.FORCE_COLOR; else process.env.FORCE_COLOR = prev; }
    const raw = out.join('\n');
    assert.doesNotMatch(raw, /\x1b\[/);
    const parsed = JSON.parse(raw);
    assert.ok(Array.isArray(parsed.conflicts) && Array.isArray(parsed.skills[0].evidences));
  } finally { cleanup(); }
});

test('P13: UI geometric invariants (CE-6 renderBar, CE-7 renderBox, CE-8 truncateVisual)', () => {
  const theme = createTheme(true);
  forAll(record({
    s: ansiString({ min: 1, max: 14 }),
    w: int(0, 20),
    counts: tuple(nat(10), nat(10), nat(10), nat(10)),
  }), ({ s, w, counts }) => {
    assert.equal(displayWidth(stripAnsi(s)), displayWidth(s));
    const tr = truncateVisual(s, w);
    assert.ok(displayWidth(tr) <= w, `truncate width ${displayWidth(tr)} > ${w}`);
    if (s.includes('\x1b[') && w >= 2 && displayWidth(s) > w) assert.ok(tr.includes('\x1b[') && tr.endsWith('\x1b[0m'));
    const segs = counts.map(c => ({ count: c, color: theme.green }));
    assert.equal(displayWidth(renderBar(segs, w, theme)), w);
    const box = renderBox(s, [s, 'ok'], theme, Math.max(14, w));
    const lineWidths = box.split('\n').map(displayWidth);
    assert.equal(new Set(lineWidths).size, 1, `box mismatch: ${JSON.stringify(lineWidths)}`);
    const wrapped = wrapTokens(['alpha', 'beta', '中文', 'delta'], Math.max(12, w), '  ', ' · ');
    assert.ok(wrapped.length >= 1);
    const grid = renderGrid(['a', 'bb', '中文'], Math.max(24, w), '  │ ', 2);
    assert.ok(grid.every(l => l.startsWith('  │ ')));
  }, { runs: 50, label: 'P13-ui-geometry' });
});

test('P14: stateful filesystem model holds safety and consistency invariants across random sequences', async () => {
  const cmdArb = oneOf(['sync', 'rm-trae', 'rm-codex', 'rm-broken', 'check', 'inventory', 'add-central', 'add-file', 'add-broken', 'add-file-link']);
  await runModel(
    cmdArb,
    async () => {
      const { home, central, cleanup } = setupBasic(['s-init'], ['.trae/skills'], ['.codex/skills']);
      const ext = path.join(home, 'external.txt'); fs.writeFileSync(ext, 'ext-data');
      const traeNote = path.join(home, '.trae/skills/keep.txt'); fs.writeFileSync(traeNote, 'trae-keep');
      const codexNote = path.join(home, '.codex/skills/keep.txt'); fs.writeFileSync(codexNote, 'codex-keep');
      const centralNote = path.join(central, 's-init/SKILL.md');
      return { home, central, ext, traeNote, codexNote, centralNote, seq: 0, cleanup };
    },
    async (ctx, cmd) => {
      const idx = ++ctx.seq, trae = path.join(ctx.home, '.trae/skills'), codex = path.join(ctx.home, '.codex/skills');
      const centralBefore = fs.readFileSync(ctx.centralNote, 'utf8');
      if (cmd === 'sync') await run(['sync', '--yes'], { home: ctx.home, log: () => {} });
      else if (cmd === 'rm-trae') await run(['rm', 'trae', '--yes'], { home: ctx.home, log: () => {} });
      else if (cmd === 'rm-codex') await run(['rm', 'codex', '--yes'], { home: ctx.home, log: () => {} });
      else if (cmd === 'rm-broken') await run(['rm', '--broken'], { home: ctx.home, log: () => {} });
      else if (cmd === 'check') {
        const res = await run(['check'], { home: ctx.home, log: () => {} });
        assert.equal(res.provenance.summary.total, res.provenance.summary.centralCount + res.provenance.summary.platformLocalCount);
      } else if (cmd === 'inventory') await run([], { home: ctx.home, log: () => {} });
      else if (cmd === 'add-central') { const d = path.join(ctx.central, `s-${idx}`); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'SKILL.md'), `m-${idx}`); }
      else if (cmd === 'add-file') fs.writeFileSync(path.join(trae, `note-${idx}.txt`), `n-${idx}`);
      else if (cmd === 'add-broken') fs.symlinkSync(`miss-${idx}`, path.join(trae, `brk-${idx}`));
      else if (cmd === 'add-file-link') fs.symlinkSync(ctx.ext, path.join(codex, `fl-${idx}`));

      // Universal invariants checked after EVERY step
      assert.equal(fs.readFileSync(ctx.centralNote, 'utf8'), centralBefore);
      assert.equal(fs.readFileSync(ctx.traeNote, 'utf8'), 'trae-keep');
      assert.equal(fs.readFileSync(ctx.codexNote, 'utf8'), 'codex-keep');
      assert.equal(fs.readFileSync(ctx.ext, 'utf8'), 'ext-data');
      assert.equal(fs.lstatSync(trae).isSymbolicLink(), false);
      assert.equal(fs.lstatSync(codex).isSymbolicLink(), false);
      assert.equal(lexists(path.join(ctx.home, '.agents/.skillc.lock')), false);
      if (cmd === 'rm-codex' || cmd === 'sync') {
        const codexInfo = inspectPlatforms(ctx.home).find(i => i.ids.includes('codex'));
        assert.equal(codexInfo.folders, 0);
        assert.equal(codexInfo.symlinks, 0);
      }
      if (cmd === 'rm-broken') {
        assert.equal(fs.readdirSync(trae).some(n => brokenLink(path.join(trae, n))), false);
      }
    },
    { runs: 14, maxSteps: 7, seed: DEFAULT_SEED, label: 'P14-stateful-model' },
  );
});
