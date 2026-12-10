import { App, Modal, Notice } from "obsidian";
import type { Task } from "../types";
import { planAbsence } from "../absence";
import { shiftIsoDate, todayIso } from "../dateUtils";

function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" }).format(new Date(y, m - 1, d));
}

/** Holiday mode: pick the days away, see what moves, apply in one step (with undo). */
export class AbsenceModal extends Modal {
  tasks: Task[];
  apply: (patches: Map<string, Partial<Task>>, previous: Map<string, Partial<Task>>) => Promise<void>;
  constructor(app: App, tasks: Task[], apply: (patches: Map<string, Partial<Task>>, previous: Map<string, Partial<Task>>) => Promise<void>) {
    super(app);
    this.tasks = tasks;
    this.apply = apply;
  }
  onOpen() {
    const { contentEl } = this;
    this.setTitle("Plan an absence");
    contentEl.addClass("belki-absence");
    contentEl.createEl("p", { cls: "belki-confirm-hint", text: "Repeating tasks due while you're away move to their first date after it, so you don't come back to a pile of overdue routines." });
    const row = contentEl.createDiv({ cls: "belki-editor-row" });
    const field = (label: string, value: string) => {
      const wrap = row.createDiv({ cls: "belki-editor-field" });
      const id = `belki-absence-${label.toLowerCase()}`;
      wrap.createEl("label", { text: label, attr: { for: id } });
      const input = wrap.createEl("input", { attr: { id, type: "date" } });
      input.value = value;
      return input;
    };
    const from = field("From", todayIso());
    const to = field("Until", shiftIsoDate(todayIso(), 7));
    const oneOffLabel = contentEl.createEl("label", { cls: "belki-editor-inline-label" });
    const moveOneOff = oneOffLabel.createEl("input", { attr: { type: "checkbox" } });
    const oneOffText = oneOffLabel.createSpan();
    const preview = contentEl.createDiv({ cls: "belki-absence-preview" });
    const actions = contentEl.createDiv({ cls: "modal-button-container" });
    actions.createEl("button", { text: "Cancel", attr: { type: "button" } }).addEventListener("click", () => this.close());
    const ok = actions.createEl("button", { cls: "mod-cta", text: "Move tasks", attr: { type: "button" } });

    const update = () => {
      const plan = planAbsence(this.tasks, from.value, to.value, moveOneOff.checked);
      preview.empty();
      const valid = Boolean(from.value && to.value && to.value >= from.value);
      oneOffText.setText(valid ? ` Also move one-off tasks to ${shortDate(shiftIsoDate(to.value, 1))}` : " Also move one-off tasks");
      if (!valid) {
        preview.setText("Pick a start and an end date.");
        ok.disabled = true;
        return;
      }
      const list = (title: string, items: string[]) => {
        if (!items.length) return;
        preview.createDiv({ cls: "belki-absence-heading", text: title });
        const ul = preview.createEl("ul");
        for (const item of items.slice(0, 8)) ul.createEl("li", { text: item });
        if (items.length > 8) ul.createEl("li", { text: `…and ${items.length - 8} more` });
      };
      list(`Repeating (${plan.recurring.length})`, plan.recurring.map(({ task, next }) => `${task.title} → ${shortDate(next)}`));
      list(`One-off (${plan.oneOff.length})${moveOneOff.checked ? "" : ", staying as they are"}`, plan.oneOff.map((t) => `${t.title} · ${shortDate(t.due || "")}`));
      if (!plan.recurring.length && !plan.oneOff.length) preview.setText("Nothing is due in that time.");
      ok.disabled = plan.patches.size === 0;
      ok.setText(plan.patches.size ? `Move ${plan.patches.size} task${plan.patches.size === 1 ? "" : "s"}` : "Move tasks");
    };
    for (const el of [from, to, moveOneOff]) el.addEventListener("change", update);
    ok.addEventListener("click", () => {
      const plan = planAbsence(this.tasks, from.value, to.value, moveOneOff.checked);
      const previous = new Map<string, Partial<Task>>();
      for (const id of plan.patches.keys()) {
        const task = this.tasks.find((t) => t.id === id);
        if (task) previous.set(id, { due: task.due, scheduled: task.scheduled, start: task.start });
      }
      this.close();
      void this.apply(plan.patches, previous).catch((error) => {
        console.error(error);
        new Notice("Could not move the tasks.");
      });
    });
    update();
  }
  onClose() {
    this.contentEl.empty();
  }
}
