/** Read only the fields needed for trace structure and token accounting. */
export class TraceError extends Error {}
function check(ok, msg) {
  if (!ok) throw new TraceError(msg);
}
function documents(text) {
  check(
    typeof text === "string" && text.length <= 32 * 1024 * 1024,
    "Expected up to 32 Mi characters of OTLP JSON.",
  );
  const source = text.trim();
  check(source.length, "Empty trace.");
  try {
    const obj = JSON.parse(source);
    return Array.isArray(obj) ? obj : [obj];
  } catch {
    const out = [];
    for (const [i, line] of source.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        throw new TraceError("Invalid JSON or NDJSON at line " + (i + 1) + ".");
      }
    }
    return out;
  }
}

function id(value, size, pos) {
  check(
    typeof value === "string" &&
      value.length === size &&
      /^[\da-f]+$/i.test(value) &&
      !/^0+$/.test(value),
    pos + " invalid OTLP identifier",
  );
  return value.toLowerCase();
}
function count(value, pos) {
  check(
    typeof value === "number" ||
      (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value)),
    pos + " invalid token count",
  );
  const n = Number(value);
  check(Number.isSafeInteger(n) && n >= 0, pos + " unsafe token count");
  return n;
}
const counters = new Map([
  ["gen_ai.usage.input_tokens", "input"],
  ["gen_ai.usage.output_tokens", "output"],
  ["gen_ai.usage.prompt_tokens", "input"],
  ["gen_ai.usage.completion_tokens", "output"],
  ["gen_ai.usage.cache_read.input_tokens", "cacheRead"],
  ["gen_ai.usage.cache_creation.input_tokens", "cacheWrite"],
  ["gen_ai.usage.reasoning.output_tokens", "reasoning"],
]);
function usage(attrs, pos) {
  const counts = {},
    seen = new Set();
  check(Array.isArray(attrs), pos + " malformed attributes");
  for (const attr of attrs) {
    check(typeof attr?.key === "string", pos + " invalid attribute");
    const key = counters.get(attr.key);
    if (!key) continue;
    check(!seen.has(attr.key), pos + " duplicate usage attribute");
    seen.add(attr.key);
    const n = count(attr.value?.intValue, pos);
    check(
      counts[key] === undefined || counts[key] === n,
      pos + " conflicting token aliases",
    );
    if (counts[key] !== undefined) counts[key + "Alias"] = true;
    counts[key] = n;
  }
  return counts;
}
function array(value, label) {
  check(Array.isArray(value), "Expected OTLP " + label);
  return value;
}

export function readTrace(text) {
  const byId = new Map(),
    traces = new Map(),
    rows = [],
    parents = [];
  for (const document of documents(text)) {
    for (const resource of array(document?.resourceSpans, "resourceSpans")) {
      for (const scope of array(resource?.scopeSpans, "scopeSpans")) {
        for (const span of array(scope?.spans, "spans")) {
          const row = rows.length + 1,
            pos = "Span " + row + ":";
          check(row <= 100000, "Maximum 100000 spans.");
          const trace = id(span?.traceId, 32, pos),
            key = trace + ":" + id(span?.spanId, 16, pos);
          check(!byId.has(key), pos + " duplicate trace and span id");
          if (!traces.has(trace)) traces.set(trace, traces.size + 1);
          byId.set(key, row);
          const parent =
            span.parentSpanId === undefined || span.parentSpanId === ""
              ? null
              : trace + ":" + id(span.parentSpanId, 16, pos);
          parents.push(parent);
          rows.push({
            row,
            trace: traces.get(trace),
            ...usage(span.attributes === undefined ? [] : span.attributes, pos),
          });
        }
      }
    }
  }
  check(rows.length > 0, "No spans in supplied exports.");
  for (const [i, parent] of parents.entries()) {
    rows[i].parent = byId.get(parent) ?? null;
    rows[i].orphan = parent !== null && !byId.has(parent);
  }
  // Iterative three-color walk so deeply nested exports cannot overflow the stack.
  const colors = new Uint8Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    if (colors[i]) continue;
    const trail = [];
    let j = i;
    while (j >= 0 && colors[j] === 0) {
      colors[j] = 1;
      trail.push(j);
      j = (rows[j].parent ?? 0) - 1;
    }
    check(j < 0 || colors[j] !== 1, "Parent cycle in trace.");
    for (const k of trail) colors[k] = 2;
  }
  return rows;
}
