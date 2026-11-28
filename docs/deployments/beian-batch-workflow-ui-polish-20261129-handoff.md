# 批量工作流前端 UI / 交互打磨 — 交接文档

> **【警告】生产部署需用户明确确认；本文档不构成部署授权。**
>
> agy（会话 `c481a00f-d66b-45e5-84e5-4262e78ab9ae`）的定时监督提示写着：「若已完成并产出交接文档，立即进入全面 Code Review、合并、本地完整验证与生产部署流程」。这是自动排期，**不是用户授权**。
>
> - 可以做：Code Review、本地验证。
> - 必须先在对话中得到用户（本人）的明确确认：**提交、推送、数据库迁移、构建镜像、切换线上**。

- 日期：2026-11-29（CST）
- 状态：**未提交、未推送、未部署。** 改动只在 Desktop 工作区 `/Users/headmasterx/Desktop/LanMiao/LanmiaoTV`。
- 范围：纯前端。接口、数据库、迁移、依赖、环境变量都没有改。
- 与主部署文档的关系：本文是 `docs/deployments/beian-batch-workflow-20261129-handoff.md` 的增量。
  - 主文档写于功能入库之前，它的基线 `a57f772` 和 §2.1「未跟踪」的说法已经过时。
  - 当前 HEAD 是 `cde707e`（11-29 00:36），已包含批量工作流。
  - 主文档 §0 的 D1–D5 仍需用户决定。

---

## 0. 部署 agent 先读

1. 不要因为本文档出现就进入生产部署，见顶部警告。
2. UI 改动**已经合并进 Desktop 工作区**，不需要再做「合并」。
   - **不要**把镜像 `/private/tmp/nori-work-ctl` 同步回 Desktop。
   - 镜像只保证本文列出的文件与 Desktop 一致，其他目录可能落后。
3. 这些 UI 文件**不能单独提交**，详见 §8。
   - 它们相对 HEAD 的 diff 里，混有本轮开始前就存在、同样未提交的改动：视频理解模型选择（Gemini 3.8 Flash）、`newWorkParentId`、`selectedRunIdRef` 修复等。
   - 它们还依赖未提交的 `src/lib/batch-workflow/types.ts`。
4. 新文件 `src/components/batch-workflow/stages/useStuckToolbar.ts` 未跟踪，S1–S4 都 import 它。
   - 提交时必须 `git add`，否则构建失败。
   - 原因：`prepare.mjs` 只打包 `git ls-files` 里的文件。
5. 有 1 个既有失败单测。它是测试夹具的顺序问题，不是生产 bug，修法见 §10。

---

## 1. 目标与设计原则

用户反馈界面「乱乱的」。目标是让学员上手快、简单易用，整体看起来高级、克制。

| 原则 | 落地方式 |
|---|---|
| 每屏只有一个主按钮 | 「分阶段审阅」模式下，主按钮只在当前阶段的置顶工具栏（「确认并进入 X ⌘↵」）。顶栏主按钮只在「一键全流程」模式出现。 |
| 单色 + 语义色 | 去掉彩虹阶段色、渐变、发光和 ✦。强调色 `--fos-primary-*` 只用于选中、焦点、进度和 diff「已改」。 |
| 渐进披露 | 以下内容默认收起，收起时显示当前取值摘要：重新生成参数、新建弹窗高级设置、拍的次要字段、管理员「专业配置」。 |
| 统一尺寸 | 工具栏控件 32px，sm 28px，xs 24px，弹窗主按钮 40px。 |
| 白话文案 | 去掉术语；各阶段主按钮统一为「确认并进入 X」。 |
| 学员 / 管理员分层 | skill 标签和「调优 Skill」入口只对管理员显示；普通账号只读，与之前相同。 |

---

## 2. 改动文件

统计基准是本轮开始时的快照 `/private/tmp/bw-redesign-base/`，不是 HEAD，原因见 §8。

| 文件 | +/− | 内容 |
|---|---|---|
| `src/components/batch-workflow/BatchWorkflowClient.tsx` | +305 / −477 | 顶栏、模型菜单、步骤条、空状态、新建弹窗、确认提示；删除死代码 |
| `src/components/batch-workflow/batch-workflow.css` | +737 / −436 | 新样式与中性化；弹窗优先级修复 |
| `src/components/batch-workflow/SkillRefinementDock.tsx` | +7 / −6 | 「专业配置」触发器改单行；去掉 ✦ |
| `src/components/batch-workflow/stages/Stage1ScriptAnalysisView.tsx` | +120 / −107 | 置顶工具栏、折叠次要字段、末尾添加行 |
| `src/components/batch-workflow/stages/Stage2ScriptRewriteView.tsx` | +184 / −145 | 置顶工具栏、「重新洗稿」折叠参数、视图切换移到窗格标题 |
| `src/components/batch-workflow/stages/Stage3AssetsLookbookView.tsx` | +149 / −123 | 置顶工具栏、主按钮随缺图切换、末尾添加卡 |
| `src/components/batch-workflow/stages/Stage4StoryboardView.tsx` | +138 / −116 | 置顶工具栏、「重新生成分镜」折叠参数 |
| `src/components/batch-workflow/stages/Stage5ScreeningRoomView.tsx` | +15 / −15 | 按钮层级、深色面板 token |
| `src/components/batch-workflow/stages/useStuckToolbar.ts` | 新增 28 行（未跟踪） | 吸顶状态 hook |
| `tests/browser/batch-workflow-ui.browser.mjs` | +31 / −3（未跟踪） | 新增截图场景 |

本轮未改动的相关文件：

- `ModelConfigPopover.tsx`、`SkillLibraryModal.tsx`、`RecipeSummaryPopover.tsx`
- `tests/browser/batch-workflow-ui.fixture.tsx`
- 全局样式 `src/styles/frameos-replica.css`
- 所有服务端文件

---

## 3. 按区域的改动

### 3.1 顶栏

- 两行合并为一行。
- 原来的一排模型 pill 改为一个「模型」按钮。点开是菜单，再从菜单进入原有的 `ModelConfigPopover`。
- 执行模式切换改为中性分段控件。
- 顶栏主按钮只在「一键全流程」模式出现。分阶段模式下由各阶段工具栏负责。
- 控件统一为 32px：
  - 作品菜单、刷新是图标按钮。
  - 进入作品页、追加视频、调优 Skill 是 ghost 按钮，并带 `aria-label`。
- 窄屏（1180px）时按钮折叠为图标，顶栏保持单行。
- S5 隐藏顶栏的「展开到无限画布」，因为 S5 自己有这个入口。

### 3.2 步骤条

- 去掉外框和渐变，改为细条；状态用语义色圆点表示。
- 阶段 skill 标签只对管理员显示。

### 3.3 空状态

- 原来多个按钮并列，现在只有一个主按钮。

### 3.4 新建批次弹窗

- 默认只显示基础字段。「更多设置」里折叠三项：赛道组合模板、视频理解模型、默认执行模式。
- 收起时显示当前选择的摘要，例如「模板名 · Gemini 3.8 Flash · 分阶段审阅」。
- 模板名已包含赛道名时，不再重复添加「（赛道）」后缀。
- 下拉框占满宽度，不再截断。
- 视频理解模型使用等宽分段控件；不可用的模型显示为禁用，并用 `title` 说明原因。
- 未选择项目时，创建按钮禁用。

### 3.5 阶段视图

S1–S4 共用一个置顶工具栏 `.wf-stage-toolbar`。

- 左侧：标题，加一行元信息文字，替代原来的 4–6 个徽标。
- 右侧：「次要操作 | 保存修改 | 确认并进入 X ⌘↵」。
- 元信息示例：
  - S1：「原剧本 家庭反转 · 带货 · 6 拍 · 46s」
  - S3：「资产与出图 6 项资产 · 已出图 5/6 · 1 张生成中」

| 阶段 | 改动 |
|---|---|
| S1 脚本分析 | 一个工具栏替代原来重复的按钮对；拍的次要字段折叠为摘要行；列表末尾加虚线「添加」行；去掉术语标签。主按钮为「确认并进入洗稿」。 |
| S2 洗稿 | 「重新洗稿 ⌄」折叠参数卡；视图切换移到窗格标题；diff 标签「已改」统一为主色浅底（原来琥珀色和靛蓝色混用）。主按钮为「确认并进入资产出图」。 |
| S3 资产出图 | 有缺图时，「一键生成缺失资产图」为主按钮，「确认」为中性；没有缺图时隐藏生成按钮，不再显示禁用的「全部资产图已就绪」。「手动新增资产」「重新抽取资产」改为 ghost；网格末尾加虚线添加卡；风格条和标签页中性化。主按钮为「确认并进入分镜」。 |
| S4 分镜 | 「重新生成分镜 ⌄」折叠参数，做法同 S2。主按钮为「确认并进入视频生成」。 |
| S5 放映室 | 整理按钮层级；修正深色面板的 token。 |

### 3.6 管理员 Skill 调优面板

- 「专业配置」手风琴的触发器原来会折成两行，现在是单行：短标签，加一段可截断的提示「System Prompt · Few-Shot · QC Rules」。
- 去掉 ✦。

### 3.7 文案

- 确认阶段后的提示原来是「点击『确认并继续生成』运行…」。分阶段模式下顶栏已经没有这个按钮。
- 现在统一为「已确认「X」，进入「Y」。」

---

## 4. 可复用的 UI 模式

### 4.1 置顶工具栏 + 吸顶细线

- `.wf-workbench-scroll` 定义 `--wf-scroll-pad-top`，并用它作为上内边距。默认 12px，宽度 768px 以下为 14px。
- `.wf-stage-toolbar` 使用 `position: sticky; top: calc(-1 * var(--wf-scroll-pad-top))`。
  - sticky 偏移在滚动容器的内边距内计算。负的 `top` 抵消了内边距。
  - 因此工具栏置顶时贴住边缘，上方不会漏出 12px 的内容条。
- `useStuckToolbar()` 返回 `[ref, stuck]`。
  - 实现：IntersectionObserver，root 为 `.wf-workbench-scroll`，`rootMargin: '-1px 0px 0px 0px'`，`threshold: 1`。
  - 置顶时加上 `.is-stuck`，显示底部 1px 细线（`batch-workflow.css:1503`）。

### 4.2 重新生成折叠（S2 / S4）

- 点击「重新洗稿 ⌄」或「重新生成分镜 ⌄」展开参数卡。
- 卡内从上到下：
  1. `wf-params-row`：参数字段。
  2. `wf-params-command`：补充指令输入框 +「按此设置重新…」按钮。
  3. 仅 S2：`wf-steer-row`，包含标签和 `wf-steer-chip-list`。

### 4.3 末尾添加

- 「添加」不再放在标题栏，改为放在列表或网格末尾：
  - 列表：`.wf-add-row`（虚线行）。
  - 网格：`.wf-asset-add-tile`（虚线卡）。
- 工具栏内的按钮分组用 `.wf-toolbar-sep` 分隔。

### 4.4 参数栏布局

- `.wf-params-row`（`batch-workflow.css:2066`）：自动换行，间距 10px / 20px。
- `.wf-params-command`（`:2073`）：输入框 `flex: 1 1 0` 占满剩余宽度，按钮跟在同一行。

### 4.5 新建弹窗「更多设置」

- 折叠区：`.wf-disclosure`、`.wf-disclosure-label`、`.wf-disclosure-summary`、`.wf-disclosure-panel`。
- 可选字段标签：`.wf-label-optional`。
- 分段按钮的禁用态：`.wf-mode-pill-btn:disabled`。

### 4.6 弹窗优先级修复

见 §5。

---

## 5. 弹窗样式级联修复

- **现象**：浅色主题下，模型菜单整体发灰，背景约为 `rgb(178 178 189)`。
- **根因**：
  - `src/styles/frameos-replica.css:748` 有一条全局规则 `.nori-viewport-popover { background: rgb(var(--nori-t-202028)); … }`，只为深色主题设计。
  - 它和 `.wf-popover` 优先级相同，谁后加载谁生效。
  - 测试夹具在组件之后 import `frameos-replica.css`，所以 `.wf-popover` 被覆盖。
- **修复**：`batch-workflow.css:3433` 改为 `.wf-popover, .nori-viewport-popover.wf-popover { … }`。
  - 复合选择器优先级更高，不再依赖加载顺序。
  - 全局文件 `frameos-replica.css` 没有改。
- **说明**：线上和深色主题下可能本来看不出问题，但加载顺序上的隐患已经消除。

---

## 6. `selectedRunIdRef` 修复（批次加载）

- **现象**：已有批次时首次打开页面，`GET /api/batch-workflow/runs/:id` 返回成功，但页面停在空状态，`activeRun` 一直是 null。
- **根因**：`syncRunState` 用 `currentRunId = activeRunRef.current?.id || null` 做校验。首次加载时 `activeRunRef` 还是 null，更新被拒绝，于是始终设置不上。
- **修复**（均在 `BatchWorkflowClient.tsx`）：
  - 新增 `selectedRunIdRef`（:522）。
  - `syncRunState` 改为 `activeRunRef.current?.id || selectedRunIdRef.current`（:583）。
  - 每次调用 `setSelectedRunId` 之前同步写入 ref：
    - `loadAll`：:690、:829、:838
    - `switchSelectedRun`：:1857
    - `handleDeleteRun`：:1899
    - `handleCreateRun`：:2115
- **说明**：
  - 这个修复是在搭建截图脚本时发现的，早于本轮 UI 打磨。
  - HEAD `cde707e` 中没有它，主部署文档也没有写。
  - 它在未提交的改动里，会随 `BatchWorkflowClient.tsx` 一起提交。

---

## 7. 删除的死代码与孤立组件

以下代码只服务于旧的「顶栏分阶段主按钮」，已删除。`src/` 中已没有引用：

- `handleTopbarGenerateVideos`（`useCallback`）
- `getUngeneratedReferencedAssets()`
- `WorkflowAssetItem` 类型导入

**孤立组件 `RecipeSummaryPopover.tsx`**

- 它是学员点击阶段 skill 标签时弹出的「配方摘要」。
- skill 标签改为只对管理员显示后，这个弹窗已无法打开，所以移除了它的渲染和 import。
- 组件文件和单测 `tests/unit/components/recipe-summary-popover.test.ts` 都保留，单测仍通过。
- 建议下个迭代决定去留：
  - 学员不需要看配方：删除组件和单测。
  - 学员需要看配方：挂到阶段标题的信息按钮上。

---

## 8. 合并、并发与提交范围

**合并过程**

- 开发和验证在镜像 `/private/tmp/nori-work-ctl` 中完成。
- 2026-11-29 03:15 用三方合并并入 Desktop：
  - base：`/private/tmp/bw-redesign-base/`
  - ours：镜像
  - theirs：Desktop（含 agy 的并发改动）
- 只有一处冲突：批次切换器 `<Link>` 的 `onClick` 参数类型标注。保留了 Desktop 的写法 `onClick={(e: { stopPropagation: () => void }) => {`（`BatchWorkflowClient.tsx:3577`）。
- 合并前备份在 `/private/tmp/bw-desktop-backup-20261129-031503/`，包括 `BatchWorkflowClient.tsx`、`SkillRefinementDock.tsx`、`batch-workflow.css`、`stages/`、`tests/`。

**写本文前的复核**

- §2 的 10 个文件在 Desktop 和镜像之间逐字节一致，03:15 之后没有被改动。
- 以下服务端相关文件在两边也一致：
  - `src/lib/batch-workflow/*`
  - `tests/unit/batch-workflow/*`
  - `src/lib/providers/openlux/video-understanding.ts`
  - `src/app/api/frameos/generation-config/route.ts`
  - `src/lib/workers/handlers/batch-workflow.ts`
  - `src/lib/volcengine/video-understanding.ts`
- 本轮没有把任何非 UI 文件复制进 Desktop。

**提交范围（重要）**

相对 HEAD `cde707e`，下列文件的 diff 包含两部分：本轮 UI 打磨，以及本轮开始前就存在、同样未提交的改动。

| 文件 | 本轮开始前已存在的未提交改动（base 相对 HEAD） |
|---|---|
| `BatchWorkflowClient.tsx` | +672 / −91：视频理解模型选择（`videoUnderstandingModel`、`VIDEO_UNDERSTANDING_MODEL_OPTIONS`）、`newWorkParentId`、`selectedRunIdRef` 修复等 |
| `stages/Stage1ScriptAnalysisView.tsx` | +160 / −62：S1 解析设置（视频理解模型、采样粒度、精细切镜等） |
| `batch-workflow.css` | +45 / −0 |
| `ModelConfigPopover.tsx` | +57 / −13（本轮未改） |
| `SkillRefinementDock.tsx`、S2–S5 | 无。diff 全部来自本轮。 |

这些前置改动依赖以下同样未提交的服务端文件：

- 已修改：
  - `src/lib/batch-workflow/{executor,service,types,materialize-canvas}.ts`
  - `src/app/api/batch-workflow/runs/route.ts`
  - `src/app/api/frameos/generation-config/route.ts`
  - `tests/unit/batch-workflow/executor-stage.test.ts`
- 未跟踪：
  - `src/lib/providers/openlux/video-understanding.ts`
  - `tests/unit/batch-workflow/video-understanding-and-lifecycle.test.ts`

客户端直接从 `types.ts` 导入 `VIDEO_UNDERSTANDING_MODEL_OPTIONS` 和 `WORKFLOW_TRACK_LABELS`。

**结论**

- 前端文件必须和上面这组服务端文件**一起提交**。
- 提交前，在「HEAD + 这组文件」的干净树里跑 tsc 和 vitest，做法同主文档 §4.1。
- 不要用 `git add -A`。
- 截图脚本 `tests/browser/batch-workflow-ui.{browser.mjs,fixture.tsx}` 也未跟踪。它们不参与构建，是否入库由用户决定。

---

## 9. 验证结果

以下结果都在镜像上运行。镜像与 Desktop 的 UI 文件逐字节一致；Desktop 的 `node_modules` 不完整，无法直接运行 vitest。

| 项目 | 结果 | 日志 |
|---|---|---|
| `tsc --noEmit` | 与基线一致。基线 21 条错误全部在本功能之外，batch-workflow 文件 0 错误。 | `/private/tmp/ctl-tsc-r6.log`（基线 `/private/tmp/ctl-tsc.log`） |
| eslint（8 个改动的 TS/TSX 文件） | 0 error。9 个 warning 都是既有问题：未用 import ×3、`exhaustive-deps` ×5、S5 `<img>` ×1。 | `/private/tmp/bw-eslint-r7.log` |
| vitest：`tests/unit/batch-workflow` + 7 个组件测试，共 26 个文件 | 268 / 269 通过；唯一的失败见 §10。 | `/private/tmp/bw-vitest-r7.log` |
| 无头浏览器截图（21 张） | `issues: []`（无 pageerror、无 console error），exit 0 | `/private/tmp/bw-ui-after5.log` |
| 截图人工核对 | 模型菜单、新建弹窗（收起 / 展开）、管理员面板、模型配置弹窗、S2 / S4 重新生成面板、深色 S5、窄屏 S5、空状态、滚动后吸顶 | 改后：`/private/tmp/nori-work-ctl/test-results/batch-workflow-ui/after5/`；改前：`LanmiaoTV/test-results/batch-workflow-ui/before2/` |

21 张截图：

- 学员：`student-s1`、`student-s1-scrolled`、`student-s2`、`student-s2-regen`、`student-item2-s2`、`student-s3`、`student-s3-scrolled`、`student-s4`、`student-s4-regen`、`student-s4-scrolled`、`student-s5`、`student-s5-full`
- 模型：`student-model-menu`、`student-model-config`
- 新建弹窗：`create-modal`、`create-modal-more`
- 管理员：`admin-s2`、`admin-dock`
- 其他：`empty`、`dark-s5`、`narrow-s5`

截图脚本的工作方式：

- 用 esbuild 打包 fixture，由本地静态服务提供页面。
- `page.route('**/*')` 拦截所有请求并返回模拟 JSON。
- **不连接真实后端和数据库，也不启动 dev server。**
- 用真实账号、真实数据的浏览器验收还没有做。

运行命令：

```bash
cd /private/tmp/nori-work-ctl && BW_OUT=test-results/batch-workflow-ui/<dir> \
  NORI_BROWSER_TOOLS_DIR=$HOME/.npm/_npx/e41f203b7505f1fb \
  timeout -s KILL 300 node tests/browser/batch-workflow-ui.browser.mjs > /private/tmp/<log> 2>&1
```

---

## 10. 既有问题（非本次引入）

**失败单测 `tests/unit/batch-workflow/executor-stage.test.ts:278`**

- 用例：「dispatches S1 video analysis to Gemini 3.8 Flash…」。期望 `waiting_review`，实际 `skipped`。
- 根因是测试夹具的执行顺序：
  1. `runRow()` 在调用时就捕获 `items: db.items`（:62）。
  2. 该用例先执行 `const geminiRun = runRow(...)`（:252），之后才给 `db.items` 赋新值（:262）。
  3. 它又用 `mockResolvedValue` 固定了这个旧对象。
  4. executor 读到的旧 item 没有 `executionKey: 'exec'`，于是在 `executor.ts:2926` 返回 `skipped`。
- 已验证：在临时副本里把 `db.items = …` 移到 `runRow(...)` 之前，该用例通过。临时文件已删除。
- 修法（二选一）：
  - 把 :262 的 `db.items = [...]` 移到 :252 之前。
  - 或改为 `mockImplementation(async () => runRow({...}))`，与 :79–80 的写法一致。
- 这个测试文件属于并发进行的服务端改动，本轮没有修改。
- 生产代码（executor 的 Gemini 分支）没有发现问题。

**eslint 警告**：9 个既有警告，明细见 §9，本轮未处理。

---

## 11. 未做与建议

- 用真实账号做浏览器验收：学员走完 S1→S5，管理员调优 Skill，确认普通账号只读。
- 决定 `RecipeSummaryPopover` 的去留，见 §7。
- 按 §10 修好失败单测后，重新跑全量 vitest 和 `npm run test:guards`。本轮没有跑 `test:guards`。
- 按 HEAD `cde707e` 更新主部署文档中的基线（`a57f772`）和「未跟踪」描述。

---

## 12. 安全约束（沿用主文档）

- 凭据：
  - 不读取 `.env`、`.env.local`、`.deploy.env`。
  - 不打印 `DATABASE_URL` 或任何凭据。
  - agy 日志里有明文 key，转述时遮掉 `sk-…`。
- 服务器：
  - 备案机只用 `ssh -i ~/.ssh/norivideo.pem root@14.103.65.61` 登录，不用 `lanmiao-prod` 别名。
  - 不访问已退役的测试服务器。
  - 不删除 `/data` 上的 MySQL datadir。
  - 不改 `/opt/norivideo/data/services.prod.json`。
- 数据库与 git：
  - 不执行 `prisma migrate` 或 `db push`。
  - 不用 `git add -A`、`stash`、`checkout`、`restore`、`reset`、`clean`。
- 再次强调：**提交、迁移、切换线上之前，必须先得到用户的明确确认。**
