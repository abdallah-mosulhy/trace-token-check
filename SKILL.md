---
name: trace-token-check
description: Investigate suspected token double counting in local OpenTelemetry GenAI JSON exports, especially nested agent calls, cached input and reasoning tokens. Use to isolate the spans behind a discrepancy and produce a reduced reproduction.
license: MIT
---

# Trace Token Check

Use an authorized local OTLP JSON export supplied for the task. Do not search application histories or upload a trace. If the only artifact is a dashboard screenshot, explain which counters and parent relationships are needed before drawing a conclusion.

Run `node <skill-directory>/cli.mjs --json <file>` with Node 20 or newer. The release Skill ZIP contains the CLI next to this file. Avoid printing or reading the raw export into the conversation. The JSON report omits the original IDs and content.

## Diagnose

1. Check `warnings` on each row. Distinguish unavailable counters from explicit zeros. For incomplete exports, report observed totals and explain the gaps.
2. Compare `withSubsets` to `reported`. OpenTelemetry normally includes cache reads and writes in input, and reasoning in output. If subsets exceed the totals, verify the instrumentation and SDK conventions before suggesting a correction.
3. Inspect each `candidate` row and its `nearest` children. Compare input and output separately. An exact match is evidence for a possible wrapper total. It does not establish duplication. Review the emitter's code or independently recorded model requests within the authorized scope. Do not discard legitimate child calls merely because their counts are equal.
4. Report `ifRollups` as a hypothetical scenario alongside the unmodified reported total. Cite numeric span positions, the sums and unresolved assumptions. Distinguish instrumentation counts from provider billing.

If the user wants a bug reproduction, use `--fixture` to write a new local file. Audit the fixture again and compare its report to the original. The shape and counts remain visible. Review them with the user before any external disclosure. Do not change the source logs.
