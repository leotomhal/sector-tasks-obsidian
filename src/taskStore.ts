import { App, Notice, TFile, TFolder, normalizePath } from "obsidian";
import type { BelkiSettings, FileBlock, Task } from "./types";
import { daysBetweenIso, formatDueDateChip, isIsoDate, shiftIsoDate, todayIso } from "./dateUtils";
import { dedupeLabels, repairDotlessI } from "./labels";
import { openTaskEditor } from "./views/TaskEditModal";
import { normalizeTaskProject } from "./projects";
import { isRepeatEnded, nextOccurrence } from "./repeatUtils";
import { isPostponement } from "./postpone";
import { extractDateWords } from "./dateWords";
import { fillNoteTemplate, linkedNoteNames, noteNameFromTitle, titleAsLink } from "./notes";
import { INBOX_SECTOR, PLANNING_HEADING, PLANNING_PRECISIONS, periodStart, SECTOR_TAGS, ensureSectorInLine, ensureTaskMarker, hasTaskMarker, isTaskLine, parseTaskLine, serializeTaskLine } from "./tasksFormat";

export class TaskStore {
  app: App;
  settings: BelkiSettings;
  tasks: Task[];
  fileModel: { blocks: FileBlock[] };
  listeners: Set<() => void>;
  warnedStorageIssues: Set<string>;
  writing: boolean;
  lastKnownDiskContent: string | null;
  lastCompletion: { id: string; title: string; patch: Partial<Task>; repeatDay?: string } | null;
  /** A repeating task was checked off (+1) or that was undone (-1), on that day. */
  onRepeatDone?: (day: string, delta: number) => void;
  /** Tasks whose line has no 🆔 yet, so their id only lives until the file is read again. */
  idsNotInFile: Set<string> = new Set();
  /** False until the tasks file was read once; saving before that would replace it with an empty list. */
  loaded = false;
  /** Called with the tasks whose due date a change moved later (for \"not today\"). */
  onPostpone?: (tasks: Task[]) => void;
  /** The tasks removed by the last delete (one, or a whole selection), for Undo. */
  lastDeletion: DeletedTaskSnapshot[] | null;
  /** The file's text around that delete: Undo is exact while nothing else changed. */
  deletionText: { before: string; after: string } | null = null;
  constructor(app: App, settings: BelkiSettings) {
    this.app = app;
    this.settings = settings;
    this.tasks = [];
    this.fileModel = { blocks: [] };
    this.listeners = /* @__PURE__ */ new Set();
    this.warnedStorageIssues = /* @__PURE__ */ new Set();
    this.writing = false;
    this.lastKnownDiskContent = null;
    this.lastCompletion = null;
    this.lastDeletion = null;
  }
  get filePath() {
    return normalizePath(this.settings.tasksFilePath || "Tasks.md");
  }
  isCurrentlyWriting(path: string): boolean {
    return this.writing && normalizePath(path) === this.filePath;
  }
  isTaskStorageFile(path: string): boolean {
    return normalizePath(path) === this.filePath;
  }
  /** Tasks only; year-plan entries (#planning) live in getPlanningEntries(). */
  /** Tasks (not planning entries, not cancelled "[-]" lines, which stay in the file untouched). */
  getTasks() {
    return this.tasks.filter((t) => !t.planning && t.status !== "-").map(cloneTask);
  }
  getPlanningEntries() {
    return this.tasks.filter((t) => t.planning && t.status !== "-").map(cloneTask);
  }
  /**
   * Where a new line goes. Planning entries are kept together under "## Planning"
   * (created at the end of the file on first use), sorted by date; tasks go
   * just above that section so they never end up under the Planning heading.
   */
  insertTaskBlock(task: Task) {
    const blocks = this.fileModel.blocks;
    const block: FileBlock = { type: "task", taskId: task.id };
    let headingIndex = blocks.findIndex((b) => b.type === "raw" && isPlanningHeading(b.line));
    if (!task.planning) {
      if (headingIndex === -1) {
        blocks.push(block);
        return;
      }
      let at = headingIndex;
      while (at > 0 && blocks[at - 1].type === "raw" && !(blocks[at - 1].line || "").trim()) at -= 1;
      blocks.splice(at, 0, block);
      return;
    }
    if (headingIndex === -1) {
      const last = blocks[blocks.length - 1];
      if (blocks.length && !(last.type === "raw" && !(last.line || "").trim())) blocks.push({ type: "raw", line: "" });
      blocks.push({ type: "raw", line: PLANNING_HEADING });
      headingIndex = blocks.length - 1;
    }
    const byId = new Map(this.tasks.map((t) => [t.id, t]));
    const key = planningSortKey(task);
    let at = headingIndex + 1;
    for (let i = headingIndex + 1; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.type === "raw" && /^#{1,6}\s/.test(b.line || "")) break;
      const other = b.type === "task" ? byId.get(b.taskId) : void 0;
      if (other?.planning && other.id !== task.id && planningSortKey(other) <= key) at = i + 1;
    }
    blocks.splice(at, 0, block);
  }
  /** New year-plan entry; `start` makes it span several days (🛫 start … 📅 end). */
  async createPlanningEntry(input: { title: string; date: string; start?: string; milestone?: boolean; precision?: string }): Promise<boolean> {
    const title = input.title.replace(/\s+/g, " ").trim();
    if (!title || !isIsoDate(input.date)) return false;
    const precision = PLANNING_PRECISIONS.includes(input.precision || "") ? input.precision : void 0;
    const start = !precision && isIsoDate(input.start) && input.start < input.date ? input.start : void 0;
    const task: Task = {
      id: createId(),
      title,
      completed: false,
      due: precision ? periodStart(input.date, precision) : input.date,
      start,
      precision,
      priority: "none",
      labels: [],
      attachments: [],
      extraProperties: [],
      order: this.tasks.length,
      sourcePath: this.filePath,
      planning: true,
      milestone: input.milestone === true
    };
    this.tasks.push(task);
    this.insertTaskBlock(task);
    await this.save();
    return this.tasks.some((t) => t.id === task.id);
  }
  /** Moves planning entries of past years to the archive note. Returns how many moved. */
  async archivePastPlanning(currentYear: number): Promise<number> {
    const cutoff = `${currentYear}-01-01`;
    const past = this.tasks.filter((t) => t.planning && isIsoDate(t.due) && t.due < cutoff);
    if (!past.length) return 0;
    const archived = await this.archiveCompletedTasks(past, `Planning archived ${todayIso()}`);
    if (!archived) return 0;
    return (await this.deleteManyTasks(past.map((t) => t.id))) ? past.length : 0;
  }
  /** Planning entries already moved to the archive note, for looking back at past years. */
  async readArchivedPlanning(): Promise<Task[]> {
    const file = this.app.vault.getFileByPath(this.archiveFilePath);
    if (!file) return [];
    const content = await this.app.vault.cachedRead(file);
    const out: Task[] = [];
    let order = 0;
    for (const line of content.split(/\r?\n/)) {
      if (!isTaskLine(line) || !hasTaskMarker(line)) continue;
      const parsed = parseTaskLine(line, createId(), order++);
      if (parsed?.task.planning) out.push(parsed.task);
    }
    return out;
  }
  /**
   * Completion dates since a day, from the tasks file and its archive note
   * (completed tasks move there after auto-cleanup). Recurring tasks don't
   * leave a record when they move on, so they aren't counted.
   */
  async completionDatesSince(since: string): Promise<string[]> {
    const dates = this.tasks.filter((t) => !t.planning && t.completed && isIsoDate(t.completedDate) && (t.completedDate || "") >= since).map((t) => t.completedDate || "");
    const ids = new Set(this.tasks.map((t) => t.id));
    const file = this.app.vault.getFileByPath(this.archiveFilePath);
    if (file) {
      const content = await this.app.vault.cachedRead(file);
      for (const line of content.split(/\r?\n/)) {
        if (!isTaskLine(line) || !hasTaskMarker(line)) continue;
        const task = parseTaskLine(line, createId(), 0)?.task;
        if (task && !task.planning && task.completed && !ids.has(task.id) && isIsoDate(task.completedDate) && (task.completedDate || "") >= since) dates.push(task.completedDate || "");
      }
    }
    return dates;
  }
  /** "Projects" in the belki UI are time sectors. */
  getProjects() {
    return [...SECTOR_TAGS];
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  async load() {
    // Reading never creates the file; the first save does. Otherwise a moved
    // file or a half-typed path would leave empty files behind.
    const found = this.app.vault.getAbstractFileByPath(this.filePath);
    const file = found instanceof TFile ? found : null;
    if (found && !file) this.warnWrongType(this.filePath, found);
    if (!file) {
      this.tasks = [];
      this.fileModel = { blocks: [] };
      this.lastKnownDiskContent = null;
      // The read was attempted; a later save reports the path problem instead of "still loading".
      this.loaded = true;
      this.notify();
      return;
    }
    const content = await this.app.vault.read(file);
    this.lastKnownDiskContent = content;
    const { blocks, tasks } = this.parseContent(content);
    this.fileModel = { blocks };
    this.tasks = tasks;
    this.loaded = true;
    this.notify();
  }
  async reloadFromDisk() {
    await this.load();
  }
  parseContent(content: string): { blocks: FileBlock[]; tasks: Task[] } {
    const lines = content === "" ? [] : content.split(/\r?\n/);
    const blocks: FileBlock[] = [];
    const tasks: Task[] = [];
    let order = 0;
    const seenIds = new Set<string>();
    const seenBlockIds = new Set<string>();
    this.idsNotInFile = new Set();
    for (const line of lines) {
      if (isTaskLine(line) && hasTaskMarker(line)) {
        const freshId = createId();
        const parsed = parseTaskLine(line, freshId, order);
        if (parsed) {
          // A line without 🆔 gets a new id on every read until it's saved once.
          // A copied line repeats the original's 🆔: the copy gets its own, or
          // saving would write one task over the other.
          if (seenIds.has(parsed.task.id)) parsed.task.id = freshId;
          seenIds.add(parsed.task.id);
          // The same for a copied block id: links belong to the original.
          if (parsed.task.blockId && seenBlockIds.has(parsed.task.blockId)) parsed.task.blockId = void 0;
          if (parsed.task.blockId) seenBlockIds.add(parsed.task.blockId);
          if (parsed.task.id === freshId) this.idsNotInFile.add(freshId);
          parsed.task.sourcePath = this.filePath;
          tasks.push(parsed.task);
          blocks.push({ type: "task", taskId: parsed.task.id });
          order += 1;
          continue;
        }
      }
      blocks.push({ type: "raw", line });
    }
    return { blocks, tasks };
  }
  /** Returns false when the task wasn't saved. */
  async createTask(input: Partial<Task> & { title: string }): Promise<boolean> {
    const title = input.title.trim();
    if (!title) return false;
    const task = {
      id: createId(),
      title,
      completed: false,
      created: todayIso(),
      due: normalizeOptional(input.due),
      deadline: void 0,
      project: normalizeSector(input.project),
      priority: input.priority || "none",
      description: void 0,
      labels: dedupeLabels(input.labels || []),
      attachments: [],
      repeat: input.repeat,
      parentId: void 0,
      extraProperties: [],
      order: this.tasks.length,
      sourcePath: this.filePath
    };
    this.tasks.push(task);
    this.insertTaskBlock(task);
    return this.save();
  }
  /** Opens the task editor for a new task; sector "" or undefined means Inbox. */
  async createTaskInEditor(sector?: string, initial?: { title?: string; due?: string }) {
    let draft: Partial<Task> | undefined = initial;
    for (;;) {
      const edit = await openTaskEditor(this.app, { sector: sector || "", sectors: this.settings.sectors, knownLabels: this.knownLabels(), draft });
      if (!edit || await this.createTask(edit)) return;
      // Not saved (e.g. sync changed the file): open again with what was entered.
      draft = edit;
      sector = edit.project;
    }
  }
  /**
   * Quick capture: turns typed text into a task without a dialog. The
   * text goes through the normal parser, so #labels, a #sector tag, priority
   * emojis and 📅 dates typed inline work as usual. Returns false if nothing
   * was saved (empty text, or the file changed on disk and the save was dropped).
   */
  async createTaskFromText(text: string, sector?: string): Promise<boolean> {
    return (await this.createTasksFromLines([text], sector, { dateWords: true })) === 1;
  }
  /**
   * Several quick-capture lines at once (e.g. a pasted list), saved together.
   * List markers ("- ", "* ", "1. ", "- [ ] ") are stripped; empty lines skipped.
   * Returns how many tasks were saved (0 if the save was dropped).
   */
  async createTasksFromLines(lines: string[], sector?: string, options?: { dateWords?: boolean }): Promise<number> {
    const created: Task[] = [];
    for (const raw of lines) {
      let trimmed = stripListMarker(raw).replace(/\s+/g, " ").trim();
      if (!trimmed) continue;
      // Only where the user typed the line and sees a preview (inbox field, brain dump).
      if (options?.dateWords && this.settings.dateWords) {
        const words = extractDateWords(trimmed, todayIso());
        if (words.due) trimmed = `${words.title} \u{1F4C5} ${words.due}`;
      }
      let line = ensureTaskMarker(`- [ ] ${trimmed}`);
      line = ensureSectorInLine(line, sector);
      const parsed = parseTaskLine(line, createId(), this.tasks.length);
      if (!parsed) continue;
      // Pasted with the 🆔 of a task that's still here: this one is a new task.
      const id = this.tasks.some((t) => t.id === parsed.task.id) ? createId() : parsed.task.id;
      const blockId = this.tasks.some((t) => t.blockId === parsed.task.blockId) ? void 0 : parsed.task.blockId;
      const task = { ...parsed.task, id, blockId, created: parsed.task.created || todayIso(), sourcePath: this.filePath };
      this.tasks.push(task);
      this.insertTaskBlock(task);
      created.push(task);
    }
    if (!created.length || !(await this.save())) return 0;
    return created.filter((task) => this.tasks.some((t) => t.id === task.id)).length;
  }
  /** Opens the editor for a task or planning entry and saves what it returns. */
  /**
   * The current version of a task shown earlier. Lines without 🆔 get a new id
   * each time the file is read, so after a reload the old id no longer matches;
   * then the same title and dates identify it (only if that's unambiguous).
   */
  findCurrent(task: Task): Task | undefined {
    const byId = this.tasks.find((t) => t.id === task.id);
    if (byId) return byId;
    const same = this.tasks.filter((t) => t.title === task.title && t.due === task.due && t.start === task.start && Boolean(t.planning) === Boolean(task.planning));
    return same.length === 1 ? same[0] : void 0;
  }
  /**
   * Makes sure a task's id is written to the file (as 🆔) before something in
   * the plugin's data refers to it, like a time block. Returns false if that
   * save didn't go through.
   */
  async ensureIdInFile(id: string): Promise<boolean> {
    if (!this.idsNotInFile.has(id)) return this.tasks.some((t) => t.id === id);
    await this.save();
    return this.tasks.some((t) => t.id === id) && !this.idsNotInFile.has(id);
  }
  async editTaskInEditor(id: string) {
    const current = this.tasks.find((t) => t.id === id);
    if (!current) {
      new Notice("This entry changed in the file in the meantime. Open it again to edit it.");
      return;
    }
    let draft = cloneTask(current);
    for (;;) {
      const edit = await openTaskEditor(this.app, {
        task: draft,
        planning: current.planning === true,
        sectors: this.settings.sectors,
        knownLabels: this.knownLabels()
      });
      if (!edit) return;
      const patch: Partial<Task> = current.planning
        ? { title: edit.title, due: edit.due, start: edit.start, milestone: edit.milestone === true, precision: edit.precision || void 0 }
        : { title: edit.title, project: edit.project, due: edit.due, priority: edit.priority, labels: edit.labels, repeat: edit.repeat, repeatRaw: edit.repeatRaw };
      // The file may have been read again while the editor was open.
      const target = this.findCurrent(current);
      if (target && await this.updateTask(target.id, patch)) return;
      if (!target) new Notice("This task is no longer in the tasks file, so your changes couldn't be saved.");
      draft = { ...draft, ...patch };
    }
  }
  /** Labels to suggest in the editor: the saved registry plus every label in use. */
  knownLabels(): string[] {
    return dedupeLabels([...(this.settings.labelRegistry || []), ...this.tasks.flatMap((t) => t.labels)]).sort();
  }
  async updateTask(id: string, patch: Partial<Task>, options?: { notPostponing?: boolean }): Promise<boolean> {
    return this.updateEachTask(new Map([[id, patch]]), options);
  }
  async updateManyTasks(ids: string[], patch: Partial<Task>) {
    await this.updateEachTask(new Map(ids.map((id) => [id, patch])));
  }
  /** Applies a separate patch per task (e.g. snoozing each from its own date) in one save. */
  async updateEachTask(patches: Map<string, Partial<Task>>, options?: { notPostponing?: boolean }): Promise<boolean> {
    if (patches.size === 0) return false;
    const postponed = options?.notPostponing ? [] : this.tasks.filter((t) => patches.has(t.id) && isPostponement(t, patches.get(t.id) || {})).map((t) => ({ id: t.id, due: patches.get(t.id)?.due }));
    let changed = false;
    this.tasks = this.tasks.map((candidate) => {
      const patch = patches.get(candidate.id);
      if (!patch) return candidate;
      changed = true;
      return {
        ...candidate,
        ...patch,
        created: "created" in patch ? normalizeOptional(patch.created) : candidate.created,
        due: "due" in patch ? normalizeOptional(patch.due) : candidate.due,
        deadline: void 0,
        project: "project" in patch ? normalizeSector(patch.project) : candidate.project,
        description: void 0,
        labels: "labels" in patch ? dedupeLabels(patch.labels || []) : candidate.labels,
        attachments: [],
        sourcePath: this.filePath
      };
    });
    if (!changed) return false;
    // A dropped save changed nothing, so there is nothing to count either.
    if (!(await this.save())) return false;
    const applied = postponed.map((p) => this.tasks.find((t) => t.id === p.id && t.due === p.due)).filter((t): t is Task => Boolean(t));
    if (applied.length && this.onPostpone) this.onPostpone(applied);
    return true;
  }
  async toggleComplete(id: string) {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) return;
    if (task.completed) {
      if (this.lastCompletion?.id === id) this.lastCompletion = null;
      await this.updateTask(id, { completed: false, completedDate: void 0 });
      return;
    }
    const completion: TaskStore["lastCompletion"] = { id, title: task.title, patch: completionUndoPatch(task) };
    this.lastCompletion = completion;
    if (task.repeat) {
      const today = todayIso();
      const fromDate = task.repeat.mode === "completedDate" ? today : task.due || today;
      const nextDue = nextOccurrence(task.repeat, fromDate);
      const occurrences = [...task.completedOccurrences || [], today];
      if (isRepeatEnded(task.repeat, occurrences.length, nextDue)) {
        const saved = await this.updateTask(id, {
          completedOccurrences: occurrences,
          repeat: void 0,
          completed: true,
          completedDate: today
        });
        if (saved) this.showUndoNotice("Task completed.", () => this.undoLastCompletion());
      } else {
        // Move ⏳/🛫 along with the due date so they don't go stale (as the Tasks plugin does).
        const shift = task.due ? daysBetweenIso(task.due, nextDue) : 0;
        const saved = await this.updateTask(id, {
          completedOccurrences: occurrences,
          due: nextDue,
          scheduled: task.scheduled && shift ? shiftIsoDate(task.scheduled, shift) : task.scheduled,
          start: task.start && shift ? shiftIsoDate(task.start, shift) : task.start
        });
        if (!saved) return;
        // The line only moves on, so the completion is recorded in the plugin's data.
        completion.repeatDay = today;
        this.onRepeatDone?.(today, 1);
        this.showUndoNotice(`Recurring task rescheduled to ${formatDueDateChip(nextDue)}.`, () => this.undoLastCompletion());
      }
      return;
    }
    if (!(await this.updateTask(id, { completed: true, completedDate: todayIso() }))) return;
    this.showUndoNotice(task.repeatRaw ? `Task completed. Its repeat rule "${task.repeatRaw}" isn't supported, so there is no next date.` : "Task completed.", () => this.undoLastCompletion());
  }
  /**
   * "Skip this time" for a recurring task: moves it to its next occurrence
   * without counting the current one as done (and without counting as
   * postponing it).
   */
  async skipOccurrence(id: string) {
    const task = this.tasks.find((t) => t.id === id);
    if (!task || !task.repeat || task.completed) return;
    const today = todayIso();
    // Count from the current due date (or today, if that's later for a
    // "when done" rule), and keep going until the date is ahead of both: a
    // skip never pulls a task closer or leaves it overdue.
    const due = task.due || today;
    const fromDate = task.repeat.mode === "completedDate" && today > due ? today : due;
    let nextDue = nextOccurrence(task.repeat, fromDate);
    for (let guard = 0; (nextDue <= today || nextDue <= due) && guard < 1000; guard++) nextDue = nextOccurrence(task.repeat, nextDue);
    if (nextDue <= today) nextDue = nextOccurrence(task.repeat, today);
    if (isRepeatEnded(task.repeat, (task.completedOccurrences || []).length, nextDue)) {
      new Notice("There's no later occurrence to skip to.");
      return;
    }
    const shift = task.due ? daysBetweenIso(task.due, nextDue) : 0;
    const previous = { due: task.due, scheduled: task.scheduled, start: task.start };
    const saved = await this.updateTask(id, {
      due: nextDue,
      scheduled: task.scheduled && shift ? shiftIsoDate(task.scheduled, shift) : task.scheduled,
      start: task.start && shift ? shiftIsoDate(task.start, shift) : task.start
    }, { notPostponing: true });
    if (saved) this.showUndoNotice(`Skipped. Next time: ${formatDueDateChip(nextDue)}.`, () => this.updateTask(id, previous, { notPostponing: true }));
  }
  /** Toast after a completion or deletion, with an inline action to take it back. */
  showUndoNotice(message: string, undo: () => Promise<unknown>) {
    let notice: Notice | null = null;
    const fragment = createFragment((el) => {
      el.appendText(`${message} `);
      const link = el.createEl("a", { cls: "belki-notice-undo", text: "Undo" });
      link.addEventListener("click", (event) => {
        event.preventDefault();
        notice?.hide();
        void undo();
      });
    });
    notice = new Notice(fragment, 6e3);
  }
  /** Restores the task state captured before the most recent completion. */
  async undoLastCompletion(): Promise<boolean> {
    const last = this.lastCompletion;
    if (!last) {
      new Notice("Nothing to undo.");
      return false;
    }
    this.lastCompletion = null;
    if (!this.tasks.some((t) => t.id === last.id)) {
      new Notice("The completed task is no longer in the tasks file.");
      return false;
    }
    if (!(await this.updateTask(last.id, last.patch))) {
      this.lastCompletion = last;
      return false;
    }
    if (last.repeatDay) this.onRepeatDone?.(last.repeatDay, -1);
    new Notice(`Restored "${last.title}".`);
    return true;
  }
  /** Deletes one task the user chose to delete, with a notice that can undo it. */
  async deleteTask(id: string) {
    await this.deleteTasksWithUndo([id]);
  }
  /** Deletes one or more tasks and offers Undo, which puts all of them back where they were. */
  async deleteTasksWithUndo(ids: string[]) {
    const snapshots = ids
      .map((id) => snapshotDeletion(this.fileModel.blocks, this.tasks, id))
      .filter((s): s is DeletedTaskSnapshot => s !== null);
    const before = this.fileText();
    if (!(await this.deleteManyTasks(ids)) || !snapshots.length) return;
    this.deletionText = { before, after: this.lastKnownDiskContent ?? "" };
    this.lastDeletion = snapshots;
    const message = snapshots.length === 1 ? `Deleted "${snapshots[0].task.title}".` : `Deleted ${snapshots.length} tasks.`;
    this.showUndoNotice(message, () => this.undoLastDeletion());
  }
  /** Puts the most recently deleted task back where it was in the file. */
  async undoLastDeletion(): Promise<boolean> {
    const snapshots = (this.lastDeletion || []).filter((s) => !this.tasks.some((t) => t.id === s.task.id));
    if (!this.lastDeletion) {
      new Notice("Nothing to undo.");
      return false;
    }
    this.lastDeletion = null;
    if (!snapshots.length) return false;
    if (this.deletionText && this.lastKnownDiskContent === this.deletionText.after) {
      const { blocks, tasks } = this.parseContent(this.deletionText.before);
      this.fileModel = { blocks };
      this.tasks = tasks;
    } else {
      const restored = restoreDeletedTasks(this.fileModel.blocks, this.tasks, snapshots);
      this.fileModel.blocks = restored.blocks;
      this.tasks = restored.tasks;
    }
    if (!(await this.save())) {
      // Keep them, so Undo can be tried again on the reloaded file.
      this.lastDeletion = snapshots;
      this.showUndoNotice("Not restored yet.", () => this.undoLastDeletion());
      return false;
    }
    new Notice(snapshots.length === 1 ? `Restored "${snapshots[0].task.title}".` : `Restored ${snapshots.length} tasks.`);
    return true;
  }
  get archiveFilePath() {
    const p = this.filePath;
    return p.replace(/\.md$/i, "") + " (archive).md";
  }
  async archiveCompletedTasks(tasks: Task[], heading = `Archived ${todayIso()}`): Promise<boolean> {
    if (!tasks.length) return false;
    const file = await this.ensureFile(this.archiveFilePath);
    if (!file) return false;
    // Lines from an earlier try, whose removal from the tasks file didn't go
    // through, are already there.
    const archived = new Set((await this.app.vault.read(file)).split(/\r?\n/));
    const lines = tasks.map((t) => serializeTaskLine({ ...t, indent: void 0 })).filter((line) => !archived.has(line));
    if (!lines.length) return true;
    const block = `

## ${heading}
${lines.join("\n")}
`;
    try {
      await this.app.vault.append(file, block);
      return true;
    } catch (error) {
      console.warn("[belki] Could not append to archive file.", error, { path: this.archiveFilePath });
      return false;
    }
  }
  /** Lines nested under a task that's being removed move up to its level, so they don't end up under another one. */
  outdentChildren(removed: Set<string>) {
    const byId = new Map(this.tasks.map((t) => [t.id, t]));
    const blocks = this.fileModel.blocks;
    const indentOf = (b: FileBlock) => b.type === "task" ? byId.get(b.taskId)?.indent || "" : (/^\s*/.exec(b.line || "") || [""])[0];
    const isBlank = (b: FileBlock) => b.type === "raw" && !(b.line || "").trim();
    blocks.forEach((block, i) => {
      if (block.type !== "task" || !removed.has(block.taskId)) return;
      const own = indentOf(block);
      let child: string | null = null;
      for (let j = i + 1; j < blocks.length; j++) {
        const b = blocks[j];
        if (isBlank(b)) continue;
        const indent = indentOf(b);
        if (indent.length <= own.length) break;
        child ??= indent;
        if (!indent.startsWith(child)) continue;
        const task = b.type === "task" ? byId.get(b.taskId) : void 0;
        if (task) task.indent = own + indent.slice(child.length);
        else blocks[j] = { ...b, line: own + (b.line || "").slice(child.length) };
      }
    });
  }
  /** Returns false when the tasks are still in the file. */
  async deleteManyTasks(ids: string[]): Promise<boolean> {
    const idSet = new Set(ids);
    if (!this.tasks.some((t) => idSet.has(t.id))) return false;
    this.outdentChildren(idSet);
    this.tasks = this.tasks.filter((t) => !idSet.has(t.id)).map((t, index) => ({ ...t, order: index }));
    this.fileModel.blocks = this.fileModel.blocks.filter(
      (b) => b.type !== "task" || !idSet.has(b.taskId)
    );
    return this.save();
  }
  /** Move all tasks of one sector to another (UI "rename project"). */
  /** How many tasks (open and completed) carry this sector tag — the ones a rename rewrites. */
  countTasksInSector(tag: string): number {
    const lower = (tag || "").trim().toLowerCase();
    return this.tasks.filter((task) => {
      const current = normalizeTaskProject(task.project);
      return Boolean(current) && current.toLowerCase() === lower;
    }).length;
  }
  /** Returns false when the file wasn't changed. */
  async renameProject(oldName: string, newName: string): Promise<boolean> {
    const oldLower = (oldName || "").trim().toLowerCase();
    const newTag = (newName || "").trim();
    this.tasks = this.tasks.map((task) => {
      const current = normalizeTaskProject(task.project);
      return current && current.toLowerCase() === oldLower ? { ...task, project: newTag } : task;
    });
    return this.save();
  }
  async rescheduleOverdueToToday() {
    const today = todayIso();
    let changed = false;
    this.tasks = this.tasks.map((task) => {
      if (!task.completed && task.due && task.due < today) {
        changed = true;
        return { ...task, due: today };
      }
      return task;
    });
    if (changed) await this.save();
  }
  async normalizeLabels() {
    this.tasks = this.tasks.map((task) => ({ ...task, labels: dedupeLabels(task.labels.map(repairDotlessI)) }));
    await this.save();
  }
  // --- Removed-feature shims (kept for view compatibility) -----------------
  async migrateOldTaskFile() {
    return 0;
  }
  async resetAndSeedDemoData() {
    return 0;
  }
  // --- Persistence ---------------------------------------------------------
  /** The tasks file as the plugin would write it now. */
  fileText(): string {
    const tasksById = new Map(this.tasks.map((t) => [t.id, t]));
    const out: string[] = [];
    for (const block of this.fileModel.blocks) {
      if (block.type === "raw") {
        out.push(block.line || "");
      } else {
        const task = tasksById.get(block.taskId);
        if (task) out.push(serializeTaskLine(task));
      }
    }
    return out.join("\n");
  }
  /** Writes the file. False when nothing was written (the notice says why). */
  async save(): Promise<boolean> {
    if (!this.loaded) {
      // Still starting up: the list in memory isn't the file yet. Read the file
      // and drop this change rather than overwrite every task with it.
      new Notice("The tasks file is still loading. Please try again in a moment.");
      await this.load();
      return false;
    }
    const file = await this.ensureFile(this.filePath);
    if (!file) {
      new Notice("Could not write the tasks file. Check its path in the settings.");
      // Drop the change here too, or trying again would add it twice.
      await this.load();
      return false;
    }
    const content = this.fileText();
    this.writing = true;
    let conflict = false;
    try {
      await this.app.vault.process(file, (diskContent) => {
        // Not read before (it was missing): anything in it now came from elsewhere.
        if (diskContent !== (this.lastKnownDiskContent ?? "")) {
          conflict = true;
          return diskContent;
        }
        return content;
      });
    } finally {
      this.writing = false;
    }
    if (conflict) {
      new Notice("Tasks file changed on disk (sync or external edit). Reloaded the latest version \u2014 your last action was not applied, please retry.");
      await this.load();
      return false;
    }
    this.lastKnownDiskContent = content;
    const reparsed = this.parseContent(content);
    this.fileModel = { blocks: reparsed.blocks };
    this.tasks = reparsed.tasks;
    this.notify();
    return true;
  }
  notify() {
    for (const listener of this.listeners) listener();
  }
  /** The first note a task's title links to that exists. */
  linkedNote(task: Task): TFile | null {
    for (const name of linkedNoteNames(task.title)) {
      const file = this.app.metadataCache.getFirstLinkpathDest(name, this.filePath);
      if (file) return file;
    }
    return null;
  }
  /** Open tasks whose title links to the note at `path` (for "Linked to this note"). */
  tasksLinkingTo(path: string): Task[] {
    return this.getTasks().filter((task) => !task.completed && linkedNoteNames(task.title).some((name) => this.app.metadataCache.getFirstLinkpathDest(name, this.filePath)?.path === path));
  }
  /**
   * "Create note" on a task: makes a note named after the task (or reuses one
   * with that name), turns the task title into a link to it, and opens it.
   * When the title already links to an existing note, that note is opened.
   */
  async createNoteForTask(id: string) {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) return;
    const existing = this.linkedNote(task);
    if (existing) {
      await this.app.workspace.getLeaf("tab").openFile(existing);
      return;
    }
    const name = noteNameFromTitle(task.title);
    if (!name) {
      new Notice("This task's title can't be used as a note name.");
      return;
    }
    let file = this.app.metadataCache.getFirstLinkpathDest(name, this.filePath);
    if (!file) {
      const tasksFolder = this.filePath.includes("/") ? this.filePath.slice(0, this.filePath.lastIndexOf("/")) : "";
      const folder = (this.settings.notesFolder || tasksFolder).replace(/^\/+|\/+$/g, "");
      const path = normalizePath(folder ? `${folder}/${name}.md` : `${name}.md`);
      const atPath = this.app.vault.getAbstractFileByPath(path);
      if (atPath instanceof TFile) {
        file = atPath;
      } else {
        if (!(await this.ensureParentFolders(path))) return;
        try {
          file = await this.app.vault.create(path, await this.noteContent(task.title, path));
        } catch (error) {
          console.warn("[belki] Could not create note.", error, { path });
          new Notice(`Could not create "${path}".`);
          return;
        }
      }
    }
    // Link by the name Obsidian resolves from the tasks file (shortest unique path).
    const linkName = this.app.metadataCache.fileToLinktext(file, this.filePath, true);
    await this.updateTask(id, { title: titleAsLink(task.title, linkName) });
    await this.app.workspace.getLeaf("tab").openFile(file);
  }
  /** A new note's text: the template if one is set and readable, else a link back to the tasks file. */
  async noteContent(title: string, notePath: string): Promise<string> {
    const tasksFile = this.app.vault.getAbstractFileByPath(this.filePath);
    const tasksLink = tasksFile instanceof TFile ? this.app.fileManager.generateMarkdownLink(tasksFile, notePath) : "";
    const templatePath = (this.settings.noteTemplate || "").trim();
    if (templatePath) {
      const withExt = normalizePath(/\.md$/i.test(templatePath) ? templatePath : `${templatePath}.md`);
      const template = this.app.vault.getAbstractFileByPath(withExt);
      if (template instanceof TFile) {
        return fillNoteTemplate(await this.app.vault.read(template), { title, date: todayIso(), tasks: tasksLink });
      }
      new Notice(`Note template "${withExt}" not found; created the note without it.`);
    }
    return tasksLink ? `Task in ${tasksLink}\n\n` : "";
  }
  // --- File helpers --------------------------------------------------------
  async ensureFile(path: string): Promise<TFile | null> {
    const normalizedPath = normalizePath(path);
    const existing = this.app.vault.getAbstractFileByPath(normalizedPath);
    if (existing instanceof TFile) return existing;
    if (existing) {
      this.warnWrongType(normalizedPath, existing);
      return null;
    }
    const parentReady = await this.ensureParentFolders(normalizedPath);
    if (!parentReady) return null;
    try {
      return await this.app.vault.create(normalizedPath, "");
    } catch (error) {
      const created = this.app.vault.getAbstractFileByPath(normalizedPath);
      if (created instanceof TFile) return created;
      console.warn("[belki] Could not create tasks file.", error, { path: normalizedPath });
      return null;
    }
  }
  async ensureParentFolders(path: string): Promise<boolean> {
    const parts = normalizePath(path).split("/");
    parts.pop();
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      const existing = this.app.vault.getAbstractFileByPath(current);
      if (existing instanceof TFolder) continue;
      if (existing) {
        this.warnWrongType(current, existing);
        return false;
      }
      try {
        await this.app.vault.createFolder(current);
      } catch (error) {
        const after = this.app.vault.getAbstractFileByPath(current);
        const alreadyExists = /already exists/i.test(String((error as Error | null)?.message ?? error));
        if (after instanceof TFolder || alreadyExists) {
          continue;
        }
        console.warn("[belki] Could not create folder.", error, { path: current });
        return false;
      }
    }
    return true;
  }
  warnWrongType(path: string, existing: unknown) {
    const key = `wrong-type:${path}`;
    if (this.warnedStorageIssues.has(key)) return;
    this.warnedStorageIssues.add(key);
    const kind = existing instanceof TFolder ? "folder" : "something";
    new Notice(`"${path}" is a ${kind}, not a usable tasks file. Change the path in the settings.`);
  }
};
/** A deleted task plus where its line sat in the file, so undo can put it back. */
export interface DeletedTaskSnapshot {
  task: Task;
  blockIndex: number;
  /** The block just above the task's line (null when it was the first line). */
  prevBlock: FileBlock | null;
  taskIndex: number;
}
function sameBlock(a: FileBlock, b: FileBlock): boolean {
  return a.type === b.type && (a.type === "task" ? a.taskId === b.taskId : a.line === b.line);
}
export function snapshotDeletion(blocks: FileBlock[], tasks: Task[], id: string): DeletedTaskSnapshot | null {
  const taskIndex = tasks.findIndex((t) => t.id === id);
  const blockIndex = blocks.findIndex((b) => b.type === "task" && b.taskId === id);
  if (taskIndex < 0 || blockIndex < 0) return null;
  return {
    task: cloneTask(tasks[taskIndex]),
    blockIndex,
    prevBlock: blockIndex > 0 ? { ...blocks[blockIndex - 1] } : null,
    taskIndex
  };
}
/**
 * Re-inserts a deleted task. If the file is unchanged since the delete, the
 * line goes back to its exact index. If lines were added or removed in the
 * meantime, it goes right below the line that used to precede it (nearest
 * match to the old position), so it stays under the same heading.
 */
export function reinsertDeletedTask(blocks: FileBlock[], tasks: Task[], snapshot: DeletedTaskSnapshot): { blocks: FileBlock[]; tasks: Task[] } {
  let at = Math.min(snapshot.blockIndex, blocks.length);
  const prev = snapshot.prevBlock;
  if (!prev) {
    at = 0;
  } else if (!(at > 0 && sameBlock(blocks[at - 1], prev))) {
    let best = -1;
    blocks.forEach((block, i) => {
      if (sameBlock(block, prev) && (best < 0 || Math.abs(i + 1 - at) < Math.abs(best + 1 - at))) best = i;
    });
    if (best >= 0) at = best + 1;
  }
  const taskBlock: FileBlock = { type: "task", taskId: snapshot.task.id };
  const nextBlocks = [...blocks.slice(0, at), taskBlock, ...blocks.slice(at)];
  const ti = Math.min(snapshot.taskIndex, tasks.length);
  const nextTasks = [...tasks.slice(0, ti), snapshot.task, ...tasks.slice(ti)].map((t, index) => ({ ...t, order: index }));
  return { blocks: nextBlocks, tasks: nextTasks };
}
/**
 * Puts several deleted tasks back. Snapshots were taken before the delete, so
 * restoring them top to bottom gives each one its old neighbours back.
 */
export function restoreDeletedTasks(blocks: FileBlock[], tasks: Task[], snapshots: DeletedTaskSnapshot[]): { blocks: FileBlock[]; tasks: Task[] } {
  let state = { blocks, tasks };
  for (const snapshot of [...snapshots].sort((a, b) => a.blockIndex - b.blockIndex)) {
    state = reinsertDeletedTask(state.blocks, state.tasks, snapshot);
  }
  return state;
}
/** "- [ ] Buy milk", "* Buy milk", "3. Buy milk" → "Buy milk". */
export function stripListMarker(line: string): string {
  return line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "").replace(/^\s*\[[ xX]\]\s+/, "");
}
export function isPlanningHeading(line?: string): boolean {
  return /^##\s+planning\s*$/i.test((line || "").trim());
}
/** Sort key for the Planning section: first day; quarter and month entries before day entries; then last day. */
export function planningSortKey(task: Task): string {
  const rank = task.precision === "quarter" ? 0 : task.precision === "month" ? 1 : 2;
  return `${task.start || task.due || ""}|${rank}|${task.due || ""}`;
}
/** The fields toggleComplete may change, captured so a completion can be taken back. */
export function completionUndoPatch(task: Task): Partial<Task> {
  return {
    completed: task.completed,
    status: task.status,
    completedDate: task.completedDate,
    due: task.due,
    scheduled: task.scheduled,
    start: task.start,
    repeat: task.repeat ? { ...task.repeat } : void 0,
    completedOccurrences: task.completedOccurrences ? [...task.completedOccurrences] : void 0
  };
}
export function normalizeOptional(value?: string): string | undefined {
  const trimmed = (value || "").trim();
  return trimmed ? trimmed : void 0;
}
export function normalizeSector(value?: string): string | undefined {
  const v = (value || "").trim();
  if (!v || v === INBOX_SECTOR) return void 0;
  const match = SECTOR_TAGS.find((s) => s.toLowerCase() === v.toLowerCase());
  return match || void 0;
}
export function createId(): string {
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
export function cloneTask(task: Task): Task {
  return {
    ...task,
    labels: [...task.labels],
    attachments: [...task.attachments],
    completedOccurrences: task.completedOccurrences ? [...task.completedOccurrences] : void 0,
    extraProperties: task.extraProperties.map((p) => ({ ...p })),
    repeat: task.repeat ? { ...task.repeat } : void 0
  };
}
