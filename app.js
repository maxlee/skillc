(function () {
  "use strict";

  var INSTALL_COMMANDS = {
    npx: "npx skillc",
    npm: "npm install -g skillc",
    pnpm: "pnpm dlx skillc",
  };

  var I18N = {
    "zh-Hans": {
      skip: "跳至正文",
      "nav.menu": "菜单",
      "nav.close": "关闭",
      "nav.overview": "概览",
      "nav.how": "原理",
      "nav.start": "上手",
      "nav.commands": "命令",
      "nav.safety": "安全与溯源",
      "nav.platforms": "平台列表",
      "ctrl.theme": "主题",
      "ctrl.lang": "语言",
      "btn.copy": "复制",
      "btn.copied": "已复制",
      "btn.copyCmd": "复制命令",
      "hero.announcement": "79 个 AI 平台 · 零依赖 · Node >= 22",
      "hero.title": "统一管理各 AI 编程工具中的本地 Skills",
      "hero.lead":
        "以 <code>~/.agents/skills/</code> 为唯一中央仓库，为独立目录平台逐项创建软链接，清理已原生兼容平台的历史残留目录，并支持离线分析技能来源与失效软链接。",
      "hero.cta": "查看命令",
      "wb.mode.readonly": "只读",
      "wb.mode.preview": "预览（未写入）",
      "wb.mode.clean": "仅删失效链接",
      "wb.note.inventory": "只读扫描中央仓库及本地已发现平台目录，统计直接子项（文件夹与软链接），不修改任何文件。",
      "wb.note.check": "纯离线分析，零网络请求。支持传入指定平台 ID 或追加 --json 输出结构化报告。",
      "wb.note.sync": "仅展示将删除的旧残留与将建立的软链接，标注 [中央无同名] 提醒独有目录；不建运行锁、不写入文件。",
      "wb.note.broken": "仅移除指向不存在目标的失效软链接，保留有效软链接、真实目录与普通文件，自动执行无需确认。",
      "how.label": "工作原理",
      "how.lead":
        "<strong>一个中央目录，三类平台策略。</strong>不再在每个编辑器目录中复制同一份技能。<code>skillc</code> 只读取 <code>~/.agents/skills/</code>，按平台是否原生读取中央仓库执行对应操作。",
      "how.tree.central": "# 中央仓库（唯一维护位置）",
      "how.tree.link": "# mode: link（逐项软链）",
      "how.tree.legacy": "# mode: legacy（仅清理旧残留）",
      "mode.link.name": "同步链接 (link)",
      "mode.link.count": "23 个目录",
      "mode.link.desc":
        "平台仅读取自身目录（如 Claude Code、Trae、Antigravity、Continue）。同步时清理旧子项并逐项建立指向中央仓库的软链接。",
      "mode.legacy.name": "历史遗留 (legacy)",
      "mode.legacy.count": "46 个目录",
      "mode.legacy.desc":
        "平台已原生支持读取 ~/.agents/skills/（如 Cursor、Codex、OpenCode、Windsurf）。同步时仅移除旧残留，不重建冗余软链接。",
      "mode.central.name": "原生中央 & 仅项目级",
      "mode.central.count": "7 + 2 个平台",
      "mode.central.desc":
        "Zed、Warp、Kimi Code CLI 等 7 个平台直接读取中央仓库；eve 与 promptscript 仅项目级，均无需额外同步。",
      "stat.platforms": "内置平台 ID",
      "stat.deps": "运行时第三方依赖",
      "stat.node": "最低 Node.js 版本",
      "stat.offline": "离线体检无网络请求",
      "start.label": "快速上手",
      "start.lead":
        "首次运行建议按以下三步操作。无需全局安装，直接通过 npx 运行即可；删除前始终先预览完整变更列表。",
      "start.s1.title": "只读盘点本机目录",
      "start.s1.desc":
        "扫描中央仓库及本机已安装的 AI 平台目录，列出模式、文件夹数、软链接数与目录状态，不修改任何文件。",
      "start.s2.title": "预览同步计划",
      "start.s2.desc":
        "查看待清理的旧目录、待建立的软链接，以及标有 [中央无同名] 的独有目录。不写入文件、不创建运行锁。",
      "start.s3.title": "确认后执行同步",
      "start.s3.desc":
        "核对无误后运行同步并手动输入 DELETE 确认。脚本或非交互终端需显式传入 --yes 参数。",
      "cmd.label": "命令与选项",
      "cmd.lead":
        "所有子命令均可传入一个或多个官方平台 ID；输入错误时自动给出相近平台名称建议。",
      "cmd.th.command": "命令",
      "cmd.th.desc": "说明",
      "cmd.th.effect": "文件影响",
      "cmd.r1": "盘点中央仓库及所有本地已发现的平台目录",
      "cmd.r2": "离线检查技能来源、散落副本与失效软链接",
      "cmd.r3": "同步独立目录平台软链，清理历史遗留目录残留",
      "cmd.r4": "清空指定平台的 Skills 内容，不重建软链",
      "cmd.r5": "仅删除各平台失效的软链接，保留真实目录与有效链接",
      "badge.readonly": "只读",
      "badge.mutate": "会修改",
      "badge.link": "同步链接",
      "badge.legacy": "历史遗留",
      "badge.central": "原生中央",
      "badge.project": "仅项目级",
      "opt.heading": "常用选项",
      "opt.dryrun": "仅预览变更计划，不写入文件、不建运行锁（适用于 sync、rm）。",
      "opt.yes": "跳过 DELETE 交互确认，非 TTY 必传；不能与 --dry-run 同用。",
      "opt.broken": "仅清理失效软链接，自动执行无需确认（适用于 rm）。",
      "opt.json": "输出纯净 JSON 报告，便于脚本或 CI 流水线处理（适用于 check）。",
      "opt.help": "显示帮助信息及全部内置支持平台 ID 列表。",
      "opt.version": "输出当前 CLI 版本号（0.1.1）。",
      "safety.label": "安全与离线溯源",
      "safety.lead":
        "删除操作不可逆，因此每一次清理都会先校验文件身份快照、依赖路径和挂载边界，任何异常都立即中止。",
      "feat.f1.title": "独占运行锁与信号清理",
      "feat.f1.desc":
        "写入前以 O_EXCL 模式创建 ~/.agents/.skillc.lock（权限 0600），记录 PID 与启动时间，并在 SIGINT/SIGTERM 中断时自动释放。",
      "feat.f2.title": "快照校验与挂载点拦截",
      "feat.f2.desc":
        "逐项记录 dev、ino、mode、size、mtime 与 ctime，删除前二次比对目录树。同时解析 /sbin/mount 或 /proc/self/mountinfo，拒绝跨挂载点清理。",
      "feat.f3.title": "中央仓库依赖追踪",
      "feat.f3.desc":
        "沿软链接最多追踪 40 层并兼容大小写不敏感文件系统。若中央仓库直接或间接指向待删除项，立即停止处理防止误删源目录。",
      "feat.f4.title": "四级离线来源溯源",
      "feat.f4.desc":
        "零网络请求聚合 skill-lock、Git remote、插件清单、SKILL.md SHA-256 与 Git tree SHA-1，输出高 / 中 / 低 / 未知置信度及多源仓库冲突告警。",
      "feat.f5.title": "保留根目录与普通文件",
      "feat.f5.desc":
        "所有修改操作仅处理 skills/ 下的直接子目录与软链接，保留根目录本身及普通文件。父目录若为软链接也会直接拒绝。",
      "feat.f6.title": "JSON 报告与平台纠错",
      "feat.f6.desc":
        "check --json 输出结构化分组、散落副本、冲突项与失效链接数组；传入未知平台 ID 时自动给出编辑距离相近的官方 ID 建议。",
      "plat.label": "支持的平台",
      "plat.lead":
        "数据同步自 <code>agents.json</code>（参考 <a href=\"https://github.com/vercel-labs/skills\" target=\"_blank\" rel=\"noopener noreferrer\">vercel-labs/skills</a>）。点击任意 CLI ID 即可复制对应命令。",
      "plat.filter.all": "全部 (79)",
      "plat.filter.link": "同步链接 (23 目录)",
      "plat.filter.legacy": "历史遗留 (46 目录)",
      "plat.filter.central": "原生中央 (7)",
      "plat.filter.project": "仅项目级 (2)",
      "plat.search.placeholder": "搜索平台名称、CLI ID 或目录路径...",
      "plat.th.name": "平台名称",
      "plat.th.id": "CLI ID",
      "plat.th.path": "全局目录 / 项目路径",
      "plat.th.mode": "模式",
      "plat.loading": "正在读取平台清单...",
      "plat.error": "无法加载 data/agents.json，请确认静态文件已正确部署。",
      "plat.empty": "未找到匹配的平台。",
      "plat.expand": "展开全部",
      "plat.collapse": "收起列表",
      "plat.source":
        "数据文件：<a href=\"./data/agents.json\" target=\"_blank\" rel=\"noopener noreferrer\">data/agents.json</a> · 校验日期 2027-01-01",
      "plat.status.tpl": "显示 {shown} / {total} 项",
      "plat.status.copied": "已复制：{cmd}",
      "plat.projectPrefix": "项目级：",
      "ready.label": "开始使用",
      "ready.lead":
        "一条命令盘点全部本地平台目录，不改写中央仓库，无任何运行时依赖。",
      "ready.cta": "复制 npx skillc",
      "ready.readme": "阅读 README ↗",
      "footer.copy": "零依赖本地 CLI · macOS / Linux",
      "doc.title": "skillc — 统一管理本地 AI Agent Skills",
    },
    en: {
      skip: "Skip to content",
      "nav.menu": "Menu",
      "nav.close": "Close",
      "nav.overview": "Overview",
      "nav.how": "How it works",
      "nav.start": "Get started",
      "nav.commands": "Commands",
      "nav.safety": "Safety",
      "nav.platforms": "Platforms",
      "ctrl.theme": "Theme",
      "ctrl.lang": "Lang",
      "btn.copy": "Copy",
      "btn.copied": "Copied",
      "btn.copyCmd": "Copy cmd",
      "hero.announcement": "79 AI coding agent IDs · Zero dependencies · Node.js >= 22",
      "hero.title": "Keep local AI agent skills in one central place",
      "hero.lead":
        "Maintain skills once in <code>~/.agents/skills/</code>. <code>skillc</code> creates per-skill symlinks for standalone agent directories, cleans leftover legacy folders, and checks skill provenance offline.",
      "hero.cta": "View commands",
      "wb.mode.readonly": "read-only",
      "wb.mode.preview": "dry-run (no writes)",
      "wb.mode.clean": "broken links only",
      "wb.note.inventory":
        "Read-only scan of the central store and detected local platform directories. Counts direct subdirectories and symlinks without modifying files.",
      "wb.note.check":
        "Strictly offline with zero network calls. Pass platform IDs to scope the scan or append --json for scripting and CI.",
      "wb.note.sync":
        "Prints every leftover folder to delete and every symlink to create, flagging [中央无同名] entries unique to a platform. No lock or writes.",
      "wb.note.broken":
        "Removes only dangling symlinks. Leaves valid symlinks, real directories, and regular files untouched without asking for DELETE.",
      "how.label": "How it works",
      "how.lead":
        "<strong>One central store, three directory modes.</strong> Stop duplicating skill folders across editors. <code>skillc</code> reads <code>~/.agents/skills/</code> and applies only the action each platform needs.",
      "how.tree.central": "# central store (single source of truth)",
      "how.tree.link": "# mode: link (per-skill symlinks)",
      "how.tree.legacy": "# mode: legacy (clean leftovers only)",
      "mode.link.name": "Symlinked (link)",
      "mode.link.count": "23 directories",
      "mode.link.desc":
        "Platforms that only read their own folder (Claude Code, Trae, Antigravity, Continue). sync removes old items and links each central skill.",
      "mode.legacy.name": "Legacy (legacy)",
      "mode.legacy.count": "46 directories",
      "mode.legacy.desc":
        "Platforms that now read ~/.agents/skills/ natively (Cursor, Codex, OpenCode, Windsurf). sync removes stale leftovers without adding redundant links.",
      "mode.central.name": "Central & project-only",
      "mode.central.count": "7 + 2 agents",
      "mode.central.desc":
        "Seven agents including Zed, Warp, and Kimi Code CLI read ~/.agents/skills/ directly. eve and promptscript are project-only.",
      "stat.platforms": "Built-in agent IDs",
      "stat.deps": "Runtime dependencies",
      "stat.node": "Minimum Node.js",
      "stat.offline": "Offline provenance",
      "start.label": "Get started",
      "start.lead":
        "Run directly with npx and no global install. Always preview changes before confirming deletions.",
      "start.s1.title": "Inspect local directories",
      "start.s1.desc":
        "Scan ~/.agents/skills/ and detected platform directories to see mode, folder count, symlink count, and current status. Read-only.",
      "start.s2.title": "Preview the sync plan",
      "start.s2.desc":
        "Review every folder marked for removal, every symlink to be created, and any platform-only items. Creates no lockfile and writes nothing.",
      "start.s3.title": "Confirm and run sync",
      "start.s3.desc":
        "Type DELETE interactively to execute. For scripts or non-TTY shells, pass --yes explicitly.",
      "cmd.label": "Commands & options",
      "cmd.lead":
        "Pass one or more official platform IDs to any subcommand. Typos return close ID suggestions automatically.",
      "cmd.th.command": "Command",
      "cmd.th.desc": "Description",
      "cmd.th.effect": "File access",
      "cmd.r1": "List the central store and every detected local platform directory",
      "cmd.r2": "Offline report of skill origins, duplicate copies, and broken symlinks",
      "cmd.r3": "Symlink standalone platforms and clean leftover legacy directories",
      "cmd.r4": "Empty skills inside target platforms without rebuilding symlinks",
      "cmd.r5": "Delete only broken symlinks while preserving real directories and valid links",
      "badge.readonly": "read-only",
      "badge.mutate": "mutates",
      "badge.link": "link",
      "badge.legacy": "legacy",
      "badge.central": "central",
      "badge.project": "project-only",
      "opt.heading": "Common flags",
      "opt.dryrun": "Preview the plan without writing files or taking a lock (sync, rm).",
      "opt.yes": "Skip interactive DELETE prompt, required in non-TTY runs. Cannot combine with --dry-run.",
      "opt.broken": "Remove only broken symlinks; runs automatically without confirmation (rm).",
      "opt.json": "Output raw JSON for scripts and CI pipelines (check).",
      "opt.help": "Print usage instructions and all built-in platform IDs.",
      "opt.version": "Print the current CLI version (0.1.1).",
      "safety.label": "Safety & provenance",
      "safety.lead":
        "Deletions are permanent, so every mutating run verifies file snapshots, symlink dependencies, and mount boundaries first.",
      "feat.f1.title": "Exclusive lockfile & signal cleanup",
      "feat.f1.desc":
        "Acquires ~/.agents/.skillc.lock with O_EXCL (mode 0600), records PID and start time, and releases cleanly on SIGINT/SIGTERM.",
      "feat.f2.title": "Tree snapshots & mount-point guard",
      "feat.f2.desc":
        "Records dev, ino, mode, size, mtime, and ctime and re-checks the entire tree before unlinking. Parses /sbin/mount or /proc/self/mountinfo to block mount points.",
      "feat.f3.title": "Central dependency tracing",
      "feat.f3.desc":
        "Traces up to 40 symlink hops with case-insensitive FS awareness. Aborts immediately if the central store depends on any doomed path.",
      "feat.f4.title": "Four-tier offline provenance",
      "feat.f4.desc":
        "Combines skill-lock, Git remotes, plugin manifests, SKILL.md SHA-256, and Git tree SHA-1 with zero network requests and flags multi-repo conflicts.",
      "feat.f5.title": "Preserves root & regular files",
      "feat.f5.desc":
        "Only touches direct subdirectories and symlinks inside skills/. Refuses to operate if a parent directory is a symlink.",
      "feat.f6.title": "JSON output & typo suggestions",
      "feat.f6.desc":
        "check --json emits grouped provenance, duplicate copies, conflicts, and broken links. Unknown agent IDs suggest close valid names.",
      "plat.label": "Supported platforms",
      "plat.lead":
        "Loaded live from <code>agents.json</code> (sourced from <a href=\"https://github.com/vercel-labs/skills\" target=\"_blank\" rel=\"noopener noreferrer\">vercel-labs/skills</a>). Click any CLI ID to copy its command.",
      "plat.filter.all": "All (79)",
      "plat.filter.link": "Link (23 dirs)",
      "plat.filter.legacy": "Legacy (46 dirs)",
      "plat.filter.central": "Central (7)",
      "plat.filter.project": "Project-only (2)",
      "plat.search.placeholder": "Filter by agent name, CLI ID, or path...",
      "plat.th.name": "Agent",
      "plat.th.id": "CLI ID",
      "plat.th.path": "Global / project path",
      "plat.th.mode": "Mode",
      "plat.loading": "Loading platform catalog...",
      "plat.error": "Failed to load data/agents.json. Verify static deployment assets.",
      "plat.empty": "No matching platforms found.",
      "plat.expand": "Show all",
      "plat.collapse": "Show fewer",
      "plat.source":
        "Catalog: <a href=\"./data/agents.json\" target=\"_blank\" rel=\"noopener noreferrer\">data/agents.json</a> · Checked 2027-01-01",
      "plat.status.tpl": "Showing {shown} of {total}",
      "plat.status.copied": "Copied: {cmd}",
      "plat.projectPrefix": "project: ",
      "ready.label": "Ready to clean up",
      "ready.lead":
        "Run one read-only scan across your local agent folders. Leaves ~/.agents/skills/ untouched with zero runtime dependencies.",
      "ready.cta": "Copy npx skillc",
      "ready.readme": "Read README ↗",
      "footer.copy": "Zero-dependency local CLI · macOS / Linux",
      "doc.title": "skillc — Unified local AI agent skill manager",
    },
  };

  /* Authentic ANSI terminal samples matching src/cli.js and src/ui.js with crisp CSS boxes */
  var WORKBENCH = {
    inventory: {
      cmd: "skillc",
      tone: "readonly",
      modeKey: "wb.mode.readonly",
      noteKey: "wb.note.inventory",
      html: [
        '<div class="term-box">',
        '  <span class="term-box-title">skillc · 本地平台 Skills 盘点</span>',
        '  <dl class="term-kv" style="margin:0">',
        '    <dt>中央仓库</dt><dd><span class="t-bold">~/.agents/skills</span>  <span class="t-green">24 个技能</span></dd>',
        '    <dt>发现平台</dt><dd>6 个 <span class="t-dim">（3 个同步链接 · 3 个历史遗留）</span></dd>',
        '  </dl>',
        '</div>',
        '<div class="wb-table-wrap"><table class="wb-table">',
        '  <thead><tr><th>平台 ID</th><th>平台目录</th><th>模式</th><th class="num">文件夹</th><th class="num">软链接</th><th>状态</th></tr></thead>',
        '  <tbody>',
        '    <tr><td class="t-cyan">claude-code</td><td>~/.claude/skills</td><td class="t-green">同步链接</td><td class="num">0</td><td class="num">24</td><td class="t-green">正常</td></tr>',
        '    <tr><td class="t-cyan">trae</td><td>~/.trae/skills</td><td class="t-green">同步链接</td><td class="num">2</td><td class="num">22</td><td class="t-green">正常</td></tr>',
        '    <tr><td class="t-cyan">continue</td><td>~/.continue/skills</td><td class="t-green">同步链接</td><td class="num">0</td><td class="num">24</td><td class="t-green">正常</td></tr>',
        '    <tr><td class="t-cyan">cursor</td><td>~/.cursor/skills</td><td class="t-yellow">历史遗留</td><td class="num">5</td><td class="num">1</td><td class="t-yellow">有残留</td></tr>',
        '    <tr><td class="t-cyan">codex</td><td>~/.codex/skills</td><td class="t-yellow">历史遗留</td><td class="num">0</td><td class="num">0</td><td class="t-dim">已清空</td></tr>',
        '    <tr><td class="t-cyan">opencode</td><td>~/.config/opencode/skills</td><td class="t-yellow">历史遗留</td><td class="num">3</td><td class="num">0</td><td class="t-yellow">有残留</td></tr>',
        '  </tbody>',
        '</table></div>',
        '<div class="t-dim">仅统计直接子项；软链接包含失效链接，普通文件不计数。未修改文件。</div>',
      ].join(""),
    },
    check: {
      cmd: "skillc check",
      tone: "readonly",
      modeKey: "wb.mode.readonly",
      noteKey: "wb.note.check",
      html: [
        '<div class="term-box">',
        '  <span class="term-box-title">skillc check · 技能来源与健康检查</span>',
        '  <dl class="term-kv" style="margin:0">',
        '    <dt>中央仓库</dt><dd><span class="t-bold">~/.agents/skills</span>  <span class="t-green">24 个技能</span></dd>',
        '    <dt>扫描统计</dt><dd>26 个唯一技能<span class="t-dim">（中央 24 · 仅平台 2）</span> · <span class="t-yellow">3 份散落副本</span></dd>',
        '    <dt>失效链接</dt><dd><span class="t-red-b">2 个</span><span class="t-dim">（分布于 1 个平台）</span></dd>',
        '    <dt>置信分布</dt><dd><span class="term-bar"><span class="t-green">████████████</span><span class="t-cyan">████</span><span class="t-yellow">███</span><span class="t-gray">███</span></span><span class="t-green">高</span> 14  <span class="t-cyan">中</span> 5  <span class="t-yellow">低</span> 4  <span class="t-gray">未知</span> 3</dd>',
        '  </dl>',
        '</div>',
        '<div class="term-rule"><strong>高可信来源</strong><span class="tr-meta">2 组 · 14 个技能</span></div>',
        '<pre class="wb-pre">  <span class="t-green">●</span> <span class="t-bold">vercel-labs/skills</span>  <span class="t-dim">9 个技能 · </span><span class="t-yellow">含 2 份平台副本</span>',
        '  <span class="t-dim">│ ↗</span> <span class="t-cyan">https://github.com/vercel-labs/skills</span>',
        '  <span class="t-dim">│</span> api-review<span class="t-dim">(+1)</span>   release-check   repo-audit<span class="t-dim">(+1)</span>   ui-contrast</pre>',
        '<div class="term-rule"><strong>失效链接</strong><span class="tr-meta">2 个 · 1 个平台</span></div>',
        '<pre class="wb-pre">  <span class="t-bold">~/.trae/skills</span> <span class="t-dim">(2)</span>',
        '  <span class="t-dim">│</span> <span class="t-red">✖</span> old-lint      <span class="t-dim">→ ~/.agents/skills/old-lint</span>',
        '  <span class="t-dim">│</span> <span class="t-red">✖</span> legacy-notes  <span class="t-dim">→ ~/.agents/skills/legacy-notes</span></pre>',
        '<div class="t-dim">提示：以上为只读检查，未修改文件。运行 <span class="t-cyan">skillc rm --broken</span> 可一键清理失效链接。</div>',
      ].join("\n"),
    },
    sync: {
      cmd: "skillc sync --dry-run",
      tone: "preview",
      modeKey: "wb.mode.preview",
      noteKey: "wb.note.sync",
      html: [
        '<div class="term-box">',
        '  <span class="term-box-title">skillc sync --dry-run · 同步预览</span>',
        '  <dl class="term-kv" style="margin:0">',
        '    <dt>中央仓库</dt><dd><span class="t-bold">~/.agents/skills</span>  <span class="t-dim">（保留原内容）</span></dd>',
        '    <dt>涉及平台</dt><dd>共 6 个目录，3 个待处理</dd>',
        '  </dl>',
        '</div>',
        '<pre class="wb-pre"><span class="t-green">● 同步链接</span> <span class="t-bold">~/.trae/skills</span> <span class="t-dim">（保留根目录）</span>',
        '  <span class="t-red">-</span> 永久删除目录  local-draft    <span class="t-yellow">[中央无同名]</span>',
        '  <span class="t-yellow">×</span> 删除旧链接    old-lint',
        '  <span class="t-green">+</span> 建立软链接    api-review',
        '  <span class="t-green">+</span> 建立软链接    release-check</pre>',
        '<pre class="wb-pre"><span class="t-yellow">○ 历史遗留</span> <span class="t-bold">~/.cursor/skills</span> <span class="t-dim">（仅清理，不重建软链）</span>',
        '  <span class="t-red">-</span> 永久删除目录  api-review',
        '  <span class="t-red">-</span> 永久删除目录  release-check',
        '  <span class="t-yellow">×</span> 删除旧链接    legacy-notes</pre>',
        '<div class="term-rule"><strong>计划汇总</strong><span class="tr-meta">共发现 6 个平台目录，其中 3 个待处理</span></div>',
        '<div class="t-dim">仅预览，未修改文件。</div>',
      ].join("\n"),
    },
    broken: {
      cmd: "skillc rm --broken",
      tone: "clean",
      modeKey: "wb.mode.clean",
      noteKey: "wb.note.broken",
      html: [
        '<div><span class="t-green">✓</span> 已清理失效软链接（共检查 6 个平台，移除 2 个）</div>',
        '<pre class="wb-pre">  <span class="t-bold">~/.trae/skills</span> <span class="t-dim">(2)</span>',
        '  <span class="t-dim">│</span> <span class="t-yellow">×</span> old-lint      <span class="t-dim">→ ~/.agents/skills/old-lint</span>',
        '  <span class="t-dim">│</span> <span class="t-yellow">×</span> legacy-notes  <span class="t-dim">→ ~/.agents/skills/legacy-notes</span></pre>',
        '<div class="t-dim">已保留全部有效软链接、真实目录、普通文件及中央仓库 ~/.agents/skills。</div>',
      ].join("\n"),
    },
  };

  var state = {
    lang: "zh-Hans",
    theme: "system",
    wb: "inventory",
    filter: "all",
    query: "",
    expanded: false,
    platforms: [],
    loaded: false,
    loadError: false,
    copiedNotice: "",
    copyTimer: null,
  };

  function t(key) {
    var dict = I18N[state.lang] || I18N["zh-Hans"];
    return dict[key] !== undefined ? dict[key] : (I18N["zh-Hans"][key] || key);
  }

  function applyTheme(mode) {
    state.theme = mode === "light" || mode === "dark" ? mode : "system";
    if (state.theme === "system") {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = state.theme;
    }
    try {
      localStorage.setItem("skillc-theme", state.theme);
    } catch (e) {}

    var metas = document.querySelectorAll('meta[name="theme-color"]');
    var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    var activeDark = state.theme === "dark" || (state.theme === "system" && prefersDark);
    for (var i = 0; i < metas.length; i++) {
      metas[i].content = activeDark ? "#0c0c0c" : "#fbfbfb";
    }

    var btns = document.querySelectorAll("[data-theme-value]");
    for (var j = 0; j < btns.length; j++) {
      btns[j].setAttribute("aria-pressed", String(btns[j].dataset.themeValue === state.theme));
    }
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () {
        return fallbackCopy(text);
      });
    }
    return fallbackCopy(text);
  }

  function fallbackCopy(text) {
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) resolve();
        else reject(new Error("copy failed"));
      } catch (err) {
        reject(err);
      }
    });
  }

  function flashButton(btn, labelText) {
    if (!btn) return;
    var prevText = btn.dataset.origLabel || btn.textContent;
    if (!btn.dataset.origLabel) btn.dataset.origLabel = prevText;
    if (btn._copyTimer) clearTimeout(btn._copyTimer);
    btn.dataset.copied = "true";
    btn.textContent = labelText || t("btn.copied");
    btn._copyTimer = setTimeout(function () {
      delete btn.dataset.copied;
      btn.textContent = btn.dataset.i18n ? t(btn.dataset.i18n) : (btn.dataset.origLabel || prevText);
      btn._copyTimer = null;
    }, 1500);
  }

  function renderWorkbench() {
    var item = WORKBENCH[state.wb] || WORKBENCH.inventory;
    var cmdEl = document.getElementById("wb-cmd-text");
    var outEl = document.getElementById("wb-output");
    var noteEl = document.getElementById("wb-note");
    var chipEl = document.getElementById("wb-mode-chip");
    if (cmdEl) cmdEl.textContent = item.cmd;
    if (outEl) outEl.innerHTML = item.html;
    if (noteEl) noteEl.textContent = t(item.noteKey);
    if (chipEl) {
      chipEl.dataset.tone = item.tone;
      chipEl.textContent = t(item.modeKey);
    }

    var tabs = document.querySelectorAll("[data-wb]");
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].setAttribute("aria-selected", String(tabs[i].dataset.wb === state.wb));
    }
  }

  function modeBadgeClass(mode) {
    if (mode === "link") return "badge is-link";
    if (mode === "legacy") return "badge is-legacy";
    if (mode === "central") return "badge is-central";
    return "badge";
  }

  function modeBadgeLabel(mode) {
    if (mode === "link") return t("badge.link");
    if (mode === "legacy") return t("badge.legacy");
    if (mode === "central") return t("badge.central");
    return t("badge.project");
  }

  function getFilteredPlatforms() {
    var q = state.query.trim().toLowerCase();
    return state.platforms.filter(function (row) {
      if (state.filter !== "all" && row.mode !== state.filter) return false;
      if (!q) return true;
      var haystack = (
        row.agents +
        " " +
        row.ids.join(" ") +
        " " +
        row.path
      ).toLowerCase();
      return haystack.indexOf(q) !== -1;
    });
  }

  function renderPlatforms() {
    var tbody = document.getElementById("platform-tbody");
    var statusEl = document.getElementById("platform-status");
    var toggleBtn = document.getElementById("platform-toggle-btn");
    if (!tbody || !statusEl || !toggleBtn) return;

    tbody.textContent = "";

    if (state.loadError) {
      var errTr = document.createElement("tr");
      errTr.className = "empty-row";
      var errTd = document.createElement("td");
      errTd.colSpan = 4;
      errTd.textContent = t("plat.error");
      errTr.appendChild(errTd);
      tbody.appendChild(errTr);
      statusEl.textContent = t("plat.error");
      toggleBtn.hidden = true;
      return;
    }

    if (!state.loaded) {
      var loadTr = document.createElement("tr");
      loadTr.className = "empty-row";
      var loadTd = document.createElement("td");
      loadTd.colSpan = 4;
      loadTd.textContent = t("plat.loading");
      loadTr.appendChild(loadTd);
      tbody.appendChild(loadTr);
      statusEl.textContent = t("plat.loading");
      toggleBtn.hidden = true;
      return;
    }

    var filtered = getFilteredPlatforms();
    var isSearching = state.query.trim().length > 0 || state.filter !== "all";
    var limit = 16;
    var showAll = state.expanded || isSearching || filtered.length <= limit;
    var visible = showAll ? filtered : filtered.slice(0, limit);

    if (filtered.length === 0) {
      var emptyTr = document.createElement("tr");
      emptyTr.className = "empty-row";
      var emptyTd = document.createElement("td");
      emptyTd.colSpan = 4;
      emptyTd.textContent = t("plat.empty");
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
    } else {
      var frag = document.createDocumentFragment();
      visible.forEach(function (row) {
        var tr = document.createElement("tr");

        var nameTd = document.createElement("td");
        nameTd.className = "platform-name";
        nameTd.textContent = row.agents;

        var idTd = document.createElement("td");
        var idList = document.createElement("div");
        idList.className = "id-list";
        row.ids.forEach(function (id) {
          var chip = document.createElement("button");
          chip.type = "button";
          chip.className = "id-chip";
          chip.textContent = id;
          var cmd = row.mode === "link" || row.mode === "legacy" ? "skillc sync " + id : "skillc check " + id;
          chip.title = cmd;
          chip.setAttribute("aria-label", cmd);
          chip.addEventListener("click", function () {
            copyText(cmd).then(function () {
              chip.dataset.copied = "true";
              state.copiedNotice = t("plat.status.copied").replace("{cmd}", cmd);
              statusEl.textContent = state.copiedNotice;
              if (state.copyTimer) clearTimeout(state.copyTimer);
              setTimeout(function () {
                delete chip.dataset.copied;
              }, 1400);
              state.copyTimer = setTimeout(function () {
                state.copiedNotice = "";
                updatePlatformStatus(visible.length, filtered.length);
              }, 1800);
            }).catch(function () {});
          });
          idList.appendChild(chip);
        });
        idTd.appendChild(idList);

        var pathTd = document.createElement("td");
        pathTd.className = "path-cell";
        pathTd.textContent = row.isProjectOnly
          ? t("plat.projectPrefix") + row.path
          : "~/" + row.path;

        var modeTd = document.createElement("td");
        var badge = document.createElement("span");
        badge.className = modeBadgeClass(row.mode);
        badge.textContent = modeBadgeLabel(row.mode);
        modeTd.appendChild(badge);

        tr.appendChild(nameTd);
        tr.appendChild(idTd);
        tr.appendChild(pathTd);
        tr.appendChild(modeTd);
        frag.appendChild(tr);
      });
      tbody.appendChild(frag);
    }

    updatePlatformStatus(visible.length, filtered.length);

    if (!isSearching && filtered.length > limit) {
      toggleBtn.hidden = false;
      toggleBtn.textContent = state.expanded
        ? t("plat.collapse")
        : t("plat.expand") + " (" + filtered.length + ")";
    } else {
      toggleBtn.hidden = true;
    }
  }

  function updatePlatformStatus(shown, total) {
    var statusEl = document.getElementById("platform-status");
    if (!statusEl) return;
    if (state.copiedNotice) {
      statusEl.textContent = state.copiedNotice;
      return;
    }
    statusEl.textContent = t("plat.status.tpl")
      .replace("{shown}", String(shown))
      .replace("{total}", String(total));
  }

  function applyLang(lang) {
    state.lang = lang === "en" ? "en" : "zh-Hans";
    document.documentElement.lang = state.lang;
    document.title = t("doc.title");
    try {
      localStorage.setItem("skillc-lang", state.lang);
    } catch (e) {}

    var nodes = document.querySelectorAll("[data-i18n]");
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (!el.dataset.copied) {
        el.textContent = t(el.dataset.i18n);
      }
      if (el.dataset.origLabel) el.dataset.origLabel = t(el.dataset.i18n);
    }

    var htmlNodes = document.querySelectorAll("[data-i18n-html]");
    for (var j = 0; j < htmlNodes.length; j++) {
      htmlNodes[j].innerHTML = t(htmlNodes[j].dataset.i18nHtml);
    }

    var searchInput = document.getElementById("platform-search");
    if (searchInput) searchInput.placeholder = t("plat.search.placeholder");

    var menuBtn = document.getElementById("mobile-menu-btn");
    var mobileMenu = document.getElementById("mobile-menu");
    if (menuBtn && mobileMenu) {
      var open = mobileMenu.dataset.open === "true";
      menuBtn.textContent = open ? t("nav.close") : t("nav.menu");
    }

    var langBtns = document.querySelectorAll("[data-lang-value]");
    for (var k = 0; k < langBtns.length; k++) {
      langBtns[k].setAttribute("aria-pressed", String(langBtns[k].dataset.langValue === state.lang));
    }

    renderWorkbench();
    renderPlatforms();
  }

  function loadCatalog() {
    fetch("./data/agents.json")
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (data) {
        var dirs = (data.directories || []).map(function (d) {
          return {
            agents: d.agents,
            path: d.path,
            mode: d.mode,
            ids: d.ids || [],
            isProjectOnly: false,
          };
        });
        var proj = (data.project_only || []).map(function (p) {
          return {
            agents: p.agents,
            path: p.project_path,
            mode: "project_only",
            ids: p.ids || [],
            isProjectOnly: true,
          };
        });
        state.platforms = dirs.concat(proj);
        state.loaded = true;
        renderPlatforms();
      })
      .catch(function () {
        state.loadError = true;
        renderPlatforms();
      });
  }

  function setupMobileMenu() {
    var menuBtn = document.getElementById("mobile-menu-btn");
    var mobileMenu = document.getElementById("mobile-menu");
    if (!menuBtn || !mobileMenu) return;

    function setOpen(open) {
      mobileMenu.dataset.open = String(open);
      mobileMenu.setAttribute("aria-hidden", String(!open));
      menuBtn.setAttribute("aria-expanded", String(open));
      menuBtn.textContent = open ? t("nav.close") : t("nav.menu");
      document.body.style.overflow = open ? "hidden" : "";
    }

    menuBtn.addEventListener("click", function () {
      setOpen(mobileMenu.dataset.open !== "true");
    });

    mobileMenu.querySelectorAll("a[href^='#']").forEach(function (link) {
      link.addEventListener("click", function () {
        setOpen(false);
      });
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && mobileMenu.dataset.open === "true") {
        setOpen(false);
        menuBtn.focus();
      }
    });
  }

  function setupScrollSpy() {
    var links = document.querySelectorAll(".side-nav a[href^='#']");
    var sections = [];
    var seen = new Set();
    links.forEach(function (a) {
      var id = a.getAttribute("href").slice(1);
      if (id && !seen.has(id)) {
        seen.add(id);
        var el = document.getElementById(id);
        if (el) sections.push(el);
      }
    });
    if (!("IntersectionObserver" in window) || !sections.length) return;

    var observer = new IntersectionObserver(
      function (entries) {
        var visible = entries.filter(function (en) {
          return en.isIntersecting;
        });
        if (!visible.length) return;
        visible.sort(function (a, b) {
          return Math.abs(a.boundingClientRect.top) - Math.abs(b.boundingClientRect.top);
        });
        var activeId = "#" + visible[0].target.id;
        links.forEach(function (a) {
          if (a.getAttribute("href") === activeId) {
            a.setAttribute("aria-current", "location");
          } else {
            a.removeAttribute("aria-current");
          }
        });
      },
      { rootMargin: "-15% 0px -65% 0px", threshold: 0 }
    );
    sections.forEach(function (sec) {
      observer.observe(sec);
    });
  }

  function init() {
    var savedTheme = "system";
    var savedLang = "zh-Hans";
    try {
      savedTheme = localStorage.getItem("skillc-theme") || "system";
      savedLang = localStorage.getItem("skillc-lang") || "zh-Hans";
    } catch (e) {}

    applyTheme(savedTheme);

    if (window.matchMedia) {
      var mq = window.matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) {
        mq.addEventListener("change", function () {
          if (state.theme === "system") applyTheme("system");
        });
      }
    }

    document.querySelectorAll("[data-theme-value]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        applyTheme(btn.dataset.themeValue);
      });
    });

    document.querySelectorAll("[data-lang-value]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        applyLang(btn.dataset.langValue);
      });
    });

    /* Hero install tabs */
    var installTabs = document.querySelectorAll("[data-install]");
    var installValue = document.getElementById("install-cmd-value");
    installTabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        var key = tab.dataset.install;
        installTabs.forEach(function (other) {
          other.setAttribute("aria-selected", String(other === tab));
        });
        if (installValue && INSTALL_COMMANDS[key]) {
          installValue.textContent = INSTALL_COMMANDS[key];
        }
      });
    });

    /* Generic copy buttons */
    document.querySelectorAll("[data-copy-target], [data-copy-text]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var targetId = btn.dataset.copyTarget;
        var text = btn.dataset.copyText || (targetId ? (document.getElementById(targetId)?.textContent || "") : "");
        if (!text) return;
        copyText(text.trim()).then(function () {
          flashButton(btn, t("btn.copied"));
        }).catch(function () {});
      });
    });

    /* Terminal workbench tabs + keyboard arrows */
    var wbTabs = Array.from(document.querySelectorAll("[data-wb]"));
    wbTabs.forEach(function (tab, idx) {
      tab.addEventListener("click", function () {
        state.wb = tab.dataset.wb;
        renderWorkbench();
      });
      tab.addEventListener("keydown", function (e) {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        var next = e.key === "ArrowRight" ? (idx + 1) % wbTabs.length : (idx - 1 + wbTabs.length) % wbTabs.length;
        wbTabs[next].focus();
        state.wb = wbTabs[next].dataset.wb;
        renderWorkbench();
      });
    });

    var wbCopy = document.getElementById("wb-copy-btn");
    if (wbCopy) {
      wbCopy.addEventListener("click", function () {
        var item = WORKBENCH[state.wb] || WORKBENCH.inventory;
        copyText(item.cmd).then(function () {
          flashButton(wbCopy, t("btn.copied"));
        }).catch(function () {});
      });
    }

    /* Platform mode filters */
    var filterTabs = document.querySelectorAll("[data-filter]");
    filterTabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        state.filter = tab.dataset.filter;
        filterTabs.forEach(function (other) {
          other.setAttribute("aria-selected", String(other === tab));
        });
        renderPlatforms();
      });
    });

    var searchInput = document.getElementById("platform-search");
    if (searchInput) {
      searchInput.addEventListener("input", function () {
        state.query = searchInput.value;
        renderPlatforms();
      });
    }

    var toggleBtn = document.getElementById("platform-toggle-btn");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", function () {
        state.expanded = !state.expanded;
        renderPlatforms();
      });
    }

    setupMobileMenu();
    setupScrollSpy();
    applyLang(savedLang);
    loadCatalog();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
