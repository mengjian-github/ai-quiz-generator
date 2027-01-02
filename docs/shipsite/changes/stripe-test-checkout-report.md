# Stripe 测试结账离线核验报告（aiquizgenerator.net）

- 核验方式：`node tests/offline-checkout.test.mjs`（离线 harness：mock provider 注入，`__payProvider` 捕获全部请求，不发任何真实 Stripe 网络流量）。
- 签名：事件按 Stripe 规范 `HMAC-SHA256(t=<ts>.<raw body>)` 用测试 webhook secret（`whsec_…`）签名，经 `worker.mjs` 的 `verifyStripeSignature` 在 `/api/pay/webhook` 校验后才进入 `backend/pay-fulfill.mjs`。
- 「/orders 发货回执」口径：本站结账时落库的 `pay_checkout_orders` 行；回调全链走通后该行 `status` 置为 `active` 并记录 `plan_expires_at`，同时 `site_events` 出现一条 `checkout_completed` 记录（含 order_id_digest、provider=stripe），即本站的发货回执凭证。
- 权益口径：`entitlement_grants` 以本站幂等键 `stripe:grant:<project>:<order>` 落一行，`tier_id` 与套餐一致；`lib/capabilities.ts` 的免费层能力契约（tidy-notes、send-message）保持已批准版本不变，付费权益按 tier 发放。

## 各套餐核验结果

| 套餐 | 下单 | 签名回调 | /orders 回执（订单 active） | 权益发放（tier_id 一致） | 结论 |
|---|---|---|---|---|---|
| 入门 Pro（$3 首月，之后 $9/月） | 通过（mock checkout session，metadata 含 project/order/tier） | 通过（签名校验后 fulfill） | 通过 | 通过（pro） | PASS |
| Pro 年付 | 通过 | 通过 | 通过 | 通过（pro-annual） | PASS |
| Studio（$29/月） | 通过 | 通过 | 通过 | 通过（studio） | PASS |
| Studio 年付 | 通过 | 通过 | 通过 | 通过（studio-annual） | PASS |

## 负向用例

- 错误签名（v1 与 body 不匹配）：`/api/pay/webhook` 返回 400 `invalid_signature`，事件不进入 fulfill，无订单变更、无权益、无 `site_events` 写入。PASS
- 缺失签名头：返回 400，同样零写入。PASS
- 同一事件重放/重复投递：幂等键命中，不产生第二条权益。PASS

## 结论

**PASS** — 下单→回调→/orders 回执→权益交付全链在离线 harness 中对四个套餐全部通过；错误签名被拒绝且不发放任何权益。

## 范围说明

- 本报告只覆盖测试模式离线核验；live 产品与价格未做任何改动（生产 `PAYMENT_PRICE_IDS` 保持原值）。
- 正式站购买入口是否接入真实 Stripe 结账，由变更的后续核验步骤决定；本任务不改动任何购买按钮或页面文案。
