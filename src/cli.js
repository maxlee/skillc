import { homedir } from 'node:os';
import { readFileSync, realpathSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import path from 'node:path';
import { catalog, allAgentIds, unknownAgentError, findProjectOnly, isCentralOnlyAgent, inspectCentral, inspectPlatforms, cleanBrokenLinks, makePlan, applyPlan, makeRemovePlan, applyRemovePlan } from './skills.js';
import { analyzeProvenance } from './provenance.js';
import { shouldUseColor, createTheme, termWidth, shortPath, displayWidth, renderBox, renderSection, renderBar, wrapTokens, renderGrid, renderTable, padEndVisual } from './ui.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const TIERS = [['high', '高可信来源', '●', t => t.green], ['medium', '中可信来源', '●', t => t.cyan], ['low', '低可信来源', '●', t => t.yellow], ['unknown', '未知来源', '○', t => t.gray]];
const displayHomeOf = home => { try { return realpathSync(home); } catch { return home; } };
const parseTargets = list => [...new Set(list)].map(id => { if (!allAgentIds().includes(id)) throw unknownAgentError(id); return id; });
const sameGitUrl = (a, b) => Boolean(a && b) && a.replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase() === b.replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase();
const confirm = async () => {
  if (!process.stdin.isTTY) throw new Error('非交互终端无法确认，请补充 --yes 后执行。');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question('输入 DELETE 确认执行：')) === 'DELETE'; } finally { rl.close(); }
};
const formatTrees = (item, sources, theme, log, markUnique = true) => {
  const maxW = item.trees.length ? Math.max(...item.trees.map(t => displayWidth(path.basename(t[0].file)))) : 0;
  for (const [saved] of item.trees) {
    const name = path.basename(saved.file), uniq = markUnique && !sources.some(s => path.basename(s) === name);
    log(saved.target !== undefined ? `  ${theme.yellow('×')} 删除旧链接    ${name}` : `  ${theme.red('-')} 永久删除目录  ${uniq ? `${padEndVisual(name, maxW)}  ${theme.yellow('[中央无同名]')}` : name}`);
  }
};
const printHints = (targets, theme, log, isRm) => {
  for (const id of targets || []) {
    if (findProjectOnly(id)) log(`\n${theme.dim('提示：')}${id} 为仅项目级平台（无全局目录），无需处理。`);
    else if (isCentralOnlyAgent(id)) log(`\n${theme.dim('提示：')}${id} ${isRm ? '直接使用中央仓库，无独立平台目录，无需处理。' : '已直接使用中央仓库，无需处理。'}`);
  }
};
function formatCheck(prov, broken, warnings, { displayHome, theme, width, log }) {
  const { summary: s, groups } = prov, rail = `  ${theme.dim('│')} `;
  const cStatus = prov.centralAnomaly ? theme.red(`异常：${prov.centralAnomaly}`) : (prov.centralExists ? theme.green(`${s.centralCount} 个技能`) : theme.yellow('尚未创建'));
  const brokenPlat = new Set(broken.broken.map(i => i.root)).size;
  const bar = renderBar([{ count: s.byConfidence.high, color: theme.green }, { count: s.byConfidence.medium, color: theme.cyan }, { count: s.byConfidence.low, color: theme.yellow }, { count: s.byConfidence.unknown, color: theme.gray }], 22, theme);
  log(renderBox('skillc check · 技能来源与健康检查', [
    `${theme.dim('中央仓库')}  ${theme.bold(shortPath(prov.central, displayHome))}  ${cStatus}`,
    `${theme.dim('扫描统计')}  ${s.total} 个唯一技能${theme.dim(`（中央 ${s.centralCount} · 仅平台 ${s.platformLocalCount}）`)}${s.duplicateCopyCount > 0 ? ` · ${theme.yellow(`${s.duplicateCopyCount} 份散落副本`)}` : ''}`,
    `${theme.dim('失效链接')}  ${broken.broken.length ? theme.boldRed(`${broken.broken.length} 个`) + theme.dim(`（分布于 ${brokenPlat} 个平台）`) : theme.green('0 个')}`,
    `${theme.dim('置信分布')}  ${bar}  ${theme.green('高')} ${s.byConfidence.high}  ${theme.cyan('中')} ${s.byConfidence.medium}  ${theme.yellow('低')} ${s.byConfidence.low}  ${theme.gray('未知')} ${s.byConfidence.unknown}`,
  ], theme, width));
  for (const [key, title, dot, pick] of TIERS) {
    const list = groups.filter(g => g.confidence === key); if (!list.length) continue;
    log(''); log(renderSection(title, `${list.length} 组 · ${list.reduce((sum, g) => sum + g.count, 0)} 个技能`, theme, width));
    const color = pick(theme);
    list.forEach((g, idx) => {
      if (idx > 0) log('');
      log(`  ${color(dot)} ${theme.bold(g.label)}  ${theme.dim(`${g.count} 个技能`)}${g.duplicateCopyCount > 0 ? theme.dim(' · ') + theme.yellow(`含 ${g.duplicateCopyCount} 份平台副本`) : ''}`);
      if (g.githubUrl) log(`${rail}${theme.dim('↗')} ${theme.cyan(g.githubUrl)}`);
      if (g.installUrl && g.installUrl !== g.githubUrl && !sameGitUrl(g.installUrl, g.githubUrl)) log(`${rail}${theme.dim('↗ 安装源')} ${theme.cyan(g.installUrl)}`);
      for (const sk of g.skills.filter(x => x.conflict)) log(`${rail}${theme.yellow('!')} ${theme.yellow(`${sk.name}：${sk.conflict.message}`)}`);
      const centralSkills = g.skills.filter(x => x.location === 'central'), localSkills = g.skills.filter(x => x.location === 'platform');
      if (centralSkills.length) {
        const showDup = g.skills.length <= 5 || new Set(centralSkills.map(x => x.duplicateCopies.length)).size > 1;
        for (const line of renderGrid(centralSkills.map(x => (x.duplicateCopies.length > 0 && showDup ? `${x.name}${theme.dim(`(+${x.duplicateCopies.length})`)}` : x.name)), width, rail, 3)) log(line);
      }
      if (localSkills.length) {
        if (centralSkills.length) { log(`  ${theme.dim('│')}`); log(`${rail}${theme.yellow(`仅存在于平台目录（未在中央仓库，共 ${localSkills.length} 个）`)}`); }
        log(renderTable(['技能', '所在平台目录'], localSkills.map(x => [theme.yellow(x.name), theme.dim(x.platformRoots.length > 2 ? `${x.platformRoots.length} 个平台` : x.platformRoots.map(r => shortPath(r, displayHome)).join(', '))]), ['left', 'left'], theme, rail));
      }
    });
  }
  if (warnings.length) { log(''); log(renderSection('目录告警', `${warnings.length} 条`, theme, width)); for (const w of warnings) log(`  ${theme.yellow('!')} ${w}`); }
  log(''); log(renderSection('失效链接', broken.broken.length ? `${broken.broken.length} 个 · ${brokenPlat} 个平台` : `检查了 ${broken.checked} 个平台`, theme, width));
  if (!broken.broken.length) { log(`  ${theme.green('✓')} 未发现失效链接。`); return; }
  const byRoot = new Map();
  for (const item of broken.broken) (byRoot.get(item.root) || byRoot.set(item.root, []).get(item.root)).push(item);
  for (const [root, items] of [...byRoot.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    log(`  ${theme.bold(shortPath(root, displayHome))} ${theme.dim(`(${items.length})`)}`);
    const maxN = Math.max(...items.map(i => displayWidth(path.basename(i.file))));
    for (const i of items) log(`  ${theme.dim('│')} ${theme.red('✖')} ${padEndVisual(path.basename(i.file), maxN)}  ${theme.dim('→')} ${theme.dim(i.target)}`);
  }
  log(`\n  ${theme.dim('提示：以上为只读检查，未修改文件。运行')} ${theme.cyan('skillc rm --broken')} ${theme.dim('可一键清理失效链接。')}`);
}
const formatHelp = (theme, width) => {
  const po = (catalog.project_only || []).flatMap(r => r.ids).sort();
  return [
    `${theme.boldCyan('skillc')} ${theme.dim(`v${pkg.version}`)} — 清理散落 AI 平台 Skills、管理逐项软链与离线溯源`, '',
    renderSection('用法', '', theme, width), '  skillc [check|sync|rm] [平台名称 ...] [--dry-run] [--yes] [--broken] [--json]', '',
    renderSection('命令', '', theme, width),
    ...[['skillc', '只读盘点中央仓库及所有本地平台'], ['skillc check [平台 ...]', '只读分析技能来源与失效链接'], ['skillc sync [平台 ...]', '同步独立平台软链，清理历史遗留目录'], ['skillc rm <平台 ...>', '清空指定平台 skills（保留空目录与普通文件）'], ['skillc rm --broken [平台 ...]', '仅清理失效软链接（不动真实目录）']].map(([c, d]) => `  ${padEndVisual(theme.cyan(c), 31)}${d}`), '',
    renderSection('选项', '', theme, width),
    ...[['--dry-run', '仅预览计划，不写入文件、不建锁（sync / rm）'], ['--yes', '跳过交互确认，非 TTY 必传（sync / rm）'], ['--broken', '仅清理失效软链接（rm）'], ['--json', '输出纯净 JSON 报告（check）'], ['-h, --help', '显示帮助信息'], ['-v, --version', '显示版本号']].map(([o, d]) => `  ${padEndVisual(theme.bold(o), 18)}${d}`), '',
    renderSection('支持平台', `${allAgentIds().length} 个`, theme, width), ...wrapTokens(allAgentIds(), width, '  ', ', '),
    ...(po.length ? ['', `  ${theme.dim(`仅项目级（无全局目录）：${po.join(', ')}`)}`] : []),
  ].join('\n');
};
async function runMutation(isRm, { home, targets, values, displayHome, theme, width, log, ask }) {
  const expected = isRm ? makeRemovePlan(home, targets) : makePlan(home, targets);
  const changed = expected.plans.filter(p => p.changed).length;
  const title = isRm ? (values['dry-run'] ? 'skillc rm --dry-run · 清空预览' : 'skillc rm · 平台 Skills 清空') : (values['dry-run'] ? 'skillc sync --dry-run · 同步预览' : 'skillc sync · 同步计划');
  log(renderBox(title, [
    ...(isRm ? [`${theme.dim('目标平台')}  ${theme.bold(targets.join(', '))}`] : []),
    `${theme.dim('中央仓库')}  ${theme.bold(shortPath(expected.central, displayHome))}  ${theme.dim('（保留原内容）')}`,
    `${theme.dim(isRm ? '涉及目录' : '涉及平台')}  共 ${expected.plans.length} 个目录，${changed} 个${isRm ? '待清空' : '待处理'}`,
  ], theme, width));
  printHints(targets, theme, log, isRm);
  if (!expected.plans.length) { log(`\n${theme.dim(isRm ? '未发现可清空的平台目录，无需处理。' : '未发现需要处理的平台目录，无需处理。')}`); return; }
  for (const item of expected.plans) {
    const badge = item.mode === 'legacy' ? theme.yellow('○ 历史遗留') : theme.green('● 同步链接');
    const note = isRm ? '（保留空根目录与普通文件，不重建软链）' : (item.mode === 'legacy' ? '（仅清理，不重建软链）' : `（${item.rootExists ? '保留根目录' : '创建根目录'}）`);
    log(`\n${badge} ${theme.bold(shortPath(item.root, displayHome))} ${theme.dim(note)}`);
    if (isRm && item.ids.length > 1) log(`  ${theme.dim(`关联平台：${item.agents}（${item.ids.join(', ')}）`)}`);
    if (isRm && item.mode === 'link') log(`  ${theme.boldRed('!')} ${theme.red(`警告：${item.agents} 为独立目录平台（不读取 ~/.agents/skills），清空后将失去全部全局技能。`)}`);
    formatTrees(item, expected.sources, theme, log, isRm || item.mode === 'link');
    for (const s of item.links) log(`  ${theme.green('+')} 建立软链接    ${path.basename(s)}`);
    if (isRm && item.entries.length > item.remove.length) log(`  ${theme.dim(`保留普通文件：${item.entries.length - item.remove.length} 个`)}`);
    if (isRm && !item.changed) log(`  ${theme.green('✓')} 目录已为空或尚未创建，无需清空。`);
  }
  log(''); log(renderSection(isRm ? '清空汇总' : '计划汇总', `共发现 ${expected.plans.length} 个平台目录，其中 ${changed} 个${isRm ? '待清空' : '待处理'}`, theme, width));
  if (values['dry-run']) { log(`  ${theme.dim('仅预览，未修改文件。')}`); return; }
  if (!changed) { log(`  ${theme.green('✓')} 无需修改。`); return; }
  log(`  ${theme.yellow('!')} ${isRm ? '将永久删除上述技能子目录与软链接，不合并、不备份；保留 skills/ 根目录及普通文件，不重建软链。请先关闭相关平台。' : '原 Skills 子目录将永久删除，不合并、不备份；保留根目录及普通文件。历史遗留目录仅清理残留，不重建软链。'}`);
  if (!values.yes && !await ask()) { log('已取消。'); return; }
  (isRm ? applyRemovePlan : applyPlan)(home, targets, expected, log);
}
export async function run(args = process.argv.slice(2), options = {}) {
  const { home = homedir(), log = console.log, ask = confirm, color, width } = options;
  const theme = createTheme(shouldUseColor({ color, isDefaultLog: log === console.log }));
  const maxWidth = termWidth({ width }), displayHome = displayHomeOf(home);
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { 'dry-run': { type: 'boolean' }, yes: { type: 'boolean' }, broken: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
  if (values.help) { log(formatHelp(theme, maxWidth)); return; }
  if (values.version) { log(pkg.version); return; }
  const [cmd, ...rest] = positionals;
  if (!cmd) {
    if (values['dry-run'] || values.yes) throw new Error('--dry-run、--yes 仅用于 sync 或 rm 命令，例如：skillc sync --dry-run');
    if (values.broken) throw new Error('--broken 仅用于 rm 命令，例如：skillc rm --broken');
    if (values.json) throw new Error('--json 仅用于 check 命令，例如：skillc check --json');
    const central = inspectCentral(home, { allowAnomaly: true }), inv = inspectPlatforms(home);
    const cStatus = central.anomaly ? theme.red(`异常：${central.anomaly}`) : (central.rootExists ? theme.green(`${central.folders} 个技能`) : theme.yellow('尚未创建'));
    log(renderBox('skillc · 本地平台 Skills 盘点', [
      `${theme.dim('中央仓库')}  ${theme.bold(shortPath(central.root, displayHome))}  ${cStatus}`,
      `${theme.dim('发现平台')}  ${inv.length} 个${theme.dim(`（${inv.filter(i => i.mode === 'link').length} 个同步链接 · ${inv.filter(i => i.mode === 'legacy').length} 个历史遗留）`)}`,
    ], theme, maxWidth));
    if (inv.length) {
      log(''); log(renderTable(['平台 ID', '平台目录', '模式', '文件夹', '软链接', '状态'], inv.map(i => [
        theme.cyan(i.ids.join(', ')), shortPath(i.root, displayHome), i.mode === 'legacy' ? theme.yellow('历史遗留') : theme.green('同步链接'),
        i.anomaly ? theme.dim('-') : String(i.folders), i.anomaly ? theme.dim('-') : String(i.symlinks),
        i.anomaly ? theme.red(`! ${i.anomaly}`) : (i.mode === 'legacy' ? (i.folders === 0 && i.symlinks === 0 ? theme.dim('已清空') : theme.yellow('有残留')) : (i.rootExists ? theme.green('正常') : theme.dim('未创建'))),
      ]), ['left', 'left', 'left', 'right', 'right', 'left'], theme));
    }
    log(`\n${theme.dim('仅统计直接子项；软链接包含失效链接，普通文件不计数。未修改文件。')}`);
    return;
  }
  if (cmd === 'check') {
    if (values.broken) throw new Error('清理失效链接请使用 skillc rm --broken');
    if (values.yes || values['dry-run']) throw new Error('check 为纯只读命令，不接受 --yes 或 --dry-run');
    const prov = analyzeProvenance(home, rest.length ? parseTargets(rest) : undefined), { broken, ...publicProv } = prov;
    const warnings = [...new Set([...prov.warnings, ...broken.warnings])];
    if (values.json) log(JSON.stringify({ ...publicProv, brokenLinks: broken.broken, checkedPlatforms: broken.checked, warnings }, null, 2));
    else formatCheck(publicProv, broken, warnings, { displayHome, theme, width: maxWidth, log });
    return { provenance: prov, broken };
  }
  if (cmd === 'sync' || cmd === 'rm') {
    if (values.json) throw new Error('--json 仅用于 check 命令，例如：skillc check --json');
    if (cmd === 'sync' && values.broken) throw new Error('--broken 仅用于 rm 命令，例如：skillc rm --broken');
    if (cmd === 'rm' && values.broken) { if (values.yes) throw new Error('rm --broken 自动清理失效链接，无需 --yes'); return cleanBrokenLinks(home, rest.length ? parseTargets(rest) : undefined, log, Boolean(values['dry-run'])); }
    if (values['dry-run'] && values.yes) throw new Error('--dry-run 不能与 --yes 一起使用');
    if (cmd === 'rm' && !rest.length) throw new Error('请指定至少一个要清空的平台，例如：skillc rm opencode；或使用 skillc rm --broken 清理失效链接。');
    await runMutation(cmd === 'rm', { home, targets: rest.length ? parseTargets(rest) : undefined, values, displayHome, theme, width: maxWidth, log, ask });
    return;
  }
  throw new Error('未知命令，仅支持 check、sync、rm；省略命令则显示平台目录盘点。');
}
