import { readTrace, TraceError } from "./otlp.mjs";
export { TraceError } from "./otlp.mjs";

function add(...numbers) {
  let sum = 0;
  for (const value of numbers) {
    sum += value ?? 0;
    if (!Number.isSafeInteger(sum))
      throw new TraceError("Sum exceeds the safe integer range.");
  }
  return sum;
}

function blank() {
  return {
    spans: 0,
    metered: 0,
    partial: 0,
    warnings: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    withSubsets: 0,
    reported: 0,
    candidates: 0,
    ifRollups: 0,
  };
}

function accumulate(target, row) {
  target.spans++;
  if (row.warnings.length) target.warnings++;
  if (!row.metered) return;
  target.metered++;
  if (!row.complete) target.partial++;
  for (const field of [
    "input",
    "output",
    "cacheRead",
    "cacheWrite",
    "reasoning",
  ])
    target[field] = add(target[field], row[field]);
  target.reported = add(target.input, target.output);
  target.withSubsets = add(
    target.reported,
    target.cacheRead,
    target.cacheWrite,
    target.reasoning,
  );
  if (row.candidate) target.candidates++;
  else target.ifRollups = add(target.ifRollups, row.input, row.output);
}

/** Inspect one OTLP JSON export, array of exports, or newline-delimited stream. */
export function audit(text) {
  const rows = readTrace(text);
  const children = rows.map(() => []);
  const order = [];
  for (const row of rows) {
    row.metered = [
      "input",
      "output",
      "cacheRead",
      "cacheWrite",
      "reasoning",
    ].some((key) => row[key] !== undefined);
    row.complete = row.input !== undefined && row.output !== undefined;
    row.warnings = [];
    row.nearest = [];
    row.candidate = false;
    if (row.orphan) row.warnings.push("missing-parent");
    if (row.inputAlias || row.outputAlias)
      row.warnings.push("same-counter-alias");
    if (row.metered && !row.complete) row.warnings.push("partial-usage");
    if (
      row.input !== undefined &&
      add(row.cacheRead, row.cacheWrite) > row.input
    )
      row.warnings.push("cache-exceeds-input");
    if (row.output !== undefined && (row.reasoning ?? 0) > row.output)
      row.warnings.push("reasoning-exceeds-output");
    if (row.parent === null) order.push(row);
    else children[row.parent - 1].push(row);
  }
  // Attach every metered span to its nearest metered ancestor, through any
  // number of spans that do not carry token counters. One edge per child.
  for (let i = 0; i < order.length; i++) {
    const row = order[i];
    const parent = rows[row.parent - 1];
    row.depth = parent ? parent.depth + 1 : 0;
    row.meteredParent = parent?.metered
      ? parent.row
      : (parent?.meteredParent ?? null);
    if (row.metered && row.meteredParent !== null)
      rows[row.meteredParent - 1].nearest.push(row.row);
    for (const child of children[row.row - 1]) order.push(child);
  }
  const totals = blank(),
    traces = [];
  for (const row of rows) {
    if (row.nearest.length) {
      let input = 0,
        output = 0;
      let usable =
        row.complete && !row.warnings.some((w) => w !== "same-counter-alias");
      for (const childId of row.nearest) {
        const child = rows[childId - 1];
        if (
          !child.complete ||
          child.warnings.some((w) => w !== "same-counter-alias")
        )
          usable = false;
        input = add(input, child.input);
        output = add(output, child.output);
      }
      row.nearestTotals = { input, output };
      row.candidate =
        usable &&
        row.input === input &&
        row.output === output &&
        add(input, output) > 0;
    }
    const trace = (traces[row.trace - 1] ??= { trace: row.trace, ...blank() });
    accumulate(trace, row);
    accumulate(totals, row);
  }
  if (!totals.metered)
    throw new TraceError("No recognized GenAI token attributes.");
  return { version: 1, totals, traces, rows };
}

/** Exclude only caller-selected exact matches. Indices are 1-based export positions. */
export function scenario(report, excluded) {
  const ids = new Set(excluded);
  let input = report.totals.input,
    output = report.totals.output;
  for (const id of ids) {
    const row = report.rows[id - 1];
    if (!Number.isSafeInteger(id) || !row?.candidate)
      throw new TraceError("Only exact parent matches can be selected.");
    input -= row.input;
    output -= row.output;
  }
  return {
    input,
    output,
    tokens: input + output,
    excluded: [...ids].sort((a, b) => a - b),
  };
}

/** Rebuild the usage topology with synthetic identifiers and no arbitrary fields. */
export function fixture(report) {
  const hex = (n, len) => n.toString(16).padStart(len, "0");
  const attrs = [
    ["input", "input_tokens"],
    ["output", "output_tokens"],
    ["cacheRead", "cache_read.input_tokens"],
    ["cacheWrite", "cache_creation.input_tokens"],
    ["reasoning", "reasoning.output_tokens"],
  ];
  const spans = report.rows.map((row) => {
    const attributes = [];
    const push = (suffix, n) =>
      attributes.push({
        key: "gen_ai.usage." + suffix,
        value: { intValue: String(n) },
      });
    for (const [key, suffix] of attrs)
      if (row[key] !== undefined) push(suffix, row[key]);
    if (row.inputAlias) push("prompt_tokens", row.input);
    if (row.outputAlias) push("completion_tokens", row.output);
    const parent = row.orphan ? report.rows.length + row.row : row.parent;
    return {
      traceId: hex(row.trace, 32),
      spanId: hex(row.row, 16),
      ...(parent ? { parentSpanId: hex(parent, 16) } : {}),
      name: "Synthetic span " + row.row,
      attributes,
    };
  });
  return { resourceSpans: [{ scopeSpans: [{ spans }] }] };
}
