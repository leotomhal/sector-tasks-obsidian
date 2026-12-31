import { Notice, Plugin, TAbstractFile } from "obsidian";
import type { BelkiSettings, Task } from "./types";
import { TaskBoardView, VIEW_TYPE_BELKI } from "./views/TaskBoardView";
import { TodaySidebarView, VIEW_TYPE_BELKI_TODAY } from "./views/TodaySidebarView";
import { addDaysIso, isIsoDate, todayIso } from "./dateUtils";
import { dedupeLabels, normalizeLabelName, repairDotlessI } from "./labels";
import { cleanProjectName, uniqueRealProjects } from "./projects";
import { nextOccurrence } from "./repeatUtils";
import { findWaitingSector, normalizeReviewSession } from "./review";
import { reconcileWaitingSince } from "./waiting";
import { reconcileSectorSince, stuckWeeks } from "./stale";
import { eventsOnDay, parseIcs } from "./calendar";
import { CalendarService } from "./calendarService";
import { firstDayInYear, entriesForYear, isMissedMilestone, upcomingEntries } from "./planning";
import { formFromRule, ruleFromForm } from "./recurrenceForm";
import { buildReviewSummary, snapshotForReview } from "./reviewSummary";
import { BelkiSettingTab, DEFAULT_SETTINGS, normalizeAutoDeleteDays, normalizeDataFolderPath, normalizeFontOption, normalizeIcons, normalizeLabelColorMap, normalizeLabelRegistry, normalizeOverdueRange, normalizeReviewNotesFolder, normalizeOptionalPath, normalizeRowLayout, normalizeSortMode, normalizeStartView, normalizeThemeColors, normalizeVisualStyle, normalizeThemePreset, normalizeWaitingHighlightDays, normalizeWaitingSince, normalizeSectorSince, normalizeStuckWeeks, normalizePostponeAsk, normalizePostponeCounts, normalizeWeeklyIntention, normalizeCalendars, normalizeHour, normalizeTimeBlocks } from "./settings";
import { bundledReleaseNotes, compareVersions, parseChangelog, releaseNotesSince } from "./changelog";
import { ReleaseNotesModal } from "./views/ReleaseNotesModal";
import { BrainDumpModal, brainDumpLines } from "./views/BrainDumpModal";
import { AbsenceModal } from "./views/AbsenceModal";
import { planAbsence } from "./absence";
import { PostponeModal, editWeeklyIntention, longTermSector } from "./views/NudgeModals";
import { intentionIsCurrent, isPostponement, prunePostponeCounts } from "./postpone";
import { dateForWords, extractDateWords } from "./dateWords";
import { normalizeTaskProject } from "./projects";
import { fillNoteTemplate, linkedNoteName, linkedNoteNames, noteNameFromTitle, titleAsLink } from "./notes";
import { layoutLanes, taskDueForEvent } from "./views/dayPlan";
import { TaskStore, completionUndoPatch, stripListMarker, reinsertDeletedTask, restoreDeletedTasks, snapshotDeletion } from "./taskStore";
import { applySectorSettings, hasTaskMarker, ordinal, ensureSectorInLine, ensureTaskMarker, extractTags, normalizeSectors, parseTaskLine, parseTasksRecurrence, serializeTaskLine, serializeTasksRecurrence } from "./tasksFormat";

export default class BelkiPlugin extends Plugin {
  settings: BelkiSettings;
  store: TaskStore;
  reloadDebounceTimer: number | null = null;
  seedWaitingFromCreated = false;
  calendar: CalendarService;
  /** Unsaved brain-dump text, kept while Obsidian runs so closing the window by accident loses nothing. */
  brainDumpDraft = "";
  async onload() {
    const hadSettings = await this.loadSettings();
    this.store = new TaskStore(this.app, this.settings);
    this.calendar = new CalendarService(this.app, this.settings, `${this.manifest.dir}/calendar-cache.json`);
    // Registered before any view subscribes, so views render with the updated record.
    this.store.subscribe(() => this.syncWaitingSince());
    this.store.onPostpone = (tasks) => this.recordPostponements(tasks);
    this.store.onRepeatDone = (day, delta) => {
      const oldest = addDaysIso(-60);
      const done = Object.fromEntries(Object.entries(this.settings.repeatDone).filter(([d]) => d >= oldest));
      done[day] = Math.max(0, (done[day] || 0) + delta);
      this.settings.repeatDone = done;
      void this.saveSettings();
    };
    this.registerView(
      VIEW_TYPE_BELKI,
      (leaf) => new TaskBoardView(leaf, this.store, this.settings, () => this.saveSettings(), this.calendar)
    );
    this.registerView(
      VIEW_TYPE_BELKI_TODAY,
      (leaf) => new TodaySidebarView(leaf, this.store, this.settings, this.calendar, () => this.saveSettings())
    );
    // Obsidian remembers ribbon items by this title (hidden ones, and the phone's
    // quick access item), so it must not change.
    this.addRibbonIcon("check-circle-2", `Open ${this.manifest.name}`, () => {
      void this.activateView();
    });
    this.addCommand({
      id: "show-release-notes",
      name: "Show release notes",
      icon: "scroll-text",
      callback: () => {
        this.openReleaseNotes();
      }
    });
    // Read the tasks file once the vault is indexed, as Obsidian recommends: before
    // that, the file can look missing. "create" fires for every file while the
    // vault loads, so that listener starts here too.
    this.app.workspace.onLayoutReady(() => {
      void this.initializeStore();
      this.registerEvent(
        this.app.vault.on("create", (file) => {
          void this.refreshIfTaskFile(file);
        })
      );
      void this.showReleaseNotesIfUpdated(!hadSettings);
      // Calendars: show the cached events right away, then fetch fresh ones.
      void this.calendar.loadCache().then(() => this.calendar.refresh());
    });
    // Once a minute: redraw after midnight, move the timeline's "now" line, and
    // check whether a calendar refresh is due.
    let day = todayIso();
    this.registerInterval(window.setInterval(() => {
      if (todayIso() !== day) {
        day = todayIso();
        this.refreshBelkiViews();
      } else {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_BELKI)) {
          if (leaf.view instanceof TaskBoardView) leaf.view.updateNowLine();
        }
      }
      if (this.calendar.refreshDue(this.settings.calendarRefreshMinutes)) void this.calendar.refresh();
    }, 60000));
    this.addCommand({
      id: "refresh-calendars",
      name: "Refresh calendars",
      icon: "refresh-cw",
      checkCallback: (checking) => {
        if (!this.settings.calendarsEnabled) return false;
        if (!checking) void this.calendar.refresh();
        return true;
      }
    });
    this.addCommand({
      id: "open",
      name: "Open",
      icon: "check-circle-2",
      callback: () => {
        void this.activateView();
      }
    });
    this.addCommand({
      id: "normalize-labels",
      name: "Normalize labels",
      icon: "tags",
      callback: async () => {
        await this.store.normalizeLabels();
        this.settings.labelColors = normalizeLabelColorMap(this.settings.labelColors);
        this.settings.labelRegistry = normalizeLabelRegistry([
          ...this.settings.labelRegistry,
          ...Object.keys(this.settings.labelColors)
        ]);
        await this.saveSettings();
        new Notice("Labels normalized.");
      }
    });
    this.addCommand({
      id: "quick-add-task",
      name: "Quick add task to inbox",
      icon: "plus-circle",
      callback: () => {
        void this.store.createTaskInEditor(void 0).then(() => this.refreshBelkiViews());
      }
    });
    this.addRibbonIcon("brain", "Brain dump to inbox", () => {
      this.openBrainDump();
    });
    this.addCommand({
      id: "brain-dump",
      name: "Brain dump to inbox",
      icon: "brain",
      callback: () => {
        this.openBrainDump();
      }
    });
    this.addCommand({
      id: "selection-to-inbox",
      name: "Add selected lines to inbox",
      icon: "inbox",
      editorCheckCallback: (checking, editor, ctx) => {
        const lines = brainDumpLines(editor.getSelection());
        const inTasksFile = ctx.file ? this.store.isTaskStorageFile(ctx.file.path) : false;
        if (!lines.length || inTasksFile) return false;
        if (!checking) {
          void this.store.createTasksFromLines(lines).then((saved) => {
            if (saved > 0) new Notice(saved === 1 ? "1 task added to the inbox." : `${saved} tasks added to the inbox.`);
            this.refreshBelkiViews();
          });
        }
        return true;
      }
    });
    this.addCommand({
      id: "plan-absence",
      name: "Plan an absence (holiday mode)",
      icon: "palmtree",
      callback: () => {
        new AbsenceModal(this.app, this.store.getTasks(), async (patches, previous) => {
          await this.store.updateEachTask(patches, { notPostponing: true });
          const moved = [...patches.keys()].filter((id) => this.store.getTasks().some((t) => t.id === id && t.due === patches.get(id)?.due)).length;
          if (!moved) return;
          this.store.showUndoNotice(`Moved ${moved} task${moved === 1 ? "" : "s"} past your absence.`, () => this.store.updateEachTask(previous, { notPostponing: true }));
        }).open();
      }
    });
    this.addCommand({
      id: "weekly-intention",
      name: "Set intention for the week",
      icon: "target",
      callback: () => {
        this.askWeeklyIntention();
      }
    });
    this.addCommand({
      id: "open-today-sidebar",
      name: "Open today sidebar",
      icon: "calendar-check",
      callback: () => {
        void this.activateTodaySidebar();
      }
    });
    this.addCommand({
      id: "open-search",
      name: "Open search",
      icon: "search",
      callback: () => {
        void this.activateView("search");
      }
    });
    this.addCommand({
      id: "undo-last-completion",
      name: "Undo last completed task",
      icon: "undo-2",
      callback: () => {
        void this.store.undoLastCompletion();
      }
    });
    this.addCommand({
      id: "cleanup-completed-tasks",
      name: "Clean up completed tasks now",
      icon: "archive",
      callback: () => {
        void this.pruneCompletedTasks(true);
      }
    });
    this.addSettingTab(new BelkiSettingTab(this.app, this));
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        void this.refreshIfTaskFile(file);
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (this.store.isTaskStorageFile(oldPath)) {
          // Follow the file, so moving it doesn't empty the board.
          void this.followTasksFile(file.path);
        } else if (this.store.isTaskStorageFile(file.path)) {
          this.scheduleReload();
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (this.store.isTaskStorageFile(file.path)) {
          this.scheduleReload();
        }
      })
    );
  }
  onunload() {
    if (this.reloadDebounceTimer !== null) {
      window.clearTimeout(this.reloadDebounceTimer);
    }
  }
  /** "Not today": count moves to a later date; after enough of them, ask what to do. */
  recordPostponements(tasks: Task[]) {
    const limit = this.settings.postponeAsk;
    if (!limit) return;
    const counts = this.settings.postponeCounts;
    let ask: Task | null = null;
    for (const task of tasks) {
      counts[task.id] = (counts[task.id] || 0) + 1;
      if (counts[task.id] >= limit && tasks.length === 1) ask = task;
    }
    void this.saveSettings();
    if (!ask) return;
    const task = ask;
    const reset = () => {
      delete this.settings.postponeCounts[task.id];
      void this.saveSettings();
    };
    const longTerm = longTermSector(this.settings.sectors);
    new PostponeModal(this.app, task, counts[task.id], {
      smaller: () => {
        reset();
        void this.store.editTaskInEditor(task.id);
      },
      dropDate: () => {
        reset();
        void this.store.updateTask(task.id, { due: void 0 });
      },
      longTerm: longTerm && normalizeTaskProject(task.project)?.toLowerCase() !== longTerm.tag.toLowerCase() ? {
        label: longTerm.label,
        move: () => {
          reset();
          void this.store.updateTask(task.id, { project: longTerm.tag });
        }
      } : void 0,
      keep: reset
    }).open();
  }
  /** The weekly intention dialog; an empty answer clears it. */
  askWeeklyIntention() {
    editWeeklyIntention(this.app, this.settings, () => this.saveSettings(), () => this.refreshBelkiViews());
  }
  openBrainDump() {
    new BrainDumpModal(
      this.app,
      this.brainDumpDraft,
      async (lines) => {
        const saved = await this.store.createTasksFromLines(lines, void 0, { dateWords: true });
        this.refreshBelkiViews();
        return saved;
      },
      (text) => {
        this.brainDumpDraft = text;
      }
    ).open();
  }
  /** Loads settings; returns false when there was no saved data yet (a fresh install). */
  async loadSettings(): Promise<boolean> {
    const raw: unknown = await this.loadData();
    const saved = toSettingsData(raw);
    const next: BelkiSettings = {
      ...DEFAULT_SETTINGS,
      ...saved,
      dataFolderPath: normalizeDataFolderPath(saved == null ? void 0 : saved.dataFolderPath),
      sectors: normalizeSectors(saved == null ? void 0 : saved.sectors),
      icons: normalizeIcons(saved == null ? void 0 : saved.icons),
      projectColors: {
        ...DEFAULT_SETTINGS.projectColors,
        ...saved == null ? void 0 : saved.projectColors
      },
      labelColors: normalizeLabelColorMap({
        ...DEFAULT_SETTINGS.labelColors,
        ...saved == null ? void 0 : saved.labelColors
      }),
      labelRegistry: normalizeLabelRegistry([
        ...DEFAULT_SETTINGS.labelRegistry,
        ...(saved == null ? void 0 : saved.labelRegistry) || [],
        ...Object.keys((saved == null ? void 0 : saved.labelColors) || {})
      ]),
      sortMode: normalizeSortMode(saved == null ? void 0 : saved.sortMode),
      defaultOverdueRange: normalizeOverdueRange(saved == null ? void 0 : saved.defaultOverdueRange),
      autoDeleteCompletedAfterDays: normalizeAutoDeleteDays(saved == null ? void 0 : saved.autoDeleteCompletedAfterDays),
      uiFont: normalizeFontOption(saved == null ? void 0 : saved.uiFont),
      taskTitleFont: normalizeFontOption(saved == null ? void 0 : saved.taskTitleFont),
      taskDescriptionFont: normalizeFontOption(saved == null ? void 0 : saved.taskDescriptionFont),
      labelFont: normalizeFontOption(saved == null ? void 0 : saved.labelFont),
      themePreset: normalizeThemePreset(saved == null ? void 0 : saved.themePreset),
      themeColors: normalizeThemeColors(saved == null ? void 0 : saved.themeColors),
      rowLayout: normalizeRowLayout(saved == null ? void 0 : saved.rowLayout),
      startView: normalizeStartView(saved == null ? void 0 : saved.startView),
      visualStyle: normalizeVisualStyle(saved == null ? void 0 : saved.visualStyle),
      showReleaseNotes: (saved == null ? void 0 : saved.showReleaseNotes) !== false,
      lastSeenVersion: typeof (saved == null ? void 0 : saved.lastSeenVersion) === "string" ? saved.lastSeenVersion : "",
      reviewSession: normalizeReviewSession(saved == null ? void 0 : saved.reviewSession),
      waitingSince: normalizeWaitingSince(saved == null ? void 0 : saved.waitingSince),
      waitingHighlightDays: normalizeWaitingHighlightDays(saved == null ? void 0 : saved.waitingHighlightDays),
      sectorSince: normalizeSectorSince(saved == null ? void 0 : saved.sectorSince),
      repeatDone: normalizePostponeCounts(saved == null ? void 0 : saved.repeatDone),
      postponeAsk: normalizePostponeAsk(saved == null ? void 0 : saved.postponeAsk),
      postponeCounts: normalizePostponeCounts(saved == null ? void 0 : saved.postponeCounts),
      weeklyIntentionEnabled: (saved == null ? void 0 : saved.weeklyIntentionEnabled) !== false,
      weeklyIntention: normalizeWeeklyIntention(saved == null ? void 0 : saved.weeklyIntention),
      stuckWeeks: normalizeStuckWeeks(saved == null ? void 0 : saved.stuckWeeks),
      reviewNotes: (saved == null ? void 0 : saved.reviewNotes) === true,
      focusSection: (saved == null ? void 0 : saved.focusSection) === true,
      calendarsEnabled: (saved == null ? void 0 : saved.calendarsEnabled) === true,
      calendars: normalizeCalendars(saved == null ? void 0 : saved.calendars),
      calendarRefreshMinutes: Math.max(5, normalizeAutoDeleteDays(saved == null ? void 0 : saved.calendarRefreshMinutes) || 30),
      timeBlocking: (saved == null ? void 0 : saved.timeBlocking) === true,
      upcomingWeekView: (saved == null ? void 0 : saved.upcomingWeekView) === true,
      planWeekAfterReview: (saved == null ? void 0 : saved.planWeekAfterReview) !== false,
      dateWords: (saved == null ? void 0 : saved.dateWords) !== false,
      dayStartHour: normalizeHour(saved == null ? void 0 : saved.dayStartHour, 8),
      dayEndHour: normalizeHour(saved == null ? void 0 : saved.dayEndHour, 18),
      timeBlocks: normalizeTimeBlocks(saved == null ? void 0 : saved.timeBlocks),
      planningEnabled: (saved == null ? void 0 : saved.planningEnabled) !== false,
      archivePastPlanning: (saved == null ? void 0 : saved.archivePastPlanning) !== false,
      reviewNotesFolder: normalizeReviewNotesFolder(saved == null ? void 0 : saved.reviewNotesFolder),
      notesFolder: normalizeOptionalPath(saved == null ? void 0 : saved.notesFolder),
      noteTemplate: normalizeOptionalPath(saved == null ? void 0 : saved.noteTemplate)
    };
    // No record yet (first run with this feature): seed tasks that are already
    // waiting from their created date instead of starting them all at today.
    if (!saved || saved.waitingSince === void 0) this.seedWaitingFromCreated = true;
    if (this.settings) {
      // The store, the views, and the settings tab all hold this object by
      // reference, so a reload has to update it in place, not replace it.
      Object.assign(this.settings, next);
    } else {
      this.settings = next;
    }
    applySectorSettings(this.settings.sectors);
    return raw != null;
  }
  syncWaitingSince() {
    const waiting = findWaitingSector(this.settings.sectors);
    const next = reconcileWaitingSince(
      this.settings.waitingSince,
      this.store.getTasks(),
      waiting ? waiting.tag : null,
      todayIso(),
      this.seedWaitingFromCreated
    );
    if (this.store.getTasks().length > 0) this.seedWaitingFromCreated = false;
    const stays = reconcileSectorSince(this.settings.sectorSince, this.store.getTasks(), todayIso());
    if (stays) this.settings.sectorSince = stays;
    const counts = prunePostponeCounts(this.settings.postponeCounts, this.store.getTasks());
    if (counts) this.settings.postponeCounts = counts;
    if (!next && !stays && !counts) return;
    if (next) this.settings.waitingSince = next;
    void this.saveSettings();
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
  /**
   * Once per new version, show what changed since the version last seen in
   * this vault. A fresh install shows nothing; it only records the version.
   */
  async showReleaseNotesIfUpdated(freshInstall: boolean) {
    const current = this.manifest.version;
    const lastSeen = this.settings.lastSeenVersion;
    if (lastSeen === current) return;
    // An older copy of the plugin on another synced device: leave the newer
    // record alone, or the newer device would show the same notes again.
    if (lastSeen && compareVersions(current, lastSeen) < 0) return;
    if (!freshInstall && this.settings.showReleaseNotes) {
      const entries = releaseNotesSince(bundledReleaseNotes(), lastSeen, current);
      if (entries.length > 0) new ReleaseNotesModal(this.app, entries).open();
    }
    this.settings.lastSeenVersion = current;
    await this.saveSettings();
  }
  openReleaseNotes() {
    const entries = bundledReleaseNotes();
    const entry = entries.find((e) => e.version === this.manifest.version) || entries[0];
    if (!entry) {
      new Notice("No release notes found.");
      return;
    }
    new ReleaseNotesModal(this.app, [entry]).open();
  }
  // data.json changed outside this app instance, e.g. synced from another
  // device. Without this, the stale in-memory settings would overwrite the
  // synced ones on the next save (a review in progress, renamed sectors, ...).
  async onExternalSettingsChange() {
    await this.loadSettings();
    // Sector tags and the tasks file path both affect how tasks are read.
    await this.reloadTasks();
    this.refreshBelkiViews();
  }
  async reloadTasks() {
    try {
      await this.store.reloadFromDisk();
    } catch (error) {
      new Notice("Could not reload the tasks file.");
      console.error(error);
    }
  }
  /** The tasks file was moved or renamed in Obsidian: use the new path, and take its archive note along. */
  async followTasksFile(newPath: string) {
    const oldArchive = this.store.archiveFilePath;
    this.settings.tasksFilePath = newPath;
    await this.saveSettings();
    this.scheduleReload();
    // Moving a whole folder moves the archive by itself; wait for that first.
    window.setTimeout(() => {
      const archive = this.app.vault.getFileByPath(oldArchive);
      const target = this.store.archiveFilePath;
      if (!archive || this.store.filePath !== newPath || this.app.vault.getAbstractFileByPath(target)) return;
      void this.app.fileManager.renameFile(archive, target).catch((error) => console.warn("[belki] Could not move the archive note.", error));
    }, 1000);
  }
  async pruneCompletedTasks(manual = false) {
    const days = this.settings.autoDeleteCompletedAfterDays;
    if (!Number.isInteger(days) || days <= 0) {
      if (manual) {
        new Notice("Auto-delete is off. Set a number of days in the settings first.");
      }
      return;
    }
    const cutoff = addDaysIso(-days);
    const completed = this.store.getTasks().filter((t) => t.completed);
    const tasks = completed.filter((t) => isIsoDate(t.completedDate) && t.completedDate < cutoff);
    if (!tasks.length) {
      if (manual) {
        const noDate = completed.filter((t) => !isIsoDate(t.completedDate)).length;
        const extra = noDate ? ` (${noDate} completed task${noDate === 1 ? "" : "s"} without a ✅ date are never removed)` : "";
        new Notice(`Nothing to clean up: no completed tasks older than ${days} days${extra}.`);
      }
      return;
    }
    const archived = await this.store.archiveCompletedTasks(tasks);
    if (!archived) {
      new Notice("Could not write the archive file, so completed tasks were kept.");
      return;
    }
    // Not removed (the notice says why): the next start tries again.
    if (!(await this.store.deleteManyTasks(tasks.map((t) => t.id)))) return;
    this.refreshBelkiViews();
    new Notice(`Archived and removed ${tasks.length} completed task${tasks.length === 1 ? "" : "s"} older than ${days} days.`);
  }
  refreshBelkiViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_BELKI)) {
      const view = leaf.view;
      if (view instanceof TaskBoardView) {
        view.refresh();
      }
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_BELKI_TODAY)) {
      const view = leaf.view;
      if (view instanceof TodaySidebarView) {
        view.refresh();
      }
    }
  }
  async activateTodaySidebar() {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_BELKI_TODAY);
    if (existing.length > 0) {
      void this.app.workspace.revealLeaf(existing[0]);
      return;
    }
    const leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: VIEW_TYPE_BELKI_TODAY, active: true });
    void this.app.workspace.revealLeaf(leaf);
  }
  getProjectNames() {
    return uniqueRealProjects([
      ...this.store.getProjects().map(cleanProjectName),
      ...Object.keys(this.settings.projectColors).map(cleanProjectName)
    ]);
  }
  getLabelNames() {
    const taskLabels = this.store.getTasks().flatMap((task) => task.labels);
    return dedupeLabels([
      ...this.settings.labelRegistry,
      ...Object.keys(this.settings.labelColors),
      ...taskLabels
    ]).sort((a, b) => a.localeCompare(b));
  }
  async activateView(open = "start") {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_BELKI);
    if (leaves.length > 0) {
      // A board tab restored at startup stays deferred until it is shown, and a
      // deferred leaf's view is a placeholder, not a TaskBoardView. Load it first,
      // or "Open search" would land on the board without opening search.
      await leaves[0].loadIfDeferred();
      const view = leaves[0].view;
      if (view instanceof TaskBoardView) {
        if (open === "search") {
          view.openSearch();
        } else {
          view.openStartView();
        }
      }
      this.app.workspace.setActiveLeaf(leaves[0], { focus: true });
      return;
    }
    const leaf = this.app.workspace.getLeaf(true);
    await leaf.setViewState({ type: VIEW_TYPE_BELKI, active: true });
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    if (open === "search") {
      const view = leaf.view;
      if (view instanceof TaskBoardView) {
        view.openSearch();
      }
    }
  }
  scheduleReload() {
    if (this.reloadDebounceTimer !== null) {
      window.clearTimeout(this.reloadDebounceTimer);
    }
    this.reloadDebounceTimer = window.setTimeout(() => {
      this.reloadDebounceTimer = null;
      void this.reloadTasks();
    }, 300);
  }
  refreshIfTaskFile(file: TAbstractFile) {
    if (!this.store.isTaskStorageFile(file.path)) return;
    if (this.store.isCurrentlyWriting(file.path)) return;
    this.scheduleReload();
  }
  async initializeStore() {
    try {
      await this.store.load();
      await this.pruneCompletedTasks();
      if (this.settings.planningEnabled && this.settings.archivePastPlanning) {
        const moved = await this.store.archivePastPlanning(new Date().getFullYear());
        if (moved > 0) new Notice(`Moved ${moved} planning entr${moved === 1 ? "y" : "ies"} from past years to the archive note.`);
      }
    } catch (error) {
      new Notice("Could not open the tasks file. The developer console has details.");
      console.error("[belki] Failed to initialize task storage.", error, {
        dataFolderPath: this.settings.dataFolderPath,
        tasksFilePath: this.settings.tasksFilePath
      });
    }
  }
};
export function toSettingsData(value: unknown): Partial<BelkiSettings> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value;
}

// Pure helpers exposed for the test suite as a named export. Obsidian only
// reads the default export (the plugin class), so this has no runtime effect.
export const __testables = {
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
  parseTaskLine,
  serializeTaskLine,
  ensureTaskMarker,
  ensureSectorInLine,
  parseTasksRecurrence,
  serializeTasksRecurrence,
  nextOccurrence,
  normalizeLabelName,
  extractTags,
  completionUndoPatch,
  reconcileWaitingSince,
  reconcileSectorSince,
  stuckWeeks,
  parseIcs,
  eventsOnDay,
  stripListMarker,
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
};
