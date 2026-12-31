import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { audit, fixture, scenario, TraceError } from "./audit.mjs";

const demo = readFileSync(new URL("example.json", import.meta.url), "utf8");
const span = (n, p, input, output, extra = {}) => ({
  traceId: "B".repeat(32),
  spanId: n.toString(16).padStart(16, "0"),
  ...(p ? { parentSpanId: p.toString(16).padStart(16, "0") } : {}),
  name: "PRIVATE",
  attributes: Object.entries({
    input_tokens: input,
    output_tokens: output,
    ...extra,
  })
    .filter(([, n]) => n !== undefined)
    .map(([key, n]) => ({
      key: "gen_ai.usage." + key,
      value: { intValue: n },
    })),
});
const batch = (spans) =>
  JSON.stringify({ resourceSpans: [{ scopeSpans: [{ spans }] }] });
const check = (...rows) => audit(batch(rows));
test("handles non-metered spans and nested rollups", () => {
  const r = audit(demo);
  assert.equal(r.totals.withSubsets, 9400);
  assert.equal(r.totals.reported, 8000);
  assert.equal(r.totals.ifRollups, 3000);
  assert.deepEqual(r.rows[0].nearest, [6, 3]);
  assert.equal(r.rows[2].meteredParent, 1);
  assert.equal(r.rows[3].depth, 3);
});
test("one selection is counted once", () => {
  const r = audit(demo);
  assert.deepEqual(scenario(r, [3, 3]), {
    input: 4800,
    output: 1200,
    tokens: 6000,
    excluded: [3],
  });
  assert.equal(scenario(r, [1, 3]).tokens, 3000);
  assert.equal(scenario(r, []).tokens, 8000);
  assert.throws(() => scenario(r, [2]), TraceError);
});
test("a matching combined count alone is insufficient", () => {
  const r = check(span(1, 0, 5, 5), span(2, 1, 6, 4));
  assert.equal(r.totals.candidates, 0);
});
test("zeroes are real observations but never a rollup hint", () => {
  const r = check(span(1, 0, 0, 0), span(2, 1, 0, 0));
  assert.equal(r.totals.partial, 0);
  assert.equal(r.totals.candidates, 0);
});
test("orphan has no inferred parent", () => {
  const r = check(span(1, 999, 8, 2), span(2, 1, 8, 2));
  assert.deepEqual(r.rows[0].warnings, ["missing-parent"]);
  assert.equal(r.totals.candidates, 0);
});
test("partial counts block exact matches and preserve observed input", () => {
  const r = check(span(1, 0, 8, 0), span(2, 1, 8));
  assert.equal(r.totals.partial, 1);
  assert.equal(r.totals.input, 16);
  assert.equal(r.totals.candidates, 0);
  assert.deepEqual(r.rows[1].warnings, ["partial-usage"]);
});
test("broken subsets block rollup candidates", () => {
  const r = check(
    span(1, 0, 8, 2),
    span(2, 1, 8, 2, {
      "cache_read.input_tokens": 6,
      "cache_creation.input_tokens": 3,
      "reasoning.output_tokens": 3,
    }),
  );
  assert.deepEqual(r.rows[1].warnings, [
    "cache-exceeds-input",
    "reasoning-exceeds-output",
  ]);
  assert.equal(r.totals.candidates, 0);
});
test("subset only is never silently promoted", () => {
  const r = check(
    span(2, 0, undefined, undefined, { "reasoning.output_tokens": 5 }),
  );
  assert.equal(r.totals.reported, 0);
  assert.equal(r.totals.partial, 1);
});
test("multiple traces can reuse span ids", () => {
  const r = check(span(1, 0, 5, 2), {
    ...span(1, 0, 1, 1),
    traceId: "c".repeat(32),
  });
  assert.deepEqual(
    r.traces.map((x) => x.reported),
    [7, 2],
  );
  assert.equal(r.totals.reported, 9);
});
test("unsafe arithmetic and unsupported streams fail", () => {
  assert.throws(
    () => check(span(1, 0, Number.MAX_SAFE_INTEGER, 1)),
    /safe integer/,
  );
  assert.throws(() => check(span(1)), /No recognized/);
});
test("fixture roundtrip never includes private fields", () => {
  const r = check(
    span(3, 1, 2, 4, { prompt_tokens: 2, completion_tokens: 4 }),
    span(1, 7, 2, 4),
  );
  const data = JSON.stringify(fixture(r));
  assert.deepEqual(audit(data), r);
  assert.ok(!data.includes("PRIVATE"));
  assert.ok(!data.includes("B".repeat(32)));
  assert.equal(r.totals.warnings, 2);
});
test("compare nearest-frontier walk to independent recursive oracle on 240 shuffled forests", () => {
  let seed = 42;
  const random = (n) =>
    ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  for (let j = 0; j < 240; j++) {
    const nodes = Array.from({ length: random(28) + 2 }, (_, i) => ({
      id: i + 1,
      parent: random(i + 1),
      metered: !random(3) || i === 0,
    }));
    function frontier(id) {
      return nodes
        .filter((n) => n.parent === id)
        .flatMap((n) => (n.metered ? [n] : frontier(n.id)));
    }
    let expected = 0;
    for (const x of [...nodes].reverse()) {
      if (!x.metered) continue;
      const found = frontier(x.id);
      const a = found.reduce((acc, y) => acc + y.input, 0),
        b = found.reduce((acc, y) => acc + y.output, 0);
      const roll = found.length && random(2);
      x.input = roll ? a : random(20) + 1;
      x.output = roll ? b : random(20) + 1;
      if (x.input !== a || x.output !== b) expected += x.input + x.output;
    }
    for (let i = nodes.length - 1; i > 0; i--) {
      const k = random(i + 1);
      [nodes[i], nodes[k]] = [nodes[k], nodes[i]];
    }
    const r = audit(
      batch(nodes.map((x) => span(x.id, x.parent, x.input, x.output))),
    );
    assert.equal(r.totals.ifRollups, expected);
    assert.deepEqual(audit(JSON.stringify(fixture(r))), r);
  }
});
const cli = (args, input = demo) =>
  spawnSync(
    process.execPath,
    [fileURLToPath(new URL("cli.mjs", import.meta.url)), ...args],
    { encoding: "utf8", input },
  );
test("CLI fixture, report and strict mode", () => {
  const result = cli(["--strict", "--fixture", "-"]);
  assert.equal(result.status, 1);
  const r = cli(["--json", "-"], result.stdout);
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), audit(demo));
  assert.equal(cli(["--strict", "-"], batch([span(1, 0, 5, 2)])).status, 0);
});
test("CLI error paths protect input", () => {
  const r = cli(["-"], "PRIVATE invalid input");
  assert.equal(r.status, 2);
  assert.ok(!r.stderr.includes("PRIVATE"));
  assert.equal(cli(["--json", "--fixture", "-"]).status, 2);
  assert.equal(cli(["--demo"]).status, 0);
});
