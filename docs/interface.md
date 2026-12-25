# Interface, preferences, and mobile use

[← Documentation](README.md) · [Feature guide](features.md) · [Keyboard shortcuts](features.md#keyboard-shortcuts)

Use **Settings → Appearance** for themes and fonts, **Settings → General** for file views and remote checks, and **Settings → Shortcuts** for keyboard controls.

On desktop, navigation, file lists, and the commit composer sit in a resizable sidebar; editors, diffs, commits, PRs, releases, and workflow runs open in the viewer. Phone browsers show one pane at a time. Both clients connect to the same repository backend. Native desktop controls are available only in the desktop app.

Like in a desktop app, buttons, tabs, menus, the top bar, and the sidebar's lists don't select their text when you drag across them or double-click. Text you read or copy stays selectable: diffs, code, Markdown, commit and pull request details, error messages, and every text field.

## Sidebar width and collapsing

Drag the sidebar's right edge to resize it between 300 px and 680 px, or focus the edge and use the arrow keys, `Home`, and `End`. Double-click the edge to return to the default 400 px.

The tab bar names the open section and shows the others as icons; a wider sidebar names them all. Until you open something, the viewer says what's next in the section: in **Changes**, how much changed and **Review changes**, which opens the first file.

To give the viewer more room, collapse the sidebar with the button at the end of its tab bar or `Ctrl+B`, which you can rebind in **Settings → Shortcuts**. Releasing a drag below 220 px also collapses it, and the edge says **Release to collapse** once a drag passes that point. The collapsed sidebar is a narrow rail of section icons that still shows how many files are staged, or how many have changed when none are staged, and marks unsaved files. Click an icon or press `Ctrl+1` … `Ctrl+5` to open the sidebar on that section. The commit box, filters, and scroll positions are kept while collapsed. Phone layouts don't collapse the sidebar, since they show one pane at a time.

The expanded tabs count the changed files and the listed pull requests and mark unsaved files. Holding `Ctrl` shows each section's number on the tabs and the rail.

## Back and Forward

OpenTig keeps a trail of the places you visit. Go back and forward along it with the **Back** and **Forward** arrows at the right of the top bar, the back and forward buttons of a mouse, or the keys: `Alt+←` and `Alt+→` in the desktop app, and the browser's own in a browser, which are `Cmd+[` and `Cmd+]` on a Mac. The arrows' tooltips and **Settings → Shortcuts** show the keys that apply where OpenTig is running.

**A step is a place you open:** a repository or worktree, a section, a change, a file, a commit or one of its files, a pull request, a release, a workflow run, or a file's history. Everything else updates the step you are on instead of adding one: a pull request's tab, the files you unfold, a job's log in a run, the scroll position of the list and the viewer, a search you type. So Back brings a place back as you left it, with the same tab, the same files unfolded, and the line you were reading back on screen. A pull request also comes back with bots still hidden in **Comments**, and **Code** still grouped **By commit** on the commit you chose. The last diff a viewer showed stays parsed after you leave it, so going back to it doesn't show **Preparing diff…** again, unless its parsed form is over 4 MB, which is not kept. Going somewhere new from the middle of the trail drops the steps that were ahead.

**Back only navigates.** It never stages, saves, discards, or switches a branch, and what is still in memory shows without being read again. Unsaved edits stay in their tabs. A file whose tab you closed opens again. A step in another repository opens that repository, as choosing it in the picker would; if you go somewhere else before it opens, it doesn't open. When what a step showed is gone, such as a change you committed or discarded, a deleted file, or a repository removed from OpenTig, a notice says so and you land on the section without it.

**Jump several steps at once.** Right-click **Back** or **Forward**, hold it down for a moment, or press the menu key on it, to list the steps that way, nearest first. Each row names the place: the pull request, commit, run or file with its section, the pull request's tab, and the repository when it is not the one open. Choosing a row goes straight there, with everything a single Back brings back. From the keyboard, focus the arrow and press `↓` to open the list, then the arrow keys and `Enter`; `Esc` closes it and returns to the arrow. A plain click still takes one step. The arrows' tooltips mention the list.

The desktop app keeps the last 100 steps of the session. In a browser, the trail is the browser's own history: each step has an [address](web-access.md#addresses), and the browser's Back and Forward walk it too.

## Appearance and settings

Settings lists its pages in groups. Changes apply immediately and preserve your existing selections.

| Group | Pages |
| --- | --- |
| **App** | **General**, for lists, the viewer, remote checks, [running in the background](getting-started.md#keep-it-running-in-the-background) in the Windows app, and **Show again** for the [start screen and checklist](getting-started.md#first-launch); **Appearance**; and **Shortcuts** |
| **Connections** | **GitHub accounts**, **AI assistance**, and **Web access** |
| **This repository** | The open repository, by name: its GitHub account, commit author, access, and whether AI follows its instructions |
| **OpenTig** | **About**, with updates and the problem history |

**To find a setting, type in Search settings.** It looks at each setting's name and related words, such as **dark** for the theme. Click a result, or press Enter for the first, to open its page with that setting marked and the keyboard on it, even if it was folded away. Escape clears the search.

**Appearance** has these controls:

| Control | Choices |
| --- | --- |
| **Theme** | System, light, or dark |
| **Interface size** | Scale text, icons, and controls |
| **Interface font** | Geist, **Plus Jakarta Sans** (default), or Space Grotesk |
| **Code font** | Geist Mono, **JetBrains Mono** (default), Inconsolata, Departure Mono, or Space Grotesk |

Each font selector previews its own typeface. Open **Text preview** to see the current interface and code fonts together.

**Dates use DD/MM/YYYY and local, 24-hour time.** This applies to commits, branches, worktrees, PRs, logs, updates, browser sessions, and CLI pairing expiry dates. History and the pull request and workflow run lists show ages instead, such as **3h ago**; in History, rest the pointer on one for its date and time.

<details>
<summary>Syntax colors, loading indicators, and motion</summary>

Diffs, Files editors, merge conflicts, and Markdown code blocks share syntax colors. Diffs and editors keep the active interface background regardless of which view opens first. Tooltips and their arrows follow the active theme.

Loading status uses shimmering text and a primary-colored spinner. Busy buttons retain their spinner and shimmer their label. The first time the GitHub section reads its pull requests, workflow runs, or releases, the list shows placeholder rows with the real rows' height and their avatar or status dot, title, and date where those will be, so nothing moves when the rows arrive; a pull request or release opened before anything is known about it shows the shape of its header the same way. The jobs of a workflow run, whose shape isn't known before they are read, show a centered spinner. Placeholders pulse gently and stay still with reduced motion. Text shimmer pauses outside the viewport or while the document is hidden, resumes from the same point when visible, and respects reduced-motion preferences.

Opening another file or diff fades the viewer in without moving it. Expanding a commit in History, and unfolding or folding a file in commit and pull request diffs, briefly animates its height and fades the content in or out; the rows below move with it. A commit's file list also grows smoothly when it finishes loading. Files with more than 400 changed lines, and diffs of more than 40 files, fold and unfold immediately. Reduced-motion preferences turn these animations off.

</details>

<details>
<summary>Settings layout and secondary dialogs</summary>

Labels and controls share one line where the control fits, and the control wraps below its label where it doesn't. Settings keeps the same desktop frame size as you switch sections; content scrolls inside while navigation and headings remain visible. Its short transition honors reduced-motion preferences.

The frame fits smaller windows. Browser revocation, LAN confirmation, device rename, and AI history dialogs open at their own size above Settings and diff content.

</details>

### Viewer and saved preferences

Choose a **tree or list** for Changes, enable **line wrapping**, and decide whether to **show Git-ignored files**, on by default, in General settings. Line blame in the Files editor, shown for the line you click, is turned on or off from its button beside the file tabs and is remembered the same way. Diffs remember the split or unified layout chosen with their own button.

OpenTig starts in **Files** on first use, then reopens your last active section: Changes, Files, History, GitHub, or Search. This choice applies across repositories but is independent for each browser profile or desktop client.

| Remembered item | Behavior |
| --- | --- |
| **Last active section** | Stored in the client. Clearing site data or unavailable local storage returns it to Files; a selected PR or search query is not restored |
| **Workspace preferences** | Sidebar width and whether it is collapsed, viewer preferences, fonts, shortcut customizations, repositories, and projects are remembered |
| **File navigation** | Expanded tree paths and open file tabs are remembered for each worktree |
| **What each section showed** | For the current session only. Each section of each worktree reopens the change, commit, pull request, or run it last showed in the viewer. A change that was committed, staged, or discarded meanwhile is not brought back. A pull request reopens on the tab it was left on, with the same files of its code folded |
| **AI model** | Selection is saved per provider |

**Remembered tabs do not save your edits.** Tab paths persist between sessions; unsaved text is not written to disk.

### Remote checks and refresh

Set **Settings → General → Check remotes every** to control periodic checks:

| Interval | Behavior |
| --- | --- |
| **30 seconds** | Default |
| **Preset or custom** | Choose a common interval, or 5–300 seconds in steps of five |
| **Off** | Disables periodic checks; checks still run when you pull or push |

Periodic checks pause while the window is hidden and after six minutes without any activity in it. The first key press, pointer movement, or scroll after that reads again at once whatever is on screen and read on a timer.

Use the toolbar **Refresh** button or `Ctrl+R` to fetch remote Git changes and then refresh the local workspace, even with automatic checks off. It also reads again from GitHub what the GitHub section shows: the list of its open tab while that section is shown, and the pull request, workflow run, or release open in the viewer from any section. The rest of the app is usable again as soon as Git is read; only the icon keeps turning on itself until GitHub has answered too, and it stays still with reduced motion. Pressing Refresh again meanwhile reads Git again and lets GitHub's reads finish, then reads what is on screen by then that they didn't cover, such as a pull request opened meanwhile; what a refresh got an answer for in the last five seconds isn't read again, while a read that failed is. A GitHub read that fails keeps what was shown and says so the way that list or viewer always does.

Refresh also checks for app updates immediately instead of waiting for the ten-minute update interval.

The workspace also refreshes automatically when files or Git state change. While another tool keeps writing to the repository, OpenTig shows the newest state it could read and refreshes again after the next change. An automatic refresh that fails retries once after a second and reports an error only if the retry also fails.

The server watches each repository a client has open for those changes, without holding up other requests while it starts. On Windows and macOS one system watch covers the whole worktree. On Linux each folder is watched on its own, Git-ignored folders and `node_modules` are left out, and new folders are followed as they appear, including a folder a checkout removes and makes again. A change to `.gitignore` or to the repository's `.git/info/exclude` brings folders they stop ignoring into the watch; a global excludes file (`core.excludesFile`) is not followed, so a folder it stops ignoring is watched from the next time the repository is opened. A change inside an ignored folder shows in **Files** at its next five-second check instead.

Every tab, phone and desktop window on the same repository shares one watch. A watch starts as soon as a repository is opened; one opened moments after another in the same tab waits a little, so going through several quickly sets up only the first and the last. It is kept for 15 seconds after the last client leaves the repository or disconnects, so a reload or a brief network drop finds it in place. At most six repositories are watched at once, counting those kept after their last client left, which are given up first. While the repository on your screen is not watched, because six others already are, because the watch is still starting, or because the connection dropped and the server has not confirmed its watch since, OpenTig reads it every ten seconds while it is on screen. The same happens if the system runs out of watches (on Linux, raise `fs.inotify.max_user_watches`) or the watch fails and restarting it doesn't help; the server log then says so.

Sections you open stay in place while you use another one, so coming back shows the same scroll position, search text, and loaded folders, and asks the server for nothing it already has. A hidden section does not refresh itself; switching to another repository or worktree keeps only the section on screen.

Opening another section shows what OpenTig already knows and does not fetch. If the repository was last read more than five seconds ago, its status is read again in the background, and Files reads its tree again; **Pull**, **Push**, and **Commit** stay available meanwhile. Once a minute this read also covers branches, worktrees, and the remote, so a change made outside OpenTig shows up even if the file watcher missed it. History is read again only after its branches changed or 30 seconds passed. Each branch keeps its own history, so checking out another branch never shows the previous branch's commits: it shows that branch's history as last read, or a loading state, until the new one arrives.

### Shortcuts

Open **Settings → Shortcuts** to rebind most shortcuts, check for conflicts, or reset them to defaults. Fixed shortcuts follow platform or file-manager conventions.

You can disable **double-tap-Control**, which brings the desktop app to the front from another application. See the [default shortcut table](features.md#keyboard-shortcuts).

**Moving with the keyboard.** Every list in the sidebar (Changes, Files, History, pull requests, Actions, releases and Search) answers the same keys: the arrows or `J` and `K` move, `Enter` opens the row and moves the keyboard to the viewer, and `Esc` closes the viewer and returns to the row. With the viewer open, moving through the list shows each row at once, as a click would; holding a key down opens only the row it stops on. In the viewer, `J` and `K` open the list's next or previous row, and `N` and `P` move between the files of a diff. `G` followed by `C`, `F`, `H`, `P` or `S` opens a section, which works in any browser tab, where `Ctrl+1` … `Ctrl+5` often switch the browser's tabs instead. Single letters never act while you type in a field or the editor, while a dialog, menu or the command palette is open, or with `Ctrl`, `Alt` or `Cmd` held; every other key reaches the browser as usual.

**In a paired browser,** the section omits double-tap-Control because a web page cannot register global shortcuts. Browsers keep some combinations for their own tabs and windows, such as `Ctrl+W`, `Ctrl+T`, `Ctrl+N`, and `Ctrl+Tab`. Commands bound to one of them show a notice there, and those combinations cannot be assigned from the browser. Shortcut changes are shared with the desktop app. Phone layouts hide the section.

**In the Windows desktop app,** only OpenTig's own shortcuts are active. A combination left unassigned does nothing: `Ctrl+R` never reloads the app, `Ctrl+W` never closes the window, and `Ctrl+=` or `Ctrl+-` don't zoom; use **Interface size** to scale the interface. Developer tools open only in OpenTig Dev, with `F12` or `Ctrl+Shift+I`.

## Dropdowns and tooltips

Repository, worktree, branch, AI model, project assignment, and PR base selectors have searchable menus. Repository and worktree choices show a second checkout line; other choices use one line.

- **Find a branch:** local branches list the current one first, then `main` (or `master`), then the rest by most recent commit. Each branch shows how long ago its last commit was made. Remote branches stay in alphabetical order.
- **Find a model:** search by name or identifier; models are grouped by provider.
- **Keep a default:** **Default (CLI)** and **No project** remain available during filtering.
- **Switch repositories by number:** number shortcuts remain active until the search field takes focus.
- **Read a shortened name:** hover a truncated selected name to see it in full. The hint stays while the pointer remains on the control and hides while the menu is open.

The top bar starts with the OpenTig logo and name, then one box says where you are, split into parts that each open their own menu: the repository with its icon and switcher key, the worktree when there are several, the branch, and the branch's pull request number, colored by its state and labeled once it is no longer open: green when open, gray with **Draft** for a draft, purple with **Merged** when merged, and red with **Closed** when closed. It is always the pull request of the branch you have checked out, not the one you are reading. A merged pull request whose branch got commits afterwards adds how many, such as **+2 new**, and **Create PR** appears beside it. When that pull request belongs to a native stack, a button beside it lists the stack's layers. A branch that tracks one with another name on the remote shows that name after the box, as in **→ origin/main**. On the right the bar shows **Pull** or **Push** counts and **Publish** only when the branch needs them, then **Back** and **Forward**, **Open in File Explorer** in the Windows app, **Refresh**, any update or fetch notice, and **Settings**. **Open in File Explorer** opens the folder of the repository or worktree on screen; a browser doesn't show it, because the folder may be on another computer. Push and Publish are tinted amber, like History's unpublished commits, and Pull blue, for what's coming in; the repository menu's sync buttons and the phone's pill use the same colors.

- **Repository menu:** repositories, then **Open repository…** (`Ctrl+O`), **Open on GitHub** for GitHub repositories, and **Manage projects…**.
- **Worktrees:** with more than one, their part of the box shows how many there are, or the name of the one open when it isn't the main one. Its menu lists them and **Manage worktrees…**. A worktree where a coding agent is working shows the agent's logo and name; one an agent made and left shows them in gray.
- **Branch menu:** local and remote branches and **Manage branches…**, plus **Manage worktrees…** while there is only one worktree. A branch checked out in another worktree says **Open**, and choosing it opens that worktree. A branch an agent is working on shows the agent's logo and name. While an operation makes the repository read-only, branches can't be chosen but other worktrees can.

Branch and worktree management rows show information in their details panel; diff headers show the directory and file name directly.

<details>
<summary>Long menus, scrolling, and option hints</summary>

Repository menus can grow to 80% of viewport height while search and management remain visible. Other menus remain compact. On phones, the keyboard only opens when you tap a menu's search field, so the list keeps its room. Menus use the current theme, with larger touch targets on phones and a gap between hovered and selected options. Above the phone layout the top bar stays on one row at any width: a long branch name truncates, and hovering it shows the full name.

With 100 or more matching choices, menus render only visible rows and a small buffer. Group labels, disabled choices, keyboard navigation, and scrolling to the selected choice remain available. Filtering below that size restores the ordinary list. Background option refreshes preserve scroll position.

Options show hints only for truncated text or additional information. Scrolling dismisses row tooltips, and clipped anchors hide their hints.

</details>

## Dialogs

Every dialog has the same parts: a title that says what will happen, what it applies to, and its buttons at the bottom right. The main button names the action, and is red only when something is deleted, taken back or cut off.

- **Leaving:** a dialog that has something to confirm has **Cancel**; one that saves changes as you make them, such as **Manage projects**, has a close button instead. Escape and a press outside do the same.
- **Keyboard:** questions open with the keyboard on **Cancel**, so pressing Enter without reading changes nothing. In a form, Enter sends it.
- **While it works,** the dialog stays open and can't be dismissed. Cloning is the exception: it can go on in the background.
- **When something fails** in a form, such as a name that already exists, the dialog says so above its buttons and keeps what you typed.

## Phone navigation

Use the bottom **Changes**, **Files**, **History**, **GitHub**, and **Search** tabs to switch sections; **Pull requests**, **Actions**, and **Releases** are tabs inside **GitHub**.

**On a list, the top bar says where you are.** One box names the repository and the branch, with the branch's pull request number under it, in the same colors, when it has one. Each half opens its own list in a sheet with a search field, so switching either takes two taps:

| Tap | List | Below the list |
| --- | --- | --- |
| **Repository** | Your repositories, by project | **Open** another repository, **GitHub**, **Refresh**, and **Projects** |
| **Branch** | Local and remote branches. One checked out in another worktree opens that worktree | The branch's pull request, **Worktrees**, and **Manage**. **Push** when there are commits to pull as well, and **Create PR** when a merged branch has new commits |

**Worktrees** lists them in the same sheet, with an arrow back to the branches; with only one, it goes straight to managing them. While the keyboard is open, the sheet leaves its room to the results.

To the right, a pill shows the sync action that applies: an up arrow with the commits to push, a down arrow with the commits to pull, or a cloud to publish the branch. When both apply it pulls, because that has to happen first. The gear opens Settings. Warnings about the remote and available updates appear here too.

**Inside a viewer, the top bar is about what you opened:** a back arrow, a title, and that thing's actions. Focus moves to the arrow when a viewer opens. The arrow walks the same trail as [Back](#back-and-forward), so from a file opened in a commit it returns to that commit; at the start of the trail it returns to the list. Hold the arrow to list the steps behind in a sheet and go straight to one.

| Viewer | Title | Actions |
| --- | --- | --- |
| **Diff** | File name, then folder, lines added and removed, and the status letter | **⋯**: **Open file**, **Wrap lines**, **Discard changes** |
| **File** | File name. Tap it for the sheet of open files, to switch, close, and see which are unsaved or missing | **⋯**: what the file's row in Files offers, such as **Rename**, **Copy path**, **Move to…**, **Delete** |
| **Commit** | Short hash | **⋯**: **Copy hash**, the pull request its message refers to, **Open on GitHub**, **Undo commit…** |
| **Pull request** | Number, then source and base branch | **⋯**: the pull request menu, plus **Disable auto-merge** when it's on |
| **Release** | Tag | **⋯**: the release menu |
| **Workflow run** | Run title, then the workflow and run number | **⋯**: **Open on GitHub** |

**Each screen has at most one main action,** floating above the bottom bar on a fade. Lists and viewers leave extra room at their end while it shows, and it hides while the software keyboard is open.

| Screen | Main action |
| --- | --- |
| **Changes** with staged files, or a commit plan with something to show | The commit box, described below |
| **Pull request, Summary** | Its primary action, such as **Merge**, **Merge when ready**, **Update branch**, or **Ready for review**. Nothing floats when there's only a reason to give, such as a conflict |
| **Pull request, Comments** | A one-line **Write a comment** field that opens the composer in a sheet. A draft stays when the sheet closes, and shows on the field |
| **Pull request, Checks, Timeline, Code** | None, so the screen goes to what you're reading |
| **Draft release** | **Publish**. It's disabled with the reason above it when the account can't publish |
| **A file with unsaved edits** | **Save** |

The commit box stays above the bottom bar in **Changes** while something is staged, and above the keyboard while you type. It holds the message, your AI provider, and the commit button, whose arrow chooses **Commit** or **Commit and push** without running anything. A suggested split adds the **One commit** / **Split into *n*** choice above it. While splitting, a row shows the progress and opens the plan in a full-height sheet with each commit's card, files, and the button for the next commit. Opening a diff and coming back keeps the message and the plan, with the sheet open again if it was, and committing a group keeps you on the plan. Generating carries on until it finishes or you cancel it.

Actions that ask first do so in a sheet with the same checks as on desktop: merging shows **Method** as a picker and **Delete branch** as a switch where they apply, one button, and the account underneath. A sheet can't be dismissed while its answer is being sent. A notification that arrives while a sheet is open appears at the top of the screen, above the sheet.

Pull requests and releases scroll as one: the header goes away with the content, and the tabs stick to the top of the screen. On **Code** the header gives way to the tabs alone and the code has its own scroller. Its files start as a list with lines added and removed, under a **Filter files** field; tap one to read its diff.

**Settings opens as a tall sheet.** It starts with the search and the list of pages. Tap one to open it, and use the back arrow to return. **Shortcuts** isn't listed in a phone browser. **Every other dialog is a sheet too:** short ones are as tall as what they ask, and **Branches and worktrees**, **Create pull request** and **Open a repository** fill the screen. The main button is at the bottom with **Cancel** under it, and the two share a row while the keyboard is open.

The tabs float over the content in a glass bar. The current section shows its name and the others show an icon, with their names still available to screen readers. A dot on **Changes** means the worktree has changes while you are in another section. A dot on **Files** means a file has unsaved edits. Lists and viewers scroll under the bar and leave room at their end, so the last row or line can always be scrolled clear of it. The bar is solid instead of glass when the device asks for reduced transparency, when the browser has no background blur, and on low-end Android phones.

Sheets slide up from the bottom. Drag one down, press outside it, or press Escape to close it. A slow drag that stops short lets the sheet return to its place.

Notifications appear above the bottom bar and any main action, and leave navigation accessible. Short landscape phones keep the mobile layout with a lower, narrower bar. The bottom bar hides when the software keyboard opens, and dialogs, sheets, and forms fit the keyboard and safe areas.

### Lists: one visible action, the rest behind a long press

Rows show their name and at most one action. **Press and hold a row** for the rest: a sheet opens at about half a second, and a tap, a scroll, or moving your finger leaves it closed. With a mouse, right-click the row; with a keyboard, press the menu key on it or Tab to its **More actions** button, which also lists the actions for screen readers.

When you open something from a list and come back, the list is where you left it.

### Changes

Changes is **always a flat list on a phone**, whichever of **Tree** or **List** you chose. That choice stays saved for the desktop layout. Conflicts come first, then **Staged** and **Not staged**, with **Stage all** or **Unstage all** beside the count.

A row has the file's name, its folder when it isn't at the root, its status letter, and a **+** or **−** button at the far right to stage or unstage it. Tap the row for its diff, or its preview for an image; the diff's top bar has **⋯** for opening the file, wrapping lines, or discarding a working-tree change. There are no folder rows, so staging a whole folder isn't available on a phone; **Stage all** is.

Press and hold a row for:

| Row | Sheet |
| --- | --- |
| **Not staged** | **Open file** and **Discard changes**, which asks first. An image, which opens on its preview, adds **View changes**. A whole new folder offers only **Discard changes** |
| **Staged** | **Open file**. An image, which opens on its preview, adds **View changes** |
| **Conflict** | **Open file**. Tap the row to resolve it |

### Files

**Files opens one folder at a time.** A row is an icon and a name, and folders have a chevron. Changed files and the folders they are in have the same colors, letters, and dots as [on a desktop](features.md#files-and-editing). Inside a folder, a line with a back arrow and the folder's path takes you up a level. The filter narrows the current folder. Background refreshes preserve the current folder and scroll position.

The **⋯** beside the filter offers **Open files** with their count, **Find a file by name**, **Select**, **New file**, **New folder**, **Paste here** where the clipboard allows it, and **Undo** and **Redo** of file operations.

Press and hold a file or folder for its sheet, with its path, size, and Git status at the top: **Keep file open** or **Open folder**, **Move to…**, **Rename**, **Copy path**, **Copy contents**, **Delete**, and **Copy**, **Cut**, **Paste here**, and **Reveal in file manager** where they're available.

**Select** puts a checkbox on every row and docks a bar above the bottom bar with **Move to…**, **Copy** or **Copy paths**, **Cut**, and **Delete**. **Cancel** beside the filter ends it.

**Move to…** opens a destination picker with the same folder icons as Files. Touch and pen gestures scroll; desktop mouse dragging remains available.

When adding a repository in a browser, the visual folder picker browses **the backend host**, not the phone's filesystem.

### Search

Search keeps its query and matching toggles in one field. The chevron beside it opens a sheet with **Include ignored files** and **Replace…**. Results show each file's path with its matches below, wrapped to two lines at most. Tap a match to open the file at that line. **Replace…** adds the replacement field, and a button on each match and file.

### History, GitHub, diffs, and projects

- **History:** a row is a dot, the commit's title, and one line with its date, author, and short hash. Tap it for the commit, whose **⋯** copies the hash and offers **Undo commit…** and the pull request its message refers to, and whose file list opens each diff. The filter icon beside the find field opens a sheet with **Group merges**.
- **GitHub:** a pull request's row is its author's avatar with a status dot, a title and age, then where it stands, its author and size. Tap it for the viewer, which has the row's stack and **Open on GitHub**. **Pull requests**, **Actions**, and **Releases** keep their tools as icons beside the tabs: the filter, **⋯**, **+** to create, and **▶** to run a workflow.
- **Diffs and code:** a phone always shows diffs inline and leaves the saved desktop layout as it is. Text is compact, the same size in a file you edit as in a diff, and **Interface size** scales it; that setting scales nothing else on a phone. On iOS, tapping into code doesn't zoom the page, and pinch zoom still works. Long lines wrap by default. Turning that off, from a diff's **⋯** or from Settings, lasts for the session and leaves the saved desktop choice as it is.
- **Projects:** use the larger up/down buttons and free scrolling in Manage projects. Moving a project or repository preserves focus and scroll, then briefly highlights its new position. Reduced-motion preferences suppress that highlight; desktop dragging remains available.

Settings, diagnostics, branch, and worktree controls are also available on touch screens.

## Desktop and Dev identity

Desktop windows reopen at their previous position and size, including maximized state. They have a minimum width and cannot be resized below it unless the display itself is narrower. If monitor layout or scaling makes a saved position unavailable, the window moves and, when needed, shrinks to fit a display. New windows and disconnected-monitor positions center on the primary display. The welcome screen follows the selected theme and has a draggable top edge.

**OpenTig Dev uses separate data and update behavior.** Its desktop/mobile headers and welcome screen show **OpenTig Dev**, with black/yellow stripes in light mode and white/yellow stripes in dark mode. This identity follows the backend's Dev profile, including in browsers. See [development and packaging](development.md).

<details>
<summary>Application icons and startup screen</summary>

The startup screen, browser favicon, Windows application, installer, and taskbar use the OpenTig logo. On the startup screen its ring follows the theme text color while the T stays blue; application icons use a dark rounded badge.

The first painted frame is a splash with shimmering connection status. It stays visible until the workspace restores.

</details>
