import type { RepeatRule } from "./types";
import { toIsoDate } from "./dateUtils";

/** The days of a month a rule lists ("1st and 15th", "2nd Tuesday"), sorted; ones past its end use the last. */
function ruleDays(rule: RepeatRule, year: number, month: number): number[] {
  const last = new Date(year, month + 1, 0).getDate();
  if (!rule.nths) return (rule.daysOfMonth || []).map((d) => Math.max(1, d < 0 ? last + 1 + d : Math.min(d, last))).sort((a, b) => a - b);
  const days: number[] = [];
  for (let d = 1; d <= last; d++) if (new Date(year, month, d).getDay() === rule.weekday) days.push(d);
  return rule.nths.map((n) => n < 0 ? days[Math.max(0, days.length + n)] : days[Math.min(n, days.length) - 1]).sort((a, b) => a - b);
}

export function nextOccurrence(rule: RepeatRule, fromDate: string): string {
  const [year, month, day] = fromDate.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  const interval = rule.interval ?? 1;
  switch (rule.frequency) {
    case "daily":
      date.setDate(date.getDate() + interval);
      break;
    case "weekly":
      if (rule.weekdays?.length) {
        // The next listed day; after the week's last one (weeks start Monday),
        // skip the weeks between for "every 2 weeks on …".
        const before = (date.getDay() + 6) % 7;
        do date.setDate(date.getDate() + 1); while (!rule.weekdays.includes(date.getDay()));
        if ((date.getDay() + 6) % 7 <= before) date.setDate(date.getDate() + 7 * (interval - 1));
        break;
      }
      if (rule.weekday === void 0) {
        date.setDate(date.getDate() + 7 * interval);
        break;
      }
      // The next such weekday after the date (not "a week later, then
      // forward"), so a moved date or a "when done" rule doesn't skip a week.
      date.setDate(date.getDate() + 1);
      while (date.getDay() !== rule.weekday) date.setDate(date.getDate() + 1);
      date.setDate(date.getDate() + 7 * (interval - 1));
      break;
    case "weekdays":
      date.setDate(date.getDate() + 1);
      while (date.getDay() === 0 || date.getDay() === 6) {
        date.setDate(date.getDate() + 1);
      }
      break;
    case "monthly": {
      if (rule.nths?.length || rule.daysOfMonth?.length) {
        // A listed day still ahead this month, else the first one `interval` months on.
        const later = ruleDays(rule, date.getFullYear(), date.getMonth()).find((d) => d > date.getDate());
        if (later) {
          date.setDate(later);
          break;
        }
        date.setDate(1);
        date.setMonth(date.getMonth() + interval);
        date.setDate(ruleDays(rule, date.getFullYear(), date.getMonth())[0]);
        break;
      }
      // "on the 31st" stays on the 31st (or the month's last day), instead of
      // drifting to the 28th after February.
      const targetDay = rule.dayOfMonth ?? date.getDate();
      date.setDate(1);
      date.setMonth(date.getMonth() + interval);
      const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
      date.setDate(Math.min(targetDay, lastDay));
      break;
    }
    case "yearly": {
      const targetMonth = rule.month !== void 0 ? rule.month - 1 : date.getMonth();
      const targetDay2 = rule.dayOfMonth !== void 0 ? rule.dayOfMonth : date.getDate();
      const targetYear = date.getFullYear() + interval;
      const lastDay2 = new Date(targetYear, targetMonth + 1, 0).getDate();
      // Set day 1 first so a 31st can't spill into the following month.
      date.setDate(1);
      date.setFullYear(targetYear, targetMonth, Math.min(targetDay2, lastDay2));
      break;
    }
  }
  return toIsoDate(date);
}
export function isRepeatEnded(rule: RepeatRule, occurrenceCount: number, nextDate: string): boolean {
  if (rule.ends === "never") return false;
  if (rule.ends === "onDate" && rule.endsDate) {
    return nextDate > rule.endsDate;
  }
  if (rule.ends === "afterOccurrences" && rule.endsCount !== void 0) {
    return occurrenceCount >= rule.endsCount;
  }
  return false;
}
