import { audit, fixture, scenario, TraceError } from "./audit.mjs";
const $ = (id) => document.getElementById(id);
const number = (n) => (n === undefined ? "—" : n.toLocaleString("en-US"));
const elem = (tag, text, cls = "") => {
  const x = document.createElement(tag);
  x.className = cls;
  x.textContent = text;
  return x;
};
const text = (id, value) => {
  $(id).textContent = value;
};
const labels = {
  "partial-usage":
    "Input or output is missing. Only supplied counters contribute to sums.",
  "missing-parent": "The parent is absent from this trace.",
  "same-counter-alias": "Matching legacy and current names count once.",
  "cache-exceeds-input":
    "Cache reads and writes sum to more than reported input.",
  "reasoning-exceeds-output": "Reasoning exceeds reported output.",
};
let report,
  tree,
  filtered,
  focusRow,
  excluded,
  mode,
  page,
  serial = 0;
function load(data, example) {
  report = audit(data);
  excluded = new Set();
  mode = "every";
  page = 0;
  const kids = report.rows.map(() => []);
  const roots = [];
  for (const row of report.rows) {
    if (row.parent === null) roots.push(row);
    else kids[row.parent - 1].push(row);
  }
  tree = [];
  const pending = roots.reverse();
  while (pending.length) {
    const row = pending.pop();
    tree.push(row);
    const list = kids[row.row - 1];
    for (let k = list.length - 1; k >= 0; k--) pending.push(list[k]);
  }
  focusRow =
    tree.find((x) => x.candidate) ||
    tree.find((x) => x.warnings.length) ||
    tree[0];
  $("trace").replaceChildren(new Option("All traces", "0"));
  if (report.traces.length <= 500) {
    for (const trace of report.traces)
      $("trace").add(new Option("Trace " + trace.trace, trace.trace));
  }
  $("trace").hidden = report.traces.length === 1 || report.traces.length > 500;
  text("source", example ? "Synthetic example" : "Local file · OTLP JSON");
  $("view").hidden = false;
  $("error").hidden = true;
  refresh(true);
}
function refresh(reveal = false) {
  const id = Number($("trace").value);
  filtered = tree.filter(
    (r) =>
      (!id || r.trace === id) &&
      (mode === "every" ||
        (mode === "matches" && r.candidate) ||
        (mode === "issues" && r.warnings.length)),
  );
  const index = filtered.indexOf(focusRow);
  if (index < 0) focusRow = filtered[0];
  if (reveal) page = Math.max(0, Math.floor(index / 12));
  draw();
}
function draw() {
  const t = report.totals;
  const result = scenario(report, excluded);
  for (const [id, n] of [
    ["all", t.withSubsets],
    ["reported", t.reported],
    ["adjusted", result.tokens],
  ]) {
    text(id, number(n));
    $(id).classList.toggle("long", number(n).length > 10);
  }
  text(
    "double",
    number(t.withSubsets - t.reported) + " from cache and reasoning subsets",
  );
  text(
    "split",
    number(t.input) +
      " in + " +
      number(t.output) +
      " out" +
      (t.partial ? " · Partial" : ""),
  );
  text(
    "choice",
    excluded.size + " of " + t.candidates + " possible rollups excluded",
  );
  text(
    "counts",
    number(t.spans) +
      " spans · " +
      number(t.metered) +
      " with usage · " +
      number(t.warnings) +
      " flagged",
  );
  for (const id of ["every", "matches", "issues"])
    $(id).setAttribute("aria-pressed", id === mode);
  const start = page * 12;
  $("rows").replaceChildren();
  for (const row of filtered.slice(start, start + 12)) {
    const btn = elem("button", "", "cols");
    btn.dataset.id = row.row;
    btn.setAttribute("aria-pressed", focusRow === row);
    const tag = elem("span", "");
    if (row.depth) {
      const branch = elem("span", row.depth > 4 ? "⋯" : "└", "branch");
      branch.style.marginLeft = Math.min(3, row.depth - 1) * 0.6 + "em";
      tag.append(branch);
    }
    tag.append("#" + row.row);
    let signal = row.metered ? "Usage" : "No usage",
      color = "muted";
    if (row.warnings.length) {
      signal = "Warning";
      color = "warn";
    }
    if (row.candidate) {
      signal = excluded.has(row.row) ? "Excluded" : "Match";
      color = excluded.has(row.row) ? "muted" : "ok";
    }
    btn.append(
      tag,
      elem("span", number(row.input)),
      elem("span", number(row.output)),
      elem("span", signal, "signal " + color),
    );
    btn.onclick = () => {
      focusRow = row;
      draw();
      if (innerWidth <= 760)
        document
          .querySelector(".inspector")
          .scrollIntoView({ block: "nearest" });
    };
    $("rows").append(btn);
  }
  if (!filtered.length)
    $("rows").append(elem("p", "No spans match this filter."));
  $("paging").hidden = filtered.length <= 12;
  text("range", page + 1 + " / " + Math.ceil(filtered.length / 12));
  $("prev").disabled = !page;
  $("next").disabled = start + 12 >= filtered.length;
  $("clear").disabled = !excluded.size;
  $("simulate").disabled = t.candidates === excluded.size;
  inspect();
}
function go(id) {
  focusRow = report.rows[id - 1];
  mode = "every";
  refresh(true);
}
function inspect() {
  const x = focusRow;
  $("proof").replaceChildren();
  $("values").replaceChildren();
  $("toggle").hidden = !x?.candidate;
  if (!x) {
    text("current", "No selection");
    text("position", "");
    text("why", "Choose another filter to inspect a span.");
    return;
  }
  text("current", "Span #" + x.row);
  text("position", "Trace " + x.trace);
  const comments = x.warnings.map((key) => labels[key]);
  if (x.candidate)
    comments.unshift(
      "Both counts match the nearest metered descendants. This could be a parent reporting their combined usage.",
    );
  if (!comments.length)
    comments.push(
      !x.metered
        ? "No usage recorded on this span. Matching continues through it."
        : x.nearest.length
          ? "No eligible match on both counters. Keep this span in the sum."
          : "No metered descendants. This span stays in the sum.",
    );
  text("why", comments.join(" "));
  if (x.parent !== null) {
    const parent = elem("button", "↑ Parent #" + x.parent);
    parent.onclick = () => go(x.parent);
    $("proof").append(parent);
  }
  if (x.nearest.length) {
    const n = x.nearestTotals;
    $("proof").append(
      elem(
        "p",
        x.nearest.length +
          " nearest · " +
          number(n.input) +
          " in / " +
          number(n.output) +
          " out",
      ),
    );
    for (const id of x.nearest.slice(0, 15)) {
      const b = elem("button", "#" + id);
      b.onclick = () => go(id);
      $("proof").append(b);
    }
    if (x.nearest.length > 15)
      $("proof").append(
        elem("p", "Showing 15 links. See report JSON for all rows."),
      );
  }
  for (const [k, v] of [
    ["Input", x.input],
    ["Cache read", x.cacheRead],
    ["Cache write", x.cacheWrite],
    ["Output", x.output],
    ["Reasoning", x.reasoning],
  ]) {
    if (v === undefined) continue;
    const box = elem("div", "", "kv");
    box.append(elem("span", k), elem("b", number(v)));
    $("values").append(box);
  }
  text(
    "toggle",
    excluded.has(x.row)
      ? "Restore #" + x.row
      : "Exclude #" + x.row + " in scenario",
  );
}
function save(data, name) {
  const link = document.createElement("a");
  const object = URL.createObjectURL(
    new Blob([JSON.stringify(data)], { type: "application/json" }),
  );
  link.href = object;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(object), 5000);
}
$("toggle").onclick = () => {
  if (!focusRow?.candidate) return;
  const id = focusRow.row;
  if (excluded.has(id)) excluded.delete(id);
  else excluded.add(id);
  draw();
};
$("simulate").onclick = () => {
  excluded = new Set(tree.filter((x) => x.candidate).map((x) => x.row));
  draw();
};
$("clear").onclick = () => {
  excluded.clear();
  draw();
};
$("report").onclick = () =>
  save(
    { ...report, scenario: scenario(report, excluded) },
    "trace-token-report.json",
  );
$("fixture").onclick = () => save(fixture(report), "token-fixture.json");
$("next").onclick = () => {
  page++;
  focusRow = filtered[page * 12];
  draw();
};
$("prev").onclick = () => {
  page--;
  focusRow = filtered[page * 12];
  draw();
};
$("trace").onchange = () => {
  page = 0;
  focusRow = null;
  refresh();
};
for (const id of ["every", "matches", "issues"])
  $(id).onclick = () => {
    mode = id;
    page = 0;
    refresh(true);
  };
async function openFile(file) {
  if (!file) return;
  const ticket = ++serial;
  $("view").hidden = true;
  try {
    if (file.size > 32 * 1024 * 1024)
      throw new TraceError("File exceeds 32 MiB.");
    const data = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
    if (ticket === serial) load(data, false);
  } catch (error) {
    if (ticket !== serial) return;
    text("source", "No file loaded");
    text(
      "error",
      error instanceof TraceError
        ? error.message
        : "Unable to open this UTF-8 file.",
    );
    $("error").hidden = false;
  }
}
$("upload").onchange = (e) => {
  openFile(e.target.files[0]);
  e.target.value = "";
};
$("reset").onclick = () => {
  serial++;
  load(JSON.stringify(demo), true);
};
document.addEventListener("dragover", (e) => {
  e.preventDefault();
  $("drop").classList.add("drag");
});
document.addEventListener("dragleave", () => {
  $("drop").classList.remove("drag");
});
document.addEventListener("drop", (e) => {
  e.preventDefault();
  $("drop").classList.remove("drag");
  openFile(e.dataTransfer.files[0]);
});
load(JSON.stringify(demo), true);
