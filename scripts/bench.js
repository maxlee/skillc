import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const BASELINE_REV = '1f99669';
const PLATFORMS = ['.trae/skills', '.claude/skills', '.codebuddy/skills', '.cursor/skills', '.codex/skills'];
const LINK_PLATFORMS = PLATFORMS.slice(0, 3);
const LEGACY_PLATFORMS = PLATFORMS.slice(3);

const median = values => {
  const s = [...values].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function makeFixture({ centralSkills, centralFiles, platSkills, platFiles, oldSymlinks = false, alreadyLinked = 0 }) {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(tmpdir()), 'skillc-bench-'));
  const central = path.join(home, '.agents/skills');
  fs.mkdirSync(central, { recursive: true });
  for (let i = 0; i < centralSkills; i++) {
    const dir = path.join(central, `skill-${String(i).padStart(3, '0')}`, 'sub');
    fs.mkdirSync(dir, { recursive: true });
    for (let j = 0; j < centralFiles; j++) fs.writeFileSync(path.join(dir, `f${j}.txt`), `c-${i}-${j}`);
  }
  for (const rel of PLATFORMS) {
    const root = path.join(home, rel);
    fs.mkdirSync(root, { recursive: true });
    const isLink = LINK_PLATFORMS.includes(rel);
    for (let i = 0; i < (alreadyLinked && isLink ? alreadyLinked : platSkills); i++) {
      const name = `skill-${String(i).padStart(3, '0')}`;
      if (alreadyLinked && isLink && i < alreadyLinked - platSkills) fs.symlinkSync(path.join(central, name), path.join(root, name));
      else if (oldSymlinks) fs.symlinkSync(path.join(home, 'external-stale'), path.join(root, name));
      else {
        const dir = path.join(root, name, 'sub');
        fs.mkdirSync(dir, { recursive: true });
        for (let j = 0; j < platFiles; j++) fs.writeFileSync(path.join(dir, `f${j}.txt`), `o-${i}-${j}`);
      }
    }
  }
  return home;
}

function makeBrokenFixture(n) {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(tmpdir()), 'skillc-broken-bench-'));
  fs.mkdirSync(path.join(home, '.agents/skills/keep'), { recursive: true });
  for (const rel of PLATFORMS.slice(0, 4)) {
    const root = path.join(home, rel); fs.mkdirSync(root, { recursive: true });
    for (let i = 0; i < n; i++) fs.symlinkSync(`missing-${i}`, path.join(root, `broken-${i}`));
    fs.symlinkSync(path.join(home, '.agents/skills/keep'), path.join(root, 'valid-keep'));
  }
  return home;
}

function verifySync(home, expectedSkills) {
  const central = path.join(home, '.agents/skills');
  for (const rel of LINK_PLATFORMS) {
    const root = path.join(home, rel);
    assert.equal(fs.readdirSync(root).length, expectedSkills);
    assert.equal(fs.readlinkSync(path.join(root, 'skill-000')), path.join(central, 'skill-000'));
  }
  for (const rel of LEGACY_PLATFORMS) assert.deepEqual(fs.readdirSync(path.join(home, rel)), []);
}

function benchSync(label, mod, spec, runs, warmup = 1) {
  for (let w = 0; w < warmup; w++) {
    const h = makeFixture(spec);
    try { const p = mod.skills.makePlan(h); mod.skills.applyPlan(h, undefined, p, () => {}); verifySync(h, spec.centralSkills); }
    finally { fs.rmSync(h, { recursive: true, force: true }); }
  }
  const times = [];
  for (let r = 0; r < runs; r++) {
    const h = makeFixture(spec);
    try {
      const t0 = performance.now(), p = mod.skills.makePlan(h);
      mod.skills.applyPlan(h, undefined, p, () => {});
      const dt = performance.now() - t0;
      verifySync(h, spec.centralSkills); times.push(dt);
    } finally { fs.rmSync(h, { recursive: true, force: true }); }
  }
  const med = median(times);
  console.log(`  ${label}: median ${med.toFixed(2)} ms (runs: ${times.map(v => v.toFixed(1)).join(', ')})`);
  return med;
}

function benchBroken(label, mod, n, runs) {
  const times = [];
  for (let r = 0; r < runs; r++) {
    const h = makeBrokenFixture(n);
    try {
      const t0 = performance.now(), res = mod.skills.cleanBrokenLinks(h, undefined, () => {});
      const dt = performance.now() - t0;
      assert.equal(res.removed, n * 4); times.push(dt);
    } finally { fs.rmSync(h, { recursive: true, force: true }); }
  }
  const med = median(times);
  console.log(`  ${label}: median ${med.toFixed(2)} ms (runs: ${times.map(v => v.toFixed(1)).join(', ')})`);
  return med;
}

const loadMods = async dir => ({
  skills: await import(pathToFileURL(path.join(dir, 'src/skills.js')).href),
  provenance: await import(pathToFileURL(path.join(dir, 'src/provenance.js')).href),
});

const baselineDir = fs.mkdtempSync(path.join(fs.realpathSync(tmpdir()), 'skillc-baseline-'));
try {
  const tarBuf = execFileSync('git', ['archive', BASELINE_REV], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-C', baselineDir], { input: tarBuf });
  const baseline = await loadMods(baselineDir), current = await loadMods(ROOT);

  console.log('=== 1. Sync small (30x5x10, central=360 files) ===');
  const smallSpec = { centralSkills: 30, centralFiles: 10, platSkills: 30, platFiles: 10 };
  const bSmall = benchSync('baseline 1f99669', baseline, smallSpec, 2, 1);
  const cSmall = benchSync('current workspace', current, smallSpec, 5, 1);
  const rmFloor = (() => {
    const h = makeFixture(smallSpec);
    try { const t0 = performance.now(); for (const rel of PLATFORMS) for (const n of fs.readdirSync(path.join(h, rel))) fs.rmSync(path.join(h, rel, n), { recursive: true }); return performance.now() - t0; }
    finally { fs.rmSync(h, { recursive: true, force: true }); }
  })();
  console.log(`  => speedup: ${(bSmall / cSmall).toFixed(1)}x | APFS bare fs.rmSync floor: ${rmFloor.toFixed(2)} ms (OS ceiling ${(bSmall / rmFloor).toFixed(1)}x)`);

  console.log('=== 2. Sync realistic $HOME (central=178x20=3560 files, 50x5x4 old copies) ===');
  const realSpec = { centralSkills: 178, centralFiles: 20, platSkills: 50, platFiles: 4 };
  const bReal = benchSync('baseline 1f99669', baseline, realSpec, 1, 0);
  const cReal = benchSync('current workspace', current, realSpec, 5, 1);
  console.log(`  => speedup: ${(bReal / cReal).toFixed(1)}x`);

  console.log('=== 3. Sync incremental relink (central=150x20=3000 files, 120 kept + 30 replaced) ===');
  const incSpec = { centralSkills: 150, centralFiles: 20, platSkills: 30, platFiles: 0, oldSymlinks: true, alreadyLinked: 150 };
  const bInc = benchSync('baseline 1f99669', baseline, incSpec, 1, 0);
  const cInc = benchSync('current workspace', current, incSpec, 5, 1);
  console.log(`  => speedup: ${(bInc / cInc).toFixed(1)}x`);

  console.log('=== 4. rm --broken (100 broken links x 4 platforms = 400 links) ===');
  const bb = benchBroken('baseline 1f99669', baseline, 100, 2);
  const cb = benchBroken('current workspace', current, 100, 5);
  console.log(`  => speedup: ${(bb / cb).toFixed(1)}x`);

  console.log('=== 5. Real $HOME read-only check (strictly zero writes) ===');
  const home = homedir();
  const runCheck = mod => {
    const t0 = performance.now(), prov = mod.provenance.analyzeProvenance(home);
    const broken = prov.broken ?? mod.skills.scanBrokenLinks(home);
    return { ms: performance.now() - t0, summary: prov.summary, broken: broken.broken.length, conflicts: prov.conflicts?.length || 0, skills: prov.skills };
  };
  const bC = [runCheck(baseline), runCheck(baseline), runCheck(baseline)], cC = [runCheck(current), runCheck(current), runCheck(current)];
  const bMs = median(bC.map(r => r.ms)), cMs = median(cC.map(r => r.ms));
  console.log(`  baseline check: ${bMs.toFixed(2)} ms | total=${bC[0].summary.total} high=${bC[0].summary.byConfidence.high} med=${bC[0].summary.byConfidence.medium} low=${bC[0].summary.byConfidence.low} unknown=${bC[0].summary.byConfidence.unknown} broken=${bC[0].broken}`);
  console.log(`  current  check: ${cMs.toFixed(2)} ms | total=${cC[0].summary.total} high=${cC[0].summary.byConfidence.high} med=${cC[0].summary.byConfidence.medium} low=${cC[0].summary.byConfidence.low} unknown=${cC[0].summary.byConfidence.unknown} broken=${cC[0].broken} conflicts=${cC[0].conflicts}`);
  console.log(`  => check speedup: ${(bMs / cMs).toFixed(2)}x | unknown: ${bC[0].summary.byConfidence.unknown} -> ${cC[0].summary.byConfidence.unknown}`);
  const byEv = {}; for (const s of cC[0].skills) byEv[s.evidence] = (byEv[s.evidence] || 0) + 1;
  console.log(`  evidence breakdown: ${JSON.stringify(byEv)}`);
} finally {
  fs.rmSync(baselineDir, { recursive: true, force: true });
}
