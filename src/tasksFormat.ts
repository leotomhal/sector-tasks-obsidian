import { dedupeLabels } from "./labels";
import type { RepeatRule, SectorConfig, Task } from "./types";

export const DEFAULT_SECTORS: SectorConfig[] = [
  { tag: "01this-week", label: "This week", inWeekly: true, inMonthly: true },
  { tag: "02next-week", label: "Next week", inWeekly: true, inMonthly: true },
  { tag: "03this-month", label: "This month", inWeekly: true, inMonthly: true },
  { tag: "04next-month", label: "Next month", inWeekly: false, inMonthly: true },
  { tag: "05longterm", label: "Long term", inWeekly: false, inMonthly: true },
  { tag: "routines", label: "Routines", inWeekly: false, inMonthly: false },
  { tag: "waiting", label: "Waiting", isWaiting: true, inWeekly: false, inMonthly: false }
];
export const SECTOR_TAG_PATTERN = /^[A-Za-z0-9_\-/]+$/;
export const INBOX_SECTOR = "Inbox";
export const TASK_MARKER_TAG = "task";
export const PLANNING_TAG = "planning";
export const MILESTONE_TAG = "milestone";
/** Heading the plugin files year-plan entries under, at the end of the tasks file. */
export const PLANNING_HEADING = "## Planning";
/** #planning/month and #planning/quarter mark entries known only to the month or quarter. */
export const PLANNING_PRECISIONS = ["month", "quarter"];
/** "month"/"quarter" for #planning/month and #planning/quarter, "" for #planning, null for any other tag. */
export function planningTagPrecision(tag: string): string | null {
  const lower = tag.toLowerCase();
  if (lower === PLANNING_TAG) return "";
  const sub = lower.startsWith(`${PLANNING_TAG}/`) ? lower.slice(PLANNING_TAG.length + 1) : null;
  return sub !== null && PLANNING_PRECISIONS.includes(sub) ? sub : null;
}
/** First day of the month or quarter that contains the date. */
export function periodStart(iso: string, precision: string): string {
  const year = iso.slice(0, 4);
  const month = Number(iso.slice(5, 7));
  const first = precision === "quarter" ? Math.floor((month - 1) / 3) * 3 + 1 : month;
  return `${year}-${String(first).padStart(2, "0")}-01`;
}
export let SECTOR_TAGS = DEFAULT_SECTORS.map((s) => s.tag);
export let SECTOR_SET = new Set(SECTOR_TAGS.map((s) => s.toLowerCase()));
export let SECTOR_LABELS = new Map(DEFAULT_SECTORS.map((s) => [s.tag.toLowerCase(), s.label]));
export function normalizeSectorTag(value?: string): string {
  return (value || "").trim().replace(/^#/, "");
}
export function isReservedSectorTag(lowerTag: string): boolean {
  return lowerTag === TASK_MARKER_TAG || lowerTag === "inbox" || lowerTag === PLANNING_TAG || lowerTag === MILESTONE_TAG;
}
export function normalizeSectors(rawSectors?: SectorConfig[]): SectorConfig[] {
  const source = Array.isArray(rawSectors) && rawSectors.length ? rawSectors : DEFAULT_SECTORS;
  const seen = /* @__PURE__ */ new Set();
  const result: SectorConfig[] = [];
  for (const entry of source) {
    const tag = normalizeSectorTag(entry == null ? void 0 : entry.tag);
    if (!tag || !SECTOR_TAG_PATTERN.test(tag)) continue;
    const lower = tag.toLowerCase();
    if (isReservedSectorTag(lower) || seen.has(lower)) continue;
    seen.add(lower);
    const label = ((entry == null ? void 0 : entry.label) || "").trim() || tag;
    result.push({
      tag,
      label,
      isWaiting: (entry == null ? void 0 : entry.isWaiting) === true,
      inWeekly: (entry == null ? void 0 : entry.inWeekly) === true,
      inMonthly: (entry == null ? void 0 : entry.inMonthly) === true,
      limit: normalizeSectorLimit(entry == null ? void 0 : entry.limit)
    });
  }
  return result.length ? result : DEFAULT_SECTORS.map((s) => ({ ...s }));
}
/** A sector's limit: a whole number of 1 or more, otherwise no limit. */
export function normalizeSectorLimit(value?: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? parseInt(value, 10) : NaN;
  return Number.isInteger(n) && n > 0 ? Math.min(n, 999) : void 0;
}
export function applySectorSettings(sectors: SectorConfig[]) {
  const list = sectors && sectors.length ? sectors : DEFAULT_SECTORS;
  SECTOR_TAGS = list.map((s) => s.tag);
  SECTOR_SET = new Set(SECTOR_TAGS.map((s) => s.toLowerCase()));
  SECTOR_LABELS = new Map(list.map((s) => [s.tag.toLowerCase(), s.label || s.tag]));
}
export const PRIORITY_EMOJI_TO_BELKI = [
  ["\u{1F53A}", "P1"],
  ["\u23EB", "P1"],
  ["\u{1F53C}", "P2"],
  ["\u{1F53D}", "P3"],
  ["\u23EC", "P4"]
];
export const BELKI_TO_PRIORITY_EMOJI: Record<string, string> = {
  none: "",
  P1: "\u23EB",
  P2: "\u{1F53C}",
  P3: "\u{1F53D}",
  P4: "\u23EC"
};
export const PRIORITY_EMOJIS = PRIORITY_EMOJI_TO_BELKI.map(([e]) => e);
export const E_DUE = "\u{1F4C5}";
export const E_DONE = "\u2705";
export const E_CREATED = "\u2795";
export const E_RECUR = "\u{1F501}";
export const E_ID = "\u{1F194}";
export const E_SCHEDULED = "\u23F3";
export const E_START = "\u{1F6EB}";
export const E_CANCELLED = "\u274C";
export const ISO = "\\d{4}-\\d{2}-\\d{2}";
// Any whitespace counts, not just " ": copying on phones often turns spaces
// into non-breaking ones, which Obsidian still shows as a checkbox. Lines are
// written back with plain spaces.
export const TASK_LINE = /^(\s*)-\s\[(\s|x|X|\/|-)\]\s+(.*)$/;
export function dateAfter(emoji: string, text: string): string | undefined {
  const re = new RegExp(`${emoji}\\s*(${ISO})`);
  const m = text.match(re);
  return m ? m[1] : void 0;
}
export function stripField(emoji: string, text: string): string {
  const re = new RegExp(`\\s*${emoji}\\s*(${ISO})?`, "g");
  return text.replace(re, " ");
}
export const WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6
};
export const MONTH_INDEX: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12
};
export function parseTasksRecurrence(raw: string): RepeatRule | undefined {
  const rawTrimmed = raw.trim();
  const text = rawTrimmed.toLowerCase();
  if (!text.startsWith("every")) return void 0;
  const body = text.slice("every".length).trim();
  const mode = /when done/.test(body) ? "completedDate" : "scheduledDate";
  const ends = "never";
  // "every 3 weeks", "every other day" (= 2).
  const intMatch = body.match(/^(\d+|other)\s+(day|week|weekday|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/);
  const interval = intMatch ? (intMatch[1] === "other" ? 2 : parseInt(intMatch[1], 10)) : 1;
  // "every day" / "every 3 days" / "every other day", but not "every month on the last day".
  if (/^((\d+|other)\s+)?days?\b/.test(body)) {
    return { frequency: "daily", interval, mode, ends, raw: rawTrimmed };
  }
  if (/weekday/.test(body)) {
    return { frequency: "weekdays", interval, mode, ends, raw: rawTrimmed };
  }
  // "every monday" (no "week") is weekly on that day, as in the Tasks plugin.
  const weekdayOnly = Object.keys(WEEKDAY_INDEX).find((d) => new RegExp(`^((\\d+|other)\\s+)?${d}s?\\b`).test(body));
  const named = Object.keys(WEEKDAY_INDEX).filter((d) => body.includes(d)).map((d) => WEEKDAY_INDEX[d]);
  if (/\bweek(s)?\b/.test(body) || weekdayOnly) {
    const rule: RepeatRule = { frequency: "weekly", interval, mode, ends, weekday: named[0], raw: rawTrimmed };
    if (named.length > 1) rule.weekdays = named;
    return rule;
  }
  if (/\bmonth(s)?\b/.test(body)) {
    // The numbers in "on the 2nd Tuesday", "on the 1st and last Friday",
    // "on the 2nd last day"; from the end counts as negative.
    const words = ["first", "second", "third", "fourth", "fifth"];
    const rest = intMatch ? body.slice(intMatch[0].length) : body;
    const numbers = [...rest.matchAll(/\b(?:(\d{1,2})(?:st|nd|rd|th)?|(first|second|third|fourth|fifth))\b(\s+last\b)?|\blast\b/g)].map((m) => {
      const n = m[1] ? parseInt(m[1], 10) : m[2] ? words.indexOf(m[2]) + 1 : 1;
      return m[3] || m[0] === "last" ? -n : n;
    });
    if (named.length) {
      // Several weekdays, or none of the month's in particular: not supported, so kept as written.
      const valid = named.length === 1 && numbers.length > 0 && numbers.every((n) => n !== 0 && Math.abs(n) <= 5);
      return valid ? { frequency: "monthly", interval, mode, ends, weekday: named[0], nths: numbers, raw: rawTrimmed } : void 0;
    }
    if (numbers.some((n) => n === 0 || Math.abs(n) > 31)) return void 0;
    const rule: RepeatRule = { frequency: "monthly", interval, mode, ends, raw: rawTrimmed };
    // "on the last day" is 31, which every month clamps to its own last day.
    if (numbers.length === 1 && numbers[0] >= -1) rule.dayOfMonth = numbers[0] === -1 ? 31 : numbers[0];
    else if (numbers.length) rule.daysOfMonth = numbers;
    return rule;
  }
  const yearMonth = Object.keys(MONTH_INDEX).find((m) => body.includes(m));
  if (/\byear(s)?\b/.test(body) || yearMonth) {
    // The day next to the month name ("on july 15", "15 july"), not the interval ("every 2 years").
    const afterInterval = intMatch ? body.slice(intMatch[0].length) : body;
    const dMatch = yearMonth ? afterInterval.match(/\b(\d{1,2})\b/) : void 0;
    return {
      frequency: "yearly",
      interval,
      mode,
      ends,
      month: yearMonth ? MONTH_INDEX[yearMonth] : void 0,
      dayOfMonth: dMatch ? parseInt(dMatch[1], 10) : void 0,
      raw: rawTrimmed
    };
  }
  return { frequency: "yearly", interval: 1, mode, ends, raw: rawTrimmed };
}
export function serializeTasksRecurrence(rule: RepeatRule): string {
  if (rule.raw && rule.raw.trim()) return rule.raw.trim();
  const i = rule.interval ?? 1;
  const plural = (unit: string) => i === 1 ? unit : `${i} ${unit}s`;
  const when = rule.mode === "completedDate" ? " when done" : "";
  switch (rule.frequency) {
    case "daily":
      return `every ${plural("day")}${when}`.replace("every 1 day", "every day");
    case "weekdays":
      return `every weekday${when}`;
    case "weekly": {
      const wd = rule.weekday !== void 0 ? " on " + ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][rule.weekday] : "";
      const base = i === 1 ? "every week" : `every ${i} weeks`;
      return `${base}${wd}${when}`;
    }
    case "monthly": {
      const dom = rule.dayOfMonth !== void 0 ? ` on the ${ordinal(rule.dayOfMonth)}` : "";
      const base = i === 1 ? "every month" : `every ${i} months`;
      return `${base}${dom}${when}`;
    }
    case "yearly": {
      const base = i === 1 ? "every year" : `every ${i} years`;
      return `${base}${when}`;
    }
  }
}
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] || "th"}`;
}
export function extractTags(text: string): string[] {
  const out: string[] = [];
  // Letters and digits of any script, as in Obsidian tags (#büro, #ınterview).
  const re = /(^|\s)#([\p{L}\p{N}_\-/]+)/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push(m[2]);
  }
  return out;
}
export function stripTags(text: string, tags: string[]): string {
  let out = text;
  for (const t of tags) {
    out = out.replace(new RegExp(`(^|\\s)#${escapeRe(t)}(?![\\p{L}\\p{N}_\\-/])`, "gu"), "$1");
  }
  return out;
}
export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
export function parseTaskLine(line: string, id: string, order: number): { task: Task; indent: number } | null {
  const m = line.match(TASK_LINE);
  if (!m) return null;
  const indent = m[1].length;
  const statusChar = m[2].toLowerCase();
  const completed = statusChar === "x";
  let body = m[3];
  // A block id only works at the very end of a line; keep it out of the title.
  const blockMatch = body.match(/\s\^([A-Za-z0-9-]+)\s*$/);
  if (blockMatch) body = body.slice(0, blockMatch.index);
  const due = dateAfter(E_DUE, body);
  const completedDate = dateAfter(E_DONE, body);
  const created = dateAfter(E_CREATED, body);
  const scheduled = dateAfter(E_SCHEDULED, body);
  const start = dateAfter(E_START, body);
  const cancelledDate = dateAfter(E_CANCELLED, body);
  let existingId: string | undefined;
  const idMatch = body.match(new RegExp(`${E_ID}\\s*([A-Za-z0-9_-]+)`));
  if (idMatch) existingId = idMatch[1];
  let repeat: RepeatRule | undefined;
  const recurMatch = body.match(new RegExp(`${E_RECUR}\\s*([^#\u{1F4C5}\u2705\u2795\u{1F194}\u23F3\u{1F6EB}\u274C\u{1F53A}\u23EB\u{1F53C}\u{1F53D}\u23EC]+)`, "u"));
  if (recurMatch) repeat = parseTasksRecurrence(recurMatch[1]);
  const repeatRaw = recurMatch && !repeat ? recurMatch[1].trim() : "";
  let priority = "none";
  for (const [emoji, p] of PRIORITY_EMOJI_TO_BELKI) {
    if (body.includes(emoji)) {
      priority = p;
      break;
    }
  }
  body = stripField(E_DUE, body);
  body = stripField(E_DONE, body);
  body = stripField(E_CREATED, body);
  body = stripField(E_SCHEDULED, body);
  body = stripField(E_START, body);
  body = stripField(E_CANCELLED, body);
  body = body.replace(new RegExp(`${E_RECUR}\\s*[^#\u{1F4C5}\u2705\u2795\u{1F194}\u23F3\u{1F6EB}\u274C\u{1F53A}\u23EB\u{1F53C}\u{1F53D}\u23EC]+`, "gu"), " ");
  body = body.replace(new RegExp(`${E_ID}\\s*[A-Za-z0-9_-]+`, "g"), " ");
  for (const e of PRIORITY_EMOJIS) body = body.split(e).join(" ");
  const tags = extractTags(body);
  const planningTag = tags.find((t) => planningTagPrecision(t) !== null);
  const planning = planningTag !== void 0;
  const precision = planningTag ? planningTagPrecision(planningTag) : "";
  // #milestone only means something on a planning entry; elsewhere it stays a label.
  const milestone = planning && tags.some((t) => t.toLowerCase() === MILESTONE_TAG);
  // Spelled as configured, so "#Waiting" lands in the "waiting" sector everywhere.
  const sectorTag = planning ? void 0 : SECTOR_TAGS.find((s) => s.toLowerCase() === tags.find((t) => SECTOR_SET.has(t.toLowerCase()))?.toLowerCase());
  const labelTags = tags.filter((t) => {
    const lower = t.toLowerCase();
    if (lower === TASK_MARKER_TAG || planningTagPrecision(t) !== null || (milestone && lower === MILESTONE_TAG)) return false;
    return planning || !SECTOR_SET.has(lower);
  });
  body = stripTags(body, tags);
  const title = body.replace(/\s+/g, " ").trim() || "Untitled task";
  const task: Task = {
    id: existingId || id,
    title,
    completed,
    status: statusChar === "/" || statusChar === "-" ? statusChar : void 0,
    completedDate: completed ? completedDate : void 0,
    created,
    scheduled,
    start,
    cancelledDate,
    due,
    deadline: void 0,
    project: sectorTag || void 0,
    // sector stored in belki "project" slot
    priority,
    description: void 0,
    labels: dedupeLabels(labelTags),
    attachments: [],
    repeat,
    completedOccurrences: void 0,
    parentId: void 0,
    extraProperties: [],
    order
  };
  if (m[1]) task.indent = m[1];
  if (blockMatch) task.blockId = blockMatch[1];
  if (repeatRaw) task.repeatRaw = repeatRaw;
  if (planning) task.planning = true;
  if (planning && precision) {
    task.precision = precision;
    // A month/quarter entry spans its whole period; a 🛫 start would contradict that.
    task.start = void 0;
    if (task.due) task.due = periodStart(task.due, precision);
  }
  if (milestone) task.milestone = true;
  return { task, indent };
}
export function serializeTaskLine(task: Task, indent = 0): string {
  const pad = indent ? " ".repeat(indent) : task.indent || "";
  const box = task.completed ? "[x]" : task.status === "/" || task.status === "-" ? `[${task.status}]` : "[ ]";
  const parts = [task.title.trim()];
  parts.push(`#${TASK_MARKER_TAG}`);
  if (task.planning) {
    parts.push(task.precision ? `#${PLANNING_TAG}/${task.precision}` : `#${PLANNING_TAG}`);
    if (task.milestone) parts.push(`#${MILESTONE_TAG}`);
  } else if (task.project && SECTOR_SET.has(task.project.toLowerCase())) {
    parts.push(`#${task.project}`);
  }
  for (const label of dedupeLabels(task.labels)) {
    parts.push(`#${label}`);
  }
  const pe = BELKI_TO_PRIORITY_EMOJI[task.priority];
  if (pe) parts.push(pe);
  if (task.repeat) parts.push(`${E_RECUR} ${serializeTasksRecurrence(task.repeat)}`);
  else if (task.repeatRaw) parts.push(`${E_RECUR} ${task.repeatRaw}`);
  if (task.created) parts.push(`${E_CREATED} ${task.created}`);
  if (task.start) parts.push(`${E_START} ${task.start}`);
  if (task.scheduled) parts.push(`${E_SCHEDULED} ${task.scheduled}`);
  if (task.due) parts.push(`${E_DUE} ${task.due}`);
  if (task.cancelledDate) parts.push(`${E_CANCELLED} ${task.cancelledDate}`);
  if (task.completed && task.completedDate) parts.push(`${E_DONE} ${task.completedDate}`);
  parts.push(`${E_ID} ${task.id}`);
  if (task.blockId) parts.push(`^${task.blockId}`);
  return `${pad}- ${box} ${parts.join(" ")}`;
}
export function ensureSectorInLine(line: string, sector?: string): string {
  if (!sector) return line;
  const tag = `#${sector}`;
  if (new RegExp(`(^|\\s)${escapeRe(tag)}(?![\\p{L}\\p{N}_\\-/])`, "iu").test(line)) return line;
  const markerRe = new RegExp(`(#${TASK_MARKER_TAG})(?![\\p{L}\\p{N}_\\-/])`, "iu");
  if (markerRe.test(line)) {
    return line.replace(markerRe, `$1 ${tag}`);
  }
  return `${line} ${tag}`;
}
export function ensureTaskMarker(line: string): string {
  if (new RegExp(`(^|\\s)#${TASK_MARKER_TAG}(?![\\p{L}\\p{N}_\\-/])`, "iu").test(line)) return line;
  const boxMatch = line.match(/^(\s*[-*]\s*\[[ xX]\]\s*)(.*)$/);
  if (boxMatch) return `${boxMatch[1]}${boxMatch[2]} #${TASK_MARKER_TAG}`.replace(/\s+#/, " #");
  return `${line} #${TASK_MARKER_TAG}`;
}
export function isTaskLine(line: string): boolean {
  return TASK_LINE.test(line);
}
export function hasTaskMarker(line: string): boolean {
  return new RegExp(`(^|\\s)#${TASK_MARKER_TAG}(?![\\p{L}\\p{N}_\\-/])`, "iu").test(line);
}
