import { test } from "node:test";
import assert from "node:assert/strict";
import { readTrace, TraceError } from "./otlp.mjs";

const wrap = (...spans) =>
  JSON.stringify({ resourceSpans: [{ scopeSpans: [{ spans }] }] });
const hex = (n) => n.toString(16).padStart(16, "0");
const span = (n, p = 0) => ({
  traceId: "f".repeat(32),
  spanId: hex(n),
  parentSpanId: p ? hex(p) : "",
  name: "private",
  attributes: [],
});
const attr = (x, n) => ({ key: "gen_ai.usage." + x, value: { intValue: n } });
const read = (...a) => readTrace(wrap(...a));
test("strip content and map out-of-order parents", () => {
  const a = span(1, 2);
  a.attributes.push(
    { key: "gen_ai.input.messages", value: { stringValue: "private" } },
    attr("input_tokens", "537"),
    attr("output_tokens", 30),
  );
  const rows = read(a, span(2));
  assert.equal(rows[0].parent, 2);
  assert.equal(rows[0].input, 537);
  assert.equal(rows[0].output, 30);
  for (const s of ["private", "gen_ai.input", a.traceId, a.spanId])
    assert.ok(!JSON.stringify(rows).includes(s));
});
test("batch boundaries do not split a trace", () => {
  const a = wrap(span(2, 1)),
    b = wrap(span(1));
  assert.equal(readTrace(a + "\n" + b)[0].parent, 2);
  assert.deepEqual(readTrace(a + "\n" + b), readTrace("[" + a + "," + b + "]"));
});
test("same span id in two traces", () => {
  const rows = read(
    span(1),
    { ...span(1, 2), traceId: "a".repeat(32) },
    span(2),
  );
  assert.equal(rows[1].trace, 2);
  assert.equal(rows[1].orphan, true);
});
test("aliases agree", () => {
  const attrs = [attr("prompt_tokens", 0), attr("input_tokens", "0")];
  assert.equal(read({ ...span(1), attributes: attrs })[0].input, 0);
  attrs[0] = attr("prompt_tokens", 5);
  assert.throws(() => read({ ...span(1), attributes: attrs }), /conflicting/);
});
test("duplicate counters", () => {
  assert.throws(
    () =>
      read({
        ...span(1),
        attributes: [attr("input_tokens", 3), attr("input_tokens", 3)],
      }),
    TraceError,
  );
});
test("integer bounds", () => {
  for (const n of [-1, 1.5, "123.4", true, null, "9007199254740992", "1e3"]) {
    assert.throws(
      () => read({ ...span(1), attributes: [attr("input_tokens", n)] }),
      TraceError,
    );
  }
});
test("cycles and duplicate identities", () => {
  assert.throws(() => read(span(1), span(1)), /duplicate/);
  assert.throws(() => read(span(1, 1)), /cycle/);
  assert.throws(() => read(span(1, 2), span(2, 1)), /cycle/);
});
test("deep chain", () => {
  const data = Array.from({ length: 10000 }, (_, i) =>
    span(i + 1, i === 9999 ? 0 : i + 2),
  );
  assert.equal(read(...data).length, 10000);
});
test("bad input never echoed", () => {
  for (const s of [
    "private",
    "[]",
    "",
    wrap(span(0)),
    wrap({ ...span(1), traceId: "private" }),
  ]) {
    assert.throws(
      () => readTrace(s),
      (e) => e instanceof TraceError && !e.message.includes("private"),
    );
  }
});
