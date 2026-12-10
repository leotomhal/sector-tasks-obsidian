import type { Task } from "./types";
import { nextOccurrence } from "./repeatUtils";
import { daysBetweenIso, shiftIsoDate } from "./dateUtils";

export interface AbsencePlan {
  /** Changes to save: repeating tasks (and one-off tasks, if chosen) moved past the absence. */
  patches: Map<string, Partial<Task>>;
  /** Repeating tasks due during the absence, with the date they move to. */
  recurring: { task: Task; next: string }[];
  /** One-off tasks due during the absence. */
  oneOff: Task[];
}

/**
 * Holiday mode: every open repeating task due between `from` and `to`
 * (inclusive) moves to its first occurrence after `to`, so you don't come
 * back to a pile of overdue routines. One-off tasks due in that time are
 * listed; with `moveOneOff` they move to the day after `to`.
 */
export function planAbsence(tasks: Task[], from: string, to: string, moveOneOff: boolean): AbsencePlan {
  const patches = new Map<string, Partial<Task>>();
  const recurring: { task: Task; next: string }[] = [];
  const oneOff: Task[] = [];
  if (!from || !to || to < from) return { patches, recurring, oneOff };
  const dayAfter = shiftIsoDate(to, 1);
  for (const task of tasks) {
    if (task.completed || task.planning || !task.due || task.due < from || task.due > to) continue;
    let next: string;
    if (task.repeat) {
      next = task.due;
      for (let guard = 0; next <= to && guard < 1000; guard++) next = nextOccurrence(task.repeat, next);
      if (next <= to) next = dayAfter;
      recurring.push({ task, next });
    } else {
      oneOff.push(task);
      if (!moveOneOff) continue;
      next = dayAfter;
    }
    const shift = daysBetweenIso(task.due, next);
    patches.set(task.id, {
      due: next,
      scheduled: task.scheduled ? shiftIsoDate(task.scheduled, shift) : task.scheduled,
      start: task.start ? shiftIsoDate(task.start, shift) : task.start
    });
  }
  return { patches, recurring, oneOff };
}
