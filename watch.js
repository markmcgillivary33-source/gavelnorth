const byId = (id) => document.getElementById(id);
const records = byId("records");
const results = byId("results");
const more = byId("more");
const clearBtn = byId("clear-filters");
const exportBtn = byId("export-csv");
const fields = {
  file: "File", kind: "Type", status: "Status", received: "Received",
  meeting: "Public meeting", council: "Council", decision: "Notice of decision",
};
const moment = new Intl.DateTimeFormat("en-CA", {
  dateStyle: "medium", timeStyle: "short", timeZone: "America/Toronto",
});
const civilDate = new Intl.DateTimeFormat("en-CA", { dateStyle: "medium", timeZone: "UTC" });
const OPEN = new Set(["Active", "Resubmitted", "Received", "Under review", "Appealed", "Construction", "Draft approved"]);
const APPROVED = new Set(["Approved", "Site plan approved", "Final approval", "Registered", "Complete"]);
const PAGE_SIZE = 30;
const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });

let snapshot;
let mode = "records";
let shown = PAGE_SIZE;
let currentMatches = [];

function add(parent, tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}

function describeDate(value) {
  return value ? civilDate.format(new Date(value)) : "unspecified";
}

function statusTone(status) {
  if (status === "Appealed") return "alert";
  if (OPEN.has(status)) return "open";
  if (APPROVED.has(status)) return "approved";
  return "muted";
}

function isUpcoming(isoDate) {
  return Boolean(isoDate && isoDate >= todayIso);
}

function populateFilters(data) {
  const types = [...new Set(data.records.map((r) => r.kind).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en-CA"));
  const typeSelect = byId("app-type");
  for (const kind of types) {
    const opt = add(typeSelect, "option", kind);
    opt.value = kind;
  }
  const statuses = [...new Set(data.records.map((r) => r.status).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en-CA"));
  const statusSelect = byId("app-status");
  for (const st of statuses) {
    const opt = add(statusSelect, "option", st);
    opt.value = st;
  }
}

function sourceCards(sources) {
  const list = byId("sources");
  const muniSelect = byId("municipality");
  for (const [key, item] of Object.entries(sources)) {
    const option = add(muniSelect, "option", item.name);
    option.value = key;
    const card = add(list, "article", "", "source-card");
    const top = add(card, "div", "");
    add(top, "a", item.name).href = item.url;
    add(top, "p", item.scope);
    const stale = !item.healthy || Date.now() - Date.parse(item.lastOk) > 36 * 3600 * 1000;
    card.dataset.state = stale ? "stale" : "current";
    const freshness = item.lastOk ? moment.format(new Date(item.lastOk)) + " ET" : null;
    const count = `${item.count} records`;
    add(top, "p", stale
      ? (freshness ? `${count} · Last successful check ${freshness}` : "Waiting for source data")
      : count, "source-count");
    const actions = add(card, "div", "", "source-actions");
    const btn = add(actions, "button", `Filter ${item.name}`, "source-filter");
    btn.type = "button";
    btn.dataset.source = key;
    btn.setAttribute("aria-pressed", "false");
    btn.addEventListener("click", () => {
      muniSelect.value = muniSelect.value === key ? "" : key;
      resetPage();
    });
    const ext = add(actions, "a", "Official source ↗", "source-link");
    ext.href = item.url;
  }
}

function applicationDetails(item) {
  return ["received", "meeting", "council", "decision"]
    .filter((field) => item[field])
    .map((field) => `${fields[field]} ${describeDate(item[field])}`);
}

function changeDetails(item) {
  if (!item.previous) return applicationDetails(item);
  return Object.entries(fields)
    .filter(([field]) => item[field] !== item.previous[field])
    .map(([field, label]) => {
      const describe = ["received", "meeting", "council", "decision"].includes(field)
        ? describeDate : (value) => value || "unspecified";
      return `${label} ${describe(item.previous[field])} → ${describe(item[field])}`;
    });
}

function renderRecord(item) {
  const source = snapshot.sources[item.source];
  const card = add(records, "article", "", "record");
  const primary = add(card, "div", "");
  add(primary, "p", `${source.name} · ${item.kind}`, "meta");
  const heading = add(primary, "h3", item.file);
  if (isUpcoming(item.meeting) || isUpcoming(item.council)) {
    add(heading, "span", "Upcoming date", "upcoming-badge");
  }
  const statusEl = add(card, "p", item.status, "status");
  statusEl.dataset.tone = statusTone(item.status);
  const details = item.seen ? changeDetails(item) : applicationDetails(item);
  if (item.seen) {
    const action = item.action === "listed" ? "Listing first observed" : "Update observed";
    details.unshift(`${action} ${moment.format(new Date(item.seen))} ET`);
  }
  if (details.length) add(card, "p", details.join(" · "), "detail");
  const linkName = source.name === "Quinte West" ? "Municipal map ↗" : "Municipal source ↗";
  add(card, "a", linkName, "source-link").href = source.url;
}

function orderRecords(a, b) {
  return (b.changed || "").localeCompare(a.changed || "")
    || Number(OPEN.has(b.status)) - Number(OPEN.has(a.status))
    || (b.received || "").localeCompare(a.received || "")
    || a.file.localeCompare(b.file, "en-CA", { numeric: true });
}

function syncUrl() {
  const params = new URLSearchParams();
  if (mode === "changes") params.set("view", "changes");
  const municipality = byId("municipality").value;
  const appType = byId("app-type").value;
  const appStatus = byId("app-status").value;
  const query = byId("query").value.trim();
  if (municipality) params.set("municipality", municipality);
  if (appType) params.set("type", appType);
  if (appStatus) params.set("status", appStatus === "__open__" ? "open" : appStatus);
  if (query) params.set("q", query);
  const next = params.toString() ? `?${params.toString()}` : window.location.pathname;
  window.history.replaceState(null, "", next);
}

function applyUrlParams() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("view") === "changes") {
    mode = "changes";
    byId("show-applications").setAttribute("aria-pressed", "false");
    byId("show-changes").setAttribute("aria-pressed", "true");
  }
  const muni = params.get("municipality");
  if (muni && byId("municipality").querySelector(`option[value="${CSS.escape(muni)}"]`)) {
    byId("municipality").value = muni;
  }
  const appType = params.get("type");
  if (appType && byId("app-type").querySelector(`option[value="${CSS.escape(appType)}"]`)) {
    byId("app-type").value = appType;
  }
  const st = params.get("status");
  if (st === "open") {
    byId("app-status").value = "__open__";
  } else if (st && byId("app-status").querySelector(`option[value="${CSS.escape(st)}"]`)) {
    byId("app-status").value = st;
  }
  const q = params.get("q");
  if (q) byId("query").value = q;
}

function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return `"${text.replaceAll('"', '""')}"`;
}

function exportCsv() {
  if (!currentMatches.length) return;
  const cols = ["municipality", "file", "type", "status", "received", "meeting", "council", "decision", "source_url"];
  const lines = [cols.join(",")];
  for (const item of currentMatches) {
    const src = snapshot.sources[item.source];
    lines.push([
      src.name, item.file, item.kind, item.status,
      item.received || "", item.meeting || "", item.council || "", item.decision || "", src.url,
    ].map(csvCell).join(","));
  }
  const blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `gavelnorth-${mode}-${todayIso}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function render() {
  if (!snapshot) return;
  const municipality = byId("municipality").value;
  const appType = byId("app-type").value;
  const appStatus = byId("app-status").value;
  const terms = byId("query").value.trim().toLowerCase().split(/\s+/).filter(Boolean);

  document.querySelectorAll(".source-filter").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.source === municipality));
  });

  const matches = snapshot[mode].filter((item) => {
    if (municipality && item.source !== municipality) return false;
    if (appType && item.kind !== appType) return false;
    if (appStatus === "__open__" && !OPEN.has(item.status)) return false;
    if (appStatus && appStatus !== "__open__" && item.status !== appStatus) return false;
    const haystack = [item.file, item.kind, item.status, snapshot.sources[item.source].name].join(" ").toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
  if (mode === "records") matches.sort(orderRecords);
  currentMatches = matches;

  records.replaceChildren();
  results.textContent = matches.length
    ? `Showing ${Math.min(shown, matches.length)} of ${matches.length} ${mode === "records" ? "records" : "changes"}`
    : "";
  const hasFilter = Boolean(municipality || appType || appStatus || terms.length);
  clearBtn.hidden = !hasFilter;
  exportBtn.hidden = matches.length === 0;

  if (!matches.length) {
    const message = mode === "changes" && !snapshot.changes.length
      ? "The first source snapshot is in place. Changes will appear here and in RSS when a daily check finds them."
      : "No records match these filters.";
    add(records, "p", message, "empty");
  }
  matches.slice(0, shown).forEach(renderRecord);
  more.hidden = matches.length <= shown;
  syncUrl();
}

function resetPage() {
  shown = PAGE_SIZE;
  render();
}

for (const [key, view] of [["show-applications", "records"], ["show-changes", "changes"]]) {
  byId(key).addEventListener("click", () => {
    mode = view;
    byId("show-applications").setAttribute("aria-pressed", String(mode === "records"));
    byId("show-changes").setAttribute("aria-pressed", String(mode === "changes"));
    resetPage();
  });
}
byId("municipality").addEventListener("change", resetPage);
byId("app-type").addEventListener("change", resetPage);
byId("app-status").addEventListener("change", resetPage);
byId("query").addEventListener("input", resetPage);
clearBtn.addEventListener("click", () => {
  byId("municipality").value = "";
  byId("app-type").value = "";
  byId("app-status").value = "";
  byId("query").value = "";
  resetPage();
});
exportBtn.addEventListener("click", exportCsv);
more.addEventListener("click", () => {
  shown += PAGE_SIZE;
  render();
});

fetch("watch.json", { cache: "no-cache" }).then((response) => {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}).then((data) => {
  snapshot = data;
  byId("last-check").textContent = `Last refresh ${moment.format(new Date(data.generated))} ET`;
  sourceCards(data.sources);
  populateFilters(data);
  applyUrlParams();
  render();
}).catch(() => {
  byId("last-check").textContent = "The latest snapshot could not load.";
  add(records, "p", "Refresh the page or open the RSS feed for observed changes.", "empty");
});
