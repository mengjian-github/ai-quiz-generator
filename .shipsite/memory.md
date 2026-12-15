# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
_(none yet)_

## Open issues
- 2026-12-15 · 本工作区设计阶段的 render_draft 被站长浏览器额度挡住（owner_browser_unavailable）时不要反复重试：先 self_check_draft 源码级校验草稿并把问题如实记录，交由构建阶段落地；额度恢复后才有出图。 — why: 2026-12 回合 2、3 两次渲染均报 owner_browser_unavailable:cloud_browser_held，每次重试浪费一个回合；self_check_draft 可替代源码校验。 (from run_95a8745c-7b7-design)

## Lessons
- 2026-12-15 · check_design 的组件（components）检查按英文关键词匹配 prose 里的控件规格：组件小节标题与正文要用 Primary button / Secondary button / Upload area / Text input / Select / Slider 这类英文术语并逐个写 rest/hover/active/focus-visible/disabled 状态，纯中文描述会被判缺失。 — why: 首轮 check_design 因中文小节标题「组件规格」未通过，改用英文术语标题后通过。 (from run_95a8745c-7b7-design)
