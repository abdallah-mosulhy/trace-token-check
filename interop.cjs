// Optional independent fixture. Run with the SDK dependencies documented in README.md.
const assert = require("node:assert/strict");
const { trace, ROOT_CONTEXT } = require("@opentelemetry/api");
const { JsonTraceSerializer } = require("@opentelemetry/otlp-transformer");
const legacy = process.argv.includes("--legacy");
const sdk = legacy
  ? require("@opentelemetry/sdk-trace-base")
  : require("@opentelemetry/sdk-trace");
const Provider = legacy ? sdk.BasicTracerProvider : sdk.TracerProvider;

async function main() {
  const { audit } = await import("./audit.mjs");
  const exporter = new sdk.InMemorySpanExporter();
  const proc = new sdk.SimpleSpanProcessor(legacy ? exporter : { exporter });
  const provider = new Provider({ spanProcessors: [proc] });
  const tracer = provider.getTracer("test-only");
  try {
    const wrapper = tracer.startSpan(
      "private session",
      {
        attributes: {
          "gen_ai.usage.input_tokens": 250,
          "gen_ai.usage.output_tokens": 42,
        },
      },
      ROOT_CONTEXT,
    );
    for (const [n, k] of [
      [100, 20],
      [150, 22],
    ]) {
      const child = tracer.startSpan(
        "private model",
        {
          attributes: {
            "gen_ai.usage.input_tokens": n,
            "gen_ai.usage.output_tokens": k,
            "gen_ai.usage.cache_read.input_tokens": 80,
            "gen_ai.usage.reasoning.output_tokens": 5,
            "gen_ai.input.messages": "REMOVE_ME",
          },
        },
        trace.setSpan(ROOT_CONTEXT, wrapper),
      );
      child.end();
    }
    wrapper.end();
    await provider.forceFlush();
    const spans = exporter.getFinishedSpans();
    assert.equal(spans.length, 3);
    const json = new TextDecoder().decode(
      JsonTraceSerializer.serializeRequest(spans),
    );
    const result = audit(json);
    assert.equal(result.totals.reported, 584);
    assert.equal(result.totals.withSubsets, 754);
    assert.equal(result.totals.ifRollups, 292);
    assert.deepEqual(result.rows.find((x) => x.candidate).nearest, [1, 2]);
    for (const value of [
      "private model",
      "REMOVE_ME",
      wrapper.spanContext().traceId,
    ])
      assert.ok(!JSON.stringify(result).includes(value));
    console.log(
      "PASS",
      legacy ? "2.x" : "3.x",
      "official OTLP serializer, 3 live synthetic spans, selected counters only",
    );
  } finally {
    await provider.shutdown();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
