const byId = (id) => document.getElementById(id);
const records = byId("records");
const results = byId("results");
const more = byId("more");
const fields = {
  file: "File", kind: "Type", status: "Status", received: "Received",
  meeting: "Public meeting", council: "Council", decision: "Notice of decision",
};
const moment = new Intl.DateTimeFormat("en-CA", {
  dateStyle: "medium", timeStyle: "short", timeZone: "America/Toronto",
});
const civilDate = new Intl.DateTimeFormat("en-CA", { dateStyle: "medium", timeZone: "UTC" });
const OPEN = new Set(["Active", "Resubmitted", "Received", "Under review", "Appealed", "Construction", "Draft approved"]);
const PAGE_SIZE = 30;
let snapshot;
let mode = "records";
let shown = PAGE_SIZE;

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

function sourceCards(sources) {
  const list = byId("sources");
  for (const [key, item] of Object.entries(sources)) {
    const option = add(byId("municipality"), "option", item.name);
    option.value = key;
    const card = add(list, "article", "", "source-card");
    add(card, "a", item.name).href = item.url;
    add(card, "p", item.scope);
    const stale = !item.healthy || Date.now() - Date.parse(item.lastOk) > 36 * 3600 * 1000;
    card.dataset.state = stale ? "stale" : "current";
    const freshness = item.lastOk ? moment.format(new Date(item.lastOk)) + " ET" : null;
    const count = `${item.count} records`;
    add(card, "p", stale
      ? (freshness ? `${count} · Last successful check ${freshness}` : "Waiting for source data")
      : count);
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
  add(primary, "h3", item.file);
  add(card, "p", item.status, "status");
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

function render() {
  if (!snapshot) return;
  const municipality = byId("municipality").value;
  const terms = byId("query").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = snapshot[mode].filter((item) => {
    const haystack = [item.file, item.kind, item.status, snapshot.sources[item.source].name].join(" ").toLowerCase();
    return (!municipality || item.source === municipality) && terms.every((term) => haystack.includes(term));
  });
  if (mode === "records") matches.sort(orderRecords);
  records.replaceChildren();
  results.textContent = matches.length
    ? `Showing ${Math.min(shown, matches.length)} of ${matches.length} ${mode === "records" ? "records" : "changes"}`
    : "";
  if (!matches.length) {
    const message = mode === "changes" && !snapshot.changes.length
      ? "The first source snapshot is in place. Changes will appear here and in RSS when a daily check finds them."
      : "No records match these filters.";
    add(records, "p", message, "empty");
  }
  matches.slice(0, shown).forEach(renderRecord);
  more.hidden = matches.length <= shown;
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
byId("query").addEventListener("input", resetPage);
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
  render();
}).catch(() => {
  byId("last-check").textContent = "The latest snapshot could not load.";
  add(records, "p", "Refresh the page or open the RSS feed for observed changes.", "empty");
});
