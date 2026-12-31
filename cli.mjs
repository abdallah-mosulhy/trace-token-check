#!/usr/bin/env node
import { audit, TraceError, fixture } from "./audit.mjs";
import { createReadStream } from "node:fs";

const help = [
  "trace-token-check [--json | --fixture] [--strict] <file.json | - | --demo>",
  "Read OTLP JSON or NDJSON. Use - for standard input.",
  "Exit 0 for a report, 1 for strict findings, 2 for invalid input.",
  "Use --fixture for a minimal OTLP reproduction retaining counts and tree structure.",
  "Use --json for a report without raw IDs, names, arguments or prompts.",
].join("\n");

async function read(stream) {
  const chunks = [];
  let size = 0;
  for await (const bytes of stream) {
    size += bytes.length;
    if (size > 32 * 1024 * 1024) throw new TraceError("Input exceeds 32 MiB.");
    chunks.push(bytes);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.concat(chunks),
  );
}

function summarize(report) {
  const t = report.totals;
  const lines = [
    report.traces.length +
      (report.traces.length === 1 ? " trace / " : " traces / ") +
      t.spans +
      " spans / " +
      t.metered +
      " with usage",
    "Adding all counters (overlap possible): " + t.withSubsets,
    "Reported input + output: " +
      t.input +
      " + " +
      t.output +
      " = " +
      t.reported,
    "If all " + t.candidates + " matching parents are rollups: " + t.ifRollups,
    "Cache reads, cache writes and reasoning are normally subsets. Inspect your instrumentation.",
  ];
  for (const row of report.rows) {
    if (row.warnings.length)
      lines.push("#" + row.row + " " + row.warnings.join(", "));
    if (row.candidate)
      lines.push(
        "#" +
          row.row +
          " matches " +
          row.nearest.map((id) => "#" + id).join(" + ") +
          " on both input and output.",
      );
  }
  if (t.partial)
    lines.push("Incomplete usage. The sums only include observed counters.");
  lines.push(
    "Scenarios are diagnostic hypotheses. No bill or savings estimate.",
  );
  return lines.join("\n");
}
async function main(args) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(help);
    return 0;
  }
  if (args.includes("--json") && args.includes("--fixture"))
    throw new TraceError(help);
  const paths = args.filter(
    (x) => x !== "--json" && x !== "--strict" && x !== "--fixture",
  );
  if (
    paths.length !== 1 ||
    (paths[0].startsWith("-") && !["-", "--demo"].includes(paths[0]))
  )
    throw new TraceError(help);
  const [file] = paths;
  const stream =
    file === "-"
      ? process.stdin
      : createReadStream(
          file === "--demo" ? new URL("example.json", import.meta.url) : file,
        );
  const report = audit(await read(stream));
  console.log(
    args.includes("--fixture")
      ? JSON.stringify(fixture(report), null, 2)
      : args.includes("--json")
        ? JSON.stringify(report, null, 2)
        : summarize(report),
  );
  return args.includes("--strict") &&
    (report.totals.warnings || report.totals.candidates)
    ? 1
    : 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  console.error(
    err instanceof TraceError ? err.message : "Cannot read input as UTF-8.",
  );
  process.exitCode = 2;
}
