import { homedir } from 'node:os';
import { readFileSync, realpathSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import path from 'node:path';
import {
  catalog, allAgentIds, unknownAgentError, findProjectOnly, isCentralOnlyAgent,
  inspectCentral, inspectPlatforms, scanBrokenLinks, cleanBrokenLinks,
  makePlan, applyPlan, makeRemovePlan, applyRemovePlan,
} from './skills.js';
import { analyzeProvenance } from './provenance.js';
import {
  shouldUseColor, createTheme, termWidth, shortPath, displayWidth,
  renderBox, renderSection, renderBar, wrapTokens, renderGrid, renderTable, padEndVisual,
} from './ui.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const TIER_META = [
  { key: 'high', title: '高可信来源', dot: '●', color: t => t.green },
  { key: 'medium', title: '中可信来源', dot: '●', color: t => t.cyan },
  { key: 'low', title: '低可信来源', dot: '●', color: t => t.yellow },
  { key: 'unknown', title: '未知来源', dot: '○', color: t => t.gray },
];

function resolveDisplayHome(home) {
  try { return realpathSync(home); }
  catch { return home; }
}

function parseTargets(list) {
  const targets = [...new Set(list)];
  const known = new Set(allAgentIds());
  for (const id of targets) {
    if (!known.has(id)) throw unknownAgentError(id);
  }
  return targets;
}

async function confirm() {
  if (!process.stdin.isTTY) throw new Error('非交互终端无法确认，请补充 --yes 后执行。');
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await input.question('输入 DELETE 确认执行：')) === 'DELETE'; }
  finally { input.close(); }
}

function isRedundantGitUrl(installUrl, githubUrl) {
  if (!installUrl || !githubUrl) return false;
  const norm = u => u.replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase();
  return norm(installUrl) === norm(githubUrl);
}

function formatBrokenSection(broken, displayHome, theme, width, log) {
  log('');
  const platformCount = new Set(broken.broken.map(item => item.root)).size;
  const meta = broken.broken.length
    ? `${broken.broken.length} 个 · ${platformCount} 个平台`
    : `检查了 ${broken.checked} 个平台`;
  log(renderSection('失效链接', meta, theme, width));
  if (!broken.broken.length) {
    log(`  ${theme.green('✓')} 未发现失效链接。`);
    return;
  }
  const byRoot = new Map();
  for (const item of broken.broken) {
    const list = byRoot.get(item.root) || [];
    list.push(item);
    byRoot.set(item.root, list);
  }
  for (const [root, items] of [...byRoot.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    log(`  ${theme.bold(shortPath(root, displayHome))} ${theme.dim(`(${items.length})`)}`);
    const maxName = Math.max(...items.map(item => displayWidth(path.basename(item.file))));
    for (const item of items) {
      log(`  ${theme.dim('│')} ${theme.red('✖')} ${padEndVisual(path.basename(item.file), maxName)}  ${theme.dim('→')} ${theme.dim(item.target)}`);
    }
  }
  log('');
  log(`  ${theme.dim('提示：以上为只读检查，未修改文件。运行')} ${theme.cyan('skillc rm --broken')} ${theme.dim('可一键清理失效链接。')}`);
}

function formatCheckReport(prov, broken, warnings, { displayHome, theme, width, log }) {
  const { summary, groups } = prov;
  const centralPath = shortPath(prov.central, displayHome);
  const centralStatus = prov.centralAnomaly
    ? theme.red(`异常：${prov.centralAnomaly}`)
    : (prov.centralExists ? theme.green(`${summary.centralCount} 个技能`) : theme.yellow('尚未创建'));
  const dupPart = summary.duplicateCopyCount > 0
    ? ` · ${theme.yellow(`${summary.duplicateCopyCount} 份散落副本`)}`
    : '';
  const brokenPlatformCount = new Set(broken.broken.map(item => item.root)).size;
  const brokenLine = broken.broken.length
    ? theme.boldRed(`${broken.broken.length} 个`) + theme.dim(`（分布于 ${brokenPlatformCount} 个平台）`)
    : theme.green('0 个');
  const bar = renderBar([
    { count: summary.byConfidence.high, color: theme.green },
    { count: summary.byConfidence.medium, color: theme.cyan },
    { count: summary.byConfidence.low, color: theme.yellow },
    { count: summary.byConfidence.unknown, color: theme.gray },
  ], 22, theme);
  const countsText = `${theme.green('高')} ${summary.byConfidence.high}  ${theme.cyan('中')} ${summary.byConfidence.medium}  ${theme.yellow('低')} ${summary.byConfidence.low}  ${theme.gray('未知')} ${summary.byConfidence.unknown}`;

  log(renderBox('skillc check · 技能来源与健康检查', [
    `${theme.dim('中央仓库')}  ${theme.bold(centralPath)}  ${centralStatus}`,
    `${theme.dim('扫描统计')}  ${summary.total} 个唯一技能${theme.dim(`（中央 ${summary.centralCount} · 仅平台 ${summary.platformLocalCount}）`)}${dupPart}`,
    `${theme.dim('失效链接')}  ${brokenLine}`,
    `${theme.dim('置信分布')}  ${bar}  ${countsText}`,
  ], theme, width));

  const rail = `  ${theme.dim('│')} `;
  for (const tier of TIER_META) {
    const tierGroups = groups.filter(g => g.confidence === tier.key);
    if (!tierGroups.length) continue;
    const tierSkillCount = tierGroups.reduce((sum, g) => sum + g.count, 0);
    log('');
    log(renderSection(tier.title, `${tierGroups.length} 组 · ${tierSkillCount} 个技能`, theme, width));
    const colorFn = tier.color(theme);
    tierGroups.forEach((group, groupIndex) => {
      if (groupIndex > 0) log('');
      const copyBadge = group.duplicateCopyCount > 0
        ? theme.dim(' · ') + theme.yellow(`含 ${group.duplicateCopyCount} 份平台副本`)
        : '';
      log(`  ${colorFn(tier.dot)} ${theme.bold(group.label)}  ${theme.dim(`${group.count} 个技能`)}${copyBadge}`);
      if (group.githubUrl) {
        log(`${rail}${theme.dim('↗')} ${theme.cyan(group.githubUrl)}`);
      }
      if (group.installUrl && group.installUrl !== group.githubUrl && !isRedundantGitUrl(group.installUrl, group.githubUrl)) {
        log(`${rail}${theme.dim('↗ 安装源')} ${theme.cyan(group.installUrl)}`);
      }
      const centralSkills = group.skills.filter(s => s.location === 'central');
      const platformOnlySkills = group.skills.filter(s => s.location === 'platform');
      if (centralSkills.length) {
        const mixedCopies = new Set(centralSkills.map(s => s.duplicateCopies.length)).size > 1;
        const showCopies = group.skills.length <= 5 || mixedCopies;
        const tokens = centralSkills.map(skill =>
          skill.duplicateCopies.length > 0 && showCopies
            ? `${skill.name}${theme.dim(`(+${skill.duplicateCopies.length})`)}`
            : skill.name
        );
        for (const line of renderGrid(tokens, width, rail, 3)) log(line);
      }
      if (platformOnlySkills.length) {
        if (centralSkills.length) {
          log(`  ${theme.dim('│')}`);
          log(`${rail}${theme.yellow(`仅存在于平台目录（未在中央仓库，共 ${platformOnlySkills.length} 个）`)}`);
        }
        const rows = platformOnlySkills.map(skill => {
          const locText = skill.platformRoots.length > 2
            ? `${skill.platformRoots.length} 个平台`
            : skill.platformRoots.map(r => shortPath(r, displayHome)).join(', ');
          return [theme.yellow(skill.name), theme.dim(locText)];
        });
        log(renderTable(['技能', '所在平台目录'], rows, ['left', 'left'], theme, rail));
      }
    });
  }

  if (warnings.length) {
    log('');
    log(renderSection('目录告警', `${warnings.length} 条`, theme, width));
    for (const warning of warnings) log(`  ${theme.yellow('!')} ${warning}`);
  }

  formatBrokenSection(broken, displayHome, theme, width, log);
}

function formatTreeList(item, sources, theme, log, markUnique = true) {
  const maxName = item.trees.length
    ? Math.max(...item.trees.map(t => displayWidth(path.basename(t[0].file))))
    : 0;
  for (const tree of item.trees) {
    const saved = tree[0];
    const name = path.basename(saved.file);
    const unique = markUnique && !sources.some(source => path.basename(source) === name);
    if (saved.target !== undefined) {
      log(`  ${theme.yellow('×')} 删除旧链接    ${name}`);
    } else if (unique) {
      log(`  ${theme.red('-')} 永久删除目录  ${padEndVisual(name, maxName)}  ${theme.yellow('[中央无同名]')}`);
    } else {
      log(`  ${theme.red('-')} 永久删除目录  ${name}`);
    }
  }
}

function formatHelp(theme, width) {
  const projectOnlyIds = (catalog.project_only || []).flatMap(row => row.ids).sort();
  const cmdRows = [
    [theme.cyan('skillc'), '只读盘点中央仓库及所有本地平台'],
    [theme.cyan('skillc check [平台 ...]'), '只读分析技能来源与失效链接'],
    [theme.cyan('skillc sync [平台 ...]'), '同步独立平台软链，清理历史遗留目录'],
    [theme.cyan('skillc rm <平台 ...>'), '清空指定平台 skills（保留空目录与普通文件）'],
    [theme.cyan('skillc rm --broken [平台 ...]'), '仅清理失效软链接（不动真实目录）'],
  ];
  const optRows = [
    [theme.bold('--dry-run'), '仅预览计划，不写入文件、不建锁（sync / rm）'],
    [theme.bold('--yes'), '跳过交互确认，非 TTY 必传（sync / rm）'],
    [theme.bold('--broken'), '仅清理失效软链接（rm）'],
    [theme.bold('--json'), '输出纯净 JSON 报告（check）'],
    [theme.bold('-h, --help'), '显示帮助信息'],
    [theme.bold('-v, --version'), '显示版本号'],
  ];
  const lines = [
    `${theme.boldCyan('skillc')} ${theme.dim(`v${pkg.version}`)} — 清理散落 AI 平台 Skills、管理逐项软链与离线溯源`,
    '',
    renderSection('用法', '', theme, width),
    `  skillc [check|sync|rm] [平台名称 ...] [--dry-run] [--yes] [--broken] [--json]`,
    '',
    renderSection('命令', '', theme, width),
    ...cmdRows.map(([cmd, desc]) => `  ${padEndVisual(cmd, 31)}${desc}`),
    '',
    renderSection('选项', '', theme, width),
    ...optRows.map(([opt, desc]) => `  ${padEndVisual(opt, 18)}${desc}`),
    '',
    renderSection('支持平台', `${allAgentIds().length} 个`, theme, width),
    ...wrapTokens(allAgentIds(), width, '  ', ', '),
  ];
  if (projectOnlyIds.length) {
    lines.push('');
    lines.push(`  ${theme.dim(`仅项目级（无全局目录）：${projectOnlyIds.join(', ')}`)}`);
  }
  return lines.join('\n');
}

export async function run(args = process.argv.slice(2), options = {}) {
  const { home = homedir(), log = console.log, ask = confirm, color, width } = options;
  const theme = createTheme(shouldUseColor({ color, isDefaultLog: log === console.log }));
  const maxWidth = termWidth({ width });
  const displayHome = resolveDisplayHome(home);

  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean' },
      yes: { type: 'boolean' },
      broken: { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });

  if (values.help) {
    log(formatHelp(theme, maxWidth));
    return;
  }
  if (values.version) {
    log(pkg.version);
    return;
  }

  const [cmd, ...rest] = positionals;

  // Bare `skillc`: pure read-only inventory.
  if (!cmd) {
    if (values['dry-run'] || values.yes) {
      throw new Error('--dry-run、--yes 仅用于 sync 或 rm 命令，例如：skillc sync --dry-run');
    }
    if (values.broken) {
      throw new Error('--broken 仅用于 rm 命令，例如：skillc rm --broken');
    }
    if (values.json) {
      throw new Error('--json 仅用于 check 命令，例如：skillc check --json');
    }
    const central = inspectCentral(home, { allowAnomaly: true });
    const inventory = inspectPlatforms(home);
    const linkCount = inventory.filter(i => i.mode === 'link').length;
    const legacyCount = inventory.filter(i => i.mode === 'legacy').length;
    const centralStatus = central.anomaly
      ? theme.red(`异常：${central.anomaly}`)
      : (central.rootExists ? theme.green(`${central.folders} 个技能`) : theme.yellow('尚未创建'));

    log(renderBox('skillc · 本地平台 Skills 盘点', [
      `${theme.dim('中央仓库')}  ${theme.bold(shortPath(central.root, displayHome))}  ${centralStatus}`,
      `${theme.dim('发现平台')}  ${inventory.length} 个${theme.dim(`（${linkCount} 个同步链接 · ${legacyCount} 个历史遗留）`)}`,
    ], theme, maxWidth));

    if (inventory.length) {
      log('');
      const rows = inventory.map(item => {
        const modeLabel = item.mode === 'legacy' ? theme.yellow('历史遗留') : theme.green('同步链接');
        let status;
        if (item.anomaly) {
          status = theme.red(`! ${item.anomaly}`);
        } else if (item.mode === 'legacy') {
          status = item.folders === 0 && item.symlinks === 0
            ? theme.dim('已清空')
            : theme.yellow('有残留');
        } else {
          status = item.rootExists ? theme.green('正常') : theme.dim('未创建');
        }
        return [
          theme.cyan(item.ids.join(', ')),
          shortPath(item.root, displayHome),
          modeLabel,
          item.anomaly ? theme.dim('-') : String(item.folders),
          item.anomaly ? theme.dim('-') : String(item.symlinks),
          status,
        ];
      });
      log(renderTable(['平台 ID', '平台目录', '模式', '文件夹', '软链接', '状态'], rows, ['left', 'left', 'left', 'right', 'right', 'left'], theme));
    }
    log(`\n${theme.dim('仅统计直接子项；软链接包含失效链接，普通文件不计数。未修改文件。')}`);
    return;
  }

  // `skillc check [agent...]`: pure read-only provenance + broken links.
  if (cmd === 'check') {
    if (values.broken) {
      throw new Error('清理失效链接请使用 skillc rm --broken');
    }
    if (values.yes || values['dry-run']) {
      throw new Error('check 为纯只读命令，不接受 --yes 或 --dry-run');
    }
    const targets = rest.length ? parseTargets(rest) : undefined;
    const prov = analyzeProvenance(home, targets);
    const broken = scanBrokenLinks(home, targets);
    const warnings = [...new Set([...prov.warnings, ...broken.warnings])];
    if (values.json) {
      // Strictly pure JSON: never emit ANSI escape sequences.
      log(JSON.stringify({ ...prov, brokenLinks: broken.broken, checkedPlatforms: broken.checked, warnings }, null, 2));
    } else {
      formatCheckReport(prov, broken, warnings, { displayHome, theme, width: maxWidth, log });
    }
    return { provenance: prov, broken };
  }

  // `skillc sync [agent...]`: clean old dirs, relink standalone platforms, clean legacy dirs.
  if (cmd === 'sync') {
    if (values.broken) {
      throw new Error('--broken 仅用于 rm 命令，例如：skillc rm --broken');
    }
    if (values.json) {
      throw new Error('--json 仅用于 check 命令，例如：skillc check --json');
    }
    if (values['dry-run'] && values.yes) {
      throw new Error('--dry-run 不能与 --yes 一起使用');
    }
    const targets = rest.length ? parseTargets(rest) : undefined;
    const expected = makePlan(home, targets);
    const changedCount = expected.plans.filter(p => p.changed).length;
    const headerTitle = values['dry-run'] ? 'skillc sync --dry-run · 同步预览' : 'skillc sync · 同步计划';
    log(renderBox(headerTitle, [
      `${theme.dim('中央仓库')}  ${theme.bold(shortPath(expected.central, displayHome))}  ${theme.dim('（保留原内容）')}`,
      `${theme.dim('涉及平台')}  共 ${expected.plans.length} 个目录，${changedCount} 个待处理`,
    ], theme, maxWidth));

    if (targets) {
      for (const id of targets) {
        const po = findProjectOnly(id);
        if (po) log(`\n${theme.dim('提示：')}${id} 为仅项目级平台（无全局目录），无需处理。`);
        else if (isCentralOnlyAgent(id)) log(`\n${theme.dim('提示：')}${id} 已直接使用中央仓库，无需处理。`);
      }
      if (!expected.plans.length) log(`\n${theme.dim('未发现需要处理的平台目录，无需处理。')}`);
    }

    for (const item of expected.plans) {
      const shortRoot = shortPath(item.root, displayHome);
      log('');
      if (item.mode === 'legacy') {
        log(`${theme.yellow('○ 历史遗留')} ${theme.bold(shortRoot)} ${theme.dim('（仅清理，不重建软链）')}`);
      } else {
        const rootAction = item.rootExists ? '保留根目录' : '创建根目录';
        log(`${theme.green('● 同步链接')} ${theme.bold(shortRoot)} ${theme.dim(`（${rootAction}）`)}`);
      }
      formatTreeList(item, expected.sources, theme, log, item.mode === 'link');
      for (const source of item.links) {
        log(`  ${theme.green('+')} 建立软链接    ${path.basename(source)}`);
      }
    }

    log('');
    log(renderSection('计划汇总', `共发现 ${expected.plans.length} 个平台目录，其中 ${changedCount} 个待处理`, theme, maxWidth));
    if (values['dry-run']) { log(`  ${theme.dim('仅预览，未修改文件。')}`); return; }
    if (!changedCount) { log(`  ${theme.green('✓')} 无需修改。`); return; }
    log(`  ${theme.yellow('!')} 原 Skills 子目录将永久删除，不合并、不备份；保留根目录及普通文件。历史遗留目录仅清理残留，不重建软链。`);
    if (!values.yes && !await ask()) { log('已取消。'); return; }
    applyPlan(home, targets, expected, log);
    return;
  }

  // `skillc rm`: either `--broken [agent...]` or `<agent...>`.
  if (cmd === 'rm') {
    if (values.json) {
      throw new Error('--json 仅用于 check 命令，例如：skillc check --json');
    }
    if (values.broken) {
      if (values.yes) {
        throw new Error('rm --broken 自动清理失效链接，无需 --yes');
      }
      const targets = rest.length ? parseTargets(rest) : undefined;
      return cleanBrokenLinks(home, targets, log, Boolean(values['dry-run']));
    }
    if (values['dry-run'] && values.yes) {
      throw new Error('--dry-run 不能与 --yes 一起使用');
    }
    if (!rest.length) {
      throw new Error('请指定至少一个要清空的平台，例如：skillc rm opencode；或使用 skillc rm --broken 清理失效链接。');
    }
    const targets = parseTargets(rest);
    const expected = makeRemovePlan(home, targets);
    const changedCount = expected.plans.filter(p => p.changed).length;
    const headerTitle = values['dry-run'] ? 'skillc rm --dry-run · 清空预览' : 'skillc rm · 平台 Skills 清空';
    log(renderBox(headerTitle, [
      `${theme.dim('目标平台')}  ${theme.bold(targets.join(', '))}`,
      `${theme.dim('中央仓库')}  ${theme.bold(shortPath(expected.central, displayHome))}  ${theme.dim('（保留原内容）')}`,
      `${theme.dim('涉及目录')}  共 ${expected.plans.length} 个目录，${changedCount} 个待清空`,
    ], theme, maxWidth));

    for (const id of targets) {
      const po = findProjectOnly(id);
      if (po) log(`\n${theme.dim('提示：')}${id} 为仅项目级平台（无全局目录），无需处理。`);
      else if (isCentralOnlyAgent(id)) log(`\n${theme.dim('提示：')}${id} 直接使用中央仓库，无独立平台目录，无需处理。`);
    }
    if (!expected.plans.length) {
      log(`\n${theme.dim('未发现可清空的平台目录，无需处理。')}`);
      return;
    }

    for (const item of expected.plans) {
      const shortRoot = shortPath(item.root, displayHome);
      log('');
      const badge = item.mode === 'legacy' ? theme.yellow('○ 历史遗留') : theme.green('● 同步链接');
      log(`${badge} ${theme.bold(shortRoot)} ${theme.dim('（保留空根目录与普通文件，不重建软链）')}`);
      if (item.ids.length > 1) {
        log(`  ${theme.dim(`关联平台：${item.agents}（${item.ids.join(', ')}）`)}`);
      }
      if (item.mode === 'link') {
        log(`  ${theme.boldRed('!')} ${theme.red(`警告：${item.agents} 为独立目录平台（不读取 ~/.agents/skills），清空后将失去全部全局技能。`)}`);
      }
      formatTreeList(item, expected.sources, theme, log, true);
      const retained = item.entries.length - item.remove.length;
      if (retained > 0) {
        log(`  ${theme.dim(`保留普通文件：${retained} 个`)}`);
      }
      if (!item.changed) {
        log(`  ${theme.green('✓')} 目录已为空或尚未创建，无需清空。`);
      }
    }

    log('');
    log(renderSection('清空汇总', `共发现 ${expected.plans.length} 个平台目录，其中 ${changedCount} 个待清空`, theme, maxWidth));
    if (values['dry-run']) { log(`  ${theme.dim('仅预览，未修改文件。')}`); return; }
    if (!changedCount) { log(`  ${theme.green('✓')} 无需修改。`); return; }
    log(`  ${theme.yellow('!')} 将永久删除上述技能子目录与软链接，不合并、不备份；保留 skills/ 根目录及普通文件，不重建软链。请先关闭相关平台。`);
    if (!values.yes && !await ask()) { log('已取消。'); return; }
    applyRemovePlan(home, targets, expected, log);
    return;
  }

  throw new Error('未知命令，仅支持 check、sync、rm；省略命令则显示平台目录盘点。');
}
