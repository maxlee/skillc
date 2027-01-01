# skillc

清理散落在各 AI 平台中的 Skills，将独立目录平台的技能逐项链接到 `~/.agents/skills/`，清理历史遗留目录残留，并离线分析技能来源与失效链接。需要 **Node.js 22 或更新版本**，支持 macOS、Linux；无第三方运行依赖，无需 Python。

中央仓库必须已存在。独立目录平台的 `skills` 根目录保持为真实目录：

```text
~/.trae/skills/
├── skill-a → ~/.agents/skills/skill-a
└── skill-b → ~/.agents/skills/skill-b
```

已原生读取 `~/.agents/skills/` 的历史遗留目录（如 `~/.cursor/skills/`、`~/.codex/skills/`、`~/.kilocode/skills/`）仅在目录已存在时清理残留子目录和旧软链，不重建冗余软链接、不主动创建目录，保留根目录及普通文件。

## 使用

当前版本尚未发布到 npm。发布后可以直接执行：

```sh
npx skillc                       # 盘点：查看中央仓库及所有本地平台（只读）
npx skillc check [平台 ...]      # 检查：离线分析技能来源与失效链接（只读）
npx skillc check --json          # 输出纯净 JSON 报告（供脚本集成）
npx skillc sync [平台 ...]       # 同步：清理旧目录，独立平台逐项建软链，历史遗留仅清理
npx skillc rm <平台 ...>         # 清空：清空指定平台 skills（保留空目录与普通文件，不建软链）
npx skillc rm --broken [平台 ...] # 清理：仅删除各平台失效软链接（不动任何真实目录）
npx skillc --help
npx skillc --version
```

常用参数只有 4 个（加 `-h` / `-v`）：

- `--dry-run`（用于 `sync` / `rm`）：仅预览计划，不写入文件、不建锁。
- `--yes`（用于 `sync` / `rm`）：跳过 `DELETE` 交互确认（非 TTY 终端必传）。
- `--broken`（用于 `rm`）：仅清理失效软链接，自动执行无需确认。
- `--json`（用于 `check`）：输出纯净 JSON（无 ANSI 转义码）。

所有命令统一用位置参数传入官方平台 ID（如 `trae`、`claude-code`、`minimax-code`、`opencode`），支持一次传入多个。默认 `skillc` 表格首列会直接显示每个平台对应的 ID；输入错误时会自动给出相近平台建议。

`skillc` 默认输出第一行显示中央仓库的技能文件夹总数（忽略 `.git`、普通文件、失效链接及更深层目录）。随后显示本地发现的平台目录总数，并区分`同步链接`与`历史遗留`；对于历史遗留目录，状态列会进一步区分`有残留`与`已清空`（空目录）。若某个平台目录本身或父目录是软链接等异常情况，只读盘点与 `skillc check` 会跳过该目录并输出告警，不中断整体查看。

`skillc rm <平台 ...>` 用于定向清空指定平台 `skills/` 目录中的直接技能子目录和软链接，**保留空的 `skills/` 根目录与普通文件，且不重建软链**（独立目录平台会在预览中给出醒目警告）。`rm` 完整复用运行锁、软链拦截、挂载点检测与中央仓库反向依赖检查，也不要求中央仓库非空。

## 来源分析（`skillc check`）

`skillc check` 默认纯只读、零网络请求，仅读取 `$HOME` 内的有限本地数据，按置信度分层推断每个技能的来源用户/组织、安装链接与 GitHub 仓库，同时覆盖中央仓库技能与各平台目录中的本地独立技能目录，并自动对跨平台散落副本去重聚合：

1. **高可信（`high`）**：`~/.agents/.skill-lock.json`（`skill-lock`）、技能目录内 `.git/config` 远端（`git-remote`）、软链接目标追溯（`symlink`）、Claude / Gemini 本地插件清单交叉映射（`claude-plugin` / `gemini-plugin`）。
2. **中可信（`medium`）**：`SKILL.md` YAML frontmatter 中的 `source`/`repo`/`author`/`metadata.author` 等字段（`frontmatter`）、技能目录内 `package.json`（`package-json`）。
3. **低可信（`low`）**：`LICENSE*` 版权声明（`license`，严格按行首版权声明匹配）、`SKILL.md` 正文或 `README.md` 中的安装命令及 GitHub 仓库链接并过滤常见占位符（`body-url`）。
4. **未知（`unknown`）**：无上述线索时标记为本地自建或手动安装。

需要删除失效软链接时，请运行 `skillc rm --broken`（支持 `--dry-run` 预览及指定平台名）。

## 清理与链接规则

- 保留平台 `skills` 根目录及普通文件。独立目录平台（`mode: "link"`）在 `sync` 时为中央仓库中的每个直接子目录建立同名链接（忽略 `.git` 和普通文件，不要求包含 `SKILL.md`）；历史遗留目录（`mode: "legacy"`）仅清理其中的子目录和软链接，不重建软链接、不主动创建目录。
- 已有精确匹配的正确链接会跳过。旧目录链接、大小写不一致的旧链接或失效链接只删除链接本身，不清理链接目标。独立目录平台中，普通文件（或指向非目录的链接）与中央技能规范化同名时，在修改/预览前直接报错。
- 中央仓库或平台根目录本身、其父目录若为软链接，修改命令立即停止，避免沿根目录链接清理；中央仓库引用待删除内容时也停止。
- 中央仓库缺失时停止所有修改；中央仓库没有有效技能目录时禁止 `sync`，但允许 `rm` 与 `rm --broken`。`--yes` 不绕过任何安全检查。
- `rm --broken` 单次检查平台 `skills` 根目录的直接子项，只删除目标不存在或形成循环的软链接。保留有效链接、真实目录和普通文件，不进入技能子目录，也不修改中央仓库；权限错误不视为链接失效。

## 防误删措施与边界

- 展示计划时记录路径对应的文件身份、类型、链接目标，以及待删除目录中各文件的大小和修改时间。确认后重新生成计划；执行过程中逐项复查。目录被替换、文件被改写、根目录变为软链接时停止。
- 中央仓库的依赖逐跳检查，包括链接中间路径（跳过顶层 `.git`）；经过任何待删除项、出现循环或不能可靠判断时停止。Linux 检查 `/proc/self/mountinfo`，macOS 检查 `/sbin/mount`；平台根目录或删除树中发现挂载点、无法可靠读取挂载信息时停止。
- 在删除任何原内容之前，为所有待处理的独立目录平台在 `skills` 根目录之外、同一文件系统内建立私有临时目录 `.skillc-stage-*`，预先创建和验证链接，并检测目标文件系统的名称冲突。中央技能名称存在大小写或 Unicode 规范化冲突时也停止。
- 预检成功后逐项删除旧内容并接入新链接。临时目录仅清理由本次运行创建且身份没有变化的条目，发现陌生文件不会递归清空。
- 修改命令共用 `~/.agents/.skillc.lock`，用独占创建取得锁，记录 PID 和开始时间。收到 `SIGINT`/`SIGTERM` 时会尽量清理本次临时目录并释放锁；异常强制终止后锁可能遗留，不自动抢占，需先核实无运行中的 `skillc` 再人工移除该锁文件。
- 出错立即停止并返回非零退出码，列出已完成、失败及未处理的操作。**原文件仍是永久删除，不提供备份或回滚**；失败步骤本身也可能只执行了一部分。

目录表见 `agents.json`，参考自 [vercel-labs/skills 的 `src/agents/definitions.ts`](https://github.com/vercel-labs/skills/blob/main/src/agents/definitions.ts)，核对于 2027-01-01，并保留历史 `iflow-cli`（共 70 条目录路径、79 个平台 ID，含 2 个仅项目级平台）。按当前用户主目录中的固定官方路径扫描，不扫描项目、其他用户或全盘，不按平台环境变量重写路径。

## 本地运行与打包

无依赖需要安装，直接运行：

```sh
node bin/skillc.js
node bin/skillc.js check
node bin/skillc.js sync --dry-run
node bin/skillc.js rm --broken --dry-run
npm test
npm pack
```

从本地安装包通过 npx 调用，无需发布：

```sh
npx --yes --package ./skillc-0.1.0.tgz skillc --help
npx --yes --package ./skillc-0.1.0.tgz skillc
npx --yes --package ./skillc-0.1.0.tgz skillc check
```

这里 npx 的 `--yes` 仅跳过安装确认；要跳过 `sync` / `rm` 的删除确认，需在 `skillc` 命令后另外传入 `--yes`。

测试在系统临时目录（`os.tmpdir()`）中建立完全隔离的模拟夹具，不依赖也不写入本机真实平台目录。安装包只包含入口、源码、目录表、说明和包信息。

## 发布

本仓库尚未执行发布。包名为 `skillc`，发布前需确认名称可用或拥有发布权限。当前许可证字段为 `UNLICENSED`，发布前需由维护者确定授权方式。

发布前核对包名、版本、许可证及 npm 账号权限，运行 `npm test` 和 `npm pack --dry-run` 审查文件；取得发布批准后，由维护者执行 `npm publish`。
