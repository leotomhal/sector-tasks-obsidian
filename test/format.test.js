"use strict";

// The plugin bundle does `require("obsidian")` at load time and extends a few
// Obsidian base classes. Obsidian isn't installed in CI, so stub the module
// with a Proxy that hands back a throwaway class/function for any symbol the
// bundle touches while loading. Only the pure helpers under __testables are
// exercised here — none of them call into Obsidian.
const Module = require("node:module");
const test = require("node:test");
const assert = require("node:assert/strict");

const obsidianStub = new Proxy(
  {},
  {
    get(cache, prop) {
      if (prop === "normalizePath") return (p) => p;
      if (prop === "setIcon") return () => {};
      if (!(prop in cache)) cache[prop] = class {};
      return cache[prop];
    }
  }
);

obsidianStub.Notice = class { hide() {} };
global.createFragment ??= () => ({});
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "obsidian") return obsidianStub;
  return originalLoad.call(this, request, parent, isMain);
};
let testables;
try {
  ({ __testables: testables } = require("../main.js"));
} finally {
  Module._load = originalLoad;
}

const {
  parseTaskLine,
  serializeTaskLine,
  ensureTaskMarker,
  ensureSectorInLine,
  parseTasksRecurrence,
  nextOccurrence,
  serializeTasksRecurrence,
  normalizeLabelName,
  extractTags,
  completionUndoPatch,
  reconcileWaitingSince,
  reconcileSectorSince,
  stuckWeeks,
  parseIcs,
  eventsOnDay,
  stripListMarker,
  noteNameFromTitle,
  linkedNoteName,
  linkedNoteNames,
  titleAsLink,
  taskDueForEvent,
  layoutLanes,
  planAbsence,
  firstDayInYear,
  repairDotlessI,
  hasTaskMarker,
  isPostponement,
  prunePostponeCounts,
  intentionIsCurrent,
  longTermSector,
  extractDateWords,
  dateForWords,
  fillNoteTemplate,
  brainDumpLines,
  formFromRule,
  ruleFromForm,
  ordinal,
  TaskStore,
  entriesForYear,
  upcomingEntries,
  isMissedMilestone,
  buildReviewSummary,
  snapshotForReview,
  snapshotDeletion,
  reinsertDeletedTask,
  restoreDeletedTasks,
  parseChangelog,
  compareVersions,
  releaseNotesSince
} = testables;

test("__testables are exported", () => {
  assert.equal(typeof parseTaskLine, "function");
  assert.equal(typeof serializeTaskLine, "function");
});

test("parses a basic task line", () => {
  const { task } = parseTaskLine("- [ ] Buy milk #task #01this-week 📅 2026-07-15", "id1", 0);
  assert.equal(task.title, "Buy milk");
  assert.equal(task.project, "01this-week");
  assert.equal(task.due, "2026-07-15");
  assert.equal(task.completed, false);
  assert.equal(task.priority, "none");
  assert.equal(task.id, "id1");
});

test("non-task lines return null", () => {
  assert.equal(parseTaskLine("## A heading", "id", 0), null);
  assert.equal(parseTaskLine("Just some prose", "id", 0), null);
});

test("serialized line contains the marker, sector, due date and id", () => {
  const { task } = parseTaskLine("- [ ] Buy milk #task #01this-week 📅 2026-07-15", "id1", 0);
  const line = serializeTaskLine(task);
  assert.match(line, /#task/);
  assert.match(line, /#01this-week/);
  assert.match(line, /📅 2026-07-15/);
  assert.match(line, /🆔 id1/);
  assert.match(line, /^- \[ \] /);
});

test("priority emoji maps to P1 and round-trips", () => {
  const { task } = parseTaskLine("- [ ] Urgent #task ⏫ 📅 2026-07-15", "id1", 0);
  assert.equal(task.priority, "P1");
  assert.match(serializeTaskLine(task), /⏫/);
});

test("completed task keeps its done date", () => {
  const { task } = parseTaskLine("- [x] Done thing #task ✅ 2026-07-01 🆔 abc", "fallback", 0);
  assert.equal(task.completed, true);
  assert.equal(task.completedDate, "2026-07-01");
  assert.equal(task.id, "abc");
  assert.match(serializeTaskLine(task), /\[x\].*✅ 2026-07-01/);
});

test("existing id is preserved over the fallback", () => {
  const { task } = parseTaskLine("- [ ] Keep id #task 🆔 keepme", "fallback", 0);
  assert.equal(task.id, "keepme");
});

test("foreign tags are preserved as labels, sector/marker are not", () => {
  const { task } = parseTaskLine("- [ ] Tagged #task #01this-week #work #home", "id1", 0);
  assert.deepEqual(task.labels.sort(), ["home", "work"]);
  const line = serializeTaskLine(task);
  assert.match(line, /#work/);
  assert.match(line, /#home/);
});

test("free-text recurrence is preserved verbatim", () => {
  const { task } = parseTaskLine("- [ ] Yearly #task 🔁 every 15 july 📅 2026-07-15", "id1", 0);
  assert.ok(task.repeat);
  assert.match(serializeTaskLine(task), /🔁 every 15 july/);
});

test("parse → serialize → parse is stable (idempotent)", () => {
  const lines = [
    "- [ ] Buy milk #task #01this-week 📅 2026-07-15",
    "- [x] Done #task #02next-week ✅ 2026-07-01 🆔 xyz",
    "- [ ] Repeating #task 🔁 every week 📅 2026-07-20 ⏫ #home",
    "- [ ] Bare task #task"
  ];
  for (const line of lines) {
    const first = parseTaskLine(line, "genid", 3).task;
    const second = parseTaskLine(serializeTaskLine(first), "genid", 3).task;
    assert.deepEqual(second, first, `not stable for: ${line}`);
  }
});

test("ensureTaskMarker adds #task only when missing", () => {
  assert.match(ensureTaskMarker("- [ ] No marker"), /#task/);
  const already = "- [ ] Has marker #task";
  assert.equal(ensureTaskMarker(already), already);
});

test("ensureSectorInLine adds the sector tag after the marker, once", () => {
  const withSector = ensureSectorInLine("- [ ] Task #task", "01this-week");
  assert.match(withSector, /#task #01this-week/);
  // idempotent
  assert.equal(ensureSectorInLine(withSector, "01this-week"), withSector);
  // no-op without a sector
  assert.equal(ensureSectorInLine("- [ ] Task #task", ""), "- [ ] Task #task");
});

test("recurrence parse/serialize for common patterns", () => {
  const cases = [
    ["every day", "daily"],
    ["every 2 weeks on monday", "weekly"],
    ["every month on the 5", "monthly"],
    ["every weekday", "weekdays"]
  ];
  for (const [raw, frequency] of cases) {
    const rule = parseTasksRecurrence(raw);
    assert.equal(rule.frequency, frequency, `frequency for "${raw}"`);
    // raw is preserved on serialize
    assert.equal(serializeTasksRecurrence(rule), raw);
  }
});

test("normalizeLabelName lowercases and slugifies", () => {
  assert.equal(normalizeLabelName("#My Label"), "my-label");
  assert.equal(normalizeLabelName("  spaced  out  "), "spaced-out");
});

test("extractTags finds hashtags", () => {
  assert.deepEqual(extractTags("a #task #01this-week b #work"), ["task", "01this-week", "work"]);
});

// The undo patch has to cover exactly the fields toggleComplete writes, or an
// undone completion leaves part of the change behind.
test("completionUndoPatch captures every field a completion changes", () => {
  const { task } = parseTaskLine("- [ ] Water plants #task 📅 2026-07-15 🔁 every week", "id1", 0);
  const patch = completionUndoPatch(task);
  assert.deepEqual(Object.keys(patch).sort(), [
    "completed",
    "completedDate",
    "completedOccurrences",
    "due",
    "repeat",
    "scheduled",
    "start",
    "status"
  ]);
  assert.equal(patch.completed, false);
  assert.equal(patch.completedDate, undefined);
  assert.equal(patch.due, "2026-07-15");
  assert.equal(patch.repeat.frequency, "weekly");
});

test("completionUndoPatch copies repeat and occurrences instead of sharing them", () => {
  const { task } = parseTaskLine("- [ ] Water plants #task 🔁 every week", "id1", 0);
  task.completedOccurrences = ["2026-07-01"];
  const patch = completionUndoPatch(task);
  patch.completedOccurrences.push("2026-07-08");
  patch.repeat.frequency = "daily";
  assert.deepEqual(task.completedOccurrences, ["2026-07-01"]);
  assert.equal(task.repeat.frequency, "weekly");
});

// Undo for a deleted task has to put the line back where it was, or the task
// silently moves under a different heading in the user's file.
function deletionFixture() {
  const lines = [
    "# Tasks",
    "## Work",
    "- [ ] A #task",
    "- [ ] B #task",
    "## Home",
    "- [ ] C #task"
  ];
  const tasks = [];
  const blocks = lines.map((line, i) => {
    const parsed = parseTaskLine(line, "id" + i, tasks.length);
    if (!parsed) return { type: "raw", line };
    tasks.push(parsed.task);
    return { type: "task", taskId: parsed.task.id };
  });
  return { blocks, tasks };
}
function deleteFrom(state, id) {
  return {
    blocks: state.blocks.filter((b) => b.taskId !== id),
    tasks: state.tasks.filter((t) => t.id !== id)
  };
}
const ids = (blocks) => blocks.map((b) => b.taskId || b.line);

test("undoing a delete restores the exact position when the file is unchanged", () => {
  const before = deletionFixture();
  const snap = snapshotDeletion(before.blocks, before.tasks, "id3"); // B
  const restored = reinsertDeletedTask(deleteFrom(before, "id3").blocks, deleteFrom(before, "id3").tasks, snap);
  assert.deepEqual(ids(restored.blocks), ids(before.blocks));
  assert.deepEqual(restored.tasks.map((t) => t.id), before.tasks.map((t) => t.id));
  assert.deepEqual(restored.tasks.map((t) => t.order), [0, 1, 2]);
});

test("undoing a delete keeps the task under its heading after lines were added above", () => {
  const before = deletionFixture();
  const snap = snapshotDeletion(before.blocks, before.tasks, "id5"); // C, under "## Home"
  const after = deleteFrom(before, "id5");
  after.blocks.unshift({ type: "raw", line: "" }, { type: "raw", line: "Notes" });
  const restored = reinsertDeletedTask(after.blocks, after.tasks, snap);
  const order = ids(restored.blocks);
  assert.equal(order[order.indexOf("## Home") + 1], "id5");
});

test("undoing a delete of the first line puts it back at the top", () => {
  const before = deletionFixture();
  before.blocks.shift(); // make the task list start with "## Work"
  before.blocks.unshift({ type: "task", taskId: before.tasks[0].id });
  before.blocks.splice(before.blocks.findIndex((b, i) => i > 0 && b.taskId === before.tasks[0].id), 1);
  const firstId = before.blocks[0].taskId;
  const snap = snapshotDeletion(before.blocks, before.tasks, firstId);
  assert.equal(snap.prevBlock, null);
  const after = deleteFrom(before, firstId);
  const restored = reinsertDeletedTask(after.blocks, after.tasks, snap);
  assert.equal(restored.blocks[0].taskId, firstId);
});

test("undoing a bulk delete restores every task in its old place", () => {
  const before = deletionFixture();
  const all = before.tasks.map((t) => t.id);
  const snaps = all.map((id) => snapshotDeletion(before.blocks, before.tasks, id));
  let after = before;
  for (const id of all) after = deleteFrom(after, id);
  const restored = restoreDeletedTasks(after.blocks, after.tasks, snaps.reverse());
  assert.deepEqual(ids(restored.blocks), ids(before.blocks));
  assert.deepEqual(restored.tasks.map((t) => t.id), before.tasks.map((t) => t.id));
});

// Release notes after an update come from the bundled CHANGELOG.md.
const fs = require("node:fs");
const path = require("node:path");

test("compareVersions orders numerically, not as text", () => {
  assert.ok(compareVersions("1.3.10", "1.3.9") > 0);
  assert.ok(compareVersions("1.4.0", "1.3.13") > 0);
  assert.equal(compareVersions("1.3.13", "1.3.13"), 0);
});

test("parseChangelog finds every version in the real CHANGELOG.md", () => {
  const md = fs.readFileSync(path.join(__dirname, "..", "CHANGELOG.md"), "utf8");
  const entries = parseChangelog(md);
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));
  assert.equal(entries[0].version, manifest.version, "the newest changelog entry matches manifest.json");
  assert.ok(entries.every((e) => e.body.length > 0), "no empty entries");
  assert.ok(!/^## \d/m.test(entries[0].body), "an entry's body stops at the next version heading");
});

test("releaseNotesSince shows every skipped version, newest first", () => {
  const entries = parseChangelog("## 1.3.13\n- c\n## 1.3.12\n- b\n## 1.3.11\n- a\n## 1.3.10\n- old");
  assert.deepEqual(releaseNotesSince(entries, "1.3.10", "1.3.13").map((e) => e.version), ["1.3.13", "1.3.12", "1.3.11"]);
  assert.deepEqual(releaseNotesSince(entries, "1.3.12", "1.3.13").map((e) => e.version), ["1.3.13"]);
  assert.deepEqual(releaseNotesSince(entries, "", "1.3.13").map((e) => e.version), ["1.3.13"], "unknown previous version: only the current one");
  assert.deepEqual(releaseNotesSince(entries, "1.3.13", "1.3.13"), [], "nothing new");
});

test("scheduled, start and cancelled dates survive a save", () => {
  const line = "- [ ] Plan trip #task #01this-week ➕ 2026-07-01 🛫 2026-07-10 ⏳ 2026-07-12 📅 2026-07-15 🆔 abc";
  const { task } = parseTaskLine(line, "x", 0);
  assert.equal(task.scheduled, "2026-07-12");
  assert.equal(task.start, "2026-07-10");
  assert.equal(task.title, "Plan trip");
  assert.equal(serializeTaskLine(task), line);
  const cancelled = parseTaskLine("- [-] Dropped #task ❌ 2026-07-03 🆔 c1", "x", 0).task;
  assert.equal(serializeTaskLine(cancelled), "- [-] Dropped #task ❌ 2026-07-03 🆔 c1");
});

test("in-progress and cancelled status are written back, completing wins", () => {
  const { task } = parseTaskLine("- [/] Writing #task 🆔 w1", "x", 0);
  assert.equal(task.completed, false);
  assert.match(serializeTaskLine(task), /^- \[\/\] /);
  assert.match(serializeTaskLine({ ...task, completed: true, completedDate: "2026-07-04" }), /^- \[x\] /);
  assert.equal(completionUndoPatch(task).status, "/", "undo restores the in-progress status");
});

test("waiting since: new waiting tasks start today, leavers are dropped", () => {
  const t = (line) => parseTaskLine(line, "x", 0).task;
  const tasks = [
    t("- [ ] Reply from Anna #task #waiting ➕ 2026-10-01 🆔 a"),
    t("- [ ] Quote #task #waiting 🆔 b"),
    t("- [ ] Not waiting #task #01this-week 🆔 c"),
    t("- [x] Done waiting #task #waiting ✅ 2026-11-01 🆔 d")
  ];
  const first = reconcileWaitingSince({}, tasks, "waiting", "2026-11-04", true);
  assert.deepEqual(first, { a: "2026-10-01", b: "2026-11-04" }, "first run seeds from ➕ created, else today");
  assert.equal(reconcileWaitingSince(first, tasks, "waiting", "2026-11-05", false), null, "nothing changes on later days");
  const moved = reconcileWaitingSince(first, tasks.slice(1), "waiting", "2026-11-05", false);
  assert.deepEqual(moved, { b: "2026-11-04" }, "a task that left the sector loses its date");
  const later = reconcileWaitingSince({}, tasks, "waiting", "2026-11-04", false);
  assert.equal(later.a, "2026-11-04", "after the first run, a task entering waiting starts today, not at its created date");
  assert.equal(reconcileWaitingSince(first, [], "waiting", "2026-11-05", false), null, "an empty file never wipes the record");
});

test("review summary lists done, moved, deleted, new and waiting tasks", () => {
  const t = (line) => parseTaskLine(line, "x", 0).task;
  const sectors = [
    { tag: "01this-week", label: "This week" },
    { tag: "02next-week", label: "Next week" },
    { tag: "waiting", label: "Waiting", isWaiting: true }
  ];
  const before = [
    t("- [ ] Slides #task #01this-week 🆔 s"),
    t("- [ ] Old idea #task #02next-week 🆔 o"),
    t("- [ ] Reply from Anna #task #waiting 🆔 a")
  ];
  const snapshot = snapshotForReview(before);
  const after = [
    t("- [ ] Slides #task #02next-week 🆔 s"),
    t("- [ ] Reply from Anna #task #waiting 🆔 a"),
    t("- [x] Budget #task #01this-week ✅ 2026-11-03 🆔 b"),
    t("- [ ] Call Ben #task ➕ 2026-11-02 📅 2026-11-01 🆔 c")
  ];
  const md = buildReviewSummary({
    type: "weekly", periodKey: "2026-W45", today: "2026-11-04", tasks: after, sectors, snapshot,
    waitingSince: { a: "2026-10-23" }
  });
  assert.match(md, /^---\ntype: weekly-review\ndate: 2026-11-04\nperiod: 2026-W45\n---\n# Weekly review 2026-W45/);
  assert.match(md, /## Done recently \(1\)\n- Budget · This week/);
  assert.match(md, /## Moved during the review \(1\)\n- Slides: This week → Next week/);
  assert.match(md, /## Deleted during the review \(1\)\n- Old idea/);
  assert.match(md, /## New recently \(1\)\n- Call Ben · Inbox/);
  assert.match(md, /## Waiting \(1\)\n- Reply from Anna · waiting 12 days/);
  assert.match(md, /\| Inbox \| 1 \| 1 \|/);
  assert.ok(!/- \[[ x]\]/.test(md), "no checkbox lines that Tasks queries would pick up");
});

test("planning entries: parsed apart from tasks, written back unchanged", () => {
  const line = "- [ ] Senat und Hauptausschuss #task #planning 🛫 2026-09-16 📅 2026-09-17 🆔 p1";
  const { task } = parseTaskLine(line, "x", 0);
  assert.equal(task.planning, true);
  assert.equal(task.milestone, undefined);
  assert.equal(task.project, undefined);
  assert.deepEqual(task.labels, []);
  assert.equal(serializeTaskLine(task), line);
  const ms = parseTaskLine("- [x] Jahresbericht freigegeben #task #planning #milestone 📅 2026-02-20 ✅ 2026-02-19 🆔 m1", "x", 0).task;
  assert.equal(ms.milestone, true);
  assert.equal(serializeTaskLine(ms), "- [x] Jahresbericht freigegeben #task #planning #milestone 📅 2026-02-20 ✅ 2026-02-19 🆔 m1");
  const plain = parseTaskLine("- [ ] Ship v2 #task #milestone 🆔 t1", "x", 0).task;
  assert.equal(plain.planning, undefined);
  assert.deepEqual(plain.labels, ["milestone"], "#milestone on an ordinary task stays a label");
});

test("planning entries go under ## Planning in date order; tasks stay above it", () => {
  const store = new TaskStore({}, { tasksFilePath: "Tasks.md" });
  const content = [
    "# Tasks",
    "- [ ] Write report #task #01this-week 🆔 a",
    "",
    "## Planning",
    "- [ ] Spring #task #planning 📅 2026-03-01 🆔 p1",
    "- [ ] Autumn #task #planning 📅 2026-10-01 🆔 p2"
  ].join("\n");
  const parsed = store.parseContent(content);
  store.fileModel = { blocks: parsed.blocks };
  store.tasks = parsed.tasks;
  const add = (line) => {
    const task = parseTaskLine(line, "n" + store.tasks.length, store.tasks.length).task;
    store.tasks.push(task);
    store.insertTaskBlock(task);
  };
  add("- [ ] Summer #task #planning 📅 2026-07-01 🆔 p3");
  add("- [ ] Call Ben #task 🆔 b");
  const ids = store.fileModel.blocks.map((b) => b.type === "task" ? b.taskId : JSON.stringify(b.line));
  assert.deepEqual(ids, ['"# Tasks"', "a", "b", '""', '"## Planning"', "p1", "p3", "p2"]);
  assert.deepEqual(store.getTasks().map((t) => t.id), ["a", "b"], "getTasks never returns planning entries");
  assert.deepEqual(store.getPlanningEntries().map((t) => t.id).sort(), ["p1", "p2", "p3"]);
});

test("the Planning heading is created at the end on first use", () => {
  const store = new TaskStore({}, { tasksFilePath: "Tasks.md" });
  const parsed = store.parseContent("- [ ] Task #task 🆔 a");
  store.fileModel = { blocks: parsed.blocks };
  store.tasks = parsed.tasks;
  const entry = parseTaskLine("- [ ] Kickoff #task #planning 📅 2027-01-10 🆔 k", "k", 1).task;
  store.tasks.push(entry);
  store.insertTaskBlock(entry);
  assert.deepEqual(store.fileModel.blocks.map((b) => b.taskId || b.line), ["a", "", "## Planning", "k"]);
});

test("year plan helpers: year, upcoming window, missed milestones", () => {
  const t = (line) => parseTaskLine(line, "x", 0).task;
  const entries = [
    t("- [ ] New year #task #planning 📅 2027-01-02 🆔 a"),
    t("- [ ] Fair #task #planning 🛫 2026-12-30 📅 2027-01-01 🆔 b"),
    t("- [ ] Brochure #task #planning #milestone 📅 2026-06-30 🆔 c"),
    t("- [ ] Senat #task #planning 🛫 2026-11-03 📅 2026-11-05 🆔 d")
  ];
  assert.deepEqual(entriesForYear(entries, 2027).map((e) => e.id), ["b", "a"], "an entry spanning new year shows in both years");
  assert.deepEqual(entriesForYear(entries, 2026).map((e) => e.id), ["c", "d", "b"]);
  assert.deepEqual(upcomingEntries(entries, "2026-11-04", 7).map((e) => e.id), ["d"], "running entries count as upcoming");
  assert.equal(isMissedMilestone(entries[2], "2026-11-04"), true);
  assert.equal(isMissedMilestone({ ...entries[2], completed: true }, "2026-11-04"), false);
});

test("editor recurrence: form ↔ rule round-trips through the Tasks text", () => {
  const cases = [
    ["- [ ] A #task 🔁 every week on monday 📅 2026-11-09", "every week on monday"],
    ["- [ ] B #task 🔁 every 2 weeks on friday when done 📅 2026-11-13", "every 2 weeks on friday when done"],
    ["- [ ] C #task 🔁 every month on the 1st 📅 2026-12-01", "every month on the 1st"],
    ["- [ ] D #task 🔁 every weekday 📅 2026-11-05", "every weekday"],
    ["- [ ] E #task 🔁 every 3 days 📅 2026-11-05", "every 3 days"]
  ];
  for (const [line, text] of cases) {
    const task = parseTaskLine(line, "x", 0).task;
    const rebuilt = ruleFromForm(formFromRule(task.repeat, task.due));
    assert.equal(serializeTasksRecurrence(rebuilt), text, line);
    assert.deepEqual(parseTasksRecurrence(serializeTasksRecurrence(rebuilt)).frequency, task.repeat.frequency);
  }
  assert.equal(ruleFromForm({ frequency: "none", interval: 1, weekday: 1, dayOfMonth: 1, whenDone: false }), undefined);
  const fresh = formFromRule(undefined, "2026-11-04");
  assert.equal(fresh.weekday, 3, "a new weekly rule defaults to the due date's weekday (Wednesday)");
  assert.equal(fresh.dayOfMonth, 4);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "31st"]);
});

test("month and quarter planning entries: tag, period start, and no day", () => {
  const month = parseTaskLine("- [ ] CCE startet #task #planning/month 📅 2026-01-20 🆔 c", "x", 0).task;
  assert.equal(month.planning, true);
  assert.equal(month.precision, "month");
  assert.equal(month.due, "2026-01-01", "the date snaps to the month's first day");
  assert.deepEqual(month.labels, [], "#planning/month is not a label");
  assert.equal(serializeTaskLine(month), "- [ ] CCE startet #task #planning/month 📅 2026-01-01 🆔 c");
  const quarter = parseTaskLine("- [ ] Strategy #task #planning/quarter #milestone 🛫 2026-04-02 📅 2026-05-20 🆔 q", "x", 0).task;
  assert.equal(quarter.precision, "quarter");
  assert.equal(quarter.due, "2026-04-01");
  assert.equal(quarter.start, undefined, "a period entry has no start day");
  assert.equal(serializeTaskLine(quarter), "- [ ] Strategy #task #planning/quarter #milestone 📅 2026-04-01 🆔 q");
  const other = parseTaskLine("- [ ] Note #task #planning/notes 🆔 n", "x", 0).task;
  assert.equal(other.planning, undefined, "only month and quarter are planning precisions");
  assert.deepEqual(other.labels, ["planning/notes"]);
});

test("period entries are past only after their period, and stay out of day strips", () => {
  const t = (line) => parseTaskLine(line, "x", 0).task;
  const entries = [
    t("- [ ] Spring push #task #planning/quarter #milestone 📅 2026-04-01 🆔 q"),
    t("- [ ] November thing #task #planning/month 📅 2026-11-01 🆔 m"),
    t("- [ ] Senat #task #planning 📅 2026-11-06 🆔 d")
  ];
  assert.equal(isMissedMilestone(entries[0], "2026-06-30"), false, "Q2 isn't over on 30 June");
  assert.equal(isMissedMilestone(entries[0], "2026-07-01"), true);
  assert.deepEqual(upcomingEntries(entries, "2026-11-04", 7).map((e) => e.id), ["d"], "Today/Upcoming strips skip month/quarter entries");
  assert.deepEqual(upcomingEntries(entries, "2026-11-04", 366, true).map((e) => e.id), ["m", "d"], "the Overview list includes a running month");
  assert.deepEqual(entriesForYear(entries, 2026).map((e) => e.id), ["q", "m", "d"], "a month entry sorts before the days of its month");
});

test("lines with non-breaking spaces (copied on a phone) are still read", () => {
  const nb = "\u00a0";
  for (const line of [
    `- [${nb}] Fair #task #planning 📅 2026-11-20`,
    `-${nb}[ ] Fair #task #planning 📅 2026-11-20`,
    `-${nb}[${nb}]${nb}Fair${nb}#task${nb}#planning${nb}📅${nb}2026-11-20`
  ]) {
    const parsed = parseTaskLine(line, "x", 0);
    assert.ok(parsed, JSON.stringify(line));
    assert.equal(parsed.task.planning, true);
    assert.equal(parsed.task.due, "2026-11-20");
    assert.equal(parsed.task.title, "Fair");
    assert.equal(parsed.task.completed, false);
    assert.match(serializeTaskLine(parsed.task), /^- \[ \] Fair #task #planning 📅 2026-11-20 🆔 /, "written back with plain spaces");
  }
});

test("sector stays: new and moved tasks restart, others keep their date", () => {
  const t = (line) => parseTaskLine(line, "x", 0).task;
  const tasks = [t("- [ ] Report #task #01this-week 🆔 a"), t("- [ ] Idea #task #05longterm 🆔 b"), t("- [ ] Inbox item #task 🆔 c")];
  const first = reconcileSectorSince({}, tasks, "2026-11-01");
  assert.deepEqual(first, { a: { sector: "01this-week", since: "2026-11-01" }, b: { sector: "05longterm", since: "2026-11-01" } }, "Inbox tasks have no sector and aren't tracked");
  assert.equal(reconcileSectorSince(first, tasks, "2026-11-08"), null, "nothing changes while tasks stay put");
  const moved = [t("- [ ] Report #task #02next-week 🆔 a"), tasks[1]];
  assert.deepEqual(reconcileSectorSince(first, moved, "2026-11-08").a, { sector: "02next-week", since: "2026-11-08" }, "a move restarts the clock");
  assert.equal(reconcileSectorSince(first, [], "2026-11-08"), null, "an empty file never wipes the record");
});

test("stuck weeks: only weekly-review sectors, not recurring, from the threshold on", () => {
  const t = (line) => parseTaskLine(line, "x", 0).task;
  const sectors = [
    { tag: "01this-week", label: "This week", inWeekly: true },
    { tag: "05longterm", label: "Long term", inWeekly: false },
    { tag: "waiting", label: "Waiting", isWaiting: true, inWeekly: true }
  ];
  const report = t("- [ ] Report #task #01this-week 🆔 a");
  const stay = { sector: "01this-week", since: "2026-10-01" };
  assert.equal(stuckWeeks(report, stay, sectors, "2026-10-21", 3), 0, "2 weeks and 6 days is not 3 weeks");
  assert.equal(stuckWeeks(report, stay, sectors, "2026-10-22", 3), 3);
  assert.equal(stuckWeeks(report, stay, sectors, "2026-10-22", 0), 0, "0 turns it off");
  const idea = t("- [ ] Idea #task #05longterm 🆔 b");
  assert.equal(stuckWeeks(idea, { sector: "05longterm", since: "2026-01-01" }, sectors, "2026-10-22", 3), 0, "long term isn't in the weekly review");
  const routine = t("- [ ] Water plants #task #01this-week 🔁 every week 📅 2026-10-23 🆔 r");
  assert.equal(stuckWeeks(routine, stay, sectors, "2026-10-22", 3), 0, "recurring tasks never count");
  const waiting = t("- [ ] Reply #task #waiting 🆔 w");
  assert.equal(stuckWeeks(waiting, { sector: "waiting", since: "2026-01-01" }, sectors, "2026-10-22", 3), 0, "the waiting sector has its own age");
});

test("review summary lists tasks still stuck after the review", () => {
  const t = (line) => parseTaskLine(line, "x", 0).task;
  const sectors = [{ tag: "01this-week", label: "This week", inWeekly: true }];
  const tasks = [t("- [ ] Report #task #01this-week 🆔 a"), t("- [ ] Fresh #task #01this-week 🆔 b")];
  const md = buildReviewSummary({
    type: "weekly", periodKey: "2026-W45", today: "2026-11-07", tasks, sectors, snapshot: {}, waitingSince: {},
    sectorSince: { a: { sector: "01this-week", since: "2026-10-10" }, b: { sector: "01this-week", since: "2026-11-05" } },
    stuckThresholdWeeks: 3
  });
  assert.match(md, /## Stuck \(1\)\n- Report · 4 weeks in This week/);
});

test("pasted list lines lose their list markers", () => {
  assert.equal(stripListMarker("- Buy milk"), "Buy milk");
  assert.equal(stripListMarker("  * Call Ben #work"), "Call Ben #work");
  assert.equal(stripListMarker("3. Draft agenda"), "Draft agenda");
  assert.equal(stripListMarker("2) Book room"), "Book room");
  assert.equal(stripListMarker("- [ ] Send slides 📅 2026-11-10"), "Send slides 📅 2026-11-10");
  assert.equal(stripListMarker("Plain line"), "Plain line");
  assert.equal(stripListMarker("-3 degrees tomorrow"), "-3 degrees tomorrow", "a dash without a space is text");
});

const SAMPLE_ICS = [
  "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "TZNAME:CEST", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "TZNAME:CET", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE",
  // Weekly jour fixe on Wednesdays 09:00–09:30, 18 Nov skipped, 25 Nov moved to 10:00
  "BEGIN:VEVENT", "UID:jourfixe@google.com", "SUMMARY:Jour fixe Pressestelle", "LOCATION:Raum 2.14",
  "DTSTART;TZID=Europe/Berlin:20261104T090000", "DTEND;TZID=Europe/Berlin:20261104T093000",
  "RRULE:FREQ=WEEKLY;BYDAY=WE", "EXDATE;TZID=Europe/Berlin:20261118T090000", "END:VEVENT",
  "BEGIN:VEVENT", "UID:jourfixe@google.com", "RECURRENCE-ID;TZID=Europe/Berlin:20261125T090000", "SUMMARY:Jour fixe (later)",
  "DTSTART;TZID=Europe/Berlin:20261125T100000", "DTEND;TZID=Europe/Berlin:20261125T103000", "END:VEVENT",
  // All-day, two days (DTEND exclusive)
  "BEGIN:VEVENT", "UID:fair@google.com", "SUMMARY:Messe", "DTSTART;VALUE=DATE:20261112", "DTEND;VALUE=DATE:20261114", "END:VEVENT",
  // Cancelled
  "BEGIN:VEVENT", "UID:gone@google.com", "SUMMARY:Abgesagt", "STATUS:CANCELLED", "DTSTART:20261111T130000Z", "DTEND:20261111T140000Z", "END:VEVENT",
  "END:VCALENDAR"
].join("\r\n");

test("iCal feed: recurring, skipped, moved, all-day and cancelled events", () => {
  const events = parseIcs(SAMPLE_ICS, "work", "2026-11-01", "2026-11-30");
  const jourFixe = events.filter((e) => e.title.startsWith("Jour fixe"));
  assert.deepEqual(jourFixe.map((e) => e.startDay), ["2026-11-04", "2026-11-11", "2026-11-25"], "weekly, 18 Nov skipped (EXDATE)");
  assert.equal(jourFixe[1].startMs, Date.UTC(2026, 10, 11, 8, 0), "09:00 Berlin is 08:00 UTC in November");
  assert.equal(jourFixe[1].location, "Raum 2.14");
  const moved = jourFixe[2];
  assert.equal(moved.title, "Jour fixe (later)");
  assert.equal(moved.startMs, Date.UTC(2026, 10, 25, 9, 0), "the moved occurrence keeps its new time");
  const fair = events.find((e) => e.title === "Messe");
  assert.equal(fair.allDay, true);
  assert.deepEqual([fair.startDay, fair.endDay], ["2026-11-12", "2026-11-13"], "DTEND of all-day events is exclusive");
  assert.ok(!events.some((e) => e.title === "Abgesagt"), "cancelled events are skipped");
  assert.equal(new Set(events.map((e) => e.id)).size, events.length, "ids are unique per occurrence");
  assert.deepEqual(parseIcs(SAMPLE_ICS, "work", "2026-12-01", "2026-12-31").filter((e) => e.title === "Messe"), [], "outside the range nothing of it shows");
});

test("eventsOnDay: all-day first, then by time; pieces clipped to the day", () => {
  const day = "2026-11-12";
  const base = new Date(2026, 10, 12).getTime();
  const events = [
    { id: "a", feedId: "f", title: "Late", allDay: false, startDay: day, endDay: day, startMs: base + 14 * 3600e3, endMs: base + 15 * 3600e3 },
    { id: "b", feedId: "f", title: "Fair", allDay: true, startDay: "2026-11-12", endDay: "2026-11-13" },
    { id: "c", feedId: "f", title: "Night", allDay: false, startDay: "2026-11-11", endDay: day, startMs: base - 2 * 3600e3, endMs: base + 1 * 3600e3 }
  ];
  const pieces = eventsOnDay(events, day);
  assert.deepEqual(pieces.map((p) => p.event.title), ["Fair", "Night", "Late"]);
  assert.deepEqual([pieces[1].startMin, pieces[1].endMin], [0, 60], "an event from the night before starts at 00:00 on this day");
  assert.deepEqual([pieces[2].startMin, pieces[2].endMin], [840, 900]);
});

test("noteNameFromTitle drops characters a file name can't have", () => {
  assert.equal(noteNameFromTitle("Pressemitteilung GRK vorbereiten"), "Pressemitteilung GRK vorbereiten");
  assert.equal(noteNameFromTitle("Hat der Hinderberger-Text noch Sinn?"), "Hat der Hinderberger-Text noch Sinn");
  assert.equal(noteNameFromTitle("Q4: Budget / Plan #wichtig"), "Q4 Budget Plan wichtig");
  assert.equal(noteNameFromTitle("Read [[Book]] and [site](https://x.org)"), "Read Book and site");
  assert.equal(noteNameFromTitle("...."), "");
  assert.ok(noteNameFromTitle("x".repeat(300)).length <= 120);
});

test("linkedNoteName finds the note a title links to", () => {
  assert.equal(linkedNoteName("[[Budget 2027]]"), "Budget 2027");
  assert.equal(linkedNoteName("Prepare [[Notes/Budget#Q1|the budget]] today"), "Notes/Budget");
  assert.equal(linkedNoteName("No link here"), void 0);
});

test("titleAsLink keeps the wording as alias only when needed and safe", () => {
  assert.equal(titleAsLink("Budget planen", "Budget planen"), "[[Budget planen]]");
  assert.equal(titleAsLink("Noch Sinn?", "Noch Sinn"), "[[Noch Sinn|Noch Sinn?]]");
  assert.equal(titleAsLink("A | B", "A B"), "[[A B]]");
});

test("fillNoteTemplate fills title, date and tasks", () => {
  assert.equal(fillNoteTemplate("# {{title}}\n{{ date }} · {{TASKS}}", { title: "T", date: "2026-11-13", tasks: "[[Tasks]]" }), "# T\n2026-11-13 · [[Tasks]]");
});

test("brainDumpLines keeps one task per non-empty line", () => {
  assert.deepEqual(brainDumpLines("- Call printer\n\n  * [ ] Book room  \r\n1. Mail Anna"), ["Call printer", "Book room", "Mail Anna"]);
  assert.deepEqual(brainDumpLines("   \n"), []);
});

test("linkedNoteNames lists every linked note once", () => {
  assert.deepEqual(linkedNoteNames("Prep [[Budget]] with [[Team/Plan#Q1|plan]] and [[Budget|again]]"), ["Budget", "Team/Plan"]);
  assert.deepEqual(linkedNoteNames("plain"), []);
});

test("taskDueForEvent uses the event day, or today once it has started", () => {
  assert.equal(taskDueForEvent({ startDay: "2026-11-20" }, "2026-11-15"), "2026-11-20");
  assert.equal(taskDueForEvent({ startDay: "2026-11-10" }, "2026-11-15"), "2026-11-15");
});

test("layoutLanes puts overlapping timeline items side by side", () => {
  // 9-10 and 9:30-10:30 overlap; 11-12 stands alone; 10-11 fits back into lane 0.
  const lanes = layoutLanes([{ s: 540, e: 600 }, { s: 570, e: 630 }, { s: 660, e: 720 }, { s: 600, e: 660 }]);
  assert.deepEqual(lanes, [{ lane: 0, lanes: 2 }, { lane: 1, lanes: 2 }, { lane: 0, lanes: 1 }, { lane: 0, lanes: 2 }]);
  assert.deepEqual(layoutLanes([]), []);
});

test("isPostponement only counts moving an open task's date later", () => {
  const task = { id: "a", due: "2026-11-27", completed: false };
  assert.equal(isPostponement(task, { due: "2026-11-28" }), true);
  assert.equal(isPostponement(task, { due: "2026-11-20" }), false);
  assert.equal(isPostponement(task, { due: void 0 }), false);
  assert.equal(isPostponement({ id: "b", completed: false }, { due: "2026-11-28" }), false);
  assert.equal(isPostponement(task, { due: "2026-12-04", completedOccurrences: ["2026-11-27"] }), false);
  assert.equal(isPostponement({ ...task, planning: true }, { due: "2026-11-28" }), false);
  assert.equal(isPostponement(task, { priority: "P1" }), false);
});

test("prunePostponeCounts keeps only open tasks and never wipes on an empty file", () => {
  const tasks = [{ id: "a", completed: false }, { id: "b", completed: true }];
  assert.deepEqual(prunePostponeCounts({ a: 2, b: 1, gone: 3 }, tasks), { a: 2 });
  assert.equal(prunePostponeCounts({ a: 2 }, tasks), null);
  assert.equal(prunePostponeCounts({ a: 2 }, []), null);
});

test("intentionIsCurrent lasts two weeks", () => {
  assert.equal(intentionIsCurrent("2026-11-20", "2026-11-27"), true);
  assert.equal(intentionIsCurrent("2026-11-13", "2026-11-27"), false);
  assert.equal(intentionIsCurrent(void 0, "2026-11-27"), false);
});

test("longTermSector finds the long-term sector", () => {
  assert.equal(longTermSector([{ tag: "01this-week", label: "This week" }, { tag: "05longterm", label: "Long term" }]).tag, "05longterm");
  assert.equal(longTermSector([{ tag: "x", label: "Soon" }]), void 0);
});

// 2026-11-27 is a Friday.
const FRI = "2026-11-27";
test("dateForWords reads the listed words", () => {
  assert.equal(dateForWords("heute", FRI, true), FRI);
  assert.equal(dateForWords("Morgen", FRI, true), "2026-11-28");
  assert.equal(dateForWords("übermorgen", FRI, true), "2026-11-29");
  assert.equal(dateForWords("fr", FRI, true), "2026-12-04"); // never today
  assert.equal(dateForWords("montag", FRI, true), "2026-11-30");
  assert.equal(dateForWords("mon", FRI, false), void 0); // short names need permission
  assert.equal(dateForWords("nächste woche", FRI, true), "2026-11-30");
  assert.equal(dateForWords("in 3 tagen", FRI, true), "2026-11-30");
  assert.equal(dateForWords("in 2 wochen", FRI, true), "2026-12-11");
  assert.equal(dateForWords("15.12.", FRI, true), "2026-12-15");
  assert.equal(dateForWords("3.1.", FRI, true), "2027-01-03"); // past this year: next year
  assert.equal(dateForWords("15.12.2027", FRI, true), "2027-12-15");
  assert.equal(dateForWords("31.2.", FRI, true), void 0);
  assert.equal(dateForWords("1.2", FRI, true), void 0);
});

test("extractDateWords takes a date at the end, keeping trailing tags", () => {
  assert.deepEqual(extractDateWords("Bescheid an Krause fr", FRI), { title: "Bescheid an Krause", due: "2026-12-04", matched: "fr" });
  assert.equal(extractDateWords("Folien schicken in 3 tagen #grk", FRI).title, "Folien schicken #grk");
  assert.equal(extractDateWords("Folien schicken in 3 tagen #grk", FRI).due, "2026-11-30");
  assert.equal(extractDateWords("Jahresbericht 15.12.", FRI).due, "2026-12-15");
});

test("extractDateWords takes a date at the start, strictly", () => {
  assert.deepEqual(extractDateWords("morgen Bescheid an Krause", FRI), { title: "Bescheid an Krause", due: "2026-11-28", matched: "morgen" });
  assert.equal(extractDateWords("fr: Bescheid an Krause", FRI).due, "2026-12-04");
  assert.equal(extractDateWords("fr: Bescheid an Krause", FRI).title, "Bescheid an Krause");
  assert.equal(extractDateWords("15.12. Jahresbericht abgeben", FRI).due, "2026-12-15");
  assert.equal(extractDateWords("So viel wie möglich vorbereiten", FRI).due, void 0);
  assert.equal(extractDateWords("Do the taxes", FRI).due, void 0);
  assert.equal(extractDateWords("Montag-Meeting vorbereiten", FRI).due, void 0);
});

test("extractDateWords leaves ambiguous or complete text alone", () => {
  assert.equal(extractDateWords("Morgenrunde vorbereiten", FRI).due, void 0);
  assert.equal(extractDateWords("Mail an Anna heute morgen", FRI).due, void 0);
  assert.equal(extractDateWords("Mach das so", FRI).due, void 0);
  assert.equal(extractDateWords("things to do", FRI).due, void 0);
  assert.equal(extractDateWords("Termin Freitag.", FRI).due, void 0);
  assert.equal(extractDateWords("Update auf Version 1.2", FRI).due, void 0);
  assert.equal(extractDateWords("morgen", FRI).due, void 0); // nothing would be left
  assert.equal(extractDateWords("Report fr 📅 2026-12-01", FRI).due, void 0);
  assert.equal(extractDateWords("Krause anrufen morgen fr", FRI).due, "2026-12-04"); // the end wins
});

test("recurrence: 'every monday' is weekly, not yearly", () => {
  const rule = parseTasksRecurrence("every monday");
  assert.equal(rule.frequency, "weekly");
  assert.equal(rule.weekday, 1);
  assert.equal(nextOccurrence(rule, "2026-11-30"), "2026-12-07");
});

test("recurrence: weekly on a weekday goes to the next such day", () => {
  const rule = parseTasksRecurrence("every week on monday when done");
  assert.equal(nextOccurrence(rule, "2026-12-01"), "2026-12-07"); // done on a Tuesday: the next Monday, not 13 days later
  assert.equal(nextOccurrence(parseTasksRecurrence("every 2 weeks on friday"), "2026-11-27"), "2026-12-11");
});

test("recurrence: monthly on the 31st doesn't drift after February", () => {
  const rule = parseTasksRecurrence("every month on the 31st");
  assert.equal(nextOccurrence(rule, "2027-01-31"), "2027-02-28");
  assert.equal(nextOccurrence(rule, "2027-02-28"), "2027-03-31");
});

test("recurrence: yearly reads the day next to the month, not the interval", () => {
  const rule = parseTasksRecurrence("every 2 years on july 15");
  assert.equal(rule.dayOfMonth, 15);
  assert.equal(rule.month, 7);
  assert.equal(nextOccurrence(rule, "2026-07-15"), "2028-07-15");
  // A due date on the 31st must not spill into the next month.
  assert.equal(nextOccurrence(parseTasksRecurrence("every year on april 30"), "2026-01-31"), "2027-04-30");
});

test("a sector tag after the repeat rule is still the sector", () => {
  const parsed = parseTaskLine("- [ ] Backup 🔁 every week #task #routines", "x", 0);
  assert.equal(parsed.task.project, "routines");
  assert.equal(parsed.task.repeat.raw, "every week");
});

test("labels lower-case a capital I to i; Turkish labels stay as written", () => {
  assert.equal(normalizeLabelName("Interview"), "interview");
  assert.equal(normalizeLabelName("kırmızı"), "kırmızı");
  assert.equal(repairDotlessI("ınterview"), "interview");
  const parsed = parseTaskLine("- [ ] Call #Info #task", "x", 0);
  assert.deepEqual(parsed.task.labels, ["info"]);
});

test("review fixes: recurrence parsing", () => {
  const twoMondays = parseTasksRecurrence("every 2 mondays");
  assert.equal(twoMondays.frequency, "weekly");
  assert.equal(twoMondays.interval, 2);
  assert.equal(parseTasksRecurrence("every month on the last day").frequency, "monthly");
  assert.equal(parseTasksRecurrence("every 3 days").frequency, "daily");
  assert.equal(parseTasksRecurrence("every day").interval, 1);
  const other = parseTasksRecurrence("every other day");
  assert.equal(other.frequency, "daily");
  assert.equal(other.interval, 2);
  const last = parseTasksRecurrence("every month on the last day");
  assert.equal(nextOccurrence(last, "2026-02-28"), "2026-03-31");
  assert.equal(nextOccurrence(last, "2026-04-30"), "2026-05-31");
});

test("review fixes: date words leave Tasks fields and English words alone", () => {
  assert.equal(extractDateWords("Pay rent 🔁 every friday", FRI).due, void 0);
  assert.equal(extractDateWords("Lie in the sun", FRI).due, void 0);
  assert.equal(extractDateWords("Check where the cat sat", FRI).due, void 0);
  assert.equal(extractDateWords("Call Ben fri", FRI).due, "2026-12-04");
});

test("review fixes: tags with non-ASCII letters, and the old dotless ı repaired", () => {
  const umlaut = parseTaskLine("- [ ] Ablage #Büro #task", "x", 0);
  assert.deepEqual(umlaut.task.labels, ["büro"]);
  assert.equal(umlaut.task.title, "Ablage");
  const dotless = parseTaskLine("- [ ] Call #ınterview #task", "x", 0);
  assert.deepEqual(dotless.task.labels, ["ınterview"]); // read as a label; repaired only by "Normalize labels"
  assert.equal(dotless.task.title, "Call");
  assert.equal(parseTaskLine("- [ ] X #taskä", "x", 0).task.labels.includes("taskä"), true);
  assert.equal(hasTaskMarker("- [ ] X #taskä"), false);
  // A tag that only starts like another one isn't cut in half.
  assert.equal(parseTaskLine("- [ ] Plan #grk #grk2027 #task", "x", 0).task.title, "Plan");
});

test("planAbsence moves repeating tasks past the absence and lists one-offs", () => {
  const weekly = { id: "w", title: "Backup", due: "2026-12-21", completed: false, repeat: parseTasksRecurrence("every week"), labels: [] };
  const daily = { id: "d", title: "Mail", due: "2026-12-22", completed: false, repeat: parseTasksRecurrence("every day"), labels: [] };
  const once = { id: "o", title: "Call Anna", due: "2026-12-23", completed: false, labels: [] };
  const later = { id: "l", title: "Later", due: "2027-01-15", completed: false, repeat: parseTasksRecurrence("every week"), labels: [] };
  const plan = planAbsence([weekly, daily, once, later], "2026-12-20", "2027-01-03", false);
  assert.equal(plan.patches.get("w").due, "2027-01-04");
  assert.equal(plan.patches.get("d").due, "2027-01-04");
  assert.equal(plan.patches.has("o"), false);
  assert.equal(plan.oneOff.length, 1);
  assert.equal(plan.patches.has("l"), false);
  assert.equal(planAbsence([once], "2026-12-20", "2027-01-03", true).patches.get("o").due, "2027-01-04");
  assert.equal(planAbsence([once], "2027-01-03", "2026-12-20", true).patches.size, 0);
});

// A store on an in-memory file; `disk.text` is what the vault holds.
async function storeOn(text) {
  const file = text === null ? null : Object.assign(new obsidianStub.TFile(), { path: "Tasks.md" });
  const disk = { text, file, archive: null };
  const vault = {
    getAbstractFileByPath: (p) => (p === "Tasks.md" ? disk.file : p.includes("(archive)") ? disk.archive : null),
    getFileByPath: () => null,
    create: async (p, content) => {
      const created = Object.assign(new obsidianStub.TFile(), { path: p, text: content });
      if (p === "Tasks.md") { disk.file = created; disk.text = content; } else disk.archive = created;
      return created;
    },
    read: async (f) => (f === disk.file ? disk.text : f.text),
    append: async (f, more) => { f.text += more; },
    process: async (f, fn) => { disk.text = fn(disk.text); }
  };
  const store = new TaskStore({ vault }, { tasksFilePath: "Tasks.md", sectors: [], labelRegistry: [] });
  await store.load();
  return { store, disk };
}

test("saving keeps two lines that share an id apart", async () => {
  const { store, disk } = await storeOn("- [ ] Buy milk #task 🆔 t1\n- [ ] Buy bread #task 🆔 t1");
  await store.save();
  const [first, second] = disk.text.split("\n");
  assert.equal(first, "- [ ] Buy milk #task 🆔 t1");
  assert.match(second, /^- \[ \] Buy bread #task 🆔 (?!t1$)\S+$/);
  // Pasting a line that carries an existing id creates a new task.
  assert.equal(await store.createTasksFromLines(["Buy eggs 🆔 t1"]), 1);
  assert.match(disk.text, /Buy milk #task 🆔 t1/);
  assert.match(disk.text, /Buy eggs/);
});

test("saving keeps nesting, block ids and repeat rules it can't read", async () => {
  const text = "- [ ] Parent #task 🆔 a\n\t- [ ] Child #task 🆔 b ^abc123\n\t- note\n- [ ] Gym #task 🔁 daily 📅 2026-12-01 🆔 c";
  const { store, disk } = await storeOn(text);
  await store.save();
  assert.equal(disk.text, text);
  assert.equal(store.getTasks()[1].title, "Child");
});

test("reading doesn't create the tasks file; saving does, and never over content that arrived", async () => {
  const { store, disk } = await storeOn(null);
  assert.equal(disk.file, null);
  assert.equal(await store.createTasksFromLines(["First"]), 1);
  assert.match(disk.text, /First/);
  const late = await storeOn(null);
  late.disk.file = Object.assign(new obsidianStub.TFile(), { path: "Tasks.md" });
  late.disk.text = "- [ ] Synced #task 🆔 s";
  assert.equal(await late.store.createTasksFromLines(["New"]), 0);
  assert.equal(late.disk.text, "- [ ] Synced #task 🆔 s");
});

test("a dropped save keeps undo, and isn't archived twice", async () => {
  const { store, disk } = await storeOn("- [x] A #task ✅ 2026-01-01 🆔 a\n- [ ] B #task 🆔 b");
  await store.deleteTasksWithUndo(["b"]);
  disk.text += "\n- [ ] From sync #task 🆔 s";
  assert.equal(await store.undoLastDeletion(), false);
  assert.equal(await store.undoLastDeletion(), true);
  assert.match(disk.text, /B #task/);
  assert.match(disk.text, /From sync/);
  const done = store.getTasks().filter((t) => t.completed);
  disk.text += "\n";
  await store.archiveCompletedTasks(done);
  assert.equal(await store.deleteManyTasks(["a"]), false);
  await store.archiveCompletedTasks(done);
  assert.equal(disk.archive.text.match(/🆔 a/g).length, 1);
});

test("checking off a repeating task is recorded, and undo takes it back", async () => {
  const { store } = await storeOn("- [ ] Mail #task 🔁 every day 📅 2026-12-01 🆔 a");
  const log = [];
  store.onRepeatDone = (day, delta) => log.push(delta);
  await store.toggleComplete("a");
  await store.undoLastCompletion();
  assert.deepEqual(log, [1, -1]);
  assert.equal(store.getTasks()[0].due, "2026-12-01");
});

test("recurrence: several weekdays, days of the month, and nth weekdays", () => {
  const next = (rule, from) => nextOccurrence(parseTasksRecurrence(rule), from);
  assert.equal(next("every week on Monday, Wednesday", "2026-12-21"), "2026-12-23");
  assert.equal(next("every week on Monday, Wednesday", "2026-12-23"), "2026-12-28");
  assert.equal(next("every 2 weeks on Monday, Wednesday", "2026-12-23"), "2027-01-04");
  assert.equal(next("every month on the 2nd Tuesday", "2026-12-08"), "2027-01-12");
  assert.equal(next("every month on the last Friday", "2026-12-25"), "2027-01-29");
  assert.equal(next("every month on the 1st and 15th", "2026-12-01"), "2026-12-15");
  assert.equal(next("every month on the 1st and 15th", "2026-12-15"), "2027-01-01");
  assert.equal(next("every month on the 31st", "2027-01-31"), "2027-02-28");
});

test("a sector tag in other case is the configured sector", () => {
  assert.equal(parseTaskLine("- [ ] X #task #Waiting", "x", 0).task.project, "waiting");
});

test("calendar: local days, long daily series, and one broken event", () => {
  const wrap = (...lines) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR"].join("\r\n");
  const zone = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const [event] = parseIcs(wrap("BEGIN:VEVENT", "UID:a", "SUMMARY:E", "DTSTART:20261224T010000Z", "DTEND:20261224T020000Z", "END:VEVENT"), "f", "2026-12-01", "2026-12-31");
    assert.equal(event.startDay, "2026-12-23");
    assert.equal(eventsOnDay([event], "2026-12-23")[0].startMin, 20 * 60);
  } finally {
    if (zone === void 0) delete process.env.TZ;
    else process.env.TZ = zone;
  }
  const daily = parseIcs(wrap("BEGIN:VEVENT", "UID:a", "SUMMARY:E", "DTSTART:20150103T090000Z", "DTEND:20150103T091000Z", "RRULE:FREQ=DAILY", "END:VEVENT"), "f", "2026-01-01", "2026-12-31");
  assert.equal(daily.length, 365);
  const mixed = parseIcs(wrap("BEGIN:VEVENT", "UID:bad", "SUMMARY:Bad", "DTSTART:20261201T090000Z", "RRULE:FREQ=WEEKLY;BYDAY=XX", "END:VEVENT", "BEGIN:VEVENT", "UID:ok", "SUMMARY:Good", "DTSTART:20261202T090000Z", "DTEND:20261202T100000Z", "END:VEVENT"), "f", "2026-12-01", "2026-12-31");
  assert.deepEqual(mixed.map((e) => e.title), ["Good"]);
});

test("titles keep their links, 'Freitag morgen' is Friday, and New Year entries start in January", () => {
  assert.equal(titleAsLink("Review [draft](https://x.org/d)", "Review draft"), "Review [draft](https://x.org/d) [[Review draft]]");
  assert.deepEqual(extractDateWords("Termin Freitag morgen", "2026-12-23"), { title: "Termin", due: "2026-12-25", matched: "Freitag morgen" });
  const entry = { id: "x", title: "Break", start: "2026-12-23", due: "2027-01-03", planning: true };
  assert.equal(firstDayInYear(entry, 2027), "2027-01-01");
  assert.equal(firstDayInYear(entry, 2026), "2026-12-23");
});

test("deleting a task moves what's nested under it up, and undo restores the file exactly", async () => {
  const text = "- [ ] Other #task 🆔 o\n- [ ] Parent #task 🆔 p ^blk\n\t- [ ] Child #task 🆔 c\n\t\t- note\n- [ ] Last #task 🆔 l";
  const { store, disk } = await storeOn(text);
  await store.deleteTasksWithUndo(["p"]);
  assert.equal(disk.text, "- [ ] Other #task 🆔 o\n- [ ] Child #task 🆔 c\n\t- note\n- [ ] Last #task 🆔 l");
  assert.equal(await store.undoLastDeletion(), true);
  assert.equal(disk.text, text);
  await store.createTasksFromLines(["- [ ] Parent #task 🆔 p ^blk"]);
  assert.equal(disk.text.match(/\^blk/g).length, 1);
});

test("a failed write doesn't leave the task in memory", async () => {
  const { store, disk } = await storeOn(null);
  store.app.vault.create = async () => { throw new Error("no"); };
  const warn = console.warn;
  console.warn = () => {};
  assert.equal(await store.createTasksFromLines(["Call Anna"]), 0);
  console.warn = warn;
  assert.equal(disk.text, null);
  assert.equal(store.getTasks().length, 0);
});

test("recurrence: ordinals as words, several, from the end, and unsupported ones", () => {
  const next = (rule, from) => nextOccurrence(parseTasksRecurrence(rule), from);
  assert.equal(next("every month on the last Friday", "2026-12-01"), "2026-12-25");
  assert.equal(next("every month on the 1st and 3rd Monday", "2026-12-07"), "2026-12-21");
  assert.equal(next("every month on the second Tuesday", "2026-12-08"), "2027-01-12");
  assert.equal(next("every month on the 2nd last day", "2026-12-30"), "2027-01-30");
  assert.equal(next("every 2 months on the 15th", "2026-12-15"), "2027-02-15");
  assert.equal(parseTasksRecurrence("every month on the 1st Monday and Tuesday"), void 0);
  assert.equal(titleAsLink("[[Project plan]]", "Project plan"), "[[Project plan]]");
});

test("calendar: an old occurrence moved into range shows, even with a UTC recurrence id", () => {
  const events = parseIcs(["BEGIN:VCALENDAR", "VERSION:2.0",
    "BEGIN:VTIMEZONE", "TZID:Europe/Berlin", "BEGIN:STANDARD", "DTSTART:19701025T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD", "BEGIN:DAYLIGHT", "DTSTART:19700329T020000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT", "END:VTIMEZONE",
    "BEGIN:VEVENT", "UID:w", "SUMMARY:Weekly", "DTSTART;TZID=Europe/Berlin:20261101T100000", "DTEND;TZID=Europe/Berlin:20261101T110000", "RRULE:FREQ=WEEKLY;COUNT=2", "END:VEVENT",
    "BEGIN:VEVENT", "UID:w", "SUMMARY:Moved", "RECURRENCE-ID:20261101T090000Z", "DTSTART:20261210T090000Z", "DTEND:20261210T100000Z", "END:VEVENT", "END:VCALENDAR"].join("\r\n"), "f", "2026-12-01", "2026-12-31");
  assert.deepEqual(events.map((e) => e.title), ["Moved"]);
});
