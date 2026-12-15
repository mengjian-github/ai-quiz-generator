import { chromium, webkit } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const URL = process.env.SHIPSITE_URL || "http://localhost:4173";
const BROWSER = process.env.SHIPSITE_BROWSER || "chromium";
const results = { controls: [], downloads: [], share: null, overflow: [], consoleErrors: [], failedRequests: [] };
const ok = (name, cond, detail = "") => { results.controls.push({ name, ok: !!cond, detail: String(detail).slice(0, 120) }); };

// fixture: a real-ish notes file
mkdirSync(".cache/fixtures", { recursive: true });
const NOTES = [
  "The Amazon River carries more water than any other river on Earth.",
  "Its basin covers about 40 percent of South America.",
  "The river rises in the Peruvian Andes and flows roughly 6,400 kilometres east to the Atlantic Ocean.",
  "During the wet season the river can widen to more than 48 kilometres in places.",
  "The Amazon rainforest that surrounds it hosts one in ten of the known species on the planet.",
].join("\n");
writeFileSync(".cache/fixtures/amazon-notes.txt", NOTES, "utf8");

async function collect(page) {
  page.on("console", (m) => { if (m.type() === "error") results.consoleErrors.push(m.text().slice(0, 160)); });
  page.on("pageerror", (e) => results.consoleErrors.push(String(e).slice(0, 160)));
  page.on("requestfailed", (r) => { if (r.url().startsWith(URL)) results.failedRequests.push(r.url().slice(0, 120)); });
  page.on("response", (r) => { if (r.url().startsWith(URL) && r.status() >= 400) results.failedRequests.push(`${r.status()} ${r.url().slice(0, 100)}`); });
}

async function coreFlow(page, { mobile = false } = {}) {
  await page.goto(URL + "/", { waitUntil: "load" });
  ok(`home loads${mobile ? " mobile" : ""}`, await page.locator("h1").first().textContent() !== "");

  // primary start not ready before input
  const gen = page.locator('[data-action="generate"]');
  ok("start not-ready label", /Add|Paste|给|添加/i.test((await gen.textContent()) || ""), await gen.textContent());

  // choose the file input (the real path a visitor takes)
  await page.setInputFiles('[data-tool-input="source-file"]', join(process.cwd(), ".cache/fixtures/amazon-notes.txt"));
  await page.waitForTimeout(300);
  const fileChosen = await page.locator('[data-tool-input="source-file"]').evaluate((i) => i.files.length);
  ok("file picked", fileChosen === 1, `files=${fileChosen}`);
  ok("start ready label", /quiz|make|开始/i.test((await gen.textContent()) || ""), await gen.textContent());
  ok("start enabled", (await gen.getAttribute("aria-disabled")) === "false");

  // settings: count select + shuffle (inside collapsed More options)
  await page.locator(".quiz-options summary").click();
  await page.locator('[data-tool-input="question-count"]').selectOption("6");
  await page.locator(".quiz-check input[type=checkbox]").check();
  ok("count set 6", (await page.locator('[data-tool-input="question-count"]').inputValue()) === "6");
  ok("shuffle on", await page.locator(".quiz-check input[type=checkbox]").isChecked());

  // run
  await gen.click();
  await page.locator('[data-tool-output]').waitFor({ state: "visible", timeout: 60000 });
  const count = await page.locator('[data-tool-output]').getAttribute("data-output");
  ok("result shown", count === "6-questions", count);

  // quiz tab: answer + grade
  await page.locator('[data-answer]').first().fill("the Amazon River");
  await page.locator('[data-tab="quiz"]').click();
  await page.locator('[data-action="grade"]').click();
  await page.waitForTimeout(200);
  const status = await page.locator('.quiz-grade-row [role="status"]').textContent().catch(() => "");
  ok("grade shows score", /answered \d+ of \d+|\/\s*\d/.test(status || ""), status);

  // edit a question
  const editBtn = page.locator(".quiz-card-footer .quiet-action").first();
  await editBtn.click();
  const editField = page.locator(".quiz-edit-fields textarea");
  ok("edit fields visible", await editField.isVisible());
  await editBtn.click(); // save

  // prev/next navigation
  const next = page.locator('.quiz-card-footer [aria-label]').nth(1);
  const prev = page.locator('.quiz-card-footer [aria-label]').nth(0);
  const before = await page.locator(".quiz-question").textContent();
  await next.click();
  const after = await page.locator(".quiz-question").textContent();
  ok("next changes question", before !== after, `${(before || "").slice(0, 20)} -> ${(after || "").slice(0, 20)}`);
  await prev.click();
  ok("prev returns", (await page.locator(".quiz-question").textContent()) === before);

  // answers tab
  await page.locator('[data-tab="answers"]').click();
  ok("answer key visible", /The Amazon River|Amazon/i.test(await page.locator('[data-tool-output]').textContent()));

  // flashcards: reveal twice (toggle)
  await page.locator('[data-tab="cards"]').click();
  const card = page.locator(".flashcard");
  const c1 = await card.textContent();
  await card.click();
  const c2 = await card.textContent();
  await card.click();
  const c3 = await card.textContent();
  ok("flashcard reveals", c1 !== c2, "reveal toggles content");
  ok("flashcard hides again", c3 === c1, "toggle back");
  const cardNav = page.locator(".flashcard-nav [aria-label]");
  const cardText = () => page.locator(".flashcard strong").textContent();
  const cardBefore = await cardText();
  await cardNav.nth(1).click();
  const cardAfter = await cardText();
  ok("card nav advances", cardAfter !== cardBefore, `${(cardBefore || "").slice(0, 20)} -> ${(cardAfter || "").slice(0, 20)}`);
  await cardNav.nth(0).click();
  ok("card nav returns", (await cardText()) === cardBefore);

  // download PDF
  const [dl] = await Promise.all([
    page.waitForEvent("download", { timeout: 60000 }),
    page.locator('[data-export="pdf"]').click(),
  ]);
  const path = await dl.path();
  const fs = await import("node:fs");
  const buf = fs.readFileSync(path);
  results.downloads.push({ name: "quiz-pdf", ok: buf.subarray(0, 4).toString() === "%PDF" && buf.length > 500, type: buf.subarray(0, 5).toString(), bytes: buf.length });

  // retry mistakes
  await page.locator('[data-tab="quiz"]').click();
  const retry = page.locator(".quiz-grade-row .quiet-action");
  if (await retry.count()) { await retry.first().click(); ok("retry mistakes", true); }

  // start over returns to idle
  await page.locator(".quiz-result-bottom .quiet-action").nth(1).click();
  await page.waitForTimeout(200);
  ok("start over", !(await page.locator('[data-tool-output]').isVisible().catch(() => false)));

  // sample button fills notes
  await page.locator(".quiz-field-under .quiet-action").first().click();
  ok("sample fills notes", ((await page.locator('[data-tool-input="notes"]').inputValue()) || "").length > 100);
}

async function pagesAndChrome(browser) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await collect(page);
  const routes = ["/", "/pricing/", "/about/", "/contact/", "/privacy/", "/terms/", "/refunds/", "/cookies/", "/refund/"];
  for (const r of routes) {
    const resp = await page.goto(URL + r, { waitUntil: "load" });
    ok(`route ${r}`, resp && resp.status() === 200, `status ${resp && resp.status()}`);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    const vw = await page.evaluate(() => window.innerWidth);
    if (sw > vw + 1) results.overflow.push(`${r} ${sw}>${vw}`);
    // header + footer present and linked
    ok(`header on ${r}`, await page.locator("header a").first().isVisible());
    const foot = await page.locator("footer").textContent();
    ok(`footer links ${r}`, /Privacy|Terms|Contact|About/i.test(foot || ""));
  }

  // header nav + phone menu
  await page.goto(URL + "/", { waitUntil: "load" });
  const navCount = await page.locator("header nav a").count();
  ok("desktop nav links", navCount >= 1, `count ${navCount}`);
  // current page marked
  const navHrefs = await page.locator("header nav a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  const navTarget = navHrefs.find((h) => h && h !== "/");
  await page.goto(URL + (navTarget || "/pricing/"), { waitUntil: "load" });
  ok("aria-current", (await page.locator('header nav a[aria-current="page"]').count()) >= 1, `nav=${(navHrefs || []).join(",")}`);
  await page.close();

  // contact form end-to-end
  const cp = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await collect(cp);
  await cp.goto(URL + "/contact/", { waitUntil: "load" });
  const form = cp.locator("form[data-shipsite-contact]");
  ok("contact form present", await form.count() === 1);
  if (await form.count() === 1) {
    await form.locator('input[type="email"]').fill("verify@example.com");
    await form.locator('textarea[name="message"]').fill("Automated verify-live test message — please ignore.");
    await form.locator('button[type="submit"]').click();
    const st = cp.locator('[data-shipsite-status]');
    await cp.waitForFunction(() => {
      const s = document.querySelector('[data-shipsite-status]');
      return !!s && !/sending|sending…/i.test(s.textContent || "") && (s.textContent || "").trim().length > 0;
    }, undefined, { timeout: 20000 });
    const txt = await st.textContent();
    ok("contact stored", /stored|received|sent|thank/i.test(txt || ""), txt);
  }
  await cp.close();

  // pricing content sanity
  const pp = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await collect(pp);
  await pp.goto(URL + "/pricing/", { waitUntil: "load" });
  const planCards = await pp.locator(".a-q-plan-card").count();
  ok("pricing plans shown", planCards >= 2, `cards ${planCards}`);
  await pp.close();
}

async function phoneRun(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => { delete Navigator.prototype.gpu; });
  const page = await ctx.newPage();
  await collect(page);
  const sw = await page.goto(URL + "/", { waitUntil: "load" }).then(async () => page.evaluate(() => document.documentElement.scrollWidth));
  const vw = 390;
  if (sw > vw + 1) results.overflow.push(`/ phone ${sw}>${vw}`);
  // tool visible in first screen
  const box = await page.locator('[data-tool-input="notes"]').boundingBox();
  ok("tool on first phone screen", box && box.y < 844, JSON.stringify(box));
  // phone menu opens
  const menuBtn = page.locator(".a-q-menu-button");
  if (await menuBtn.count()) { await menuBtn.click(); ok("phone menu opens", await page.locator("#site-menu").isVisible()); await menuBtn.click(); }
  await coreFlow(page, { mobile: true });
  const swAfter = await page.evaluate(() => document.documentElement.scrollWidth);
  if (swAfter > vw + 1) results.overflow.push(`/ after-run phone ${swAfter}>${vw}`);
  await ctx.close();
}

const browserType = BROWSER === "webkit" ? webkit : chromium;
const browser = await browserType.launch();
try {
  await pagesAndChrome(browser);
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await collect(desk);
  await coreFlow(desk);
  await desk.close();
  if (BROWSER === "chromium") await phoneRun(browser);
} finally {
  await browser.close();
}

const pass = results.controls.every((c) => c.ok) && results.downloads.every((d) => d.ok) && results.overflow.length === 0 && results.consoleErrors.length === 0 && results.failedRequests.length === 0;
console.log("VERIFY_LIVE " + JSON.stringify(results));
process.exit(pass ? 0 : 1);
