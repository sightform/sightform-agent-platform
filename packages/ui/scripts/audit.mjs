#!/usr/bin/env node
/**
 * soft-liquid-glass-ui verification script (optional; needs Node 18+).
 *   npm i -D playwright @axe-core/playwright && npx playwright install chromium
 *   node audit.mjs http://localhost:3000/ [http://localhost:3000/other ...]
 * v2 (replication mode). Checks per URL at 1440, 768 and 390px wide:
 *   FAIL - horizontal overflow
 *   FAIL - reduced-transparency fallback: sets <html data-transparency="reduced"> and asserts no backdrop-filter remains
 *   WARN - axe WCAG 2.2 A+AA findings (the reference itself has low-contrast meta text; report them, don't restyle)
 *   WARN - number of visible backdrop-filter elements (perf signal only)
 * Pass --strict to turn the warnings into failures (for an accessible derivative, not the replica).
 * Visual fidelity is checked separately: scripts/palette_check.py + references/fidelity-rubric.md.
 * Exit code 1 on any failure.
 */
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const strict = process.argv.includes("--strict");
const urls = process.argv.slice(2).filter((a) => a !== "--strict");
if (!urls.length) { console.error("usage: node audit.mjs [--strict] <url> [url...]"); process.exit(2); }

let failed = false;
const fail = (m) => { failed = true; console.log("  FAIL", m); };
const warn = (m) => (strict ? fail(m) : console.log("  WARN", m));
const browser = await chromium.launch();

for (const url of urls) {
  for (const width of [1440, 768, 390]) {
    console.log(`${url} @ ${width}px`);
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "networkidle" });

    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    for (const v of axe.violations) warn(`axe ${v.id} x${v.nodes.length}: ${v.help} -> ${v.nodes[0]?.target.join(" ")}`);

    const m = await page.evaluate(() => {
      const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; };
      const bf = (el) => { const s = getComputedStyle(el); const v = s.backdropFilter || s.webkitBackdropFilter; return v && v !== "none"; };
      const all = [...document.querySelectorAll("*")];
      const glass = all.filter((e) => bf(e) && vis(e));
      const nested = glass.filter((e) => glass.some((g) => g !== e && g.contains(e)));
      return { overflow: document.documentElement.scrollWidth > innerWidth, count: glass.length, nested: nested.length };
    });
    if (m.overflow) fail("horizontal overflow");
    if (m.count > 12) warn(`${m.count} visible backdrop-filter elements (perf: test scrolling on a mid-range device)`);

    await page.evaluate(() => { document.documentElement.dataset.transparency = "reduced"; });
    const left = await page.evaluate(() => [...document.querySelectorAll("*")].filter((e) => { const s = getComputedStyle(e); const v = s.backdropFilter || s.webkitBackdropFilter; return v && v !== "none"; }).length);
    if (left) fail(`${left} element(s) still use backdrop-filter when data-transparency="reduced"`);
    console.log(`  glass elements in view: ${m.count}, axe violations: ${axe.violations.length}`);
    await context.close();
  }
}
await browser.close();
process.exit(failed ? 1 : 0);
