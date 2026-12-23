import { App, ItemView, MarkdownView, Modal, Notice, Platform, WorkspaceLeaf, setIcon } from "obsidian";
import { ConfirmModal } from "./ConfirmModal";
import { showSelectionContextMenu, showTaskContextMenu } from "./TodaySidebarView";
import { getLabelColor, getProjectColor } from "../colors";
import { compareIsoDates, shiftIsoDate, currentIsoWeekKey, currentMonthKey, isAfterToday, isBeforeToday, isIsoDate, isToday, startOfIsoWeekIso, todayIso, yesterdayIso } from "../dateUtils";
import { dedupeLabels, displayLabel, normalizeLabelName } from "../labels";
import { getPriorityClass, getPriorityColor, getPriorityLabel } from "../priority";
import { normalizeTaskProject, projectDisplayName, uniqueRealProjects } from "../projects";
import { buildReviewSteps, findWaitingSector, pruneReviewSession, reviewSectorNeighbors, reviewTypeLabel } from "../review";
import { applyBelkiFontSettings, applyBelkiThemeSettings, normalizeOverdueRange, overdueRangeLabel } from "../settings";
import { E_ID, INBOX_SECTOR, SECTOR_SET, hasTaskMarker, isTaskLine, parseTaskLine } from "../tasksFormat";
import { OVERDUE_RANGES } from "../types";
import type { BelkiSettings, CalendarFeed, Task, TimeBlock } from "../types";
import { TaskStore } from "../taskStore";
import { formatWaitingAge, waitingDays } from "../waiting";
import { stuckWeeks } from "../stale";
import { isEntryOn, upcomingEntries } from "../planning";
import { extractDateWords } from "../dateWords";
import { PlanningEntryModal, YearPlanState, renderPlanningStrip, renderYearPlan } from "./yearPlan";
import type { CalendarService } from "../calendarService";
import type { CalEvent } from "../calendar";
import { eventsOnDay, formatMinutes } from "../calendar";
import { EventModal, calendarItems, taskDueForEvent, planningItems, renderAgenda, placeNowLine, renderBlockChip, renderTimeline } from "./dayPlan";
import type { AgendaItem, TimelineHost } from "./dayPlan";
import { editWeeklyIntention, renderIntentionBanner } from "./NudgeModals";
import { snapshotForReview, writeReviewSummaryNote } from "../reviewSummary";

export const VIEW_TYPE_BELKI = "sector-task-board";
/** Minutes since local midnight, for the day plan and the timeline. */
export function nowMinutes(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}
export const LINK_RE = /(\[\[([^\]|#\n]+?)(?:#([^\]|\n]+?))?(?:\|([^\]\n]+?))?\]\])|(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))|(https?:\/\/[^\s<>"')\]]+)|(www\.[a-zA-Z0-9][^\s<>"')\]]*)/g;
export function renderLinkedText(text: string, el: HTMLElement, app?: App) {
  LINK_RE.lastIndex = 0;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = LINK_RE.exec(text)) !== null) {
    if (match.index > last) el.appendText(text.slice(last, match.index));
    if (match[1]) {
      const notePath = match[2];
      const heading = match[3];
      const alias = match[4];
      const displayText = alias || notePath.split("/").pop() || notePath;
      const linkTarget = heading ? `${notePath}#${heading}` : notePath;
      if (app) {
        const a = el.createEl("a", { text: displayText, cls: "internal-link" });
        a.setAttribute("data-href", linkTarget);
        a.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          void app.workspace.openLinkText(linkTarget, "", false);
        });
      } else {
        el.appendText(displayText);
      }
      last = match.index + match[1].length;
    } else if (match[5]) {
      const a = el.createEl("a", { text: match[6], href: match[7], cls: "external-link" });
      a.setAttribute("rel", "noopener noreferrer");
      // The row's own click would open the editor as well.
      a.addEventListener("click", (e) => e.stopPropagation());
      last = match.index + match[5].length;
    } else {
      const full = match[0];
      const url = full.replace(/[.,;:!?)\]]+$/, "");
      const trailing = full.slice(url.length);
      const href = url.startsWith("www.") ? `https://${url}` : url;
      const a = el.createEl("a", { text: url, href, cls: "external-link" });
      a.setAttribute("rel", "noopener noreferrer");
      // The row's own click would open the editor as well.
      a.addEventListener("click", (e) => e.stopPropagation());
      if (trailing) el.appendText(trailing);
      last = match.index + full.length;
    }
  }
  if (last < text.length) el.appendText(text.slice(last));
}
export const SORT_OPTIONS = [
  { mode: "smart", label: "Smart" },
  { mode: "due", label: "Due date" },
  { mode: "priority", label: "Priority" },
  { mode: "created", label: "Created date" },
  { mode: "project", label: "Sector" },
  { mode: "alphabetical", label: "Alphabetical" }
];
export class TaskBoardView extends ItemView {
  store: TaskStore;
  settings: BelkiSettings;
  saveSettings: () => Promise<void>;
  mode: string;
  /** Sectors currently shown in the "projects" mode. Empty = all sectors (the
   *  "Sectors" overview); one entry = the classic single-sector view; more
   *  than one = a combined view (toggled via Ctrl/Cmd+click on a sector). */
  selectedProjects: Set<string>;
  /** Sector tab selected in the "overview" mode's Ring 2 / mini-list (INBOX_SECTOR or a sector tag). */
  overviewSector: string;
  yearPlan = new YearPlanState();
  calendar: CalendarService;
  unsubscribeCalendar?: () => void;
  todayPane: "list" | "timeline" = "list";
  pickedForBlock: string | null = null;
  reviewComingUpOpen = true;
  reviewCalendarOpen = true;
  /** Weekly review: tasks finished per week lately, loaded when the review opens. */
  capacityPerWeek: number | null = null;
  capacityLoading = false;
  /** Week view with the \"to plan\" strip open (after the weekly review, or the Plan week button). */
  planWeekOpen = false;
  searchQuery: string;
  searchOpen: boolean;
  composerOpen: boolean;
  highlightedTaskId: string | null;
  activeFilter: string | null;
  activeLabel: string | null;
  draggedTaskId: string | null;
  draggedTaskIds: string[] | null;
  selectedTaskIds: Set<string>;
  mobileNavOpen: boolean;
  sortPopoverOpen: boolean;
  reviewOpen: boolean;
  reviewActionPending: boolean;
  projectActionsOpen: string | null;
  projectMenuEl: HTMLElement | null;
  sidebarScrollLeft: number;
  pendingScrollSnapshot: { top: number; left: number } | null;
  composerCleanup: (() => void) | null;
  captureDraft = "";
  captureInputEl: HTMLInputElement | null = null;
  renderScheduled: boolean;
  handleRootKeyDown: (event: KeyboardEvent) => void;
  unsubscribe?: () => void;
  constructor(leaf: WorkspaceLeaf, store: TaskStore, settings: BelkiSettings, saveSettings: () => Promise<void>, calendar: CalendarService) {
    super(leaf);
    this.store = store;
    this.calendar = calendar;
    this.settings = settings;
    this.saveSettings = saveSettings;
    this.mode = settings.startView;
    this.selectedProjects = new Set();
    this.overviewSector = INBOX_SECTOR;
    this.searchQuery = "";
    this.searchOpen = false;
    this.composerOpen = false;
    this.highlightedTaskId = null;
    this.activeFilter = null;
    this.activeLabel = null;
    this.draggedTaskId = null;
    this.draggedTaskIds = null;
    this.selectedTaskIds = /* @__PURE__ */ new Set();
    this.mobileNavOpen = false;
    this.sortPopoverOpen = false;
    this.reviewOpen = false;
    this.reviewActionPending = false;
    this.projectActionsOpen = null;
    this.projectMenuEl = null;
    this.sidebarScrollLeft = 0;
    this.pendingScrollSnapshot = null;
    this.composerCleanup = null;
    this.renderScheduled = false;
    this.handleRootKeyDown = (event) => {
      if (this.reviewOpen && event.key !== "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const target = event.target;
        const isFormField = target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
        if (!isFormField) {
          const key = event.key.toLowerCase();
          const step = this.currentReviewStep();
          if (step && (step.kind === "inbox" || step.kind === "date") && /^[1-9]$/.test(event.key)) {
            const sector = this.settings.sectors[Number(event.key) - 1];
            if (sector) {
              this.stopEscape(event);
              if (step.kind === "date") {
                this.runReviewAction(() => this.applyReviewDateAssign(sector.tag));
              } else {
                this.runReviewAction(() => this.applyReviewInboxAction("assign", sector.tag));
              }
              return;
            }
          }
          const hotkeyButton = this.containerEl.querySelector<HTMLButtonElement>(`.belki-review-modal button[data-hotkey="${key}"]`);
          if (hotkeyButton && !hotkeyButton.disabled) {
            this.stopEscape(event);
            hotkeyButton.click();
            return;
          }
        }
      }
      if (event.key !== "Escape") {
        return;
      }
      if (this.mobileNavOpen) {
        this.stopEscape(event);
        this.mobileNavOpen = false;
        this.render();
        return;
      }
      if (this.reviewOpen) {
        this.stopEscape(event);
        this.reviewOpen = false;
        this.render();
        return;
      }
      if (this.projectActionsOpen !== null) {
        this.stopEscape(event);
        this.projectActionsOpen = null;
        this.render();
        return;
      }
      if (this.sortPopoverOpen) {
        this.stopEscape(event);
        this.sortPopoverOpen = false;
        this.render();
        return;
      }
      if (this.searchOpen) {
        this.stopEscape(event);
        this.searchOpen = false;
        this.searchQuery = "";
        this.render();
        return;
      }
      this.stopEscape(event);
    };
  }
  getViewType() {
    return VIEW_TYPE_BELKI;
  }
  getDisplayText() {
    return "Sectors";
  }
  getIcon() {
    return "check-circle-2";
  }
  async onOpen() {
    this.unsubscribe = this.store.subscribe(() => this.renderPreservingMainScroll());
    this.unsubscribeCalendar = this.calendar.subscribe(() => this.renderPreservingMainScroll());
    this.render();
  }
  async onClose() {
    this.composerCleanup?.();
    this.composerCleanup = null;
    this.removeProjectMenu();
    this.containerEl.removeEventListener("keydown", this.handleRootKeyDown, true);
    this.unsubscribe?.();
    this.unsubscribeCalendar?.();
  }
  removeProjectMenu() {
    this.projectMenuEl?.remove();
    this.projectMenuEl = null;
  }
  refresh() {
    this.render();
  }
  /** Reset the board to the configured start view (Settings → Start view). */
  openStartView() {
    this.mode = this.settings.startView;
    this.selectedProjects = new Set();
    this.activeFilter = null;
    this.activeLabel = null;
    this.searchOpen = false;
    this.searchQuery = "";
    this.composerOpen = false;
    this.sortPopoverOpen = false;
    this.projectActionsOpen = null;
    this.render();
  }
  openSearch() {
    this.searchOpen = true;
    this.searchQuery = "";
    this.sortPopoverOpen = false;
    this.selectedTaskIds.clear();
    this.mobileNavOpen = false;
    this.render();
  }
  render() {
    this.composerCleanup?.();
    this.composerCleanup = null;
    this.removeProjectMenu();
    const { containerEl } = this;
    const sidebarScrollLeft = containerEl.querySelector(".belki-sidebar")?.scrollLeft ?? this.sidebarScrollLeft;
    // Re-rendering replaces the quick-capture field; keep typing focus across it.
    const captureHadFocus = this.captureInputEl !== null && this.captureInputEl === containerEl.doc.activeElement;
    this.captureInputEl = null;
    containerEl.empty();
    containerEl.addClass("belki-root");
    containerEl.addClass("belki-view");
    containerEl.toggleClass("is-row-singleline", this.settings.rowLayout === "singleLine");
    containerEl.toggleClass("is-style-editorial", this.settings.visualStyle === "editorial");
    applyBelkiFontSettings(containerEl, this.settings);
    applyBelkiThemeSettings(containerEl, this.settings);
    containerEl.addEventListener("keydown", this.handleRootKeyDown, true);
    const shell = containerEl.createDiv({ cls: "belki-shell" });
    this.renderSidebar(shell);
    this.renderMain(shell);
    if (this.searchOpen) {
      this.renderSearchOverlay(containerEl);
    }
    if (this.reviewOpen) {
      this.renderReviewOverlay(containerEl);
    }
    this.restoreSidebarScroll(sidebarScrollLeft);
    if (captureHadFocus && this.captureInputEl) {
      const input = this.captureInputEl;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }
  getMainScrollSnapshot() {
    const main = this.containerEl.querySelector(".belki-main");
    if (!main) {
      return null;
    }
    return {
      top: main.scrollTop,
      left: main.scrollLeft
    };
  }
  renderPreservingMainScroll() {
    if (!this.pendingScrollSnapshot) {
      this.pendingScrollSnapshot = this.getMainScrollSnapshot();
    }
    if (this.renderScheduled) return;
    this.renderScheduled = true;
    window.requestAnimationFrame(() => {
      this.renderScheduled = false;
      const snapshot = this.pendingScrollSnapshot;
      this.pendingScrollSnapshot = null;
      this.render();
      if (!snapshot) return;
      window.requestAnimationFrame(() => {
        const main = this.containerEl.querySelector(".belki-main");
        if (main) {
          main.scrollTop = snapshot.top;
          main.scrollLeft = snapshot.left;
        }
      });
    });
  }
  restoreSidebarScroll(scrollLeft: number) {
    window.requestAnimationFrame(() => {
      const sidebar = this.containerEl.querySelector(".belki-sidebar");
      if (!sidebar) {
        return;
      }
      sidebar.scrollLeft = scrollLeft;
      this.sidebarScrollLeft = sidebar.scrollLeft;
    });
  }
  renderSidebar(parent: HTMLElement) {
    const sidebar = parent.createEl("aside", { cls: "belki-sidebar" });
    sidebar.toggleClass("is-mobile-nav-open", this.mobileNavOpen);
    sidebar.scrollLeft = this.sidebarScrollLeft;
    sidebar.addEventListener("scroll", () => {
      this.sidebarScrollLeft = sidebar.scrollLeft;
    });
    const mobileHeader = sidebar.createDiv({ cls: "belki-mobile-header" });
    mobileHeader.createSpan({ cls: "belki-mobile-current-label", text: this.getTitle() });
    const mobileToggle = mobileHeader.createEl("button", {
      cls: "belki-mobile-menu-toggle",
      attr: {
        type: "button",
        "aria-label": this.mobileNavOpen ? "Close menu" : "Open menu",
        "aria-expanded": String(this.mobileNavOpen)
      }
    });
    setIcon(mobileToggle, this.mobileNavOpen ? "x" : "menu");
    mobileToggle.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.mobileNavOpen = !this.mobileNavOpen;
      this.render();
    });
    const content = sidebar.createDiv({ cls: "belki-sidebar-content" });
    const sidebarAdd = content.createEl("button", { cls: "belki-add-sidebar" });
    sidebarAdd.createSpan({ cls: "belki-add-plus", text: "+" });
    sidebarAdd.createSpan({ cls: "belki-add-text", text: "Add task" });
    sidebarAdd.addEventListener("click", () => {
      const sector = this.selectedProjects.size === 1 ? [...this.selectedProjects][0] : (SECTOR_SET.has((this.mode || "").toLowerCase()) ? this.mode : "");
      this.mobileNavOpen = false;
      void this.store.createTaskInEditor(sector).then(() => this.render());
    });
    const tasks = this.store.getTasks();
    const active = tasks.filter((task) => !task.completed);
    const nav = content.createDiv({ cls: "belki-nav" });
    this.renderNavButton(nav, "Search", "search", void 0, "search");
    this.renderNavButton(nav, "Overview", "overview", void 0, "overview");
    const inboxButton = this.renderNavButton(nav, "Inbox", "inbox", this.getInboxTasks(active).length, "inbox");
    this.enableInboxDrop(inboxButton);
    this.renderNavButton(nav, "Today", "today", this.getTodayTasks(active).length, "today");
    this.renderNavButton(nav, "Upcoming", "upcoming", this.getUpcomingTasks(active).length, "upcoming");
    this.renderNavButton(nav, "Filters & Labels", "filters", void 0, "filters");
    this.renderNavButton(nav, "Sectors", "projects", void 0, "projects");
    const projectsSection = content.createDiv({ cls: "belki-sidebar-section" });
    projectsSection.createDiv({ cls: "belki-sidebar-heading", text: "Sectors" });
    const archivedSet = new Set(this.settings.archivedProjects);
    const activeTasks = active.filter((task) => !archivedSet.has(normalizeTaskProject(task.project) || ""));
    for (const project of this.store.getProjects()) {
      const cleanProject = normalizeTaskProject(project);
      if (!cleanProject || archivedSet.has(cleanProject)) {
        continue;
      }
      const count = activeTasks.filter((task) => normalizeTaskProject(task.project) === cleanProject).length;
      const button = projectsSection.createEl("button", {
        cls: "belki-project-button"
      });
      button.toggleClass(
        "is-active",
        this.mode === "projects" && this.selectedProjects.has(cleanProject)
      );
      const color = getProjectColor(cleanProject, this.settings.projectColors);
      button.setCssProps({
        "--belki-project-color": color.regular
      });
      button.createSpan({ cls: "belki-project-dot" }).setCssStyles({ backgroundColor: color.regular });
      button.createSpan({ cls: "belki-nav-label", text: projectDisplayName(cleanProject) });
      this.markSectorLimit(button.createSpan({ cls: "belki-count", text: String(count) }), cleanProject, count);
      this.enableProjectDrop(button, cleanProject);
      button.addEventListener("click", (event) => {
        this.mode = "projects";
        if (event.ctrlKey || event.metaKey) {
          if (this.selectedProjects.has(cleanProject)) {
            this.selectedProjects.delete(cleanProject);
          } else {
            this.selectedProjects.add(cleanProject);
          }
        } else {
          this.selectedProjects = new Set([cleanProject]);
        }
        this.composerOpen = false;
        this.mobileNavOpen = false;
        this.selectedTaskIds.clear();
        this.render();
      });
    }
    if (this.settings.archivedProjects.length > 0) {
      const archiveButton = projectsSection.createEl("button", {
        cls: "belki-project-button belki-archived-button"
      });
      archiveButton.toggleClass("is-active", this.mode === "archived");
      archiveButton.createSpan({ cls: "belki-project-dot" });
      archiveButton.createSpan({ cls: "belki-nav-label", text: "Archived" });
      archiveButton.createSpan({ cls: "belki-count", text: String(this.settings.archivedProjects.length) });
      archiveButton.addEventListener("click", () => {
        this.mode = "archived";
        this.selectedProjects = new Set();
        this.composerOpen = false;
        this.mobileNavOpen = false;
        this.render();
      });
    }
    if (this.settings.planningEnabled) {
      const planningSection = content.createDiv({ cls: "belki-sidebar-section" });
      planningSection.createDiv({ cls: "belki-sidebar-heading belki-sidebar-heading-static", text: "Planning" });
      const upcomingPlanning = this.store.getPlanningEntries().filter((e) => (e.due || "") >= todayIso()).length;
      this.renderNavButton(planningSection, "Year plan", "year", upcomingPlanning, "year");
    }
    const reviewSection = content.createDiv({ cls: "belki-sidebar-section" });
    reviewSection.createDiv({ cls: "belki-sidebar-heading belki-sidebar-heading-static", text: "Review" });
    this.renderReviewNavButton(reviewSection, "daily");
    this.renderReviewNavButton(reviewSection, "weekly");
    this.renderReviewNavButton(reviewSection, "monthly");
    this.renderNavButton(
      nav,
      "Completed",
      "completed",
      // The same tasks the Completed view lists (archived sectors left out).
      tasks.filter((task) => task.completed && !archivedSet.has(normalizeTaskProject(task.project) || "")).length,
      "completed"
    );
  }
  renderReviewNavButton(parent: HTMLElement, type: string) {
    const session = this.settings.reviewSession;
    const isActiveSession = session && session.type === type;
    const button = parent.createEl("button", { cls: "belki-project-button" });
    button.createSpan({ cls: "belki-project-dot" });
    const label = isActiveSession ? `Resume ${reviewTypeLabel(type)}` : reviewTypeLabel(type);
    button.createSpan({ cls: "belki-nav-label", text: label });
    const reminderDue = type === "weekly" ? this.settings.lastWeeklyReviewKey !== currentIsoWeekKey() : type === "monthly" ? this.settings.lastMonthlyReviewKey !== currentMonthKey() : false;
    if (reminderDue && !isActiveSession) {
      button.createSpan({
        cls: "belki-review-reminder",
        attr: { "aria-label": type === "weekly" ? "No weekly review completed this week yet" : "No monthly review completed this month yet" }
      });
    }
    if (isActiveSession) {
      const remaining = session.steps.reduce((sum, step, idx) => {
        if (idx < session.stepIndex) return sum;
        if (idx === session.stepIndex) return sum + (step.taskIds.length - session.taskIndex);
        return sum + step.taskIds.length;
      }, 0);
      button.createSpan({ cls: "belki-count", text: String(Math.max(remaining, 0)) });
    }
    button.addEventListener("click", () => {
      this.mobileNavOpen = false;
      if (isActiveSession) {
        this.reviewOpen = true;
        this.render();
        return;
      }
      void this.startReview(type);
    });
  }
  async startReview(type: string) {
    const existing = this.settings.reviewSession;
    if (existing && existing.type !== type) {
      new Notice(
        `${reviewTypeLabel(existing.type)} is still running \u2013 finish it first, or choose "discard" inside the review.`
      );
      this.reviewOpen = true;
      this.render();
      return;
    }
    // A review refers to tasks by id; lines without 🆔 would get new ids on
    // the next read and drop out of the review, so write the ids first.
    if (this.store.idsNotInFile.size > 0) await this.store.save();
    const tasks = this.store.getTasks();
    const steps = buildReviewSteps(type, this.settings.sectors, tasks);
    if (steps.length === 0) {
      new Notice(`Nothing to review \u2013 ${reviewTypeLabel(type)} is empty.`);
      this.stampReviewCompleted(type);
      await this.saveSettings();
      this.render();
      return;
    }
    this.capacityPerWeek = null;
    this.settings.reviewSession = { type, totalSteps: steps.length, completedSteps: 0, steps, stepIndex: 0, taskIndex: 0 };
    if (type === "weekly" || type === "monthly") {
      this.settings.reviewSession.startedAt = todayIso();
      this.settings.reviewSession.startSnapshot = snapshotForReview(tasks);
    }
    await this.saveSettings();
    this.reviewOpen = true;
    this.render();
  }
  stampReviewCompleted(type: string) {
    if (type === "weekly") {
      this.settings.lastWeeklyReviewKey = currentIsoWeekKey();
      if (this.settings.weeklyIntentionEnabled) editWeeklyIntention(this.app, this.settings, () => this.saveSettings(), () => this.render());
    } else if (type === "monthly") {
      this.settings.lastMonthlyReviewKey = currentMonthKey();
      this.settings.lastWeeklyReviewKey = currentIsoWeekKey();
    }
  }
  runReviewAction(action: () => Promise<void>) {
    if (this.reviewActionPending) return;
    this.reviewActionPending = true;
    void action().finally(() => {
      this.reviewActionPending = false;
    });
  }
  currentReviewStep() {
    const session = this.settings.reviewSession;
    if (!session) return null;
    return session.steps[session.stepIndex] || null;
  }
  currentReviewTask() {
    const step = this.currentReviewStep();
    const session = this.settings.reviewSession;
    if (!step || !session) return null;
    const id = step.taskIds[session.taskIndex];
    if (!id) return null;
    return this.store.getTasks().find((t) => t.id === id) || null;
  }
  async advanceReview() {
    const session = this.settings.reviewSession;
    if (!session) return;
    session.taskIndex += 1;
    while (session.stepIndex < session.steps.length && session.taskIndex >= session.steps[session.stepIndex].taskIds.length) {
      session.stepIndex += 1;
      session.taskIndex = 0;
    }
    if (session.stepIndex >= session.steps.length) {
      this.settings.reviewSession = null;
      this.stampReviewCompleted(session.type);
      if (session.type === "weekly" && this.settings.planWeekAfterReview && !Platform.isPhone) {
        this.mode = "upcoming";
        this.selectedProjects = new Set();
        this.settings.upcomingWeekView = true;
        this.planWeekOpen = true;
      }
      await this.saveSettings();
      this.reviewOpen = false;
      new Notice(`${reviewTypeLabel(session.type)} complete.`);
      this.render();
      if (this.settings.reviewNotes) {
        await writeReviewSummaryNote(this.app, this.settings, session, this.store.getTasks());
      }
      return;
    }
    await this.saveSettings();
    this.render();
  }
  async applyReviewSectorAction(action: string) {
    const step = this.currentReviewStep();
    const task = this.currentReviewTask();
    if (!step || !task) {
      await this.advanceReview();
      return;
    }
    if (action === "stay") {
      await this.advanceReview();
      return;
    }
    if (action === "inbox") {
      await this.store.updateTask(task.id, { project: void 0 });
      await this.advanceReview();
      return;
    }
    const { prev, next } = reviewSectorNeighbors(step.tag, this.settings.sectors, this.settings.reviewSession.type);
    const target = action === "up" ? prev : next;
    if (!target) {
      await this.advanceReview();
      return;
    }
    await this.store.updateTask(task.id, { project: target.tag });
    await this.advanceReview();
  }
  async applyReviewWaitingAction(action: string) {
    const task = this.currentReviewTask();
    if (task && action === "followup") {
      const firstSector = this.settings.sectors[0];
      if (firstSector) {
        await this.store.updateTask(task.id, { project: firstSector.tag });
      }
    }
    await this.advanceReview();
  }
  async applyReviewInboxAction(action: string, sectorTag?: string) {
    const task = this.currentReviewTask();
    if (task && action === "assign" && sectorTag) {
      await this.store.updateTask(task.id, { project: sectorTag });
    }
    await this.advanceReview();
  }
  async applyReviewDateAssign(sectorTag: string) {
    const task = this.currentReviewTask();
    if (task && sectorTag) {
      await this.store.updateTask(task.id, { project: sectorTag });
      await this.store.editTaskInEditor(task.id);
    }
    await this.advanceReview();
  }
  async applyReviewDateAction(action: string) {
    const task = this.currentReviewTask();
    if (task && action === "reschedule") {
      await this.store.editTaskInEditor(task.id);
    }
    await this.advanceReview();
  }
  async discardReview() {
    this.settings.reviewSession = null;
    await this.saveSettings();
    this.reviewOpen = false;
    this.render();
  }
  renderNavButton(parent: HTMLElement, label: string, mode: string, count?: number, iconKey?: string) {
    const button = parent.createEl("button", { cls: "belki-nav-button" });
    const active = label === "Search" ? false : label === "Sectors" ? this.mode === "projects" && this.selectedProjects.size === 0 : this.mode === mode;
    button.toggleClass("is-active", active);
    const iconSpan = button.createSpan({ cls: "belki-nav-icon" });
    if (iconKey && this.settings.icons[iconKey]) {
      setIcon(iconSpan, this.settings.icons[iconKey]);
    }
    button.createSpan({ cls: "belki-nav-label", text: label });
    if (count !== void 0) {
      button.createSpan({ cls: "belki-count", text: String(count) });
    }
    button.addEventListener("click", () => {
      if (label === "Search") {
        this.openSearch();
        return;
      }
      this.mode = mode;
      this.selectedProjects = new Set();
      this.activeFilter = null;
      this.activeLabel = null;
      this.composerOpen = false;
      this.searchOpen = false;
      this.sortPopoverOpen = false;
      this.selectedTaskIds.clear();
      this.mobileNavOpen = false;
      this.render();
    });
    return button;
  }
  renderMain(parent: HTMLElement) {
    const main = parent.createEl("main", { cls: "belki-main" });
    if (this.mode === "overview") {
      this.renderOverview(main);
      return;
    }
    // The year plan was switched off while open: fall back to the start view.
    if (this.mode === "year" && !this.settings.planningEnabled) this.mode = this.settings.startView;
    if (this.mode === "year") {
      main.addClass("is-year-plan");
      renderYearPlan(this, this.yearPlan, main);
      return;
    }
    const tasks = this.store.getTasks();
    const active = tasks.filter((task) => !task.completed);
    const visible = this.getVisibleTasks(tasks);
    const header = main.createDiv({ cls: "belki-main-header" });
    const titleWrap = header.createDiv();
    this.renderEyebrow(titleWrap);
    titleWrap.createEl("h1", { text: this.getTitle() });
    const subtitle = titleWrap.createDiv({ cls: "belki-subtitle", text: `${visible.length} task${visible.length === 1 ? "" : "s"}` });
    this.renderSortingControl(header);
    if (this.mode === "completed") {
      this.renderCompletedStats(main, tasks);
    }
    // Today with time blocking: tasks on the left, the timeline on the right
    // (on phones: one at a time, switched by a List/Timeline toggle).
    let column: HTMLElement = main;
    let timelinePane: HTMLElement | null = null;
    if (this.mode === "upcoming" && !Platform.isPhone) {
      const toggle = header.createDiv({ cls: "belki-pane-toggle belki-view-toggle" });
      for (const [week, label] of [[false, "List"], [true, "Week"]] as const) {
        const button = toggle.createEl("button", { text: label, attr: { type: "button" } });
        button.toggleClass("is-on", this.settings.upcomingWeekView === week);
        button.addEventListener("click", () => {
          this.settings.upcomingWeekView = week;
          void this.saveSettings();
          this.render();
        });
      }
      main.toggleClass("has-week", this.weekView());
      if (this.weekView()) {
        const plan = header.createEl("button", { cls: "belki-week-plan-button", text: this.planWeekOpen ? "Done planning" : "Plan week", attr: { type: "button" } });
        plan.toggleClass("mod-cta", this.planWeekOpen);
        plan.addEventListener("click", () => {
          this.planWeekOpen = !this.planWeekOpen;
          this.render();
        });
      }
    }
    if (this.mode === "today" && this.settings.timeBlocking) {
      main.addClass("has-timeline");
      const toggle = header.createDiv({ cls: "belki-pane-toggle" });
      for (const [pane, label] of [["list", "List"], ["timeline", "Timeline"]] as const) {
        const button = toggle.createEl("button", { text: label, attr: { type: "button" } });
        button.toggleClass("is-on", this.todayPane === pane);
        button.addEventListener("click", () => {
          this.todayPane = pane;
          this.render();
        });
      }
      const layout = main.createDiv({ cls: "belki-today-layout" });
      layout.toggleClass("show-timeline", this.todayPane === "timeline");
      column = layout.createDiv({ cls: "belki-today-list" });
      timelinePane = layout.createDiv({ cls: "belki-today-timeline" });
    }
    if (this.mode === "today") renderIntentionBanner(column, this.app, this.settings, () => this.saveSettings(), () => this.render());
    if (this.mode === "today") this.renderDayPlan(column);
    else if (this.mode === "upcoming" && !this.weekView()) this.renderUpcomingAgenda(column);
    if (timelinePane) renderTimeline(timelinePane, this.timelineHost(), this.calendar.events(), todayIso(), nowMinutes());
    const sections = column.createDiv({ cls: "belki-sections" });
    this.renderTaskSections(sections, tasks);
    // With a single section its header badge already shows the same count.
    if (sections.querySelectorAll(":scope > .belki-section").length <= 1) subtitle.remove();
    const addArea = column.createDiv({ cls: "belki-add-area" });
    const inlineAdd = addArea.createEl("button", { cls: "belki-add-inline" });
    inlineAdd.createSpan({ cls: "belki-add-plus", text: "+" });
    // In the Inbox the capture field above is the quick way; this button opens the full editor.
    inlineAdd.createSpan({ cls: "belki-add-text", text: this.mode === "inbox" ? "Add with details\u2026" : "Add task" });
    inlineAdd.addEventListener("click", () => {
      const sector = this.selectedProjects.size === 1 ? [...this.selectedProjects][0] : (SECTOR_SET.has((this.mode || "").toLowerCase()) ? this.mode : "");
      void this.store.createTaskInEditor(sector).then(() => this.render());
    });
    if (active.length === 0 && tasks.length === 0) {
      main.createDiv({
        cls: "belki-empty",
        text: `No tasks yet. Add one and Sector Tasks will write it to ${this.store.filePath}.`
      });
    }
  }
  /** "Overview" mode: a landing dashboard instead of a task list — two
   *  progress rings, three counters, a sector tab bar, and a quick-add + mini
   *  list scoped to whichever tab is selected. */
  renderOverview(main: HTMLElement) {
    const archivedSet = new Set(this.settings.archivedProjects);
    const tasks = this.store.getTasks().filter((task) => !archivedSet.has(normalizeTaskProject(task.project) || ""));
    const active = tasks.filter((task) => !task.completed);
    const header = main.createDiv({ cls: "belki-main-header" });
    const titleWrap = header.createDiv();
    this.renderEyebrow(titleWrap);
    titleWrap.createEl("h1", { text: "Overview" });

    const rings = main.createDiv({ cls: "belki-overview-rings" });
    const todayOpen = this.getTodayTasks(active).length;
    const todayDone = this.countCompletionsSince(tasks, todayIso());
    this.renderOverviewRing(rings, "Today", todayDone, todayOpen + todayDone);

    const sectorConfig = this.settings.sectors.find((s) => s.tag === this.overviewSector);
    const sectorLabel = this.overviewSector === INBOX_SECTOR ? "Inbox" : sectorConfig?.label || this.overviewSector;
    const isInboxTab = this.overviewSector === INBOX_SECTOR;
    const sectorOpen = isInboxTab
      ? this.getInboxTasks(active).length
      : active.filter((task) => normalizeTaskProject(task.project) === this.overviewSector).length;
    const sectorDone = tasks.filter((task) => task.completed && (
      isInboxTab ? !normalizeTaskProject(task.project) : normalizeTaskProject(task.project) === this.overviewSector
    )).length;
    this.renderOverviewRing(rings, sectorLabel, sectorDone, sectorOpen + sectorDone);

    const stats = main.createDiv({ cls: "belki-overview-stats" });
    const overdueCount = this.getOverdueTasks(active).length;
    this.renderOverviewStat(stats, "Overdue", overdueCount, overdueCount > 0 ? "is-warning" : "");
    this.renderOverviewStat(stats, "Done today", todayDone);
    this.renderOverviewStat(stats, "Done this week", this.countCompletionsSince(tasks, startOfIsoWeekIso()));
    if (this.settings.planningEnabled) renderPlanningStrip(this, main, "Next events", upcomingEntries(this.store.getPlanningEntries(), todayIso(), 366, true).slice(0, 4), () => this.openYearPlan());

    const tabs = main.createDiv({ cls: "belki-overview-tabs" });
    const tabEntries = [
      { key: INBOX_SECTOR, label: "Inbox" },
      ...this.settings.sectors.filter((s) => !archivedSet.has(s.tag)).map((s) => ({ key: s.tag, label: s.label }))
    ];
    for (const entry of tabEntries) {
      const tab = tabs.createEl("button", { cls: "belki-overview-tab", attr: { type: "button" } });
      const dot = tab.createSpan({ cls: "belki-overview-tab-dot" });
      if (entry.key !== INBOX_SECTOR) dot.setCssStyles({ backgroundColor: getProjectColor(entry.key, this.settings.projectColors).regular });
      tab.createSpan({ text: entry.label });
      tab.toggleClass("is-active", this.overviewSector === entry.key);
      tab.addEventListener("click", () => {
        this.overviewSector = entry.key;
        this.render();
      });
    }

    const addArea = main.createDiv({ cls: "belki-add-area" });
    const inlineAdd = addArea.createEl("button", { cls: "belki-add-inline" });
    inlineAdd.createSpan({ cls: "belki-add-plus", text: "+" });
    inlineAdd.createSpan({ cls: "belki-add-text", text: isInboxTab ? "Add with details\u2026" : `Add to ${sectorLabel}` });
    inlineAdd.addEventListener("click", () => {
      void this.store.createTaskInEditor(isInboxTab ? "" : this.overviewSector).then(() => this.render());
    });

    const sectionTasks = isInboxTab
      ? this.getInboxTasks(active)
      : this.sortTasks(active.filter((task) => normalizeTaskProject(task.project) === this.overviewSector));
    const sections = main.createDiv({ cls: "belki-sections" });
    if (isInboxTab) this.renderQuickCapture(sections);
    const section = this.createSection(sections, sectorLabel, sectionTasks.length);
    if (!isInboxTab) this.markSectorSection(section, this.overviewSector);
    this.renderTaskList(section, sectionTasks);
  }
  renderOverviewRing(parent: HTMLElement, label: string, done: number, total: number) {
    const wrap = parent.createDiv({ cls: "belki-overview-ring-wrap" });
    const ring = wrap.createDiv({ cls: "belki-overview-ring" });
    const percent = total > 0 ? Math.round(done / total * 100) : 0;
    ring.setCssProps({ "--belki-ring-pct": String(percent) });
    ring.createDiv({ cls: "belki-overview-ring-inner", text: total > 0 ? `${percent}%` : "—" });
    wrap.createDiv({ cls: "belki-overview-ring-label", text: label });
    wrap.createDiv({ cls: "belki-overview-ring-sub", text: `${done}/${total}` });
  }
  renderOverviewStat(parent: HTMLElement, label: string, value: number, modifier = "") {
    const stat = parent.createDiv({ cls: "belki-overview-stat" });
    if (modifier) stat.addClass(modifier);
    stat.createSpan({ cls: "belki-overview-stat-value", text: String(value) });
    stat.createSpan({ cls: "belki-overview-stat-label", text: label });
  }
  /** All distinct completion-event dates for a task, deduped (a repeat series's
   *  final occurrence lands in both completedOccurrences and completedDate). */
  getCompletionDates(task: Task): string[] {
    const dates = new Set(task.completedOccurrences || []);
    if (task.completed && task.completedDate) dates.add(task.completedDate);
    return [...dates].filter((date) => isIsoDate(date));
  }
  countCompletionsSince(tasks: Task[], sinceIso: string): number {
    let count = 0;
    for (const task of tasks) {
      for (const date of this.getCompletionDates(task)) {
        if (date >= sinceIso) count++;
      }
    }
    for (const [day, done] of Object.entries(this.settings.repeatDone)) if (day >= sinceIso) count += done;
    return count;
  }
  renderCompletedStats(parent: HTMLElement, tasks: Task[]) {
    const archivedSet = new Set(this.settings.archivedProjects);
    const relevant = tasks.filter((task) => !archivedSet.has(normalizeTaskProject(task.project) || ""));
    const today = this.countCompletionsSince(relevant, todayIso());
    const thisWeek = this.countCompletionsSince(relevant, startOfIsoWeekIso());
    if (today === 0 && thisWeek === 0) return;
    const bar = parent.createDiv({ cls: "belki-completed-stats" });
    const todayStat = bar.createDiv({ cls: "belki-completed-stat" });
    todayStat.createSpan({ cls: "belki-completed-stat-value", text: String(today) });
    todayStat.createSpan({ cls: "belki-completed-stat-label", text: "done today" });
    const weekStat = bar.createDiv({ cls: "belki-completed-stat" });
    weekStat.createSpan({ cls: "belki-completed-stat-value", text: String(thisWeek) });
    weekStat.createSpan({ cls: "belki-completed-stat-label", text: "this week" });
  }
  groupTasks(tasks: Task[]) {
    const result = new Map<string, Task[]>();
    if (this.settings.groupBy === "label") {
      const noLabel: Task[] = [];
      for (const task of tasks) {
        if (task.labels.length === 0) {
          noLabel.push(task);
        } else {
          const key = task.labels[0];
          if (!result.has(key)) result.set(key, []);
          result.get(key).push(task);
        }
      }
      if (noLabel.length > 0) result.set("No label", noLabel);
    } else if (this.settings.groupBy === "priority") {
      const order = ["P1", "P2", "P3", "P4", "none"];
      const buckets = new Map<string, Task[]>();
      for (const task of tasks) {
        const p = task.priority || "none";
        if (!buckets.has(p)) buckets.set(p, []);
        buckets.get(p).push(task);
      }
      for (const p of order) {
        if (buckets.has(p) && buckets.get(p).length > 0) {
          const label = p === "none" ? "No priority" : getPriorityLabel(p);
          result.set(label, buckets.get(p));
        }
      }
    }
    return result;
  }
  renderSortingControl(parent: HTMLElement) {
    const wrapper = parent.createDiv({ cls: "belki-sorting" });
    const button = wrapper.createEl("button", {
      cls: "belki-sorting-button",
      attr: {
        type: "button",
        "aria-haspopup": "menu",
        "aria-expanded": String(this.sortPopoverOpen)
      }
    });
    const icon = button.createSpan({ cls: "belki-sorting-icon" });
    setIcon(icon, "arrow-up-down");
    button.createSpan({ text: "Sorting" });
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.sortPopoverOpen = !this.sortPopoverOpen;
      this.render();
    });
    if (!this.sortPopoverOpen) {
      return;
    }
    const popover = wrapper.createDiv({ cls: "belki-sorting-popover" });
    popover.createDiv({ cls: "belki-sorting-title", text: "Sort by" });
    for (const option of SORT_OPTIONS) {
      const item = popover.createEl("button", {
        cls: "belki-sorting-option",
        attr: {
          type: "button",
          role: "menuitemradio",
          "aria-checked": String(this.settings.sortMode === option.mode)
        }
      });
      item.toggleClass("is-active", this.settings.sortMode === option.mode);
      item.createSpan({
        cls: "belki-sorting-check",
        text: this.settings.sortMode === option.mode ? "\u2713" : ""
      });
      item.createSpan({ text: option.label });
      item.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.settings.sortMode = option.mode;
        this.sortPopoverOpen = false;
        void (async () => {
          await this.saveSettings();
          this.render();
        })();
      });
    }
    if (this.mode === "projects") {
      popover.createDiv({ cls: "belki-sorting-divider" });
      popover.createDiv({ cls: "belki-sorting-title", text: "Group by" });
      const GROUP_OPTIONS = [
        { label: "None", value: "none" },
        { label: "Label", value: "label" },
        { label: "Priority", value: "priority" }
      ];
      for (const opt of GROUP_OPTIONS) {
        const item = popover.createEl("button", {
          cls: "belki-sorting-option",
          attr: { type: "button", role: "menuitemradio", "aria-checked": String(this.settings.groupBy === opt.value) }
        });
        item.toggleClass("is-active", this.settings.groupBy === opt.value);
        item.createSpan({ cls: "belki-sorting-check", text: this.settings.groupBy === opt.value ? "\u2713" : "" });
        item.createSpan({ text: opt.label });
        item.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.settings.groupBy = opt.value;
          this.sortPopoverOpen = false;
          void (async () => {
            await this.saveSettings();
            this.render();
          })();
        });
      }
    }
  }
  renderTaskSections(parent: HTMLElement, allTasks: Task[]) {
    parent.empty();
    const active = allTasks.filter((task) => !task.completed && !task.parentId);
    if (this.mode === "today") {
      // Focus (Pullein's 2+8): among today's tasks (due today or overdue),
      // P1 = must do, P2 = next. They're shown once, so the date sections skip them.
      const focusIds = new Set<string>();
      if (this.settings.focusSection) {
        const dueNow = [...active.filter((task) => isToday(task.due)), ...this.getOverdueTasks(active)];
        const mustDo = this.sortTasks(dueNow.filter((task) => task.priority === "P1"));
        const next = this.sortTasks(dueNow.filter((task) => task.priority === "P2"));
        if (mustDo.length || next.length) {
          this.renderFocusSection(parent, "Must do", mustDo, 2, "Give up to two tasks priority 1.");
          this.renderFocusSection(parent, "Next", next, 8, "Give up to eight tasks priority 2.");
          for (const task of [...mustDo, ...next]) focusIds.add(task.id);
        }
      }
      const notInFocus = active.filter((task) => !focusIds.has(task.id));
      const todayTasks = this.sortTasks(notInFocus.filter((task) => isToday(task.due)));
      // The page is already titled "Today", so the section names the date only.
      const todaySection = this.createSection(parent, formatGroupHeader(todayIso(), false), todayTasks.length);
      this.enableTodayDrop(todaySection);
      this.renderTaskList(todaySection, todayTasks);
      const overdue = this.sortTasks(this.getOverdueTasks(notInFocus));
      const hasAnyOverdue = notInFocus.some((task) => task.due && task.due < todayIso());
      if (hasAnyOverdue) {
        const section2 = this.createSection(parent, "Overdue", overdue.length, (header) => {
          this.renderOverdueRangeSelect(header);
        });
        this.renderTaskList(section2, overdue);
      }
      return;
    }
    if (this.mode === "upcoming") {
      const weekEnd = shiftIsoDate(todayIso(), 7);
      if (this.weekView()) this.renderWeek(parent, active);
      const groups = groupByDueDate(
        active.filter((task) => isAfterToday(task.due) && (!this.weekView() || (task.due || "") > weekEnd))
      );
      if (this.weekView() && groups.length) parent.createDiv({ cls: "belki-week-later", text: "Later" });
      for (const [date, tasks] of groups) {
        const section2 = this.createSection(parent, formatGroupHeader(date), tasks.length);
        this.enableDueDateDrop(section2, date);
        this.renderTaskList(section2, this.sortTasks(tasks));
      }
      if (groups.length === 0 && !this.weekView()) {
        this.renderEmptySection(parent, "No upcoming tasks.");
      }
      return;
    }
    if (this.mode === "projects") {
      const archivedSet = new Set(this.settings.archivedProjects);
      const projects = this.selectedProjects.size > 0 ? this.getOrderedSelectedProjects() : uniqueRealProjects([
        ...this.store.getProjects(),
        ...Object.keys(this.settings.projectColors)
      ]).filter((p) => !archivedSet.has(p));
      if (projects.length === 0) {
        this.renderEmptySection(parent, "No projects yet.");
        return;
      }
      for (const project of projects) {
        const projectTasks = this.sortTasks(
          active.filter((task) => normalizeTaskProject(task.project) === project)
        );
        if (this.settings.groupBy === "none") {
          const section2 = this.createSection(parent, projectDisplayName(project), projectTasks.length);
          this.markSectorSection(section2, project);
          this.markSectorLimit(section2.querySelector(".belki-section-count"), project, projectTasks.length);
          this.enableProjectDrop(section2, project);
          this.renderTaskList(section2, projectTasks);
        } else {
          const projectSection = this.createSection(parent, projectDisplayName(project), projectTasks.length);
          this.markSectorSection(projectSection, project);
          this.markSectorLimit(projectSection.querySelector(".belki-section-count"), project, projectTasks.length);
          this.enableProjectDrop(projectSection, project);
          const groups = this.groupTasks(projectTasks);
          for (const [groupName, groupTasks] of groups) {
            const sub = projectSection.createDiv({ cls: "belki-task-group" });
            sub.createDiv({ cls: "belki-task-group-label", text: groupName });
            this.renderTaskList(sub, groupTasks);
          }
        }
      }
      return;
    }
    if (this.mode === "archived") {
      this.renderArchivedProjectsView(parent, allTasks);
      return;
    }
    if (this.mode === "filters") {
      this.renderFiltersAndLabels(parent, allTasks);
      return;
    }
    if (this.mode === "completed") {
      this.renderCompletedView(parent, allTasks);
      return;
    }
    const visible = this.getVisibleTasks(allTasks);
    const headerAction = this.mode === "inbox" ? (header: HTMLElement) => {
      const session = this.settings.reviewSession;
      const isActiveSession = session && session.type === "inbox-only";
      const processButton = header.createEl("button", {
        cls: "belki-button belki-button-primary belki-process-button",
        text: isActiveSession ? "Resume PROCESS" : "PROCESS"
      });
      processButton.disabled = !isActiveSession && visible.length === 0;
      processButton.addEventListener("click", () => {
        if (isActiveSession) {
          this.reviewOpen = true;
          this.render();
          return;
        }
        void this.startReview("inbox-only");
      });
    } : void 0;
    if (this.mode === "inbox") this.renderQuickCapture(parent);
    const section = this.createSection(parent, this.getTitle(), visible.length, headerAction);
    this.renderTaskList(section, visible);
  }
  renderCompletedView(parent: HTMLElement, allTasks: Task[]) {
    const archivedSet = new Set(this.settings.archivedProjects);
    const completed = allTasks.filter(
      (task) => !archivedSet.has(normalizeTaskProject(task.project) || "") && task.completed
    );
    if (completed.length === 0) {
      this.renderEmptySection(parent, "No completed tasks yet.");
      return;
    }
    const groups = new Map<string, Task[]>();
    const noDate: Task[] = [];
    for (const task of completed) {
      const date = task.completedDate;
      if (date) {
        if (!groups.has(date)) groups.set(date, []);
        groups.get(date).push(task);
      } else {
        noDate.push(task);
      }
    }
    const sortedDates = [...groups.keys()].sort((a, b) => b.localeCompare(a));
    for (const date of sortedDates) {
      const tasks = groups.get(date);
      const section = this.createSection(parent, formatCompletedHeader(date), tasks.length);
      this.renderTaskList(section, tasks);
    }
    if (noDate.length > 0) {
      const section = this.createSection(parent, "Earlier", noDate.length);
      this.renderTaskList(section, noDate);
    }
  }
  renderFiltersAndLabels(parent: HTMLElement, allTasks: Task[]) {
    if (this.activeFilter) {
      const definition = this.getFilterDefinitions(allTasks).find(
        (filter) => filter.id === this.activeFilter
      );
      const tasks = definition ? this.sortTasks(definition.tasks) : [];
      const section = this.createSection(parent, (definition == null ? void 0 : definition.name) || "Filter", tasks.length);
      this.renderBackToFilters(section);
      this.renderTaskList(section, tasks);
      return;
    }
    if (this.activeLabel) {
      const label = this.activeLabel;
      const tasks = this.sortTasks(
        allTasks.filter((task) => !task.completed && task.labels.includes(label))
      );
      const section = this.createSection(parent, displayLabel(label), tasks.length);
      this.renderBackToFilters(section);
      this.renderTaskList(section, tasks);
      return;
    }
    const filtersSection = parent.createDiv({ cls: "belki-filter-section" });
    filtersSection.createEl("h2", { text: "My filters" });
    const filterList = filtersSection.createDiv({ cls: "belki-filter-list" });
    for (const filter of this.getFilterDefinitions(allTasks)) {
      this.renderFilterRow(filterList, filter.name, filter.count, filter.icon, () => {
        this.activeFilter = filter.id;
        this.activeLabel = null;
        this.render();
      });
    }
    const labelsSection = parent.createDiv({ cls: "belki-filter-section" });
    const labelsHeader = labelsSection.createDiv({ cls: "belki-labels-header" });
    labelsHeader.createEl("h2", { text: "Labels" });
    labelsHeader.createEl("button", { cls: "belki-label-add", text: "+", attr: { type: "button" } }).addEventListener("click", () => {
      this.createLabelFromPrompt();
    });
    const labelList = labelsSection.createDiv({ cls: "belki-filter-list" });
    const labels = this.getAllLabels();
    if (labels.length === 0) {
      labelList.createDiv({ cls: "belki-empty belki-empty-small", text: "No labels yet." });
      return;
    }
    for (const label of labels) {
      const count = allTasks.filter((task) => !task.completed && task.labels.includes(label)).length;
      this.renderFilterRow(labelList, displayLabel(label), count, "", () => {
        this.activeLabel = label;
        this.activeFilter = null;
        this.render();
      }, getLabelColor(label, this.settings.labelColors).regular);
    }
  }
  renderBackToFilters(parent: HTMLElement) {
    parent.createEl("button", { cls: "belki-back-button", text: "Back to filters and labels" }).addEventListener("click", () => {
      this.activeFilter = null;
      this.activeLabel = null;
      this.render();
    });
  }
  renderFilterRow(parent: HTMLElement, name: string, count: number, icon: string, onClick: () => void, color?: string) {
    const row = parent.createEl("button", { cls: "belki-filter-row", attr: { type: "button" } });
    row.toggleClass("belki-label-row", Boolean(color));
    const dot = row.createSpan({ cls: "belki-filter-dot", text: icon });
    if (color) {
      dot.setText("");
      dot.addClass("belki-label-dot");
      dot.setCssStyles({ backgroundColor: color });
    }
    row.createSpan({ cls: "belki-filter-name", text: name });
    row.createSpan({ cls: "belki-row-count", text: String(count) });
    row.addEventListener("click", onClick);
  }
  /** "17/15" in red once a sector holds more open tasks than its limit (Settings → Sectors → Max). */
  markSectorLimit(el: Element | null, tag: string, count: number) {
    const limit = this.settings.sectors.find((s) => s.tag.toLowerCase() === tag.toLowerCase())?.limit;
    if (!el || !limit) return;
    el.setText(`${count}/${limit}`);
    el.toggleClass("is-over-limit", count > limit);
    el.setAttr("aria-label", count > limit ? `${count} open, more than the limit of ${limit}` : `${count} of at most ${limit}`);
  }
  /** Tags a section that holds exactly one sector's tasks, with that sector's color. */
  markSectorSection(section: HTMLElement, project: string) {
    section.addClass("is-sector-section");
    section.setCssProps({ "--belki-section-color": getProjectColor(project, this.settings.projectColors).regular });
  }
  createSection(parent: HTMLElement, title: string, count: number, renderHeaderAction?: (header: HTMLElement) => void) {
    const section = parent.createDiv({ cls: "belki-section" });
    const header = section.createDiv({ cls: "belki-section-header" });
    header.createEl("h2", { text: title });
    header.createSpan({ cls: "belki-section-count", text: String(count) });
    renderHeaderAction == null ? void 0 : renderHeaderAction(header);
    return section;
  }
  renderArchivedProjectsView(parent: HTMLElement, allTasks: Task[]) {
    const archivedProjects = this.settings.archivedProjects;
    if (archivedProjects.length === 0) {
      this.renderEmptySection(parent, "No archived projects.");
      return;
    }
    for (const project of archivedProjects) {
      const projectTasks = allTasks.filter(
        (task) => normalizeTaskProject(task.project) === project
      );
      const section = this.createSection(parent, projectDisplayName(project), projectTasks.length, (header) => {
        const badge = header.createSpan({ cls: "belki-archived-badge", text: "Archived" });
        badge.setCssStyles({ marginLeft: "auto" });
        const restoreBtn = header.createEl("button", {
          cls: "belki-button belki-restore-button",
          text: "Restore",
          attr: { type: "button" }
        });
        restoreBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          this.settings.archivedProjects = this.settings.archivedProjects.filter((p) => p !== project);
          void this.saveSettings().then(() => this.render());
        });
      });
      this.renderTaskList(section, this.sortTasks(projectTasks));
    }
  }
  renderOverdueRangeSelect(parent: HTMLElement) {
    const select = parent.createEl("select", {
      cls: "belki-overdue-range-select",
      attr: {
        "aria-label": "Overdue range"
      }
    });
    for (const range of OVERDUE_RANGES) {
      select.createEl("option", {
        text: overdueRangeLabel(range),
        value: range
      });
    }
    select.value = this.settings.defaultOverdueRange;
    select.addEventListener("click", (event) => event.stopPropagation());
    select.addEventListener("change", () => {
      this.settings.defaultOverdueRange = normalizeOverdueRange(select.value);
      void (async () => {
        await this.saveSettings();
        this.renderPreservingMainScroll();
      })();
    });
  }
  enableTodayDrop(section: HTMLElement) {
    section.addClass("belki-drop-zone");
    section.addEventListener("dragover", (event) => {
      const movable = this.getDraggedTasks(event).filter(
        (t) => !t.completed && !isToday(t.due) && isBeforeToday(t.due)
      );
      if (movable.length === 0) {
        return;
      }
      event.preventDefault();
      section.addClass("is-drop-target");
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "move";
      }
    });
    section.addEventListener("dragleave", (event) => {
      if (event.relatedTarget instanceof Node && section.contains(event.relatedTarget)) {
        return;
      }
      section.removeClass("is-drop-target");
    });
    section.addEventListener("drop", (event) => {
      const movable = this.getDraggedTasks(event).filter(
        (t) => !t.completed && !isToday(t.due) && isBeforeToday(t.due)
      );
      this.clearDropTargets();
      if (movable.length === 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const ids = movable.map((t) => t.id);
      this.selectedTaskIds.clear();
      void this.store.updateManyTasks(ids, { due: todayIso() });
    });
  }
  enableProjectDrop(button: HTMLElement, project: string) {
    button.addClass("belki-project-drop-zone");
    button.dataset.project = project;
    button.addEventListener("dragover", (event) => {
      const movable = this.getDraggedTasks(event).filter(
        (t) => !t.completed && normalizeTaskProject(t.project) !== project
      );
      if (movable.length === 0) {
        return;
      }
      event.preventDefault();
      button.addClass("is-drop-target");
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "move";
      }
    });
    button.addEventListener("dragleave", (event) => {
      if (event.relatedTarget instanceof Node && button.contains(event.relatedTarget)) {
        return;
      }
      button.removeClass("is-drop-target");
    });
    button.addEventListener("drop", (event) => {
      const movable = this.getDraggedTasks(event).filter(
        (t) => !t.completed && normalizeTaskProject(t.project) !== project
      );
      this.clearDropTargets();
      if (movable.length === 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const ids = movable.map((t) => t.id);
      this.selectedTaskIds.clear();
      void this.store.updateManyTasks(ids, { project });
    });
  }
  enableInboxDrop(button: HTMLElement) {
    button.addClass("belki-inbox-drop-zone");
    button.addEventListener("dragover", (event) => {
      const movable = this.getDraggedTasks(event).filter(
        (t) => !t.completed && normalizeTaskProject(t.project)
      );
      if (movable.length === 0) {
        return;
      }
      event.preventDefault();
      button.addClass("is-drop-target");
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "move";
      }
    });
    button.addEventListener("dragleave", (event) => {
      if (event.relatedTarget instanceof Node && button.contains(event.relatedTarget)) {
        return;
      }
      button.removeClass("is-drop-target");
    });
    button.addEventListener("drop", (event) => {
      const movable = this.getDraggedTasks(event).filter(
        (t) => !t.completed && normalizeTaskProject(t.project)
      );
      this.clearDropTargets();
      if (movable.length === 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const ids = movable.map((t) => t.id);
      this.selectedTaskIds.clear();
      void this.store.updateManyTasks(ids, { project: void 0 });
    });
  }
  enableDueDateDrop(section: HTMLElement, due: string) {
    section.addClass("belki-date-drop-zone");
    section.dataset.due = due;
    section.addEventListener("dragover", (event) => {
      const movable = this.getDraggedTasks(event).filter((t) => !t.completed && t.due !== due);
      if (movable.length === 0) {
        return;
      }
      event.preventDefault();
      section.addClass("is-drop-target");
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "move";
      }
    });
    section.addEventListener("dragleave", (event) => {
      if (event.relatedTarget instanceof Node && section.contains(event.relatedTarget)) {
        return;
      }
      section.removeClass("is-drop-target");
    });
    section.addEventListener("drop", (event) => {
      const movable = this.getDraggedTasks(event).filter((t) => !t.completed && t.due !== due);
      this.clearDropTargets();
      if (movable.length === 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const ids = movable.map((t) => t.id);
      this.selectedTaskIds.clear();
      void this.store.updateManyTasks(ids, { due });
    });
  }
  clearDropTargets() {
    this.containerEl.querySelectorAll(".is-drop-target, .is-drop-available").forEach((element) => {
      element.removeClass("is-drop-target");
      element.removeClass("is-drop-available");
    });
  }
  showDropTargets(tasks: Task[]) {
    this.clearDropTargets();
    const list = (tasks || []).filter((t) => !t.completed);
    if (list.length === 0) return;
    for (const projectTarget of Array.from(
      this.containerEl.querySelectorAll<HTMLElement>(".belki-project-drop-zone")
    )) {
      if (list.some((t) => normalizeTaskProject(t.project) !== projectTarget.dataset.project)) {
        projectTarget.addClass("is-drop-available");
      }
    }
    if (list.some((t) => normalizeTaskProject(t.project))) {
      this.containerEl.querySelector(".belki-inbox-drop-zone")?.addClass("is-drop-available");
    }
    if (list.some((t) => !isToday(t.due) && isBeforeToday(t.due))) {
      this.containerEl.querySelector(".belki-drop-zone")?.addClass("is-drop-available");
    }
    for (const dateTarget of Array.from(
      this.containerEl.querySelectorAll<HTMLElement>(".belki-date-drop-zone")
    )) {
      if (list.some((t) => t.due !== dateTarget.dataset.due)) {
        dateTarget.addClass("is-drop-available");
      }
    }
  }
  createDragImage(row: HTMLElement, count: number) {
    if (count && count > 1) {
      const badge = activeDocument.body.createDiv({ cls: ["belki-drag-preview", "belki-drag-preview-multi"] });
      badge.setText(`${count} tasks`);
      badge.setCssStyles({
        position: "absolute",
        top: "-9999px",
        left: "-9999px"
      });
      return badge;
    }
    const dragImage = row.cloneNode(true) as HTMLElement;
    dragImage.addClass("belki-drag-preview");
    dragImage.setCssStyles({
      position: "absolute",
      top: "-9999px",
      left: "-9999px",
      width: `${row.offsetWidth}px`
    });
    activeDocument.body.appendChild(dragImage);
    return dragImage;
  }
  getDraggedTasks(event: DragEvent): Task[] {
    let ids = this.draggedTaskIds;
    if (!ids || ids.length === 0) {
      const fallbackId = this.draggedTaskId || event.dataTransfer?.getData("application/x-belki-task-id") || event.dataTransfer?.getData("text/plain");
      ids = fallbackId ? [fallbackId] : [];
    }
    if (ids.length === 0) {
      return [];
    }
    const byId = new Map(this.store.getTasks().map((task) => [task.id, task]));
    return ids.map((id) => byId.get(id)).filter((task) => task !== void 0);
  }
  toggleTaskSelection(id: string) {
    if (this.selectedTaskIds.has(id)) {
      this.selectedTaskIds.delete(id);
    } else {
      this.selectedTaskIds.add(id);
    }
    this.render();
  }
  hasDragTarget(task: Task) {
    if (task.completed) {
      return false;
    }
    // Cheap checks first: this runs once per rendered row, and the
    // upcoming-dates check scans every task, so only reach it when the
    // others haven't already decided.
    if (!isToday(task.due) && isBeforeToday(task.due)) return true;
    const currentProject = normalizeTaskProject(task.project);
    if (currentProject) return true;
    const canMoveToProject = uniqueRealProjects([
      ...this.store.getProjects(),
      ...Object.keys(this.settings.projectColors)
    ]).some((project) => project !== currentProject);
    if (canMoveToProject) return true;
    return this.mode === "upcoming" && this.getUpcomingDropDates().some((date) => date !== task.due);
  }
  /** One focus group in Today: its tasks and "n/limit", marked once over the limit. */
  renderFocusSection(parent: HTMLElement, title: string, tasks: Task[], limit: number, emptyText: string) {
    const section = this.createSection(parent, title, tasks.length);
    section.addClass("is-focus-section");
    const count = section.querySelector(".belki-section-count");
    if (count) {
      count.setText(`${tasks.length}/${limit}`);
      count.toggleClass("is-over-limit", tasks.length > limit);
      if (tasks.length > limit) count.setAttr("aria-label", `More than ${limit}`);
    }
    if (tasks.length === 0) {
      section.createDiv({ cls: "belki-empty belki-empty-small", text: emptyText });
      return;
    }
    this.renderTaskList(section, tasks);
  }
  renderEmptySection(parent: HTMLElement, text: string) {
    const section = parent.createDiv({ cls: "belki-section" });
    section.createDiv({ cls: "belki-empty", text });
  }
  renderTaskList(parent: HTMLElement, tasks: Task[]) {
    const list = parent.createDiv({ cls: "belki-task-list" });
    if (tasks.length === 0) {
      list.createDiv({ cls: "belki-empty belki-empty-small", text: "Nothing here." });
      return;
    }
    for (const task of tasks) {
      this.renderTaskRow(list, task);
    }
  }
  renderTaskRow(parent: HTMLElement, task: Task) {
    const row = parent.createDiv({ cls: "belki-task-row" });
    row.toggleClass("is-completed", task.completed);
    row.toggleClass("is-highlighted", this.highlightedTaskId === task.id);
    row.toggleClass("is-selected", this.selectedTaskIds.has(task.id));
    if (!task.completed) {
      row.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        // Right-click on a selected row acts on the whole selection.
        if (this.selectedTaskIds.size > 1 && this.selectedTaskIds.has(task.id)) {
          const selected = this.store.getTasks().filter((t) => this.selectedTaskIds.has(t.id) && !t.completed);
          showSelectionContextMenu(this.store, selected, event, () => {
            this.selectedTaskIds.clear();
            this.render();
          });
          return;
        }
        showTaskContextMenu(this.store, task, event, this.settings.timeBlocking ? (menu) => {
          menu.addItem((item) => item.setTitle("Plan a time today\u2026").setIcon("clock").onClick(() => this.pickTaskForBlock(task)));
        } : void 0);
      });
    }
    row.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        this.toggleTaskSelection(task.id);
        return;
      }
      if (this.selectedTaskIds.size > 0) {
        this.selectedTaskIds.clear();
      }
      this.openTaskDetail(task);
    });
    const dragHandle = row.createEl("button", {
      cls: "belki-task-drag-handle",
      text: "\u22EE\u22EE",
      attr: {
        type: "button",
        "aria-label": `Drag ${task.title}`
      }
    });
    if (task.completed || !this.hasDragTarget(task)) {
      dragHandle.addClass("is-disabled");
      dragHandle.setAttr("disabled", "true");
    } else {
      dragHandle.setAttr("draggable", "true");
      dragHandle.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      dragHandle.addEventListener("dragstart", (event) => {
        event.stopPropagation();
        const dragIds = this.selectedTaskIds.has(task.id) && this.selectedTaskIds.size > 1 ? Array.from(this.selectedTaskIds) : [task.id];
        this.draggedTaskIds = dragIds;
        this.draggedTaskId = task.id;
        const draggedTasks = this.getDraggedTasks(event);
        const dragImage = this.createDragImage(row, dragIds.length);
        row.addClass("is-dragging");
        event.dataTransfer?.setData("application/x-belki-task-id", task.id);
        event.dataTransfer?.setData("text/plain", task.id);
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setDragImage(dragImage, 24, 24);
        }
        this.showDropTargets(draggedTasks);
        window.setTimeout(() => dragImage.remove(), 0);
      });
      dragHandle.addEventListener("dragend", () => {
        this.draggedTaskId = null;
        this.draggedTaskIds = null;
        row.removeClass("is-dragging");
        this.clearDropTargets();
      });
    }
    const checkbox = row.createEl("button", {
      cls: `belki-task-checkbox ${getPriorityClass(task.priority)}`,
      attr: {
        type: "button",
        "aria-label": task.completed ? "Mark task incomplete" : "Complete task"
      }
    });
    const checkboxPriorityColor = getPriorityColor(task.priority);
    checkbox.setCssProps({
      "--belki-priority-text": checkboxPriorityColor.color,
      "--belki-priority-bg": checkboxPriorityColor.light
    });
    checkbox.toggleClass("is-checked", task.completed);
    checkbox.addEventListener("click", (event) => {
      event.stopPropagation();
      void this.store.toggleComplete(task.id);
    });
    const content = row.createDiv({ cls: "belki-task-content" });
    renderLinkedText(task.title, content.createDiv({ cls: "belki-task-title" }), this.app);
    if (task.description) {
      renderLinkedText(task.description, content.createDiv({ cls: "belki-task-description" }), this.app);
    }
    const meta = content.createDiv({ cls: "belki-task-meta" });
    if (task.due) {
      const dateSpan = meta.createSpan({
        cls: `belki-task-date${isBeforeToday(task.due) ? " is-overdue" : isToday(task.due) ? " is-today" : ""}`,
        text: formatDueChip(task.due)
      });
      if (task.repeat) {
        const ri = dateSpan.createSpan({ cls: "belki-task-repeat-icon" });
        setIcon(ri, "repeat");
      }
    }
    this.renderWaitingAge(meta, task);
    this.renderStuck(meta, task, false);
    if (this.settings.timeBlocking) renderBlockChip(meta, this.todaysBlocks().find((b) => b.taskId === task.id));
    if (task.deadline) {
      meta.createSpan({
        cls: `belki-task-deadline${isBeforeToday(task.deadline) ? " is-overdue" : ""}`,
        text: `Deadline ${formatShortDate(task.deadline)}`
      });
    }
    if (task.labels.length > 0) {
      for (const label of task.labels) {
        const chip = meta.createSpan({ cls: "belki-task-label", text: displayLabel(label) });
        const labelColor = getLabelColor(label, this.settings.labelColors);
        chip.setCssStyles({
          borderColor: labelColor.light,
          backgroundColor: labelColor.light
        });
        chip.addEventListener("click", (e) => {
          e.stopPropagation();
          this.mode = "filters";
          this.activeLabel = label;
          this.activeFilter = null;
          this.selectedProjects = new Set();
          this.render();
        });
      }
    }
    if (task.attachments.length > 0) {
      meta.createSpan({
        cls: "belki-task-attachments",
        text: `\u{1F4CE} ${task.attachments.length}`
      });
    }
    if (!task.completed && task.completedOccurrences && task.completedOccurrences.length > 0) {
      const last = task.completedOccurrences[task.completedOccurrences.length - 1];
      const lastSpan = meta.createSpan({ cls: "belki-task-last-completed" });
      setIcon(lastSpan.createSpan({ cls: "belki-chip-icon" }), "check");
      lastSpan.createSpan({ text: formatDueChip(last) });
    }
    const project = normalizeTaskProject(task.project);
    if (project) {
      const projectColor = getProjectColor(project, this.settings.projectColors);
      const projectChip = row.createDiv({ cls: "belki-task-project" });
      projectChip.setCssStyles({ backgroundColor: projectColor.light });
      projectChip.createSpan({ cls: "belki-project-dot" }).setCssStyles({ backgroundColor: projectColor.regular });
      projectChip.createSpan({ text: projectDisplayName(project) });
    }
    const actions = row.createDiv({ cls: "belki-task-actions" });
    const backlinkBtn = actions.createEl("button", {
      cls: "belki-task-backlink",
      attr: {
        type: "button",
        "aria-label": "Open task in note"
      }
    });
    setIcon(backlinkBtn, "file-symlink");
    backlinkBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      void this.openTaskInNote(task);
    });
    const deleteBtn = actions.createEl("button", {
      cls: "belki-task-delete",
      attr: {
        type: "button",
        "aria-label": "Delete task"
      }
    });
    // Same Lucide icon set and box as the jump button, so the pair lines up.
    setIcon(deleteBtn, "x");
    deleteBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      new ConfirmModal(this.app, {
        title: "Delete task?",
        subject: task.title,
        body: "This removes the line from your tasks file. You can still undo it right after.",
        confirmText: "Delete",
        destructive: true
      }, () => {
        void this.store.deleteTask(task.id);
      }).open();
    });
  }
  feedsById(): Map<string, CalendarFeed> {
    return new Map(this.settings.calendars.map((feed) => [feed.id, feed]));
  }
  calendarEntries(): Task[] {
    if (!this.calendar.enabled || !this.settings.planningEnabled) return [];
    const feeds = this.feedsById();
    return this.calendar.events()
      .filter((event) => feeds.get(event.feedId)?.inYearPlan)
      .map((event, order): Task => {
        const feed = feeds.get(event.feedId);
        return {
          id: event.id,
          title: event.title,
          completed: false,
          due: event.endDay,
          start: event.startDay !== event.endDay ? event.startDay : void 0,
          priority: "none",
          labels: [],
          attachments: [],
          extraProperties: [],
          order,
          planning: true,
          calendar: { color: feed?.color || "#3d6a8c", feedName: feed?.name || "Calendar", event }
        };
      });
  }
  openEvent(event: CalEvent) {
    new EventModal(this.app, event, this.feedsById().get(event.feedId), (e) => {
      void this.store.createTaskInEditor("", { title: e.title, due: taskDueForEvent(e, todayIso()) }).then(() => this.render());
    }).open();
  }
  /**
   * Weekly review: how many tasks you finish in a usual week, next to what the
   * first sector (This week) holds now. Plain numbers, no judgement.
   */
  renderReviewCapacity(modal: HTMLElement) {
    if (this.capacityPerWeek === null) {
      if (!this.capacityLoading) {
        this.capacityLoading = true;
        void this.store.completionDatesSince(shiftIsoDate(todayIso(), -27)).then((dates) => {
          this.capacityPerWeek = Math.round(dates.length / 4);
          this.capacityLoading = false;
          if (this.reviewOpen) this.render();
        });
      }
      return;
    }
    const first = this.settings.sectors.find((s) => !s.isWaiting);
    if (!first) return;
    const open = this.store.getTasks().filter((t) => !t.completed && (normalizeTaskProject(t.project) || "").toLowerCase() === first.tag.toLowerCase()).length;
    const line = modal.createDiv({ cls: "belki-review-capacity" });
    const over = this.capacityPerWeek > 0 && open > this.capacityPerWeek;
    line.toggleClass("is-over", over);
    line.setText(
      `You finished about ${this.capacityPerWeek} task${this.capacityPerWeek === 1 ? "" : "s"} a week over the last four weeks (repeating tasks not counted). ` +
      `${first.label} holds ${open} now${over ? ", more than you usually finish." : "."}`
    );
  }
  /** Calendar events in a review: tomorrow (daily) or the next 7 days (weekly), to plan around them. */
  renderReviewCalendar(modal: HTMLElement, type: string) {
    if (!this.calendar.enabled || (type !== "daily" && type !== "weekly")) return;
    const today = todayIso();
    const days = Array.from({ length: type === "daily" ? 1 : 7 }, (_, i) => shiftIsoDate(today, i + 1));
    const items = calendarItems(this.calendar.events(), days, this.feedsById(), null, type === "weekly", (e) => this.openEvent(e));
    if (!items.length) return;
    const box = modal.createEl("details", { cls: "belki-review-coming-up" });
    if (this.reviewCalendarOpen) box.setAttr("open", "");
    box.addEventListener("toggle", () => {
      this.reviewCalendarOpen = box.open;
    });
    const label = type === "daily" ? "Tomorrow in your calendar" : "Your calendar, next 7 days";
    box.createEl("summary", { text: `${label} (${items.length})` });
    renderAgenda(box, type === "daily" ? "Tomorrow" : "Next 7 days", this.calendarNote(), items);
  }
  /** Today's agenda: calendar events (module on) plus planning entries for today and the next 7 days. */
  renderDayPlan(parent: HTMLElement) {
    const today = todayIso();
    const items: AgendaItem[] = [];
    if (this.calendar.enabled) items.push(...calendarItems(this.calendar.events(), [today], this.feedsById(), nowMinutes(), false, (e) => this.openEvent(e)));
    if (this.settings.planningEnabled) {
      items.push(...planningItems(upcomingEntries(this.store.getPlanningEntries(), today, 7), today, (entry) => new PlanningEntryModal(this, entry, false).open()));
    }
    const synced = this.calendar.enabled ? this.calendarNote() : "";
    renderAgenda(parent, this.calendar.enabled ? "Day plan" : "Planning \u00b7 today and the next 7 days", synced, items,
      this.settings.planningEnabled ? { label: "Year plan \u2192", onClick: () => this.openYearPlan() } : void 0);
  }
  /** Upcoming: calendar events and planning entries for the next two weeks. */
  /** Week view only on screens wide enough for seven columns. */
  weekView(): boolean {
    return this.settings.upcomingWeekView === true && !Platform.isPhone;
  }
  /** Upcoming as seven columns (tomorrow onwards): events, year-plan entries, and tasks to drag between days. */
  renderWeek(parent: HTMLElement, active: Task[]) {
    const today = todayIso();
    const days = Array.from({ length: 7 }, (_, i) => shiftIsoDate(today, i + 1));
    const feeds = this.feedsById();
    const events = this.calendar.enabled ? this.calendar.events() : [];
    const planning = this.settings.planningEnabled ? upcomingEntries(this.store.getPlanningEntries(), today, 8) : [];
    if (this.planWeekOpen) this.renderPlanStrip(parent, active);
    const grid = parent.createDiv({ cls: "belki-week" });
    for (const day of days) {
      const [y, m, d] = day.split("-").map(Number);
      const date = new Date(y, m - 1, d);
      const col = grid.createDiv({ cls: "belki-week-day" });
      col.toggleClass("is-weekend", date.getDay() === 0 || date.getDay() === 6);
      this.enableDueDateDrop(col, day);
      const dayTasks = this.sortTasks(active.filter((t) => t.due === day));
      const head = col.createDiv({ cls: "belki-week-head" });
      head.createSpan({ cls: "belki-week-weekday", text: new Intl.DateTimeFormat("en-GB", { weekday: "short" }).format(date) });
      head.createSpan({ cls: "belki-week-date", text: new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(date) });
      if (dayTasks.length) head.createSpan({ cls: "belki-week-count", text: String(dayTasks.length) });
      const agenda = col.createDiv({ cls: "belki-week-agenda" });
      for (const piece of eventsOnDay(events, day)) {
        const row = agenda.createDiv({ cls: "belki-week-event", attr: { role: "button", tabindex: "0" } });
        const color = feeds.get(piece.event.feedId)?.color;
        if (color) row.setCssProps({ "--belki-event-color": color });
        if (!piece.allDay) row.createSpan({ cls: "belki-week-event-time", text: formatMinutes(piece.startMin) });
        row.createSpan({ cls: "belki-week-event-title", text: piece.event.title });
        row.addEventListener("click", () => this.openEvent(piece.event));
      }
      for (const entry of planning.filter((e) => isEntryOn(e, day))) {
        const row = agenda.createDiv({ cls: "belki-week-event is-planning", attr: { role: "button", tabindex: "0" } });
        row.createSpan({ cls: "belki-year-diamond" });
        row.createSpan({ cls: "belki-week-event-title", text: entry.title.replace(/\[\[([^\]|]+)(\|([^\]]+))?\]\]/g, (_m, target: string, _a, alias?: string) => alias || target) });
        row.addEventListener("click", () => new PlanningEntryModal(this, entry, false).open());
      }
      if (!agenda.childElementCount) agenda.remove();
      const list = col.createDiv({ cls: "belki-week-tasks" });
      for (const task of dayTasks) this.renderWeekCard(list, task);
    }
  }
  /** "To plan": the first sector's open tasks without a date, as cards to drag onto the days below. */
  renderPlanStrip(parent: HTMLElement, active: Task[]) {
    const first = this.settings.sectors.find((s) => !s.isWaiting);
    if (!first) return;
    const undated = this.sortTasks(active.filter((t) => !t.due && (normalizeTaskProject(t.project) || "").toLowerCase() === first.tag.toLowerCase()));
    const strip = parent.createDiv({ cls: "belki-week-plan" });
    const head = strip.createDiv({ cls: "belki-week-plan-head" });
    head.createSpan({ cls: "belki-week-plan-title", text: `To plan \u00b7 ${first.label}, no date yet` });
    head.createSpan({ cls: "belki-week-count", text: String(undated.length) });
    head.createSpan({ cls: "belki-week-plan-hint", text: undated.length ? "Drag each task onto a day." : "Everything has a day. Nice." });
    const list = strip.createDiv({ cls: "belki-week-plan-list" });
    for (const task of undated) this.renderWeekCard(list, task);
  }
  /** A compact task card for the week view: check off, click to edit, drag to another day. */
  renderWeekCard(parent: HTMLElement, task: Task) {
    const card = parent.createDiv({ cls: "belki-week-task", attr: { draggable: "true" } });
    const checkbox = card.createEl("button", { cls: `belki-task-checkbox ${getPriorityClass(task.priority)}`, attr: { type: "button", "aria-label": "Complete task" } });
    const priorityColor = getPriorityColor(task.priority);
    checkbox.setCssProps({ "--belki-priority-text": priorityColor.color, "--belki-priority-bg": priorityColor.light });
    checkbox.addEventListener("click", (event) => {
      event.stopPropagation();
      void this.store.toggleComplete(task.id);
    });
    const body = card.createDiv({ cls: "belki-week-task-body" });
    renderLinkedText(task.title, body.createDiv({ cls: "belki-week-task-title" }), this.app);
    const sector = this.settings.sectors.find((s) => s.tag === normalizeTaskProject(task.project));
    body.createDiv({ cls: "belki-week-task-sector", text: sector ? sector.label : INBOX_SECTOR });
    card.addEventListener("click", () => {
      void this.store.editTaskInEditor(task.id);
    });
    card.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      showTaskContextMenu(this.store, task, event);
    });
    card.addEventListener("dragstart", (event) => {
      this.draggedTaskIds = [task.id];
      this.draggedTaskId = task.id;
      card.addClass("is-dragging");
      event.dataTransfer?.setData("application/x-belki-task-id", task.id);
      event.dataTransfer?.setData("text/plain", task.id);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
      this.showDropTargets([task]);
    });
    card.addEventListener("dragend", () => {
      this.draggedTaskId = null;
      this.draggedTaskIds = null;
      card.removeClass("is-dragging");
      this.clearDropTargets();
    });
  }
  renderUpcomingAgenda(parent: HTMLElement) {
    const today = todayIso();
    const items: AgendaItem[] = [];
    if (this.calendar.enabled) {
      const days = Array.from({ length: 14 }, (_, i) => shiftIsoDate(today, i + 1));
      items.push(...calendarItems(this.calendar.events(), days, this.feedsById(), null, true, (e) => this.openEvent(e)));
    }
    if (this.settings.planningEnabled) {
      items.push(...planningItems(upcomingEntries(this.store.getPlanningEntries(), today, 14), today, (entry) => new PlanningEntryModal(this, entry, false).open()));
    }
    renderAgenda(parent, this.calendar.enabled ? "Coming up \u00b7 next 2 weeks" : "Planning \u00b7 next 2 weeks", this.calendar.enabled ? this.calendarNote() : "", items,
      this.settings.planningEnabled ? { label: "Year plan \u2192", onClick: () => this.openYearPlan() } : void 0);
  }
  calendarNote(): string {
    const errors = this.calendar.errors();
    if (errors.length) return `${errors[0].feed.name}: ${errors[0].error}`;
    const synced = this.calendar.lastSynced();
    return synced ? `synced ${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(synced))}` : "not synced yet";
  }
  /** Today's time blocks; blocks saved on another day have expired. */
  todaysBlocks(): TimeBlock[] {
    const saved = this.settings.timeBlocks;
    return saved.date === todayIso() ? saved.blocks : [];
  }
  saveBlocks(blocks: TimeBlock[]) {
    this.settings.timeBlocks = { date: todayIso(), blocks };
    void this.saveSettings();
    this.render();
  }
  /** Moves the timeline's "now" line without redrawing the board. */
  updateNowLine() {
    const line = this.containerEl.querySelector<HTMLElement>(".belki-timeline-now");
    if (line) placeNowLine(line, this.settings.dayStartHour, this.settings.dayEndHour, nowMinutes());
  }
  timelineHost(): TimelineHost {
    const tasks = new Map(this.store.getTasks().map((t) => [t.id, t]));
    return {
      app: this.app,
      dayStartHour: this.settings.dayStartHour,
      dayEndHour: this.settings.dayEndHour,
      blocks: this.todaysBlocks().filter((b) => tasks.has(b.taskId)),
      picked: this.pickedForBlock,
      taskTitle: (id) => tasks.get(id)?.title ?? null,
      taskDone: (id) => tasks.get(id)?.completed === true,
      placeBlock: (id, start) => {
        // The block refers to the task by id, so the id has to be in the file first.
        if (this.store.idsNotInFile.has(id)) {
          void this.store.ensureIdInFile(id).then((ok) => {
            if (ok) this.timelineHost().placeBlock(id, start);
          });
          return;
        }
        const blocks = this.todaysBlocks().filter((b) => b.taskId !== id);
        const previous = this.todaysBlocks().find((b) => b.taskId === id);
        const end = Math.max(this.settings.dayEndHour, this.settings.dayStartHour + 1) * 60;
        const duration = previous?.duration ?? 60;
        blocks.push({ taskId: id, start: Math.max(0, Math.min(start, end - 30)), duration });
        this.pickedForBlock = null;
        this.draggedTaskId = null;
        this.draggedTaskIds = null;
        this.clearDropTargets();
        this.saveBlocks(blocks);
      },
      setDuration: (id, duration) => this.saveBlocks(this.todaysBlocks().map((b) => (b.taskId === id ? { ...b, duration } : b))),
      removeBlock: (id) => this.saveBlocks(this.todaysBlocks().filter((b) => b.taskId !== id)),
      draggedTaskId: () => this.draggedTaskId,
      openEvent: (event) => this.openEvent(event),
      eventColor: (event) => this.feedsById().get(event.feedId)?.color
    };
  }
  /** Context-menu entry: pick a task, then tap a time on the timeline (works without drag, e.g. on phones). */
  pickTaskForBlock(task: Task) {
    this.pickedForBlock = task.id;
    this.mode = "today";
    this.todayPane = "timeline";
    this.render();
    new Notice(`Tap a time on the timeline for \u201c${task.title}\u201d.`);
  }
  openYearPlan() {
    this.mode = "year";
    this.selectedProjects = new Set();
    this.mobileNavOpen = false;
    this.render();
  }
  renderLinkedTitle(text: string, el: HTMLElement) {
    renderLinkedText(text, el, this.app);
  }
  /** Type-and-Enter field that files a task straight into the Inbox. */
  renderQuickCapture(parent: HTMLElement) {
    const form = parent.createEl("form", { cls: "belki-quick-capture" });
    const icon = form.createSpan({ cls: "belki-quick-capture-icon" });
    setIcon(icon, "plus");
    const input = form.createEl("input", {
      cls: "belki-quick-capture-input",
      attr: {
        type: "text",
        placeholder: "Capture a task, then press enter",
        "aria-label": "Quick capture to inbox",
        enterkeyhint: "done",
        autocomplete: "off"
      }
    });
    input.value = this.captureDraft;
    this.captureInputEl = input;
    // Shows the date read from words ("… fr", "morgen …") before Enter.
    const preview = parent.createDiv({ cls: "belki-quick-capture-preview" });
    const updatePreview = () => {
      const words = this.settings.dateWords ? extractDateWords(input.value, todayIso()) : null;
      preview.empty();
      preview.toggleClass("is-visible", Boolean(words?.due));
      if (!words?.due) return;
      const [y, m, d] = words.due.split("-").map(Number);
      const when = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" }).format(new Date(y, m - 1, d));
      preview.setText(`\u{1F4C5} ${when}, from \u201c${words.matched}\u201d`);
    };
    updatePreview();
    input.addEventListener("input", () => {
      this.captureDraft = input.value;
      updatePreview();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      this.captureDraft = "";
      input.value = "";
      updatePreview();
      void this.store.createTaskFromText(text).then((saved) => {
        if (saved) return;
        // Not written (e.g. the file changed on disk): give the text back.
        this.captureDraft = text;
        this.render();
      });
    });
    // A pasted list becomes one task per line instead of one long task.
    input.addEventListener("paste", (event) => {
      const pasted = event.clipboardData?.getData("text/plain") || "";
      const lines = pasted.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) return;
      event.preventDefault();
      void this.store.createTasksFromLines(lines).then((count) => {
        if (count) new Notice(`Added ${count} task${count === 1 ? "" : "s"} to the inbox.`);
        else new Notice("Couldn't add the pasted tasks. The tasks file changed on disk; please paste again.");
      });
    });
  }
  /** "3 wk" on the board, "3 weeks in This week" in the review, once a task is stuck in its sector. */
  renderStuck(parent: HTMLElement, task: Task, long: boolean) {
    const stay = this.settings.sectorSince[task.id];
    const weeks = stuckWeeks(task, stay, this.settings.sectors, todayIso(), this.settings.stuckWeeks);
    if (!weeks) return;
    const sector = this.settings.sectors.find((s) => s.tag.toLowerCase() === stay.sector.toLowerCase());
    const where = sector ? sector.label : projectDisplayName(stay.sector);
    const chip = parent.createSpan({
      cls: "belki-task-stuck",
      text: long ? `${weeks} weeks in ${where}` : `${weeks} wk`
    });
    chip.setAttr("aria-label", `In ${where} since ${formatShortDate(stay.since)}`);
  }
  /** "Waiting 12 d" on open tasks in the waiting sector; marked once it passes the threshold. */
  renderWaitingAge(parent: HTMLElement, task: Task) {
    if (task.completed) return;
    const since = this.settings.waitingSince[task.id];
    if (!since) return;
    const waiting = findWaitingSector(this.settings.sectors);
    if (!waiting || (normalizeTaskProject(task.project) || "").toLowerCase() !== waiting.tag.toLowerCase()) return;
    const today = todayIso();
    const threshold = this.settings.waitingHighlightDays;
    const chip = parent.createSpan({ cls: "belki-task-waiting", text: formatWaitingAge(since, today) });
    chip.toggleClass("is-stale", threshold > 0 && waitingDays(since, today) >= threshold);
    chip.setAttr("aria-label", `Waiting since ${formatShortDate(since)}`);
  }
  async openTaskInNote(task: Task) {
    const path = task.sourcePath || this.store.filePath;
    if (!path) {
      new Notice("No source file for this task.");
      return;
    }
    const file = this.app.vault.getFileByPath(path);
    if (!file) {
      new Notice(`Source file not found: ${path}`);
      return;
    }
    let line = -1;
    try {
      const content = await this.app.vault.read(file);
      const lines = content.split(/\r?\n/);
      const needle = `${E_ID} ${task.id}`;
      line = lines.findIndex((l) => l.includes(needle));
      // A line without 🆔 yet (typed or pasted into the file): find it by its title.
      // Compare the parsed title exactly, so "Call mom" doesn't land on "Call mom about the trip".
      if (line < 0 && task.title) line = lines.findIndex((l) => isTaskLine(l) && hasTaskMarker(l) && parseTaskLine(l, "", 0)?.task.title === task.title);
    } catch {
      // best-effort: placing the cursor on the task line is optional
    }
    const leaf = this.app.workspace.getLeaf(true);
    await leaf.openFile(file);
    if (line >= 0) {
      if (leaf.view instanceof MarkdownView) {
        const editor = leaf.view.editor;
        editor.setCursor({ line, ch: 0 });
        editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
      }
    }
  }
  openTaskDetail(task: Task) {
    void this.store.editTaskInEditor(task.id).then(() => this.renderPreservingMainScroll());
  }
  getVisibleTasks(tasks: Task[]): Task[] {
    const archivedSet = new Set(this.settings.archivedProjects);
    const active = tasks.filter(
      (task) => !task.completed && !archivedSet.has(normalizeTaskProject(task.project) || "") && !task.parentId
    );
    if (this.mode === "inbox") {
      return this.getInboxTasks(active);
    }
    if (this.mode === "today") {
      return this.getTodayTasks(active);
    }
    if (this.mode === "upcoming") {
      return this.getUpcomingTasks(active);
    }
    if (this.mode === "completed") {
      return this.sortTasks(tasks.filter(
        (task) => !archivedSet.has(normalizeTaskProject(task.project) || "") && (task.completed || task.completedOccurrences && task.completedOccurrences.length > 0)
      ));
    }
    if (this.mode === "projects") {
      return this.sortTasks(
        this.selectedProjects.size > 0
          ? active.filter((task) => this.selectedProjects.has(normalizeTaskProject(task.project) || ""))
          : active.filter((task) => Boolean(normalizeTaskProject(task.project)))
      );
    }
    if (this.mode === "archived") {
      return [];
    }
    if (this.mode === "filters") {
      if (this.activeFilter) {
        const definition = this.getFilterDefinitions(tasks).find(
          (filter) => filter.id === this.activeFilter
        );
        return definition ? definition.tasks : [];
      }
      if (this.activeLabel) {
        return this.sortTasks(
          active.filter((task) => task.labels.includes(this.activeLabel || ""))
        );
      }
      return [];
    }
    if (this.mode === "search") {
      const query = this.searchQuery.trim().toLowerCase();
      if (!query) {
        return [];
      }
      const searchPool = this.settings.searchExcludeCompleted ? active : tasks;
      return searchPool.filter((task) => searchableText(task).includes(query)).sort((a, b) => this.compareTasks(a, b));
    }
    return this.sortTasks(active);
  }
  getInboxTasks(tasks: Task[]): Task[] {
    return this.sortTasks(
      tasks.filter((task) => !normalizeTaskProject(task.project))
    );
  }
  getTodayTasks(tasks: Task[]): Task[] {
    const today = todayIso();
    return [
      ...tasks.filter((task) => task.due === today),
      ...this.getOverdueTasks(tasks)
    ].sort((a, b) => {
      if (a.due && b.due && a.due !== b.due) {
        return compareIsoDates(b.due, a.due);
      }
      return this.compareTasks(a, b);
    });
  }
  getOverdueTasks(tasks: Task[]): Task[] {
    return tasks.filter((task) => this.isInSelectedOverdueRange(task));
  }
  isInSelectedOverdueRange(task: Task): boolean {
    if (task.completed || !task.due || task.due >= todayIso()) {
      return false;
    }
    if (this.settings.defaultOverdueRange === "yesterday") {
      return task.due === yesterdayIso();
    }
    if (this.settings.defaultOverdueRange === "last7") {
      return task.due >= addDaysIso2(-7);
    }
    if (this.settings.defaultOverdueRange === "last30") {
      return task.due >= addDaysIso2(-30);
    }
    return task.due < addDaysIso2(-30);
  }
  getUpcomingTasks(tasks: Task[]): Task[] {
    return tasks.filter((task) => isAfterToday(task.due)).sort((a, b) => {
      if (a.due && b.due && a.due !== b.due) {
        return compareIsoDates(a.due, b.due);
      }
      return this.compareTasks(a, b);
    });
  }
  getUpcomingDropDates() {
    return [...new Set(
      this.store.getTasks().filter((task) => !task.completed && isAfterToday(task.due)).map((task) => task.due).filter((due) => Boolean(due))
    )].sort(compareIsoDates);
  }
  sortTasks(tasks: Task[]): Task[] {
    return [...tasks].sort((a, b) => this.compareTasks(a, b));
  }
  compareTasks(a: Task, b: Task): number {
    return compareTasksByMode(a, b, this.settings.sortMode);
  }
  /** Selected sectors in sidebar/settings order, not Set insertion order. */
  getOrderedSelectedProjects(): string[] {
    const projects: string[] = [];
    for (const project of this.store.getProjects()) {
      const cleanProject = normalizeTaskProject(project);
      if (cleanProject && this.selectedProjects.has(cleanProject)) projects.push(cleanProject);
    }
    return projects;
  }
  getSectorsTitle(): string {
    const selected = this.getOrderedSelectedProjects();
    if (selected.length === 0) return "Sectors";
    if (selected.length <= 3) return selected.map((p) => projectDisplayName(p)).join(" + ");
    return `${selected.length} sectors`;
  }
  /** Editorial style only: a short line above the page title saying what the view is for. */
  renderEyebrow(parent: HTMLElement) {
    if (this.settings.visualStyle !== "editorial") return;
    const text = this.getEyebrow();
    if (text) parent.createDiv({ cls: "belki-eyebrow", text });
  }
  getEyebrow(): string {
    switch (this.mode) {
      case "overview": return "What needs you today, and where your sectors stand";
      case "inbox": return "Captured, not yet sorted into a sector";
      case "today": return "Due today, plus anything overdue";
      case "upcoming": return "Dated tasks ahead, day by day";
      case "projects": return this.selectedProjects.size > 1 ? "Several sectors, side by side" : "Tasks by time sector";
      case "completed": return "What you finished";
      case "filters": return "Saved filters and labels";
      case "year": return "Planning, quarter by quarter";
      case "archived": return "Sectors you have put away";
      default: return "";
    }
  }
  getTitle() {
    if (this.mode === "overview") {
      return "Overview";
    }
    if (this.mode === "inbox") {
      return "Inbox";
    }
    if (this.mode === "today") {
      return "Today";
    }
    if (this.mode === "upcoming") {
      return "Upcoming";
    }
    if (this.mode === "projects") {
      return this.getSectorsTitle();
    }
    if (this.mode === "completed") {
      return "Completed";
    }
    if (this.mode === "year") {
      return "Year plan";
    }
    if (this.mode === "archived") {
      return "Archived projects";
    }
    if (this.mode === "filters") {
      if (this.activeFilter) {
        return this.getFilterDefinitions(this.store.getTasks()).find(
          (filter) => filter.id === this.activeFilter
        )?.name || "Filters & Labels";
      }
      if (this.activeLabel) {
        return displayLabel(this.activeLabel);
      }
      return "Filters & Labels";
    }
    return "Search";
  }
  getFilterDefinitions(tasks: Task[]) {
    const active = tasks.filter((task) => !task.completed);
    const today = todayIso();
    const definitions = [
      {
        id: "p1",
        name: "Priority 1",
        icon: "1",
        tasks: active.filter((task) => task.priority === "P1")
      },
      {
        id: "p2",
        name: "Priority 2",
        icon: "2",
        tasks: active.filter((task) => task.priority === "P2")
      },
      {
        id: "p3",
        name: "Priority 3",
        icon: "3",
        tasks: active.filter((task) => task.priority === "P3")
      },
      {
        id: "p4",
        name: "Priority 4",
        icon: "4",
        tasks: active.filter((task) => task.priority === "P4")
      },
      {
        id: "all",
        name: "View all",
        icon: "\u2022",
        tasks: active
      },
      {
        id: "no-due",
        name: "No due date",
        icon: "\u25CB",
        tasks: active.filter((task) => !task.due)
      },
      {
        id: "today",
        name: "Today",
        icon: "\u25CF",
        tasks: active.filter((task) => task.due === today)
      },
      {
        id: "overdue",
        name: "Overdue",
        icon: "!",
        tasks: active.filter((task) => task.due && task.due < today)
      },
      {
        id: "no-label",
        name: "No label",
        icon: "#",
        tasks: active.filter((task) => task.labels.length === 0)
      }
    ];
    return definitions.map((definition) => ({
      ...definition,
      tasks: this.sortTasks(definition.tasks),
      count: definition.tasks.length
    }));
  }
  renderSearchOverlay(parent: HTMLElement) {
    const backdrop = parent.createDiv({ cls: "belki-search-backdrop" });
    const modal = backdrop.createDiv({ cls: "belki-search-modal" });
    const input = modal.createEl("input", {
      cls: "belki-search-input",
      attr: {
        type: "search",
        placeholder: "Search tasks...",
        value: this.searchQuery,
        autofocus: "true"
      }
    });
    const results = modal.createDiv({ cls: "belki-search-results" });
    let matches: Task[] = [];
    let selectedIndex = 0;
    const close = () => {
      this.searchOpen = false;
      this.searchQuery = "";
      this.render();
    };
    const openSelected = () => {
      const selected = matches[selectedIndex];
      if (selected) {
        this.openTaskLocation(selected);
      }
    };
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) {
        close();
      }
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        selectedIndex = Math.min(selectedIndex + 1, Math.max(matches.length - 1, 0));
        renderResults();
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        selectedIndex = Math.max(selectedIndex - 1, 0);
        renderResults();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        openSelected();
      }
    });
    input.addEventListener("input", () => {
      this.searchQuery = input.value;
      selectedIndex = 0;
      renderResults();
    });
    const renderResults = () => {
      results.empty();
      const query = this.searchQuery.trim().toLowerCase();
      if (!query) {
        matches = [];
        results.createDiv({ cls: "belki-search-empty", text: "Type to search tasks" });
        return;
      }
      const searchPool = this.settings.searchExcludeCompleted ? this.store.getTasks().filter((task) => !task.completed) : this.store.getTasks();
      matches = searchPool
        .filter((task) => searchableText(task).includes(query))
        .sort((a, b) => Number(a.completed) - Number(b.completed))
        .slice(0, 25);
      selectedIndex = Math.min(selectedIndex, Math.max(matches.length - 1, 0));
      if (matches.length === 0) {
        results.createDiv({ cls: "belki-search-empty", text: "No matching tasks." });
        return;
      }
      for (const [index, task] of matches.entries()) {
        const result = results.createEl("button", { cls: "belki-search-result" });
        result.toggleClass("is-selected", index === selectedIndex);
        result.toggleClass("is-completed", task.completed);
        result.createDiv({ cls: "belki-search-title", text: task.title });
        if (task.description) {
          renderLinkedText(task.description, result.createDiv({ cls: "belki-search-description" }), this.app);
        }
        const meta = result.createDiv({ cls: "belki-search-meta" });
        if (task.completed) {
          meta.createSpan({ cls: "belki-search-completed-badge", text: "Completed" });
        }
        meta.createSpan({ text: projectDisplayName(task.project) });
        if (task.due) {
          meta.createSpan({ text: formatDueChip(task.due) });
        }
        if (task.deadline) {
          meta.createSpan({ text: `Deadline ${formatShortDate(task.deadline)}` });
        }
        for (const label of task.labels) {
          meta.createSpan({ text: displayLabel(label) });
        }
        result.addEventListener("click", () => {
          this.openTaskLocation(task);
        });
      }
    };
    renderResults();
    window.setTimeout(() => input.focus(), 0);
  }
  renderReviewOverlay(parent: HTMLElement) {
    const rawSession = this.settings.reviewSession;
    if (!rawSession) {
      this.reviewOpen = false;
      return;
    }
    const session = pruneReviewSession(rawSession, this.store.getTasks());
    if (session !== rawSession) {
      this.settings.reviewSession = session;
      void this.saveSettings();
    }
    if (!session) {
      this.reviewOpen = false;
      new Notice(`${reviewTypeLabel(rawSession.type)} complete \u2013 no open tasks left.`);
      this.renderPreservingMainScroll();
      return;
    }
    const step = session.steps[session.stepIndex];
    const task = this.store.getTasks().find((t) => t.id === step.taskIds[session.taskIndex]);
    if (!task) {
      return;
    }
    const backdrop = parent.createDiv({ cls: "belki-search-backdrop belki-review-backdrop" });
    const modal = backdrop.createDiv({ cls: "belki-search-modal belki-review-modal" });
    const close = () => {
      this.reviewOpen = false;
      this.render();
    };
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) close();
    });
    const header = modal.createDiv({ cls: "belki-review-header" });
    header.createDiv({ cls: "belki-review-title", text: reviewTypeLabel(session.type) });
    const doneInStep = (step.doneTasks || 0) + session.taskIndex;
    const totalInStep = (step.doneTasks || 0) + step.taskIds.length > (step.totalTasks || 0) ? (step.doneTasks || 0) + step.taskIds.length : step.totalTasks;
    header.createDiv({
      cls: "belki-review-progress",
      text: `Step ${session.completedSteps + session.stepIndex + 1}/${session.totalSteps} \u2014 ${step.label} (Task ${doneInStep + 1}/${totalInStep})`
    });
    const closeButton = header.createEl("button", { cls: "belki-review-close", attr: { type: "button", "aria-label": "Close" } });
    setIcon(closeButton, "x");
    // Monthly review: what's coming up from the year plan, to plan tasks around it.
    if (session.type === "monthly" && this.settings.planningEnabled) {
      const coming = upcomingEntries(this.store.getPlanningEntries(), todayIso(), 61, true);
      if (coming.length) {
        const box = modal.createEl("details", { cls: "belki-review-coming-up" });
        if (this.reviewComingUpOpen) box.setAttr("open", "");
        box.addEventListener("toggle", () => {
          this.reviewComingUpOpen = box.open;
        });
        box.createEl("summary", { text: `Coming up in the next two months (${coming.length})` });
        renderPlanningStrip(this, box, "From the year plan", coming, () => {
          this.reviewOpen = false;
          this.openYearPlan();
        });
      }
    }
    this.renderReviewCalendar(modal, session.type);
    if (session.type === "weekly") this.renderReviewCapacity(modal);
    closeButton.addEventListener("click", close);
    const card = modal.createDiv({ cls: "belki-review-card" });
    card.createDiv({ cls: "belki-review-task-label", text: "What do I need to do?" });
    const titleButton = card.createDiv({ cls: "belki-review-task-title", text: task.title });
    titleButton.setAttr("role", "button");
    titleButton.setAttr("tabindex", "0");
    titleButton.addEventListener("click", () => {
      void this.store.editTaskInEditor(task.id).then(() => this.render());
    });
    titleButton.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        void this.store.editTaskInEditor(task.id).then(() => this.render());
      }
    });
    const meta = card.createDiv({ cls: "belki-review-task-meta" });
    if (step.kind === "date") {
      const currentSector = this.settings.sectors.find((s) => s.tag === task.project);
      meta.createSpan({ cls: "belki-review-sector-chip", text: currentSector ? currentSector.label : "Inbox" });
    }
    if (task.due) meta.createSpan({ text: formatDueChip(task.due) });
    if (step.kind === "waiting") this.renderWaitingAge(meta, task);
    if (step.kind === "sector") this.renderStuck(meta, task, true);
    if (task.priority && task.priority !== "none") meta.createSpan({ text: getPriorityLabel(task.priority) });
    for (const label of task.labels) meta.createSpan({ text: displayLabel(label) });
    const withHotkey = (el: HTMLElement, letter: string) => {
      el.setAttribute("data-hotkey", letter);
      el.createSpan({ cls: "belki-hotkey-badge", text: letter.toUpperCase() });
    };
    const taskTools = card.createDiv({ cls: "belki-review-task-tools" });
    const completeButton = taskTools.createEl("button", { cls: "belki-review-tool-button" });
    completeButton.createSpan({ cls: "belki-review-btn-label", text: "\u2713 Done" });
    withHotkey(completeButton, "d");
    completeButton.addEventListener("click", () => {
      this.runReviewAction(() => this.store.toggleComplete(task.id).then(() => this.advanceReview()));
    });
    const deleteButton = taskTools.createEl("button", { cls: "belki-review-tool-button belki-review-tool-danger" });
    const deleteLabel = deleteButton.createSpan({ cls: "belki-review-btn-label", text: "\u{1F5D1} Delete" });
    withHotkey(deleteButton, "x");
    let deletePending = false;
    deleteButton.addEventListener("click", () => {
      if (!deletePending) {
        deletePending = true;
        deleteLabel.setText("Confirm delete");
        return;
      }
      this.runReviewAction(() => this.store.deleteTask(task.id).then(() => this.advanceReview()));
    });
    const actions = modal.createDiv({ cls: "belki-review-actions" });
    if (step.kind === "inbox") {
      if (Platform.isMobile) {
        const row = actions.createDiv({ cls: "belki-review-inbox-row" });
        for (const sector of this.settings.sectors) {
          const sectorButton = row.createEl("button", { cls: "belki-button", text: sector.label });
          sectorButton.addEventListener("click", () => {
            this.runReviewAction(() => this.applyReviewInboxAction("assign", sector.tag));
          });
        }
      } else {
        const hint = this.settings.sectors.slice(0, 9).map((sector, index) => `${index + 1} ${sector.label}`).join(" \u00B7 ");
        actions.createDiv({ cls: "belki-review-hotkey-hint", text: hint });
      }
      const stayButton = actions.createEl("button", { cls: "belki-button" });
      stayButton.createSpan({ cls: "belki-review-btn-label", text: "Leave in Inbox" });
      withHotkey(stayButton, "n");
      stayButton.addEventListener("click", () => {
        this.runReviewAction(() => this.applyReviewInboxAction("skip"));
      });
    } else if (step.kind === "waiting") {
      const followupButton = actions.createEl("button", { cls: "belki-button belki-button-primary" });
      followupButton.createSpan({ cls: "belki-review-btn-label", text: "Follow up" });
      withHotkey(followupButton, "f");
      followupButton.addEventListener("click", () => {
        this.runReviewAction(() => this.applyReviewWaitingAction("followup"));
      });
      const waitButton = actions.createEl("button", { cls: "belki-button" });
      waitButton.createSpan({ cls: "belki-review-btn-label", text: "Keep waiting" });
      withHotkey(waitButton, "w");
      waitButton.addEventListener("click", () => {
        this.runReviewAction(() => this.applyReviewWaitingAction("wait"));
      });
    } else if (step.kind === "date") {
      if (Platform.isMobile) {
        const row = actions.createDiv({ cls: "belki-review-inbox-row" });
        for (const sector of this.settings.sectors) {
          const sectorButton = row.createEl("button", { cls: "belki-button", text: sector.label });
          sectorButton.addEventListener("click", () => {
            this.runReviewAction(() => this.applyReviewDateAssign(sector.tag));
          });
        }
      } else {
        const hint = this.settings.sectors.slice(0, 9).map((sector, index) => `${index + 1} ${sector.label}`).join(" \u00B7 ");
        actions.createDiv({ cls: "belki-review-hotkey-hint", text: hint });
      }
      const rescheduleButton = actions.createEl("button", { cls: "belki-button" });
      rescheduleButton.createSpan({ cls: "belki-review-btn-label", text: "Reschedule" });
      withHotkey(rescheduleButton, "r");
      rescheduleButton.addEventListener("click", () => {
        this.runReviewAction(() => this.applyReviewDateAction("reschedule"));
      });
      const stayButton = actions.createEl("button", { cls: "belki-button belki-button-primary" });
      stayButton.createSpan({ cls: "belki-review-btn-label", text: "Next" });
      withHotkey(stayButton, "n");
      stayButton.addEventListener("click", () => {
        this.runReviewAction(() => this.applyReviewDateAction("stay"));
      });
    } else {
      const { prev, next } = reviewSectorNeighbors(step.tag, this.settings.sectors, session.type);
      const upButton = actions.createEl("button", { cls: "belki-button" });
      upButton.createSpan({ cls: "belki-review-btn-label", text: prev ? `\u2191 ${prev.label}` : "\u2191" });
      upButton.disabled = !prev;
      withHotkey(upButton, "k");
      upButton.addEventListener("click", () => {
        this.runReviewAction(() => this.applyReviewSectorAction("up"));
      });
      const downButton = actions.createEl("button", { cls: "belki-button" });
      downButton.createSpan({ cls: "belki-review-btn-label", text: next ? `\u2193 ${next.label}` : "\u2193" });
      downButton.disabled = !next;
      withHotkey(downButton, "j");
      downButton.addEventListener("click", () => {
        this.runReviewAction(() => this.applyReviewSectorAction("down"));
      });
      const inboxButton = actions.createEl("button", { cls: "belki-button" });
      inboxButton.createSpan({ cls: "belki-review-btn-label", text: "Inbox" });
      withHotkey(inboxButton, "i");
      inboxButton.addEventListener("click", () => {
        this.runReviewAction(() => this.applyReviewSectorAction("inbox"));
      });
      const stayButton = actions.createEl("button", { cls: "belki-button belki-button-primary" });
      stayButton.createSpan({ cls: "belki-review-btn-label", text: "Next" });
      withHotkey(stayButton, "n");
      stayButton.addEventListener("click", () => {
        this.runReviewAction(() => this.applyReviewSectorAction("stay"));
      });
    }
    const footer = modal.createDiv({ cls: "belki-review-footer" });
    const discardButton = footer.createEl("button", { cls: "belki-review-discard", text: "Discard review" });
    discardButton.addEventListener("click", () => {
      this.runReviewAction(() => this.discardReview());
    });
    modal.tabIndex = -1;
    modal.focus();
  }
  openTaskLocation(task: Task) {
    this.searchOpen = false;
    this.searchQuery = "";
    this.composerOpen = false;
    this.highlightedTaskId = task.id;
    if (task.completed) {
      this.mode = "completed";
      this.selectedProjects = new Set();
    } else if (task.due === todayIso() || this.isInSelectedOverdueRange(task)) {
      this.mode = "today";
      this.selectedProjects = new Set();
    } else if (task.due && isAfterToday(task.due)) {
      this.mode = "upcoming";
      this.selectedProjects = new Set();
    } else if (!normalizeTaskProject(task.project)) {
      this.mode = "inbox";
      this.selectedProjects = new Set();
    } else {
      this.mode = "projects";
      this.selectedProjects = new Set([normalizeTaskProject(task.project)]);
    }
    this.render();
  }
  getAllLabels() {
    const labels: string[] = [];
    labels.push(...this.settings.labelRegistry);
    for (const task of this.store.getTasks()) {
      for (const label of task.labels) {
        labels.push(label);
      }
    }
    for (const label of Object.keys(this.settings.labelColors)) {
      labels.push(label);
    }
    return dedupeLabels(labels).sort((a, b) => a.localeCompare(b));
  }
  ensureLabelColor(label: string) {
    const normalized = normalizeLabelName(label);
    if (!normalized || this.settings.labelRegistry.includes(normalized)) {
      return;
    }
    this.settings.labelRegistry = dedupeLabels([
      ...this.settings.labelRegistry,
      normalized
    ]);
    void this.saveSettings();
  }
  createLabelFromPrompt() {
    new LabelPromptModal(this.app, (rawName) => {
      const label = normalizeLabelName(rawName);
      if (!label) {
        return;
      }
      this.settings.labelRegistry = dedupeLabels([
        ...this.settings.labelRegistry,
        label
      ]);
      this.activeLabel = label;
      this.activeFilter = null;
      void (async () => {
        await this.saveSettings();
        this.render();
      })();
    }).open();
  }
  stopEscape(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }
};
export class LabelPromptModal extends Modal {
  onSubmit: (value: string) => void;
  constructor(app: App, onSubmit: (value: string) => void) {
    super(app);
    this.onSubmit = onSubmit;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("belki-label-prompt");
    contentEl.createEl("h2", { text: "Create label" });
    const input = contentEl.createEl("input", {
      cls: "belki-label-prompt-input",
      attr: {
        type: "text",
        placeholder: "Label"
      }
    });
    const actions = contentEl.createDiv({ cls: "belki-label-prompt-actions" });
    actions.createEl("button", {
      cls: "belki-button",
      text: "Cancel",
      attr: { type: "button" }
    }).addEventListener("click", () => this.close());
    const submitButton = actions.createEl("button", {
      cls: "belki-button belki-button-primary",
      text: "Create",
      attr: { type: "button" }
    });
    const submit = () => {
      this.onSubmit(input.value);
      this.close();
    };
    submitButton.addEventListener("click", submit);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submit();
      }
    });
    input.focus();
  }
}
export function byOrder(a: Task, b: Task): number {
  return a.order - b.order;
}
export function compareTasksByMode(a: Task, b: Task, mode: string): number {
  if (mode === "due") {
    return compareOptionalDateAsc(a.due, b.due) || byOrder(a, b);
  }
  if (mode === "priority") {
    return comparePriority(a, b) || compareOptionalDateAsc(a.deadline, b.deadline) || compareOptionalDateAsc(a.due, b.due) || byOrder(a, b);
  }
  if (mode === "deadline") {
    return compareOptionalDateAsc(a.deadline, b.deadline) || byOrder(a, b);
  }
  if (mode === "created") {
    return compareOptionalDateDesc(a.created, b.created) || byOrder(a, b);
  }
  if (mode === "project") {
    return projectDisplayName(a.project).localeCompare(projectDisplayName(b.project)) || compareSmart(a, b);
  }
  if (mode === "alphabetical") {
    return a.title.localeCompare(b.title) || byOrder(a, b);
  }
  return compareSmart(a, b);
}
export function compareSmart(a: Task, b: Task): number {
  return comparePriority(a, b) || compareOptionalDateAsc(a.deadline, b.deadline) || compareOptionalDateAsc(a.due, b.due) || compareOptionalDateAsc(a.created, b.created) || byOrder(a, b);
}
export function comparePriority(a: Task, b: Task): number {
  return priorityRank(a.priority) - priorityRank(b.priority);
}
export function priorityRank(priority: string): number {
  if (priority === "P1") {
    return 0;
  }
  if (priority === "P2") {
    return 1;
  }
  if (priority === "P3") {
    return 2;
  }
  if (priority === "P4") {
    return 3;
  }
  return 4;
}
export function compareOptionalDateAsc(a?: string, b?: string): number {
  if (a && b) {
    return compareIsoDates(a, b);
  }
  if (a) {
    return -1;
  }
  if (b) {
    return 1;
  }
  return 0;
}
export function compareOptionalDateDesc(a?: string, b?: string): number {
  if (a && b) {
    return compareIsoDates(b, a);
  }
  if (a) {
    return -1;
  }
  if (b) {
    return 1;
  }
  return 0;
}
export function formatDueChip(value: string): string {
  const today = todayIso();
  if (value === today) {
    return "Today";
  }
  if (value === addDaysIso2(-1)) {
    return "Yesterday";
  }
  if (value === addDaysIso2(1)) {
    return "Tomorrow";
  }
  return formatShortDate(value);
}
export function formatGroupHeader(value: string, relative = true): string {
  const date = `${formatWeekday(value)}, ${formatShortDate(value)}`;
  if (relative && value === todayIso()) return `Today \u00b7 ${date}`;
  if (relative && value === addDaysIso2(1)) return `Tomorrow \u00b7 ${date}`;
  return date;
}
export function formatCompletedHeader(date: string): string {
  if (date === todayIso()) return "Today";
  if (date === yesterdayIso()) return "Yesterday";
  const parsed = parseIsoDate(date);
  if (!parsed) return date;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" }).format(parsed);
}
export function formatShortDate(value: string): string {
  const date = parseIsoDate(value);
  if (!date) {
    return value;
  }
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short"
  }).format(date);
}
export function formatWeekday(value: string): string {
  const date = parseIsoDate(value);
  if (!date) {
    return value;
  }
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long"
  }).format(date);
}
export function parseIsoDate(value: string): Date | null {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return null;
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}
export function addDaysIso2(offset: number): string {
  const date = /* @__PURE__ */ new Date();
  date.setDate(date.getDate() + offset);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
export function groupByDueDate(tasks: Task[]): [string, Task[]][] {
  const map = new Map<string, Task[]>();
  for (const task of tasks.sort((a, b) => {
    if (a.due && b.due && a.due !== b.due) {
      return compareIsoDates(a.due, b.due);
    }
    return byOrder(a, b);
  })) {
    if (!task.due) {
      continue;
    }
    const group = map.get(task.due) || [];
    group.push(task);
    map.set(task.due, group);
  }
  return [...map.entries()];
}
export function searchableText(task: Task): string {
  return [
    task.title,
    task.description,
    projectDisplayName(task.project),
    ...task.labels
  ].filter(Boolean).join(" ").toLowerCase();
}
