# Trace Token Check · OpenTelemetry token accounting for AI agents

**Did the model use those tokens twice, or did two layers report the same call?** Open an OpenTelemetry GenAI trace, inspect the math, and export a minimal reproduction with synthetic identifiers.

[Try the interactive trace](https://abdallah-mosulhy.github.io/trace-token-check/) · [Download the offline viewer](https://github.com/abdallah-mosulhy/trace-token-check/releases/latest/download/trace-token-check.html) · [CLI and Skill](https://github.com/abdallah-mosulhy/trace-token-check/releases/latest) · [العربية](README.ar.md) · [More examples](https://abdallah-mosulhy.github.io/kitfold-html/examples.html)

[![Wrapper reports 90 → Children report 40 + 50 → Check double count](walkthrough.gif)](https://abdallah-mosulhy.github.io/trace-token-check/)

No collector, account, model call or runtime package required. The entire browser viewer fits in one HTML file. The CLI runs on Node.js 20+.

[![A seven-span example with one of two possible wrapper totals excluded](preview.png)](https://abdallah-mosulhy.github.io/trace-token-check/)

## Try the discrepancy

Open the demo. Select span **#1**, inspect its two nearest descendants with usage, then choose **Exclude #1**. Click **Try all matches** to test the second parent.

| Calculation on the synthetic example | Tokens |
|---|---:|
| Sum input, output, cache and reasoning fields | 9,400 |
| Add only reported input and output across all spans | 8,000 |
| Suppose #1 summarizes #3 and #6 | 5,000 |
| Suppose #3 also summarizes #4 and #5 | 3,000 |

The last two totals are **hypotheses**. Equal counts can occur in separate calls. Inspect your instrumentation or compare individual request records before deciding that a wrapper repeats its children. None of these numbers establish actual charges or savings.

## Check an export

Download [trace-token-check.html](https://github.com/abdallah-mosulhy/trace-token-check/releases/latest/download/trace-token-check.html) and open it locally. Drop an OTLP JSON or newline-delimited JSON file onto the page. The top totals cover the entire export. Trace and warning filters narrow the visible rows. The offline viewer does not send files anywhere.

Or clone this repository and run

```sh
node cli.mjs --demo
node cli.mjs my-traces.ndjson
node cli.mjs --json my-traces.ndjson > report.json
node cli.mjs --fixture my-traces.ndjson > reproduction.json
node cli.mjs --strict reproduction.json
```

The CLI accepts `-` for standard input. Use UTF-8 when redirecting output. Choose new output paths so you don't overwrite your source trace. For an installed command, download the [release tarball](https://github.com/abdallah-mosulhy/trace-token-check/releases/latest/download/trace-token-check-1.0.0.tgz) and run `npm install --offline ./trace-token-check-1.0.0.tgz`. Your local command is `npx --no-install trace-token-check --demo`.

| Exit | Meaning |
|---:|---|
| 0 | Report generated. Review the warnings and possible matches. |
| 1 | With `--strict`, at least one warning or possible parent match was found. |
| 2 | Invalid or unsupported input, no recognized usage counters, or an unsafe sum. |

### Reproduce a bug without copying prompts

`--fixture` rebuilds a minimal OTLP-shaped test case using sequential IDs, generic span labels, parent relationships and the supported counters. It discards timestamps, event data, resource attributes, messages, tool arguments, model names and original IDs. The original order is retained, even across batches. Missing parents receive synthetic unresolved references.

**Review before sharing.** Token counts, ordering, tree shape and numbers of traces remain visible in the fixture and report. No anonymity guarantee. The fixture targets this inspector and similar parsing tests. It omits fields some telemetry backends require for ingestion.

To inspect selected parents programmatically from a checkout

```js
import { readFileSync } from "node:fs"
import { audit, fixture, scenario } from "./audit.mjs"

const report = audit(readFileSync("example.json", "utf8"))
console.log(report.rows.filter(row => row.candidate).map(row => row.row)) // [1, 3]
console.log(scenario(report, [1]).tokens) // 5000
console.log(audit(JSON.stringify(fixture(report))).totals.reported) // 8000
```

The [Agent Skill](https://github.com/abdallah-mosulhy/trace-token-check/releases/latest/download/trace-token-check-skill.zip) bundles the CLI, sample and [instructions](SKILL.md). Inspect and extract the folder under `.agents/skills/` for Codex or `.claude/skills/` for Claude Code. Keep the supplied trace local.

> Use trace-token-check to inspect my synthetic OTLP export. Explain the difference between child usage and the parent sum. Identify the span numbers and state what you still need to verify.

## How it works

[OpenTelemetry GenAI conventions](https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/) recommend including cache reads and cache creation in input, and reasoning in output. Provider-native responses may use different conventions. The inspector accepts normalized OTLP exports. It never infers a provider's pricing rules.

1. Read `resourceSpans[].scopeSpans[].spans[]` from one JSON export, an array of exports or one export per line. Index IDs within each trace and connect parents after reading all batches.
2. Read the following attributes from `attributes[].value.intValue`, as nonnegative safe integers or decimal strings. Missing counters are flagged on partially metered spans. Only observed values contribute to totals.
3. For each metered span, stop at the **first metered descendant on each branch**. Skip intermediates with no counters. Compare the sums of input and output separately. A combined total alone cannot produce a match. Ignore zero-only matches and disqualify incomplete or inconsistent pairs.
4. Keep all parents in the reported total. Only a separate scenario removes matching parents, once per selected row. A match is a reason to investigate. Retries, sampling and legitimate repeated calls can change the interpretation.

| Attribute suffix after `gen_ai.usage.` | Treatment |
|---|---|
| `input_tokens`, `output_tokens` | Primary totals |
| `cache_read.input_tokens`, `cache_creation.input_tokens` | Input subsets. Flag a combined count above input. |
| `reasoning.output_tokens` | Output subset. Flag a count above output. |
| `prompt_tokens`, `completion_tokens` | Legacy aliases. Equal aliases count once. Conflicts are rejected. |

The inspector accepts hex trace IDs of 32 characters and span IDs of 16 characters, ignoring letter case. Rejects duplicate IDs in a trace, repeated usage attributes and cycles. No recursive tree walk. Time and space scale linearly with spans and attributes for parsing and matching. The viewer and CLI accept up to 32 MiB and 100,000 spans. The trace dropdown is available for 2–500 traces. Large regenerated fixtures may exceed the input limit. The CLI expects UTF-8 OTLP JSON, not binary protobuf, raw provider responses or general chat transcripts.

## Verify the results

```sh
node --test audit.test.mjs otlp.test.mjs
node build.mjs
python pack_skill.py
```

Tests cover 240 shuffled synthetic forests against an independent recursive oracle, deep nesting, missing parents, alias conflicts, malformed inputs and round-trips. To verify real serialization with the official OpenTelemetry JS SDK, install these optional test packages in a disposable checkout.

```sh
npm install --no-save @opentelemetry/api@1.10.0 @opentelemetry/sdk-trace@3.2.0 @opentelemetry/otlp-transformer@0.303.0
node interop.cjs
```

For the older SDK, use a separate checkout with `@opentelemetry/api@1.9.0`, `@opentelemetry/sdk-trace-base@2.5.0` and `@opentelemetry/otlp-transformer@0.211.0`, then run `node interop.cjs --legacy`. Both tests serialize three in-memory spans without a network collector. With Playwright and its browsers installed, `node browser.cjs` checks the viewer in Chromium, Firefox and WebKit.

Inspired by public reports of [nested trace totals](https://github.com/loongsuite/dsh-plugin/issues/3), [cache usage](https://github.com/langfuse/codex-observability-plugin/issues/22) and [reasoning token counts](https://github.com/langfuse/langfuse/issues/11244). These reports illustrate possible instrumentation mismatches. Check the versions you use.

## Related tools

- [Route Label Test](https://github.com/abdallah-mosulhy/route-label-test) — Find route labels that split one endpoint across different IDs.
- [Batch Contract Replay](https://github.com/abdallah-mosulhy/batch-contract-replay) — Test a new response schema on saved batches without model calls.
