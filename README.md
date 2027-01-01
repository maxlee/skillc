# 🧹 skillc

[![npm version](https://img.shields.io/npm/v/skillc?style=flat-square)](https://www.npmjs.com/package/skillc)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux-blue?style=flat-square)](https://github.com/maxlee/skillc)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen?style=flat-square)](https://github.com/maxlee/skillc)

统一管理散落在各 AI 编程工具中的本地 Skills。`skillc` 以 `~/.agents/skills/` 为中央仓库，为需要独立目录的平台逐项建立软链接，清理已原生支持中央仓库的历史残留目录，并支持离线检查技能来源与失效链接。

```text
~/.agents/skills/                  # 中央仓库（唯一维护位置）
├── skill-a/
└── skill-b/

~/.claude/skills/                  # 独立目录平台（逐项软链）
├── skill-a → ~/.agents/skills/skill-a
└── skill-b → ~/.agents/skills/skill-b

~/.cursor/skills/                  # 历史遗留目录（仅清理旧残留，不建冗余软链）
```

## ✨ 核心功能

- **🔍 本地盘点**：一键扫描中央仓库和本机已发现的 AI 平台目录，清晰展示各平台的技能数量与目录状态。
- **🔗 统一同步**：以 `~/.agents/skills/` 为唯一来源，为独立目录平台逐项创建软链接。对于已原生读取中央仓库的平台，仅清理历史遗留目录中的残留内容，不重建冗余软链接。
- **🕵️ 离线体检与溯源**：零网络请求，离线分析每个技能的来源信息、跨平台重复副本与失效软链接，支持输出 JSON 供脚本集成。
- **🗑️ 安全定向清理**：支持按平台清空 Skills 目录，或一键清理各平台的失效软链接。操作前可预览完整变更列表，执行删除需手动确认。

## 📋 环境要求

- **Node.js**：22 或更新版本
- **操作系统**：macOS、Linux
- **运行依赖**：零第三方依赖，无需 Python
- **前置条件**：本地已存在中央仓库目录 `~/.agents/skills/`

## 📦 安装与快速上手

无需安装，可直接通过 `npx` 运行：

```sh
npx skillc
```

也可以全局安装后直接使用 `skillc` 命令：

```sh
npm install -g skillc
```

首次使用建议按以下三步操作：

```sh
# 1. 只读盘点中央仓库和本机各平台状态
npx skillc

# 2. 预览同步计划，确认将清理和链接的内容（不修改文件）
npx skillc sync --dry-run

# 3. 确认无误后执行同步（按提示输入 DELETE 确认）
npx skillc sync
```

## 📖 使用说明

以下命令均以全局安装后的 `skillc` 为例，若未全局安装，将 `skillc` 替换为 `npx skillc` 即可。

### 命令总览

| 命令 | 说明 | 是否修改文件 |
| --- | --- | --- |
| `skillc` | 盘点中央仓库及所有本地平台目录 | 只读 |
| `skillc check [平台 ...]` | 离线检查技能来源、散落副本与失效链接 | 只读 |
| `skillc sync [平台 ...]` | 同步独立目录平台软链，清理历史遗留残留 | 会修改 |
| `skillc rm <平台 ...>` | 清空指定平台的 Skills 内容，不重建软链 | 会修改 |
| `skillc rm --broken [平台 ...]` | 仅删除各平台失效的软链接 | 会修改 |

### 1. 盘点本地平台

直接运行 `skillc`，查看中央仓库技能总数和本机检测到的所有平台目录（含平台 ID、目录路径、模式、文件夹数、软链接数和当前状态）：

```sh
skillc
```

### 2. 检查技能来源与失效链接

`skillc check` 为纯只读命令，不发起网络请求，用于查看所有技能的来源归属、跨平台重复副本和失效软链接：

```sh
# 检查中央仓库及所有已发现的平台
skillc check

# 仅检查指定平台（支持传入多个平台 ID）
skillc check claude-code trae

# 输出纯净 JSON 报告，便于脚本或 CI 处理
skillc check --json
```

### 3. 同步技能到各平台

`skillc sync` 会以 `~/.agents/skills/` 中的技能目录为准进行同步。独立目录平台会清理旧内容并逐项建立软链接，历史遗留目录仅清理残留项：

```sh
# 预览所有平台的同步计划
skillc sync --dry-run

# 同步所有本地平台（交互式输入 DELETE 确认）
skillc sync

# 仅同步指定平台
skillc sync claude-code trae

# 跳过交互确认直接执行（适合脚本或非交互终端）
skillc sync --yes
```

### 4. 清空指定平台或清理失效链接

清空指定平台的 Skills 内容（保留空的 `skills/` 根目录和普通文件，不重建软链接）：

```sh
# 预览清空计划
skillc rm --dry-run opencode

# 执行清空（支持同时指定多个平台）
skillc rm opencode cursor

# 跳过交互确认
skillc rm opencode --yes
```

仅清理各平台目录中的失效软链接（不动有效链接、真实目录和普通文件，也不修改中央仓库）：

```sh
# 预览将清理的失效链接
skillc rm --broken --dry-run

# 一键清理所有平台的失效软链接（自动执行，无需确认）
skillc rm --broken

# 仅清理指定平台的失效软链接
skillc rm --broken claude-code trae
```

### ⚙️ 常用选项

| 选项 | 说明 | 适用命令 |
| --- | --- | --- |
| `--dry-run` | 仅预览计划，不修改任何文件 | `sync`、`rm` |
| `--yes` | 跳过 `DELETE` 交互确认，非交互终端必传（不能与 `--dry-run` 同用） | `sync`、`rm`（不含 `--broken`） |
| `--broken` | 仅清理失效软链接，自动执行无需确认 | `rm` |
| `--json` | 输出纯净 JSON 报告 | `check` |
| `-h`, `--help` | 显示帮助信息与全部支持平台列表 | 全局 |
| `-v`, `--version` | 显示当前版本号 | 全局 |

## 🤖 支持的平台

`skillc` 内置了 **79 个** AI 平台 ID（数据参考自 [vercel-labs/skills](https://github.com/vercel-labs/skills)），按目录形态分为两类处理：

- **独立目录平台（同步链接）**：如 Claude Code（`claude-code`）、Trae（`trae`）、Trae CN（`trae-cn`）、Antigravity（`antigravity`）、Continue（`continue`）、OpenClaw（`openclaw`）等 23 个目录，执行 `sync` 时逐项软链至 `~/.agents/skills/`。
- **原生兼容平台（历史遗留）**：如 Cursor（`cursor`）、Codex（`codex`）、OpenCode（`opencode`）、Windsurf（`windsurf`）、GitHub Copilot（`github-copilot`）、Gemini CLI（`gemini-cli`）等 46 个目录。这些平台已原生读取 `~/.agents/skills/`，执行 `sync` 时仅清理旧残留，不重建冗余软链接。

此外，已直接使用中央仓库的平台（如 Zed、Warp、Kimi Code CLI）和仅项目级平台（`eve`、`promptscript`）无需额外同步。

所有命令均可直接传入一个或多个官方平台 ID；输入错误时，CLI 会自动给出相近的平台名称建议。运行 `skillc --help` 或查看 [`agents.json`](agents.json) 可获取完整平台列表。

## ⚠️ 使用注意事项

- **先预览再操作**：执行 `sync` 或 `rm` 前，建议先用 `--dry-run` 核对将要删除和链接的项目。
- **删除不可恢复**：清理掉的平台技能子目录会被永久移除，不会自动备份，也不会合并回中央仓库。对独立目录平台执行 `rm` 后，该平台将失去全部全局技能，重新执行 `sync` 即可恢复链接。
- **保留根目录与普通文件**：所有修改命令都会保留平台的 `skills/` 根目录本身及其中的普通文件，只处理直接子目录与软链接。
- **交互确认机制**：`sync` 和 `rm <平台>` 默认需要手动输入 `DELETE` 确认；在非交互终端中需配合 `--yes` 使用。`rm --broken` 只移除失效软链接，会自动执行且无需 `--yes`。

## 🤝 反馈与贡献

如果遇到问题、发现平台目录路径变更或有新的平台支持需求，欢迎前往 [GitHub Issues](https://github.com/maxlee/skillc/issues) 反馈，或直接提交 [Pull Request](https://github.com/maxlee/skillc/pulls)。
