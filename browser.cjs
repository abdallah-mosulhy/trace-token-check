const { chromium, firefox, webkit } = require("playwright");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { pathToFileURL } = require("node:url");
const { resolve } = require("node:path");
async function test(engine) {
  const browser = await engine.launch(
    engine === chromium && process.env.CHROME_CHANNEL
      ? { channel: process.env.CHROME_CHANNEL }
      : {},
  );
  try {
    const p = await browser.newPage({
      acceptDownloads: true,
      viewport: { width: 1270, height: 1050 },
    });
    p.setDefaultTimeout(4500);
    const $ = (sel) => p.locator(sel),
      click = (sel) => $(sel).click(),
      text = (sel) => $(sel).textContent();
    const errors = [],
      requests = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("request", (r) => {
      if (/^https?:/.test(r.url())) requests.push(r.url());
    });
    const open = async (data) =>
      $("#upload").setInputFiles({
        name: "private.json",
        mimeType: "application/json",
        buffer: Buffer.from(data),
      });
    const save = async (id) => {
      const [file] = await Promise.all([p.waitForEvent("download"), click(id)]);
      return JSON.parse(readFileSync(await file.path(), "utf8"));
    };
    await p.goto(pathToFileURL(resolve("index.html")).href);
    assert.deepEqual(errors, []);
    console.log(engine.name(), browser.version());
    assert.equal(await text("#reported"), "8,000");
    assert.equal(await text("#all"), "9,400");
    await click("#toggle");
    assert.equal(await text("#adjusted"), "5,000");
    if (process.env.SAVE_PREVIEW && engine === chromium)
      await p.screenshot({ path: "preview.png", fullPage: true });
    await click("#simulate");
    assert.equal(await text("#adjusted"), "3,000");
    const report = await save("#report");
    assert.deepEqual(report.scenario.excluded, [1, 3]);
    await click("#clear");
    assert.equal(await text("#adjusted"), "8,000");
    console.log("PASS independent exclusions and diagnostic download");
    await click("#matches");
    assert.equal(await $("#rows button").count(), 2);
    await click('[data-id="3"]');
    await p.getByRole("button", { name: "#5", exact: true }).click();
    assert.equal(await text("#current"), "Span #5");
    await click("#issues");
    assert.equal(await text("#current"), "No selection");
    console.log("PASS tree navigation and empty filters");
    await open("sensitive-invalid-data");
    await $("#error").waitFor();
    assert.ok(!(await text("#error")).includes("sensitive"));
    assert.ok(!(await $("#view").isVisible()));
    await click("#reset");
    assert.ok(await $("#view").isVisible());
    console.log("PASS invalid input recovery");
    const list = Array.from({ length: 3 }, (_, i) => {
      const ex = JSON.parse(readFileSync("example.json"));
      for (const span of ex.resourceSpans[0].scopeSpans[0].spans) {
        span.traceId = (i + 8).toString(16).repeat(32);
        span.name = "secret label";
      }
      ex.resourceSpans[0].scopeSpans[0].spans[6].attributes = [
        { key: "gen_ai.usage.input_tokens", value: { intValue: "6" } },
      ];
      return JSON.stringify(ex);
    });
    await open(list.join("\n"));
    await $("#paging").waitFor();
    await click("#next");
    assert.equal(await $("#rows button").count(), 9);
    await $("#trace").selectOption("2");
    assert.equal(await $("#rows button").count(), 7);
    await click("#issues");
    assert.equal(await $("#rows button").count(), 1);
    assert.match(await text("#why"), /missing/);
    console.log("PASS local NDJSON, trace selection, warnings and pagination");
    const data = await save("#fixture");
    const s = JSON.stringify(data);
    assert.ok(!s.includes("secret label") && !s.includes("8".repeat(32)));
    const { audit } = await import("./audit.mjs");
    assert.deepEqual(audit(s), audit(list.join("\n")));
    assert.ok(!(await text("body")).includes("private.json"));
    console.log(
      "PASS reduced export reproduces counts without original labels",
    );
    await click("#reset");
    for (const width of [320, 360, 500, 710, 780, 920, 1250]) {
      await p.setViewportSize({ width, height: 730 });
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "overflow " + width,
      );
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
    console.log("PASS responsive layout and no HTTP");
  } finally {
    await browser.close();
  }
}
(async () => {
  for (const engine of [chromium, firefox, webkit]) await test(engine);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
