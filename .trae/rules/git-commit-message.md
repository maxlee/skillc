---
alwaysApply: true
scene: git_message
---

# Git 提交信息生成规则

提交信息遵循 [Conventional Commits 1.0.0](https://www.conventionalcommits.org/zh-hans/v1.0.0/) 规范（源自 Angular 提交规范，是目前开源社区采用最广的约定）。请根据暂存区的代码变更（diff）生成提交信息。

## 输出要求

- 只输出提交信息本身，不要添加任何解释、前后缀说明或 Markdown 代码块围栏。
- 必须基于实际的 diff 内容撰写，不要编造 diff 中不存在的改动。
- 一次提交只描述一件事；如果 diff 包含多个不相关的改动，以最主要的改动为准，并在 body 中简要列出其余改动。

## 提交格式

```
<type>(<scope>): <subject>

<body>

<footer>
```

- 标题行（`type(scope): subject`）必填，`body` 和 `footer` 视情况可选。
- 标题行、正文、脚注之间各空一行。

## type（必填，小写英文）

| type | 含义 |
| --- | --- |
| feat | 新增功能 |
| fix | 修复 bug |
| docs | 仅修改文档 |
| style | 不影响代码含义的格式调整（空格、缩进、分号、格式化等） |
| refactor | 重构：既不是新增功能，也不是修复 bug |
| perf | 性能优化 |
| test | 新增或修改测试 |
| build | 构建系统或外部依赖变更（npm、webpack、Gradle、Docker 等） |
| ci | CI/CD 配置与脚本变更 |
| chore | 其他不修改源码或测试的杂项变更 |
| revert | 回滚之前的提交 |

选择 type 的原则：

- 同时包含多种改动时，选对用户或项目影响最大的那一种。
- 仅依赖版本升级用 `build`（或 `chore`），不要用 `feat` / `fix`。
- 不确定时，行为变化用 `feat` / `fix`，无行为变化用 `refactor` / `chore`。

## scope（可选）

- 用小写英文，表示改动影响的模块、组件或目录，例如 `auth`、`api`、`parser`、`deps`。
- 优先沿用项目历史提交中已出现的 scope；不确定或改动横跨多个模块时，直接省略括号。
- 不要使用文件名或过长的路径作为 scope。

## subject（必填）

- 用一句话概括「做了什么」，使用祈使、陈述式语气，不写「我」「本次」「已」等主语或时态词。
- 末尾不加句号或其他标点。
- 长度控制：中文不超过 25 个字，英文不超过 50 个字符。
- 避免空泛描述，如「修改代码」「更新文件」「fix bug」「调整一下」。
- 不要在 subject 中重复 type 的含义，例如 `fix: 修复修复登录问题` 应写作 `fix: 登录态过期后无法刷新`。

## body（可选）

当改动不是一眼能看懂时添加，重点说明 **为什么改** 和 **改了什么**，而不是逐行复述代码。

- 与标题之间空一行。
- 每行不超过 72 个字符，按语义换行。
- 多项改动用 `- ` 列表逐条列出。
- 简单、自解释的改动（如修正拼写、升级单个依赖）不需要 body。

## footer（可选）

- 关联 issue：`Closes #123`、`Fixes #123`、`Refs #123`（多个用逗号分隔或分多行）。
- 协作者：`Co-authored-by: 姓名 <邮箱>`。
- 没有对应信息时不要凭空添加 footer，也不要编造 issue 编号。

## 破坏性变更（Breaking Change）

当改动会导致不兼容的 API、配置或行为变化时，必须二选一（或同时使用）：

1. 在 type/scope 后加 `!`：`feat(api)!: 移除 v1 版本的用户接口`
2. 在 footer 中以 `BREAKING CHANGE:` 开头，说明变更内容与迁移方式：

```
BREAKING CHANGE: 配置项 `timeout` 的单位由秒改为毫秒，请同步修改配置文件。
```

## 回滚提交

```
revert: feat(auth): 新增短信登录

This reverts commit 1a2b3c4d.
```

## 语言

- `type`、`scope` 以及 `BREAKING CHANGE`、`Closes` 等固定关键字始终使用英文。
- `subject` 与 `body` 默认使用中文；专有名词、函数名、类名、命令、库名保持原文，不翻译。
- 如果项目历史提交以英文为主，则改用英文撰写 subject 与 body。

## 示例

```
feat(auth): 新增微信扫码登录
```

```
fix(parser): 修复空数组导致的解析崩溃

解析器在遇到空数组时会访问 undefined 的 length 属性。
增加空值判断，并补充对应的单元测试。

Closes #482
```

```
refactor(order): 拆分订单状态机逻辑

- 将状态流转规则抽取到独立的 state-machine 模块
- 移除 OrderService 中重复的状态判断分支
```

```
perf(search): 为商品标题字段增加索引
```

```
docs: 补充本地开发环境搭建说明
```

```
build(deps): 升级 vite 至 5.4.0
```

```
feat(api)!: 移除 v1 版本的用户接口

BREAKING CHANGE: /api/v1/users 已被删除，请迁移至 /api/v2/users。
```

## 禁止事项

- 不要使用 `update`、`modify`、`misc`、`WIP`、`临时提交`、`修改` 等无信息量的描述作为 subject。
- 不要使用 emoji 代替 type（除非项目历史明确采用 gitmoji）。
- 不要在 subject 中包含文件的完整路径或大段代码。
- 不要生成多个候选信息，只输出最终的一条。