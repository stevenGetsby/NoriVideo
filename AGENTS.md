# NoriVideo repository operating rules

## GitHub 同步

每次修改完成后从最新远程基线增量提交，向 `tsaoshuang/NoriVideo` 的 `caoshuang` 提 PR，核对目标分支并按仓库规则合入。回复附 PR 链接、各次提交的完整 commit ID 和合入 ID。若检查或审批尚未完成，明确待合入状态。生产部署另行授权。

## 系统维护与更新保密

部署授权仅限技术发布。按 `scripts/maintenance/README.md` 记录内部版本。维护页仅使用通用提示。禁止把提交、PR、部署记录、技术细节、账号隐私、供应商、定价、成本、利润、佣金及内部业务信息复制或自动推送到任何用户渠道。任何记录都不得含凭据。用户日志默认不生成、不发布，只有用户明确要求发布用户更新日志才另写公开稿，经过服务端检测、最高管理员人工审核、选择范围和渠道及二次确认。部署脚本不得调用用户发布接口。

## 多人协作与增量发布

所有更新都在最新协作成果上增量合并。保留其他成员的会话管理、图片模型和其他修改，尤其注意同文件中的并行变动。发布前核对正式站源码、实际运行镜像、Worker 和 Compose 组合，结合最新仓库及未发布的协作变更，在隔离目录中合并、检查差异并回归。禁止用旧目录、旧镜像、旧发布包或单独的 GitHub 快照覆盖线上。

切换前再次核对基线。遇到新变更时停止套用旧补丁，重新合并验证。撤销本次增量应能还原发布前版本，回滚时仍须保留后续协作成果。

## 全站界面设计规范

所有业务确认、提示和文本输入弹窗统一使用 `@/lib/ui/feedback` 的 `confirmAction`、`notify`、`promptText` 或站内专用组件，禁止调用浏览器原生弹窗，包括异常回退。验证浅色、深色、橙色及跟随系统的两种状态，检查长文案、窄屏、取消与焦点恢复。

新增或修改页面时，遇到系统默认外观的网页控件，统一使用蓝喵现有组件与主题变量。下拉框的展开菜单、日期选择、单选、复选、开关、上传入口和确认弹窗均适用。保留系统接管的文件窗口和权限提示。

检查日间和夜间主题下的默认、悬停、选中、禁用、错误及键盘焦点。同行按钮的高度、圆角、间距、图标与文字要对齐，各模块共用左右边线。保留无障碍名称、键盘导航、焦点返回和禁用逻辑。实际打开控件，验证长文本、窄窗口、滚动容器和弹窗边缘的表现。

## Production target

- The only active production server is the 备案机 `14.103.65.61`, serving `lanmiaoai.com`: workbench at `https://lanmiaoai.com/zh/auth/signin`, admin at `https://lanmiaoai.com:8080/zh/admin/signin`.
- Retired servers, never access, deploy to, probe, or restore them: `45.76.215.9` (`lanmiao-test.xyz`) and `118.196.6.130`.
- `.deploy.env` pins the release targets through `PUBLIC_APP_URL` and `PUBLIC_ADMIN_URL`; keep both pointed at the 备案机 and never repoint them at a retired host.
- Everything under `deploy/` documents the retired `lanmiao-test.xyz` / `118.196.6.130` setup. Do not apply those configs to the 备案机; see `deploy/README.md`.

## Fixed TOS storage policy

- Development and production must use Volcengine TOS in `cn-beijing` with bucket `nori-test`.
- The approved AK/SK live only in ignored secret files (`.env`, `config/services.json`, and `config/services.prod.json`) and in the server's protected equivalents. Never commit or print them.
- `scripts/guards/fixed-tos-config-guard.mjs` stores only credential fingerprints and must pass before development or production startup. Do not bypass it or replace the credentials/bucket with example or legacy values.
- Future deployments must preserve `/opt/norivideo/.env` and `/opt/norivideo/data/services.prod.json`, validate the fixed-TOS guard, and run a TOS upload/read/delete probe before handoff.
