# Changelog

All notable changes to Sector Tasks are documented here. Versions follow the
`manifest.json` version; dates are release dates.

## 1.9.2

### Obsidian 1.16 on phones
- **Opening Sector Tasks again.** Obsidian 1.16 replaced the phone's ribbon menu with its own bottom bar, which doesn't show plugin buttons by itself. Add **Sector Tasks: Open** in Obsidian under Settings → Interface → Navigation, or choose it as the *Pull-down command*. All commands now have an icon for the bar.
- The board, search and reviews start below Obsidian's new top bar instead of underneath it.

### Fixed
- The ribbon button is called **Open Sector Tasks** again. Renaming it in 1.8.0 could make Obsidian forget it as the phone's quick access item, or that you had hidden it. If you chose it again since then, please do so once more.
- A long review scrolls on small screens instead of cutting off its buttons.
- In the Editorial style on phones, checkboxes no longer stick to the edge of their card.

## 1.9.1

### Fixed: your tasks file
- **Copied lines.** If you copied a task line together with its `🆔` and changed the copy, the next save wrote one task over the other. The copy now gets its own `🆔`.
- **Nested tasks** stay nested. Saving used to move every indented task to the top level. When you delete a task, what's nested under it moves up one level; Undo restores the file exactly.
- **Links to a task line** (`^abc123` at the end) keep working after a save.
- **Repeat rules Sector Tasks can't read**, such as `🔁 daily`, stay in the file. They used to be deleted. The editor tells you when a rule isn't supported.
- **Moving or renaming the tasks file** in Obsidian no longer empties the board. The path in the settings follows the file, and the archive note moves along.
- **No stray files** while you type a new tasks file path in the settings.
- **When sync changes the file at the same moment**, nothing is reported as done that wasn't saved: Undo can be tried again, the editor reopens with your text, a sector rename is taken back, and finished tasks aren't archived twice.
- **Create note** keeps links that are already in the task's title.

### Fixed: repeating tasks
- `every week on Monday, Wednesday`, `every month on the 2nd Tuesday`, `on the last Friday` and `on the 1st and 15th` now move to the right date.
- Repeating tasks you check off count in **Done today** and **Done this week**.

### Fixed: calendars
- Events show on the right day when the calendar's time zone differs from yours.
- Daily events that started years ago no longer disappear, and one broken event no longer stops the whole calendar.

### Fixed: elsewhere
- A sector tag in different case (`#Waiting`) lands in its sector.
- An open board switches to the new day after midnight, and the timeline's "now" line moves.
- Entries that span New Year show in January of the new year's plan. The year plan's add form keeps what you typed when the board refreshes.
- "Move to sector…" for several tasks offers the Inbox.
- Clicking a web link in a task no longer opens the editor as well. `Ctrl`/`Cmd` shortcuts no longer trigger review actions.
- `Termin Freitag morgen` is due Friday, not tomorrow.
- Labels in any script can be added in the editor.
- Renaming a sector keeps how long its tasks have been there.

## 1.9.0

### New
- **Sector limits.** Give a sector a maximum number of open tasks under Settings → Sectors, in the *Max* field. When the sector holds more, its count in the sidebar and on the board turns red, for example `17/15`.
- **Capacity in the weekly review.** The weekly review shows how many tasks you finished per week over the last four weeks, next to how many your first sector holds now. Repeating tasks leave no record when they move on, so they aren't counted.
- **Plan the week.** On desktop, the weekly review now ends in Upcoming's week view. A **To plan** strip lists your first sector's tasks that have no date yet; drag them onto the days, next to your calendar. The **Plan week** button in the week view opens the strip any time. You can turn the automatic step off under Settings → Sectors.
- **Holiday mode.** The **Plan an absence (holiday mode)** command moves every repeating task that falls due while you're away to its first date afterwards, so you don't come back to a pile of overdue routines. One-off tasks in that time are listed, and you can choose to move them to the day after. It's done in one step, with Undo.

## 1.8.1

### Fixed
- **No risk to the tasks file at startup.** If a task was saved in the first moments after Obsidian started, before the tasks file had been read, the file could be replaced by just that one task. Sector Tasks now refuses to save until the file has been read, and asks you to try again.
- **"Skip this time" never moves a task closer.** With a "when done" rule, skipping counted from today, so a task due in two weeks could jump to tomorrow. It now always moves to an occurrence after both the current date and today.
- **Dates in words only where you see the preview.** They now apply in the Inbox field and the brain dump only, not to pasted lists or "Add selected lines to inbox". Text with a repeat rule (`Pay rent 🔁 every friday`) is left alone; before, "friday" was taken as the due date and the rule turned yearly. Everyday words at the end ("in the sun", "the cat sat", "wed") no longer become dates.
- **Labels with letters like ü, ö or ß** (`#Büro`) are now read as labels, as in Obsidian, instead of staying in the title.
- **Repairing `#ınterview`-style labels.** Run the **Normalize labels** command once: it turns the dotless ı that versions before 1.8.0 wrote into a plain i. It only runs when you start it, so genuine Turkish labels are never changed on their own.
- **Repeat rules.** `every 2 mondays` repeats every other Monday instead of every Monday. `every month on the last day` is monthly and stays on the month's last day; before, it was read as daily. `every other day` (and week, month, year) repeats every second one.
- **Cancelled year-plan entries** (`- [-]`) no longer show up in the year plan.
- **Show in file** for a line without `🆔` no longer lands on a different task that starts with the same words.

## 1.8.0

### New
- **Dates in words when capturing.** In the Inbox field, the brain dump and pasted lists, a date written as a word at the end or start becomes the due date: `Call Krause fr`, `morgen Folien schicken`, `Report in 3 tagen`, `15.12. Jahresbericht`, as well as `heute`, `übermorgen`, `nächste woche`, weekdays and the English words. At the start, short day names need a colon (`fr: …`), so titles like "So viel wie möglich" stay as they are. A line under the Inbox field shows the date it read before you press Enter. It's a fixed word list, no AI, and can be turned off in the settings.
- **Week view in Upcoming** (desktop). Switch between **List** and **Week**. The week shows the next seven days as columns with calendar events, year-plan entries and the tasks due that day. Drag a task to another day to change its date. Tasks further out are listed below under *Later*.
- **Move to sector…** in the right-click menu, for one task or a whole selection.
- **Skip this time** for recurring tasks: the task jumps to its next occurrence without counting as done.
- **Delete a selection** from the right-click menu, after a confirmation. Undo puts every task back where it was.
- **Not today.** When you've moved a task's due date later three times, Sector Tasks asks what to do instead: make it smaller, drop the date, move it to Long term, or keep the new date. You can set the number under Settings → Sectors (0 turns it off).
- **Intention for the week.** After the weekly review you're asked for one sentence about what should really have happened by the end of next week. It stays at the top of Today and the Today sidebar until the next weekly review. There is also a **Set intention for the week** command.

### Fixed
- **Recurring tasks.**
  - `every monday`, written without "week", was read as yearly. It is now weekly.
  - Weekly tasks set to a weekday could skip a week when counted from completion.
  - `every month on the 31st` drifted to the 28th after February.
  - `every 2 years on july 15` read the day as 2.
  - A sector tag written after the 🔁 rule was lost.
- **Labels with a capital I.** When Sector Tasks rewrote a line, `#Interview` became `#ınterview` with a dotless ı (Turkish casing rules). Labels now use plain `i` (see 1.8.1 for repairing existing ones).
- **Cancelled tasks** (`- [-]`) no longer show up as open or overdue. They stay in the file unchanged.
- **Timeline.** Events and blocks that overlap are now shown side by side instead of on top of each other.
- **Calendars.** A calendar that can't be reached is no longer retried every minute.
- **Time blocks** on a line you just typed into the file no longer disappear after a reload.
- **Startup.** The tasks file is now read once Obsidian has finished loading the vault.
- **Reviews.** A review keeps all its tasks if the file is reread in between. The daily review no longer shows Inbox tasks twice.
- **Show in file** now also finds lines that don't have a `🆔` yet.

### Changed
- UI texts follow Obsidian's style guide. Three commands have new names: **Normalize labels**, **Quick add task to inbox** and **Open today sidebar**. Your hotkeys keep working.
- The "With deadline" filter and the "Deadline" sort are gone. The file format has no deadline, so they were always empty.

## 1.7.0

### New
- **Brain dump.** The **Brain dump to inbox** command, or the brain icon in the ribbon (handy on a phone), opens a window from anywhere in Obsidian. Write one task per line, and `Cmd/Ctrl+Enter` saves them all to the Inbox. Text you close without saving is still there the next time you open it, until Obsidian restarts.
- **Selected lines to the Inbox.** Select lines in any note and run **Add selected lines to inbox**: each line becomes a task, and the note stays as it is.
- **Notes for tasks.** Right-click a task → **Create note** makes a note named after the task, turns the task's title into a link to it and opens it. If a note with that name already exists, it's linked instead of overwritten. Once linked, the menu says **Open note**. In the settings you can choose the folder (by default the tasks file's folder) and an optional template with `{{title}}`, `{{date}}` and `{{tasks}}`.
- **Linked to this note.** The Today sidebar lists the open tasks that link to the note you're looking at.
- **Task from a calendar event.** The event details have a **Create task** button. It opens the editor with the event's title and date filled in, for example to prepare for it.
- **Calendar in the reviews.** With calendars on, the Daily Review shows tomorrow's events and the Weekly Review the next 7 days, so you can plan around them.

### Fixed
- **Editing year-plan entries.** Choosing Edit on an entry sometimes did nothing, so the only way to change it was in the file. This happened when the entry had no `🆔` and the tasks file had been reread in the meantime. The entry is now found again by its title and dates. Edit is also the main button in the entry dialog, and clicking the title or the date opens the editor too.

## 1.6.1

### Fixed
- **Focus in Today showed too much.** "Must do" and "Next" listed every priority 1 and 2 task, whatever its date. They now only take tasks due today or overdue (within the overdue range you chose), so a P1 task for next month no longer crowds today.

## 1.6.0

### New
- **Calendars (optional, off by default).** Show events from one or more online calendars next to your tasks, read-only. Turn it on under Settings → Calendars and add a calendar's iCal address (for Google Calendar: the calendar's settings → *Secret address in iCal format*). Events appear in a **Day plan** at the top of Today, in Upcoming for the next 14 days and in the Today sidebar. Recurring events, moved or cancelled occurrences and time zones are handled. Each calendar gets its own color and a switch to also show its events in the year plan. Click an event for its details. Calendars refresh every 30 minutes (adjustable) and with the **Refresh calendars** command; the last good copy is kept, so the day plan works offline. The plugin only downloads the addresses you enter and never writes to your calendar.
- **Time blocking (optional, off by default).** Turn on **Time blocking in today** in the settings, and Today gets a timeline, 8:00 to 18:00 unless you change it. Drag a task onto a slot, or choose **Plan a time today…** in its context menu and tap a slot. Click a block to change its length or remove it. Blocks sit next to your calendar events, are marked when they overlap one, and show as a small time on the task row. They're kept in the plugin's data, not in your tasks file, and expire the next day. On a phone, switch between List and Timeline at the top.
- **Focus in Today (optional, off by default).** Today can start with "Must do" (your P1 tasks, up to 2) and "Next" (your P2 tasks, up to 8). The count turns red when there are more. Turn it on with **Focus in today** in the settings.
- **Stuck tasks.** A task that sits 3 weeks in the same sector gets a note on its weekly-review card and a small "3 wk" on the board, and the review summary note gets a "Stuck" list. Only sectors in the weekly review count, recurring tasks never do, and moving a task restarts the count. Change the weeks or turn it off (0) under Settings → Sectors.
- **Paste a list into the Inbox.** Pasting several lines into the capture field creates one task per line; list markers and checkboxes are dropped.
- **Edit a selection at once.** Right-click a multi-selection to set the due date, snooze or set the priority for all selected tasks.
- **Year plan in more places.** The Monthly Review shows what's coming up in the next two months, and the Today sidebar shows entries running today or starting tomorrow.

### Changed
- The bottom button in the Inbox now reads **Add with details…**.

### Internal
- The stacked quarters in the year plan no longer use `display: contents`, which Obsidian's plugin review reported. Nothing looks different.
- Calendar files are read with ical.js (MPL-2.0), which makes the plugin file larger.

## 1.5.4

### Changed
- **Folded quarters take less room.** In the year plan on a wide screen, folded quarters now sit stacked in a narrow column on the left, and the open quarters use the rest of the width. On a phone the quarters stay in order, Q1 to Q4.
- Reached milestones are crossed out with the title dimmed instead of a separately colored line.

### Internal
- Two CSS details changed so Obsidian's plugin review no longer reports "multicolumn" and "text-decoration" as partially supported. Nothing looks different.

## 1.5.3

### New
- **Turn the year plan off** if you don't use it: Settings → Year plan. The year plan view, the planning strips on Today and Upcoming, and the Overview's next events disappear. Any `#planning` lines stay in your file untouched and don't show up as tasks.

### Changed
- Refreshed plugin description and README: what Sector Tasks does today (board, guided reviews, year plan, its own editor) and that the Tasks plugin isn't needed.

## 1.5.2

### New
- **Fold quarters in the year plan.** Click a quarter's header to fold or unfold it. Past quarters start folded, so the current quarter and the ones ahead are what you see first.

### Fixed
- **Pasted lines were sometimes ignored.** Text copied on a phone can carry non-breaking spaces instead of normal ones. Obsidian still shows such a line as a checkbox, but Sector Tasks didn't read it, so it never appeared on the board. Those lines are read now and written back with normal spaces.

## 1.5.1

### New
- **Planning entries with only a month or a quarter.** When there's no exact day yet, choose "Sometime in April" or "Sometime in Q2" in the editor or in the year plan's **+ Add** form. In the file these are tagged `#planning/month` or `#planning/quarter`, with the period's first day as the 📅 date. The year plan shows them at the top of their month (with the month instead of a day number) or in an "Any time in Q2" group at the top of the quarter. They count as past only once the whole month or quarter is over, and they stay out of the day-based strips on Today and Upcoming.

## 1.5.0

### New
- **The Tasks plugin is no longer needed.** Sector Tasks now has its own editor for adding and editing tasks: title, sector, priority, due date (with Today / Tomorrow / Next week buttons), labels (with suggestions from the ones you already use) and repeat (every day, weekday, week on a chosen day, month on a chosen day, or year; every N; optionally counted from when it's done). It shows the exact `🔁` text it writes. A repeat rule you wrote earlier, like `every 15 july`, stays exactly as it is unless you change it. `Cmd/Ctrl+Enter` saves. Your file keeps the same Tasks emoji format, so you can keep the Tasks plugin installed or remove it.
- **Year plan:** appointments and milestones as lines in your tasks file, tagged `#planning` (add `#milestone` for milestones). A new **Year plan** view in the sidebar shows the four quarters side by side with the months inside; past entries turn grey, and a milestone still open after its date says **Not reached**. Add an entry right in its quarter, and click one to edit it, jump to its line, or delete it. Multi-day entries use a start date: `🛫 2026-09-16 📅 2026-09-17`.
- Planning entries never show up as tasks. **Today** and **Upcoming** show them in a small strip above your tasks, and the **Overview** lists the next ones.
- New planning entries are kept together under a `## Planning` heading at the end of your tasks file, sorted by date. Once a year is over, its entries move to the archive note (Settings → Archive past years' planning, on by default); the year plan still shows them, read-only.

### Fixed
- Monthly repeat rules are written as "on the 1st", "on the 2nd" instead of "on the 1th".

## 1.4.0

### New
- **Snooze:** right-click a task and snooze it by 1, 3 or 7 days. Each entry shows the date the task moves to. It counts from the due date if that's still ahead, otherwise from today, so an overdue task never lands in the past again.
- **Waiting age:** tasks in your Waiting sector show how long they've been waiting ("Waiting 12 d"), on the board and in the review. After 7 days the count turns red as a nudge to follow up; change or turn off the threshold under Settings → Sectors. The date lives in the plugin's data, not in your tasks file. Tasks that were already waiting start from their ➕ created date.
- **Quick capture:** the Inbox (and the Overview's Inbox tab) has a text field. Type a task, press Enter, done — no dialog. `#labels`, a `#sector` tag, priority emojis and `📅` dates in the text work as usual.
- **Review summary note** (optional, off by default): after a weekly or monthly review, a note in your `Reviews` folder lists what you finished, what moved or was deleted during the review, what's new, who you're waiting on and for how long, and open/overdue tasks per sector. Turn it on under Settings → Write a review summary note.
- **Sectors settings page:** the sector list moved from the main settings to its own "Sectors" page (a collapsible group on Obsidian before 1.13). Renaming a sector's tag or removing a sector now asks first and tells you how many tasks are affected.

### Fixed
- **Scheduled, start and cancelled dates are no longer lost.** Whenever the plugin saved, it rewrote every task line and dropped `⏳` scheduled, `🛫` start and `❌` cancelled dates, and turned `[/]` (in progress) and `[-]` (cancelled) back into open tasks — even on lines you never touched. These are now kept. Completing a recurring task moves `⏳`/`🛫` along with the due date.
- **Task row buttons on phones:** the jump and delete buttons overlapped the card's edge and looked mismatched. They're now two flat icons side by side with room to tap.
- **Today header:** the section shows "Tuesday, 4 Nov" instead of repeating "Today", and the task count isn't shown twice.

### Internal
- `getFileByPath`/`getFolderByPath` where only one kind of file is needed; tsconfig ready for TypeScript 7 (`moduleResolution: bundler`, no `baseUrl`).

## 1.3.14

### New
- **Release notes in Obsidian:** after the plugin updates, this "What's new" dialog shows what changed — including every version you skipped. It doesn't appear on a fresh install, you can turn it off under Settings → Show release notes after updates, and the **Show release notes** command opens it again any time.

## 1.3.13

### New
- **Editorial style:** a new Appearance → Theme → Style option (default unchanged). Serif page titles with a short line above them, sections as cards with a header tinted in the sector's color, dates and labels as pills (overdue red, today warm), and the Overview's rings and counters as tiles with the sector tabs as a segmented bar. It brings its own warm light and dark palette when the color scheme follows Obsidian; a fixed or custom scheme keeps its colors.

### Fixed
- **Deleting a task now asks first.** The × on a task row used to delete the line immediately, with no way back. It now opens a "Delete task?" dialog, and after deleting, a notice with **Undo** restores the task at the same place in the file — under the same heading even if the file changed in between. Deleting from the review walkthrough's X hotkey gets the same Undo.

## 1.3.12

### New
- **Start view:** choose which view the board opens on — Overview, Today, Inbox, or Upcoming (Settings → Start view; default Today). New board tabs start there, and the ribbon icon, the Open command, and the Today sidebar's board button return to it.

### Fixed
- **"Open search" after a restart:** when the board tab had been restored at startup but not shown yet, the command focused the board without opening search. The Today sidebar's board button had the same problem.
- **Settings synced from another device** (e.g. via Obsidian Sync) are now picked up. Previously the plugin kept its old settings in memory and the next save on this device overwrote the synced ones — a review in progress, renamed sectors, colors.

### Internal
- Type checks and lint now run against the Obsidian 1.14.4 API and the current plugin-review rules.

## 1.3.11

### Internal
- Cleared the remaining finding from Obsidian's plugin review: the settings tab no longer calls the deprecated `display()` from plugin code. The fallback settings tab for Obsidian < 1.13 is unchanged and `minAppVersion` stays 1.7.2.

## 1.3.10

### Fixed
- **Faster board with large task files:** rendering the board no longer re-reads and copies every task once per visible row. A leftover sub-task counter did this on every row without ever showing anything (sub-tasks aren't supported), and the drag-target check did the same in the Upcoming view. With 1,000 tasks this saved roughly 290 ms on every re-render — i.e. on every check-off, drag, or edit.

### Internal
- CI and release builds run on Node 22 (Node 20 is end-of-life).
- Resolved the three high-severity `npm audit` advisories in the lint tooling. None of them ever shipped in the plugin, which has no runtime dependencies.
- README feature list and roadmap brought up to date with 1.3.4–1.3.9.

## 1.3.9

### New
- **Overview:** a new sidebar entry adds a landing dashboard — two progress rings (Today, and whichever sector tab is selected below it), Overdue/Done today/Done this week counters, a sector tab bar (Inbox first, then sectors in settings order), and a quick-add + mini task list scoped to the selected tab. Built around sectors rather than due dates, since sector is the plugin's actual organizing concept.

## 1.3.8

### New
- **Single-line task rows:** a new Appearance → Layout → Task rows setting (default "Stacked", the unchanged existing layout) offers "Single line" — title, due date, labels, and the project chip on one row instead of a title line with a meta line below it, for a noticeably shorter list. The description isn't shown in this mode (a full description doesn't fit one line without turning into unreadable fragments); the title truncates with an ellipsis instead of wrapping.

## 1.3.7

### New
- **Combine sectors into one view:** Ctrl/Cmd+click a sector in the sidebar to add it to the current view instead of replacing it — see everything from "This Week" and "Next Week" together, sorted and grouped as usual, each task still carrying its sector chip. A plain click still switches to just that one sector.

### Fixed
- The plugin version in `manifest.json` had drifted out of sync with the published 1.3.6 tag/release (still said 1.3.5). Corrected here.

## 1.3.6

### New
- **Completed-view stats:** two numbers at the top of the Completed view show how many tasks were finished today and this ISO week, counted from the existing `✅` dates (recurring tasks included, counted once per completion event).

### Internal
- Fixed the release workflow's notes fallback (`gh release edit` has no `--generate-notes` flag) and bumped the workflow actions to their current majors.

## 1.3.5

### New
- **Undo after checking a task off:** completing a task now shows a short notice with an inline "Undo" that restores the state from before — completed flag, completion date, due date, repeat rule and recorded occurrences. This covers recurring tasks too, where completing silently reschedules the task to its next due date. Also available as the **"Undo last completed task"** command, so it can get a hotkey; it works from the board, the Today sidebar, and the review walkthrough's `D` action.

### Docs
- The README no longer hardcodes the version number (it had gone stale twice, since release commits don't touch it) and links to the releases page instead.
- Backfilled the missing 1.3.3 changelog entry.
- `package-lock.json` now tracks the released version.

## 1.3.4

### New
- **Combined right-click menu:** right-clicking a task row (board or Today sidebar) now opens one menu with due date (Today/Tomorrow/Next week/Remove) and priority (P1-P4/No priority) together, instead of two separate menus split across the row and the checkbox.

### Fixed
- **Priority now visible on open board tasks:** the board's task checkbox only showed its priority color once a task was checked off; it now shows it while open too, matching the Today sidebar checkbox. Priority is visible directly in the sector columns, not only via the priority sort/group mode.

## 1.3.3

### New
- **Right-click priority menu:** right-clicking a task's checkbox (board or Today sidebar) opened a menu to set P1-P4 or clear the priority, without going through the Tasks modal. Superseded in 1.3.4, which merged it into the row's context menu.

### Docs
- Fixed the README's "Current version" line, which was still showing 1.2.1.
- Trimmed two backlog ideas from the roadmap that are no longer wanted: the "overdue → today" bulk action and the focus-timer/Pomodoro idea.

## 1.3.2

### Changed
- **Search results:** completed tasks (shown when the "search excludes completed tasks" setting is off) now sort after active matches, appear italic and greyed, and carry a "Completed" badge in the result meta row.

## 1.3.1

### Fixed
- Restored support for Obsidian 1.7.2: `minAppVersion` is back to 1.7.2. Obsidian 1.13+ keeps the new declarative settings tab (settings search, drag-and-drop sectors); older versions get the previous imperative settings tab as a fallback. Version 1.3.0 itself remains marked as requiring 1.13.0 in `versions.json`, since it shipped without that fallback.

## 1.3.0

### New
- Settings migrated to Obsidian's declarative settings API (`getSettingDefinitions()`): all Sector Tasks settings now appear in Obsidian's settings search (Obsidian 1.13+), sectors can be reordered by drag-and-drop and deleted directly from the list, and Appearance (fonts, theme colors, icons, project/label colors) is a proper sub-page instead of a collapsible section.
- The tasks-file path and icon-name fields now validate input inline instead of silently falling back.

### Changed
- `minAppVersion` raised from 1.7.2 to 1.13.0 — required for the declarative settings API. Users on older Obsidian versions keep their installed plugin version but won't receive this update until they update Obsidian.
- Adding a sector now creates a placeholder entry (`#new-sector`) to edit in place, replacing the separate add-sector form.

## 1.2.3

### Internal
- Fixed the root cause of the type-safety warnings still reported by Obsidian's review of 1.2.2: `tsconfig.json` declared `lib: ES5/ES6/ES7`, so under the reviewer's environment `padStart`, `Object.entries`, `flatMap`, and `Promise.finally` resolved as error-typed values (locally this was masked by `@types/node` pulling in newer lib definitions). The lib is now `ES2020`, matching the compile target and Obsidian 1.7.2's runtime. No code changes; the bundle is unchanged.
- Replaced the deprecated `builtin-modules` dev dependency with Node's built-in `builtinModules` (from `node:module`) in the esbuild config, per Obsidian's review recommendation. Build output is unchanged.

## 1.2.2

### Internal
- Type-safety cleanup for Obsidian's plugin review: the entire `src/` codebase now uses real TypeScript types (central `Task`/`RepeatRule`/`SectorConfig`/`BelkiSettings`/`ReviewSession` interfaces, typed class fields and method signatures, a typed minimal `TasksApiV1` interface for the Tasks plugin API). This eliminates all ~3,400 advisory `no-unsafe-*`/`no-explicit-any` warnings from the review report; the compiled `main.js` behaves identically.
- Replaced transpiler-artifact `let _a` optional-chaining temps with native optional chaining.

## 1.2.1

### Fixed
- Cleared the blocking error from Obsidian's plugin review: `Workspace.revealLeaf` is only supported since Obsidian 1.7.2, so `minAppVersion` is raised from 1.6.6 to 1.7.2 (revealLeaf is used to open the Today sidebar).

### Internal
- Addressed the actionable lint findings from Obsidian's review: `document.createElement`/`createEl("span")` → `createSpan`/`createDiv` helpers, `var` → `const`/`let`, removed unnecessary regex escapes, added the `u` flag to emoji character classes, and removed an empty catch block.
- Added ESLint (with `eslint-plugin-obsidianmd` + `typescript-eslint`) as a dev dependency and a `lint` script, and wired it into CI so genuine review-blocking issues surface before submission. The remaining type-safety warnings on the intentionally loosely-typed reconstructed code are advisory (non-blocking), matching how Obsidian's review reports them.

## 1.2.0

### New
- **"Open search"** command — opens the board (activating it if needed) and jumps straight to the search overlay. Assign it a hotkey under Obsidian's Settings → Hotkeys.
- **"Search excludes completed tasks"** setting (off by default): when on, completed tasks are hidden from search results everywhere search runs.

### Internal
- Completed Phases 1-4 of the source-based build migration: `main.js` is now generated from real TypeScript source (`src/`) via `tsc` + esbuild, CI runs the build and fails on drift between source and the committed bundle, and releases attest build provenance for the published assets. See prior PRs (#21-24) for details.

## 1.1.1

### Fixed
- Folder creation no longer logs a "Could not create folder. Error: Folder already exists." warning (and no longer aborts file setup) when a parent folder already exists but Obsidian's lookup doesn't immediately see it — the "already exists" case is now treated as success.

## 1.1.0

### New
- **"Clean up completed tasks now"** command — runs the auto-delete cleanup on demand and reports the result, including why nothing was removed (e.g. completed tasks without a `✅` date, which are never deleted).
- **Tasks-file path warning** in settings: a note appears under the "Tasks file" field when the path points to a folder or to a file that doesn't exist yet.

## 1.0.0

First stable release. The Time Sector workflow is complete and the file-writing
core is covered by tests — see the earlier entries for the full feature history.

### Changed
- Added `authorUrl` to the manifest.
- Removed the misleading collapse chevron from the sidebar's "Review" heading.
- The Today sidebar's "Due tomorrow" section can now be collapsed by clicking its header.

## 0.27.0

### Changed
- **Auto-cleanup safety net:** completed tasks removed by the auto-delete cleanup are now appended to an archive note (`<tasks file> (archive).md`) before deletion; if the archive can't be written, nothing is deleted.

### Internal
- Added a test suite (`node --test`) covering the task-line parse/serialize round-trip, recurrence handling, and tag/label helpers, plus a CI workflow that runs it on every push and pull request.

## 0.26.0

### New
- **Open board** button in the Today sidebar header — jump to the full task board without going through the ribbon or command palette.

### Docs
- Added this changelog.

## 0.25.0

### New
- **Due tomorrow** section in the Today sidebar, below Overdue and Due today.
- **Tab badge** on the Today sidebar showing the count of overdue + due-today tasks.
- **Right-click due dates:** right-click any open task row (board or Today sidebar) to set the due date to Today / Tomorrow / Next week or clear it, without opening the Tasks modal.

## 0.24.0

### Changed
- Enlarged the Today sidebar entries by ~10% (font sizes, checkbox, spacing).

## 0.23.0

### Changed
- Removed the "fork of belki" attribution from the manifest author and user-facing strings; the README keeps a "Based on belki" credit. (0.22.1 was rolled into this release.)

## 0.22.0

### New
- **Today sidebar:** the "Open Today sidebar" command opens a compact panel in the right sidebar listing overdue and due-today tasks, with priority-colored complete buttons, click-to-edit, and Inbox quick-add. Updates live with the tasks file.

### Changed
- Grouped all cosmetic settings (fonts, theme colors, sidebar icons, project/label colors) into a collapsible "Appearance" section.
- Removed the unused "Task Description Font" option.

## 0.21.0

### New
- **Auto-delete completed tasks:** optional cleanup that removes completed tasks from the file N days after their completion date (settings, default off).
- **Review reminders:** the Weekly and Monthly Review buttons show a dot until a review of that kind has been completed in the current ISO week / calendar month.

### Removed
- The sector rollover feature from 0.20.0.

## 0.20.0

### New
- **Sector rollover** command (later removed in 0.21.0).

## 0.19.0

### New
- **Quick add task (Inbox)** command for capturing tasks straight into the Inbox via a hotkey, without opening the board.

### Infrastructure
- GitHub Actions workflow to publish releases with `main.js`, `manifest.json`, and `styles.css` attached as assets.
