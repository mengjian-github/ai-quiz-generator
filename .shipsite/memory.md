# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-27 · 保留访客直接登录入口，登录暂不可用时在原菜单提示并沿用已登录账号详情，管理订阅入口只出现一次。 — owner's words: "保留访客直接登录，登录暂不可用的提示及已登录的账号详情沿用原菜单，管理订阅入口只出现一次。" — why: 运营者要求小范围修复时保持既有登录与菜单行为不变，避免重复入口。 (from owner)
- 2026-12-16 · Keep all other existing features and data, statistics, login, privacy information, actual pricing and plan status, SEO, prior changes, and automation settings; prepare a redesign preview for human acceptance and do not p — owner's words: "保留其他功能、原有数据、统计、登录、隐私说明、价格和套餐真实状态、SEO、已有改动与自动化设置。只预览，等人工验收后再上线。" — why: The operator explicitly limits the requested change to a preview and asks that existing site content and settings remain intact until human acceptance. (from owner)
- 2026-12-16 · Keep this site's existing question-generation and export methods, and present the plans clearly while fixing the first screen and input/file issues. — owner's words: "保留原有出题和导出方式，清楚呈现套餐。" — examples, not rules: 输入与文件操作重叠; 长文件名; 答案视图 — why: The operator wants the repair round to stay within the prepared proposal without changing how the site generates quizzes, exports, or sells. (from owner)
- 2026-12-16 · This round delivers only a preview and waits for human acceptance before anything is published or automated. — owner's words: "只生成预览，等待人工验收，不发布，不调整自动化。" — why: The operator explicitly holds the release until they review it. (from owner)

## Never do
_(none yet)_

## Product decisions
_(none yet)_

## Open issues
- 2026-12-27 · QA keeps finding: commerce:google-sign-in: the Google sign-in control is on the page but never visible to a visitor — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_f7472468-bfe-infra-qa)
- 2026-12-15 · 本工作区设计阶段的 render_draft 被站长浏览器额度挡住（owner_browser_unavailable）时不要反复重试：先 self_check_draft 源码级校验草稿并把问题如实记录，交由构建阶段落地；额度恢复后才有出图。 — why: 2026-12 回合 2、3 两次渲染均报 owner_browser_unavailable:cloud_browser_held，每次重试浪费一个回合；self_check_draft 可替代源码校验。 (from run_95a8745c-7b7-design)

## Lessons
- 2026-12-15 · check_design 的组件（components）检查按英文关键词匹配 prose 里的控件规格：组件小节标题与正文要用 Primary button / Secondary button / Upload area / Text input / Select / Slider 这类英文术语并逐个写 rest/hover/active/focus-visible/disabled 状态，纯中文描述会被判缺失。 — why: 首轮 check_design 因中文小节标题「组件规格」未通过，改用英文术语标题后通过。 (from run_95a8745c-7b7-design)
