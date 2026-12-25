# Feature guide

[← Documentation](README.md) · [Project overview](../README.md)

Use OpenTig to review changes, edit files, and prepare commits in an existing Git repository. This guide covers the current interface and its limits.

## Main workflow

1. Open an existing local Git repository with `Ctrl+O`, choose a recent repository, or clone one from a URL.
2. In **Changes**, review conflicted, staged, and unstaged files.
3. Open a diff, stage the files you want to include, and write or generate an editable commit message.
4. Commit locally, or commit and push, then inspect the result in **History**.
5. If the repository uses GitHub, open **GitHub** to review or create a pull request.

## Features

- **Organize your work:** [repositories and projects](#repositories-and-projects), [branches and worktrees](#branches-and-worktrees).
- **Prepare and share changes:** [diffs and commits](#changes-diffs-and-commits), [pull and push](#safe-pull-and-push), [GitHub pull requests](#github-pull-requests).
- **Explore the repository:** [files and editing](#files-and-editing), [the command palette and search](#command-palette-and-repository-search), [history](#history), including the [history of one file](#history).
- **Set up your workflow:** [AI assistance](#optional-ai-assistance), [preferences](#preferences), [keyboard shortcuts](#keyboard-shortcuts).

### Repositories and projects

OpenTig opens repositories on the machine running its backend. The Windows app runs that backend itself; a paired browser selects folders on its host. See [installation](getting-started.md) and [remote access and pairing](web-access.md) for setup.

**First launch and cloning**

The start screen offers **Open a folder**, **Clone from URL**, and **Find on this computer** (or **on the server**), and lets you choose an AI assistant for commit messages. Only a missing Git blocks; the actions are replaced by install commands for the detected system and **Check again**. See [first launch](getting-started.md#first-launch).

**Clone from URL** is also available from the Open dialog. It accepts HTTPS, HTTP, or SSH URLs, including SCP-style addresses, shows the detected host, and suggests the folder name and the parent folder last used. Private repositories at a plain `https://github.com/owner/repository` URL authenticate with the default GitHub account; if it can't read the repository, another connected account that can is used and kept as the new repository's account. Other URLs, and setups without a default account, use the host's existing Git credentials; embedded credentials and local or custom transports are rejected, and the destination must not exist. The clone runs on the server: closing the dialog, reloading, or losing the connection keeps it going, and a notification offers to open it when it finishes. Cancelling keeps the form; partial files are never deleted. Submodules are not initialized.

**Find** lists repositories in the home folder and common checkout folders such as `~/code` and `~/projects`, one level deep, skipping those already added.

**Open a repository**

Press `Ctrl+O` or choose **Open repository…** in the repository menu, browse to an existing repository, select it, and open it. The dialog includes recent checkouts, location shortcuts, breadcrumbs, a folder filter, hidden-folder controls, and an editable path. Desktop also offers a native folder picker.

| In the repository dialog | Action |
| --- | --- |
| `Ctrl+L` | Edit the path |
| Arrow keys | Select a folder |
| Right arrow | Browse into a folder |
| `Enter` | Open the selected repository |

Added repositories stay available until you remove them. Opening one preserves its position; new repositories append to their group, keeping numbered shortcuts stable. The top bar shows the current repository and branch: switch repositories from the repository menu, worktrees from the button beside it when there are several, and branches from the branch menu. Commits to pull or push appear on its right as behind and ahead counts.

**Switching repositories** shows the chosen repository in the selector with a spinner straight away. If opening takes more than a moment, a thin progress line appears under the toolbar and the previous repository dims until the new one replaces it. A repository or worktree you had open in the last five minutes shows its changes, branches, worktrees, and files as they were at once, and reads them again behind that; **Pull**, **Push**, **Commit**, **Discard**, staging and unstaging, switching branch, and changing files in **Files** wait for that read. Starting OpenTig does the same with what the backend last read of the repository on screen, which it saves in its data folder. If that read fails, what was shown is put away and **Changes** shows it is still loading. Otherwise **Changes** shows **Loading changes…** rather than an empty list until the new repository's status arrives, and a notice appears if opening takes more than five seconds. Choosing several repositories in quick succession opens the last choice. Errors keep the current repository and report the problem.

**Organize, relocate, or remove repositories**

In **Manage projects**, create, rename, delete, or reassign project groups without moving files on disk. Reorder projects and repositories within each group, including **No project**. Desktop offers drag handles, keyboard dragging, and up/down buttons; mobile uses larger up/down buttons. On desktop, a row's move, rename, relocate, and delete buttons appear when you hover over or focus it. Repository numbers match the selector.

- **Relocate repository:** select an existing folder to update its saved path, even before opening fails. Desktop uses a native picker; browsers use the server folder picker. Project assignment, tabs, and expanded folders are preserved; files are not moved.
- **Remove from OpenTig:** confirm to forget the repository, its worktrees, recent entries, and project assignment. Folders and Git data stay on disk and can be opened again. Removing the active repository returns you to the welcome screen.

**Save or close unsaved editor tabs before relocating or removing a repository.**

**Moved or deleted repository folders**

When a saved repository's folder no longer exists, the repository picker and the welcome screen mark it **Not found** and skip it when fetching. Choosing it asks for its new folder instead of opening it. If the open repository's folder disappears, OpenTig stops refreshing it and shows a screen with its last path and three choices: **Locate folder…**, **Remove from OpenTig**, or **Open another repository**. Locating and removing wait for a repository operation that is still running. The same screen appears at startup when the last repository can't be restored. Browsers start the folder picker at the closest folder that still exists.

After you locate one moved repository, OpenTig looks for the other missing ones near its new folder. It first tries the same relative path from the new parent folder, then folders with the same name up to two levels below the parent of that folder, skipping hidden folders and `node_modules`. A match must be the top of a Git repository or worktree with the same folder and repository names; when two folders could match, OpenTig leaves that repository for you to locate. A dialog lists the matches with their old and new paths, plus any repository that wasn't found, and **Relocate** updates the selected ones together without changing the open repository. A linked worktree whose main repository also moved may need `git worktree repair` before it can be found. Other tabs, windows or devices on a relocated repository follow it to its new folder, keeping their open files, and addresses and Back steps under its old location lead to the new one.

**Sync from the repository picker**

Pull or push from an individual repository's row. Opening the picker fetches the listed repositories, four at a time, to refresh their checkout and ahead/behind counts. While that takes more than a moment, the search box says how far it has got, such as **Checking 3 of 12**, and each row being fetched shows a small spinner; the counts already known stay until the new ones arrive. Only pending operations appear, with their commit counts; multiple repositories can sync concurrently with separate progress and result notifications. A row keeps its spinner until the repository's counts have been read again, then shows what is left: nothing once everything has been pulled or pushed, or the action with its count when a pull failed or a push was refused.

**Pull all** sits beside the picker's search when at least one row can take it, with how many: **Pull all 6**, or **Pull 3 shown** while a search narrows the list, because it only takes the rows on screen. It appears with the first counts that arrive and its number grows as the rest do; rows whose counts arrive after you press it wait for the next run. Its tooltip names the rows on screen that need their own Pull.

Pull all only fast-forwards. A row goes in when its branch tracks a remote branch, is behind it, and has no commits of its own; rows with local changes go in too. It leaves out branches that have diverged, have no upstream, or are on a detached HEAD, repositories that are read-only or in the middle of a Git operation, **Not found** rows, and rows already pulling or pushing. Each repository is fetched again first, and then Git either moves the branch past local changes it doesn't need to touch, keeping them as they were, or, when one is in the way, changes nothing and the row is skipped. There is no safety stash and no rebase; those stay with the row's own Pull. Only the worktree each row shows is pulled, never the repository's other worktrees.

Up to four repositories pull at once, and one failing doesn't stop the others. While the run goes, the search box shows how many are done and **Stop**, and each row shows **Queued**, its spinner, or how it ended: green with the commits pulled ("2 commits pulled, local changes kept"), amber when skipped ("Local changes in the way"), or red when the pull failed ("Couldn't reach the remote"). Skipped and failed rows keep their own Pull, and a row skipped by the run on screen is left out of the next one. **Stop** starts no more repositories and marks them **Not pulled**; those already pulling finish. A single notification follows the run and ends with a summary such as "Pulled 4 of 6 repositories", with a line for each repository that wasn't pulled. Closing the picker doesn't stop the run, and the rows still show their states when it opens again. Closing it after the run has ended brings the rows back to their branches. There is no Push all: each push stays on its own row.

Choose periodic remote checks, or turn them off, in **Settings → General**. Manual Refresh still fetches when periodic checks are off. See [remote checks and refresh](interface.md#remote-checks-and-refresh).

<details>
<summary>Repository labels, icons, and mobile behavior</summary>

The folder dialog shows branches for repositories and linked worktrees, including unborn branches and detached HEAD. Pending or failed navigation clears the previous selection. Mobile keeps the current folder and confirmation visible; the welcome screen scrolls when repositories exceed the available height.

Picker rows show the repository name and the branch used for pull/push. Linked worktrees also show their checkout folder. Menu rows have a tooltip only when their text is cut short, and then it gives the full detail, such as the filesystem path. A repository favicon or app icon appears in the toolbar picker and welcome screen when available, with a folder fallback. It is read once per session, so an icon added later appears after reloading OpenTig. Supported sources include `favicon.svg`/`favicon.ico` at the root or under `public/`, `app/`, and similar locations, or a `<link rel="icon">` in `index.html`.

The repository dropdown can use up to 80% of the viewport height while keeping search and management visible; other dropdowns stay compact. Mobile reordering preserves scroll and focus and briefly highlights the moved row. Reduced-motion preferences disable that highlight.

</details>

<details>
<summary>Connected clients, refreshes, and backend recovery</summary>

Desktop and paired browsers share an authenticated WebSocket backend. **Each browser tab, phone and the desktop window has its own open repository:** switching repository or worktree in one, from the selector, the palette, Back and Forward or an address, never changes what another shows. Two clients on the same repository see each other's changes, and Git operations on one repository still run one at a time, whoever starts them. A client that reloads or reconnects comes back to its own repository; a new one, and the desktop app after a restart, opens the repository opened last by any client. Reconnecting clients load fresh state without replaying interrupted mutations.

On desktop, a supervised utility process keeps repository watchers and in-flight server state alive through a renderer reload or crash while the desktop process remains open. Unexpected backend exits restart with bounded backoff. Native folder selection and Explorer reveal are desktop-only; browser headers use the full width without reserving desktop window-control space.

Resting the pointer on a file in **Files** or a commit in **History** for a moment reads it, so clicking it shows it without a wait; passing over rows reads nothing.

Opening a file or a change you opened a moment ago shows it again without reading it, as long as nothing was written to the repository since; a file also stays as read while the file tree still gives it the same size and modification time. This only applies while the server has confirmed that it watches your repository and the file's folder, and the connection has not dropped since; otherwise, as when another device has opened a different repository, everything is read again on each open. A read for something you no longer wait for, because you opened another document, is stopped on the server too.

The workspace shell loads first. Files, History, Search, and the viewers for changes, files, and commits are then downloaded in the background while the app is idle, so the first click on each shows it straight away; for a GitHub repository, so are the GitHub section and its viewers. Settings, PR creation, and the PDF viewer load when first opened. Nothing is downloaded ahead in a browser set to save data or on a low-end Android phone, where each part loads on first use. Overlapping watcher and manual refreshes are combined; status-only or reference-only updates keep the current diff mounted.

[Development profiles](development.md) separate Dev application data from production. Repositories and authenticated host CLIs remain real resources in either profile.

</details>

### Changes, diffs, and commits

**Review and stage changes**

1. Open **Changes** to see every changed file as a flat list or recursive tree. In the tree, a folder that holds only another folder shares its row, as in `src/components`. The line at the top counts the files and the lines added and removed in the worktree.
2. Open a diff in unified or split mode, with optional line wrapping. The diff's split/unified button switches the mode, and the choice is remembered. Once the diff is colored with its whole file, as described under **Diff colors** below, the row that counts the unmodified lines above or between changes unfolds them with its button.
3. Stage or unstage individual files, folders, or everything at once.

Conflicts come first in their own group. A **Staged** group appears once something is staged, and files that aren't staged then sit under **Not staged**. With nothing staged and no conflicts, there's one list with no labels.

The top line offers **Stage all**, or **Unstage all** once everything is staged. While files are in both groups, hover or focus the **Staged** label to reach an **Unstage all** for that group.

With no changes, the section says so and, when the branch has commits that aren't on its remote yet, offers to push or publish them.

Changed Markdown, HTML, and SVG files open their staged or unstaged diff; use **Open file** for the rendered preview. Image files open their preview and have a separate **View changes** action.

Git can list a file as changed although its content is the last staged version, for example when a tool rewrote it with other line endings that Git converts (`core.autocrlf` or `.gitattributes`): its size on disk no longer matches what Git recorded, so Git counts it as changed without comparing its content. Its unstaged diff then explains this instead of showing no differences, and **Clear from Changes** has Git record the file again. Only that file is touched and nothing is staged; if its content differs from the staged version by then, nothing changes and OpenTig says so. A change of the file's mode alone is shown as a diff, not cleared.

To discard a file's or folder's unstaged changes, review the affected paths in the confirmation dialog. Discarding is unavailable while another repository operation, such as a refresh or a stage, is still running. Untracked files go to system Trash (the Recycle Bin on Windows). A folder whose untracked files are all being discarded goes to Trash as one item, unless it also holds tracked or Git-ignored files. Folders the discard leaves empty are removed.

**Resolve conflicts**

Use the built-in conflict editor to accept the current, incoming, or both sides, then mark resolved files for staging. Syntax highlighting matches the diff and Files editor. Accepted changes remain visible while background refreshes reconcile the saved file.

**Create or undo a commit**

The commit box is docked at the bottom of the **Changes** sidebar while something is staged or a commit plan has something to show. One box holds the message, your AI provider, which generates a message, and the commit button, which reads **Commit *n* files** or **Commit and push**. The arrow beside the button chooses between **Commit** and **Commit and push**: choosing only changes the button, and nothing runs until you press it. The choice lasts until you change it or restart OpenTig. The commit shortcut in the message field runs the button, and adding Shift also pushes. When an upstream exists, you can commit and push in one action. For a branch without an upstream, see [publishing a branch](#safe-pull-and-push).

You can undo the latest unpublished commit and keep its changes staged. OpenTig checks the expected commit and upstream state before rewriting history. Undoing opens **Changes** and puts the commit's message back in the commit box; if you already have a draft, it stays and the notification offers **Use previous message**.

**Split independent changes into commits**

With a [supported AI CLI](ai-assistance.md), generating a message can also suggest splitting the staged files into several commits when they cover separate responsibilities. The commit composer then offers a choice above the message: **One commit** keeps everything staged with the single message, and **Split into *n*** follows the plan. Nothing is staged differently until you choose the split, and you can switch back until the first commit of the plan exists.

While splitting, each commit of the plan is a card with its number, subject, and file count. Open a card to read the message body and its files with their status letters; a file opens the diff that shows it as it stands, staged or not. The next commit is highlighted, only its files are staged, and its message is in the box for you to edit. The button names what it creates, such as **Commit 2 of 3 · 1 file**. Committing marks the card with the new commit's hash, advances the progress bar, and stages the next group, so each commit is one press and OpenTig never creates one by itself. **Commit this one next** on another card changes the order, and messages you edited are kept. After the last commit, the composer lists the commits it created.

**Discard plan** asks first, then stages every file the plan has not committed, as before the split; commits already created stay. If you stage, unstage, or discard files by hand, or the files change, the plan pauses in place and says why. **Resume plan** stages the next group again, and **Discard plan** drops it. Each group is rechecked against its files before it is staged, so a stale plan cannot be followed. Undoing a commit ends the plan. Commits of a plan are not pushed one by one; push when they all exist. Partially staged or renamed files can prevent splitting; OpenTig explains why a plan cannot be offered.

Settings includes AI run metadata and failed-operation diagnostics, and lets you clear either history. These histories do not store prompts or file contents. See [usage history and problems](ai-assistance.md#usage-history-and-problems) and [AI privacy](security-and-privacy.md#ai-privacy).

<details>
<summary>Diff colors, file headers, and change-list controls</summary>

Diffs use the same One Light/One Dark Pro token palette as the Files editor and Markdown code blocks. Added, deleted, and modified lines retain their diff colors. Language grammars load for the file being viewed rather than at startup.

A diff is first colored from its changed lines and the few lines around them, which appear at once. OpenTig then reads both versions of the file, from the start up to the last change, and colors the same lines again with the code above them, so a change inside a CSS block, a long comment, a template string or a Markdown code fence is colored as it is in the Files editor. The new colors replace the old in place, without moving the lines, and the rows of unmodified lines before and between changes can then be unfolded. This covers working-tree and staged changes, commits in **History** and a single file opened from one, and a pull request's **Code** read from the local clone. The versions compared are the ones the diff compares: the index and the working tree, `HEAD` and the index, a commit and its first parent (nothing for a root commit), and a rename's old path on the old side. A diff stays colored from its patch alone when either version is not a regular text file or is over 1 MB, when both versions up to the last change exceed 20,000 lines, when the files do not hold exactly the lines Git shows (line-ending conversion, a text conversion set in `.gitattributes`), or once the files read for one diff or commit add up to about 4 MB; added and deleted files are already shown whole.

File headers show the folder path and filename on one line, then the lines added and removed and the file's status letter. A side with no lines is left out, so a deleted file shows only what was removed, and a binary file shows **bin** instead of counts. A renamed file also shows the path it came from. When space runs short the folder path shortens first and hovering shows the full path; a filename too long for the row wraps. Sticky headers remain opaque on hover so scrolled code does not show through. Dialogs, including Settings and confirmations, stay above diff content and sticky headers.

A change row shows the file and a status letter: green for new files (**A** added, **U** untracked, **R** renamed), amber for **M** modified and **T** when a file became another type, such as a symbolic link, and red for **D** deleted and for a conflict, shown as **!**. The same letters, in the same colors, end each file's row in **Files**, in a commit, in a pull request's **Code** tab, and in an expanded commit in **History**. In a tree, a folder's icon reflects its kind, such as source or tests, and changes when it opens.

Hovering a change or folder row, or moving keyboard focus into it, replaces the letter with its diff, open, stage, unstage, and discard controls without moving the row's text. On touch screens the controls stay visible. The row showing in the viewer stays highlighted.

On a phone, Changes is always a flat list with one **+** or **−** button per row. **Discard changes** and **Open file** are behind a long press on the row; see [phone navigation](interface.md#changes).

Change and folder rows stay aligned as files load, sections empty or refill, conflicts appear, and folders expand or collapse on desktop and phones. Each highlighted row is one continuous click target with a pointer cursor.

</details>

<details>
<summary>Large diffs and highlighting limits</summary>

Large diffs show **Preparing diff…** while a background worker parses their file models; smaller ones appear at once. The last parsed result of each closed diff is kept, within 8 MB for all of them and 4 MB for one, so the same diff opened again, by Back or otherwise, appears at once; a diff whose content changed, or whose parsed form is over 4 MB, is parsed again. Switching or closing the diff cancels that work; only complete results for the current revision appear. Background patch refreshes preserve collapsed files and the mounted scroll container, and keep the previous revision on screen until the new one is ready.

Without workers, parsing yields between indexing batches and files, but a single large file can still pause the interface. Each mounted diff has a small byte-budgeted parse cache. Oversized entries still display; closing or changing the document releases the cache.

Code is colored by background workers that stay running for the session: two to six depending on the processor, and one on low-end phones. Small files and diffs are colored as they are drawn. Highlighted files and diffs are remembered, so reopening one, folding and unfolding it, or switching between unified and split view shows it colored at once, and a refresh only redraws the files it changed. A file or diff opened for the first time may wait up to about a tenth of a second behind the previous one to arrive with its colors; a very long one can still appear plain for a moment. Files being edited are colored by the editor itself.

The highlighting pool is bypassed above 500,000 conflict characters. Tokenization is also limited on very long lines.

</details>

### Safe pull and push

**Pull requires an upstream.** Pull and push refuse unsafe states such as unresolved conflicts or an active Git operation. OpenTig never force-pushes existing remote history.

| When you pull | What OpenTig does |
| --- | --- |
| The branch has no local commits | Fast-forwards to the remote |
| Local and remote histories have diverged, without conflicts | Rebases local commits onto the updated remote, ready to push; no implicit merge commit |
| The rebase would conflict | Aborts it and leaves the branch unchanged |
| You have local changes, including untracked files | Preserves them in a temporary safety stash |
| Local changes cannot be restored cleanly | Keeps and reports the recovery stash |

**Publish a branch without an upstream**

Publish from the toolbar, repository selector, the empty **Changes** section, **Commit and push**, or pull-request dialog. A checked-out branch with at least one commit and a configured remote is required; you can publish even when there are no new commits.

OpenTig uses the configured push remote or the only available remote. If several exist without a preference, choose one. Publishing sets upstream tracking and leaves uncommitted files untouched.

**Publish a branch that tracks another branch**

A branch created from another remote branch, for example with `git checkout -b fix/login origin/dev`, tracks `origin/dev`. A push would add its commits straight to `dev`, so OpenTig doesn't offer one. The top bar shows `→ origin/dev` beside the branch name, and with commits waiting, the empty **Changes** section says they aren't published yet and offers **Publish as new branch**.

That button, the toolbar's push count, and **Commit and push** open **Publish as a new branch?**. It shows the commits, the destination (`origin/fix/login`), the upstream change, and the equivalent `git push -u origin HEAD:refs/heads/fix/login`. Confirming pushes to the same remote under the branch's own name and makes that the upstream. There is no way to push to `dev` from here. If `origin/fix/login` already exists with commits the branch doesn't have, publishing stops without forcing, and the branch keeps tracking `origin/dev`.

This applies when the branch pushes to its upstream's remote and `push.default` is `simple`, Git's default. With `push.default` set to `upstream` or `current`, or a separate push remote (`remote.pushDefault` or `branch.<name>.pushRemote`), pushes follow Git as usual. Configurations OpenTig can't publish safely stay blocked, and the notification names the setting to review: other `push.default` values, a `remote.<name>.push` refspec, `remote.<name>.mirror`, or several `branch.<name>.merge` entries.

**Read progress and errors**

Each pull or push has its own progress and result notification, except **Pull all** in the repository picker, which has one for the whole run. Remote rejections, branch protection, authentication, configuration errors, pending conflicts, and other one-shot failures appear there. **Changes** remains the place to inspect unresolved work.

**Push when the remote has commits you don't have**

Git refuses a push until your commits sit on top of the remote's. When OpenTig already knows the branch is behind its upstream, it sends nothing and tells you at once, for example: "origin/main has 1 commit you don't have. Your commit has to go on top of it before it can be pushed." When the remote moved after the last fetch, Git refuses the push, OpenTig fetches, and the same notification shows the real counts. Nothing is overwritten either way.

| Action | What it does |
| --- | --- |
| **Pull and push** | Pulls as described above, then pushes, with one progress notification and one result such as "Pulled 1 commit and pushed 1" |
| **Pull only** | Pulls and leaves the push to you |
| **Details** | Shows what Git printed, how far the branch is behind and ahead, and the newest incoming commits |

If the pull stops, because the rebase would conflict or local changes could not be restored, the notification says so and nothing is pushed. A rebase that would conflict is aborted, so the branch is exactly as it was. The repository selector's push button offers the same actions for its repository.

**Other push failures**

The notification gives a short reason: the account or credentials were refused, the repository was not found, the account may not push, the remote declined the push through a branch rule or server hook, the remote could not be reached, or the branch's push configuration needs a review. Git's own output is under **Details**. **Repository access** is offered only when the account, its credentials, or its permissions are the problem.

<details>
<summary>Notification behavior</summary>

Operation notifications use Sileo toasts rather than a persistent top banner. Conflict notices are deduplicated per repository across refreshes and dismissed when conflicts are resolved, without closing an in-progress pull. Read-only Git operations still use an in-app banner.

Titles say what happened in a few words; the repository or worktree a notification is about is named on its own line underneath, in full whatever its length. A title that still doesn't fit ends in an ellipsis.

App-authored notification text uses sentence case, preserving product names, acronyms, and user-provided text.

</details>

### Files and editing

**Open and keep files in tabs**

Browse the **Files** tree, then click a file to preview it. The next preview replaces that tab. To keep a file open, edit it, double-click it, or `Ctrl`-click it. Tabs sit at the top of the viewer while **Files** is active or a file is showing, and step aside for diffs, commits, and pull requests.

| Action | Result |
| --- | --- |
| Open from the Files context menu | Open a replaceable preview |
| **Open to the Side** or `Ctrl`-click | Keep it open in a new tab at the end, leaving the preview in place |
| Drag a file from the tree onto the tab strip | Keep it open in a new tab at the end |
| Drag a tab | Reorder it |
| Middle-click a tab | Close it |

Only working-tree files become tabs. Diffs, conflicts, commits, and pull requests remain transient. Each worktree keeps up to 50 tabs; opening another closes the least recently used clean tab. Tabs are remembered for the 20 most recently used worktrees. Tabs show above the viewer in **Files** and whenever the viewer shows a file; `Ctrl+W` only closes a tab you can see, and in other sections a dot on **Files** means something is unsaved.

**Edit and save**

Open text files in the syntax-aware editor. When the file has unsaved changes, a labeled **Save** button appears at the right end of the file tabs; its tooltip shows the shortcut. A very long file can appear without its colors for a moment, and can be edited once they arrive. Saving checks for external changes and keeps the saved text, caret, undo history, and scroll position; you can keep typing while it saves. A tab without unsaved edits shows changes made to the file outside OpenTig. Press `Ctrl+F` for the integrated find-and-replace panel, including single or global replacement, case, whole-word, regular-expression, and undo support.

JSON, JSON with comments (such as `tsconfig.json`, `.jsonc`, and `.vscode` settings), and YAML files are checked for syntax problems as you type, a moment after you pause. Each affected line is tinted red for an error or amber for a warning, the problem's message appears after the line's text, and the exact text is underlined while editing. Hover the message for the full details, including the line, column, and any other problems on that line; clicking it places the caret at the end of the line. Plain JSON reports comments and trailing commas as errors and duplicate keys as warnings; JSON with comments allows comments and trailing commas. YAML shows the errors and warnings its parser reports, such as duplicate keys, tabs used for indentation, and unclosed quotes. The check covers syntax only, without schemas or language servers. It skips files of more than 512 KB, and shows at most 100 problems per file.

**Preview colors:** CSS colors in the editor and in diffs show a small swatch in the space just before the value, or before its opening quote; transparent colors show over a checkerboard. With a mouse, rest the pointer on the value or its swatch to see a larger swatch with the value. Hex (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`), `rgb()`, `hsl()`, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()`, `color()`, and `color-mix()` are recognized in any file, including inside strings. Named colors such as `red`, and all-digit hex such as `#123`, are recognized only in declaration values of stylesheets (CSS, SCSS, Sass, Less, Stylus, PostCSS) and Vue, Svelte, and Astro files; elsewhere they are usually words or issue references. Inside `color-mix()`, the color under the pointer wins over the mix. Values that depend on context, such as `var(--accent)` or `currentColor`, show neither. The swatch never takes extra room in the line, so a value written right after other text, as in `color:#fff` or `fill="#fff"`, has only the hover preview. Swatches follow edits, cover the visible part of long files, and skip lines over 5,000 characters. Moving the pointer away, typing, clicking, or scrolling closes the hover preview.

Unsaved edits stay in memory while the app runs. Closing a modified tab offers **Save**, **Discard**, or **Cancel**. Open tab paths, order, and the active file are restored per worktree between sessions; **unsaved text is never written to disk automatically**.

If a file moves or is renamed, its tab follows the new path. If it disappears, a dirty tab stays open and is marked unavailable so you can recover the text; a clean tab closes.

**See who last changed a line**

Line blame is on by default for source files in the editor, on desktop and in wide browser windows. Click a line and faint text after it shows who last changed it, when, and the commit's subject, such as `Ada Lovelace, 3 months ago • Fix rounding in totals`. The text stays on the caret's line while the editor has focus: it follows the caret as the keyboard moves it, leaves when you click outside the editor, and moving the pointer over other lines does not show theirs. A file the editor opens read-only, such as while a merge is in progress, has no caret, so there a click on a line or its number selects that line for blame. Rest the pointer on the text for a card with the author's picture, name and email, the date, the commit subject, its short hash with a copy button, and the line's number in that commit; **Open in History** switches to **History** and opens the commit. The text sits beside the code without becoming part of it, so clicking after a line still places the caret there. On a line with a JSON or YAML syntax problem, the blame follows the problem's message.

The author's picture comes from GitHub, since Git only records a name and email. When the repository has a GitHub remote and GitHub access is set up, opening a card asks GitHub, with the account and remote the other GitHub features use, which account it links that commit to; each author is asked about once per GitHub repository while OpenTig runs, and the text alone asks nothing. The card opens at once with a placeholder where the picture goes, and the picture replaces it when it arrives. The placeholder stays when there is no GitHub remote or access, the commit is not on GitHub yet, GitHub links its author to no account, or GitHub does not answer in time. The email is only compared locally and is never sent to GitHub or any other service.

Turn blame off or back on with **Hide line blame** or **Show line blame**, the button at the right of the file tabs; the choice is saved with your other preferences and applies to every file. Lines that differ from the last commit read **Not committed yet**. While a file has unsaved edits, OpenTig blames the editor's text rather than the saved file, so unchanged lines keep their commits and edited lines read **Not committed yet**; the blame hides while you type and returns once typing pauses. Blame is read once per file, worktree, commit, and text, and again after the repository changes. Untracked files, files only staged so far, binary files, and files over 1 MB show none. Markdown, HTML, and SVG code views and the phone layout do not show blame.

**Preview documents and images**

Markdown, HTML, SVG, image, and PDF viewers keep their controls at the right of the file tabs, so they never cover the document: first the viewer's own controls, such as Markdown content width, PDF page navigation, image sizing, and zoom, then **Preview**/**Code**, and **Save** at the end while there are unsaved edits. On a phone, **Save** floats above the bottom bar instead. Controls that do not apply to the current view are hidden, and image details are hidden when the pane is narrow.

- **Markdown, HTML, and SVG:** switch between **Preview** and **Code** with mouse or keyboard. **Code** shows a dot while the file has unsaved edits. HTML runs its own scripts in a sandbox that cannot access OpenTig.
- **HTML:** `.html`, `.htm`, and `.xhtml` open in **Preview** by default. OpenTig does not inject styles into the document: its colors, background, color scheme, and scrollbars remain independent of the app theme, with viewer controls above the page. Repository-relative stylesheets, scripts, images, and CSS fonts are embedded in the isolated preview, including CSS imports and `url(...)` resources. Local resources are limited to 8 MB total and 128 references; files outside the worktree are excluded. Relative document links open the destination in Files, including other HTML pages and PDFs; leading `/` means the repository root. HTML fragments such as `requirements.html#section` scroll to that section after loading, and `#section` links stay within the current page. External web and mail links open outside the preview. Query strings do not change the file being opened. This previews static documents, not a development server: local JavaScript module imports, `fetch` calls, script-driven page navigation, and repository-relative responsive `srcset` assets are not resolved. External resources still require network access.
- **PDF:** open `.pdf` files directly in a read-only PDF.js viewer at 100%, which shows the whole page in the pane; zoom percentages are relative to that view. All pages scroll continuously; the page field follows the scroll position and jumps to a typed page. Text is selectable, and zoom keeps your place; select the percentage to return to 100% or **Fit width** to fill the pane. Pages render as they approach the viewport and release their memory once far away. Processing stays in the app, with locally bundled fonts and decoders. Preview is limited to 32 MB; password-protected documents, forms, annotations, and PDF scripts are not supported.
- **Markdown:** render GitHub-flavoured Markdown, syntax-highlighted code with copy buttons, alerts, footnotes, KaTeX formulas, Mermaid diagrams, and repository-relative images, including PNG and SVG.
- **Raster images:** use fit, 1:1, keyboard or wheel zoom, and view dimensions and file size.

Preview/Code switches restore roughly the same scroll position in the destination tab. That position is held while diagrams, formulas, and highlighting finish loading, until you scroll yourself.

<details>
<summary>Links in Markdown previews</summary>

External links (`http(s)://` and protocol-relative URLs) open in the system browser; `mailto:` opens the mail client. Relative repository links open the file in a new tab. `#section` links scroll the preview to that heading, with the same anchors GitHub gives headings, and a link such as `guide.md#setup` opens the file at that section. The same `#section` links work in PR descriptions, comments and release notes.

Hovering a link shows a styled tooltip with its destination, truncated when long, and the action: open in browser, open in mail app, or open file.

</details>

**See what changed in the tree**

A changed file ends with the same status letter as in **Changes**, and its name takes the letter's color: green for new files, amber for modified ones, and red for a conflict. The folders above it take the color of the most pressing change inside, conflict first, then modified, then new, and end with a dot, so a change shows even while its folder is closed. A deleted file has no row, but its folder still counts it as a change. Hovering a row, or moving keyboard focus to it, replaces the letter or dot with its **…** button; on touch screens both show.

**Manage files and folders**

Select one or more entries to copy, cut, paste, rename, create, or delete from the context menu, which also opens from the **…** button that appears when you hover over a row or move keyboard focus to it. Dragging moves selected entries to a folder or repository root, with a lifted preview, count badge, and destination feedback. Copy paths or contents, and reveal entries in Windows File Explorer on desktop; to open the repository's own folder there, use the folder button in the [top bar](interface.md#dropdowns-and-tooltips) or **Open in File Explorer** in the command palette. Git-ignored files are shown by default; turn off **Show ignored files** in Settings to hide them from Files and the command palette.

Desktop Paste imports file paths copied in a native file manager or saves a clipboard image as PNG, only when you press `Ctrl+V` or choose **Paste**. Runtimes without native file-clipboard support hide that action.

To add files from outside, drag files or folders from the system's file manager onto a folder in Files, or onto the empty space below for the repository root. The folder that would receive them lights up, and a closed one opens after a moment. The originals stay where they are. If the folder already has something with one of those names, OpenTig asks before adding anything:

- **Keep both** adds the new one under another name.
- **Replace** moves the existing one to the Trash, a folder with everything inside. Undo puts back replaced files unless they are large; those, and folders, come back from the Trash.
- **Skip** adds only the others.

The desktop app copies the files directly. A browser uploads them to the computer where OpenTig runs, with the progress under the tree and **Cancel**: up to 2 GB and 10,000 files at once, and not folders that are Git repositories, whose `.git` folder is never uploaded. Files can't be added while a merge, rebase, or similar operation is in progress. A file dropped anywhere else in OpenTig is ignored. Phones have no dragging between apps, so there this isn't available.

Deletion requires confirmation listing the affected paths. Supported file operations can be undone and redone. Large or directory deletions fall back to system Trash when an in-app snapshot is impractical; a backend inside WSL uses Linux Trash.

<details>
<summary>File-operation safeguards and Trash dependency</summary>

Copy and move reject placing a folder inside itself, including through filesystem aliases or Windows short paths. File removal uses literal paths with system Trash.

The Trash dependency is temporarily pinned to 9.0.0 pending a patched transitive dependency. See [third-party notices](../THIRD_PARTY_NOTICES.md#trash).

</details>

<details>
<summary>Tree, tab, and editor behavior</summary>

The virtualised file tree remembers expanded folders. While a file is open, ancestor folders stick to the top as opaque overlays, including on hover. Clicking one scrolls it into view without selecting or collapsing it.

Tabs use a compact header strip, a lifted drag preview, and animated placement. Files with the same name show their parent folder; styled tooltips expose the full path and tab state. An unsaved dot marks dirty tabs.

Only the active file keeps an editor loaded. Large files use virtualised rendering. Appending repeated blank lines to ordinary files preserves focus without flashing a render error.

Code, diffs, and conflicts share language detection for nested Dockerfiles and Makefiles, uppercase extensions, XML project files, JSON with comments, environment files, Git configuration, and installer scripts. The editor uses the One Light/One Dark Pro palette also used by Markdown code blocks. Markdown highlighting, KaTeX, and Mermaid load only when a preview needs them, not when opening a source file.

</details>

### Command palette and repository search

**Find a file, a command or a place**

Press `Ctrl+P` to open the command palette on **Files**, or `Ctrl+K` to open it on **Commands**. Type part of a name, move through the results with the arrow keys, and press `Enter` to open or run the highlighted one. Add `:40` after a file's name to open it at line 40. With nothing typed, it lists the places you visited recently in this repository.

The palette searches one kind of thing at a time, shown as tabs: **Files**, **Commands** `>`, **Branches** `@`, **Commits** `~`, **Pull requests** `#`, **Runs** `!` and **Repositories** `*`. Press `Tab` or `Shift+Tab`, click a tab, or type its sign first in the empty field to change kind; `Backspace` in an empty field goes back to Files. What you type is only ever text to search for.

- Rows that open something (a file, a section, a commit, a pull request, a run, a repository) are places like any other: **Back** returns from them.
- Rows marked with a bolt change the repository (pull, push, refresh, switching branch, discarding). They run the same action as the app's own buttons, with the same confirmations, and **Back** does not undo them. A command that can't run now is shown greyed out, with the reason.
- **Commits** searches the history OpenTig has loaded; **Pull requests** and **Runs** search the lists the GitHub section reads, without asking GitHub again for each letter typed.
- When no file name matches, the palette offers to search for the text inside files.

**Find or replace text across the repository**

1. Open **Search** and enter a query. The field's **Aa**, **ab**, and **.\*** toggles turn on case-sensitive, whole-word, and regular-expression matching.
2. Review matches grouped by file with line numbers. Open a result to go to its line in the editor; a Markdown, HTML, or SVG file shows its **Code** tab.
3. To replace, choose **Replace…** in the menu beside the field, which reveals the replacement field. Replace one match or all matches in a file with the buttons that appear when you hover over or focus its row, or all displayed matches with the button beside the field. Replacements check for conflicts and can be undone as one Files operation. Matches in Git-ignored files are replaced only after you check **Include ignored files when replacing**. The same menu hides the replacement field again once it is empty.

Git-ignored files are excluded unless **Include ignored files** is on in that menu. Their results remain separately identified and folded. Broad searches list tracked files first; very large result sets show their count with a **+**, and **Replace all** stays disabled until results are complete.

<details>
<summary>The palette in large repositories</summary>

Search data is prepared when the palette first searches files and reused until the file list changes. Initial preparation can briefly pause very large repositories. While results are calculated, large repositories show **Searching files…**. Only results for the current query can be selected.

</details>

### History

**Inspect a commit**

Open **History** and click a commit's row for its title, hash, author, date, publication state, message, its file count and line totals, and each file's diff. A long message starts folded to three lines; **Show full description** opens it. Merge and empty commits also open with complete metadata.

Click a file's header to fold or unfold its diff, or, with several files, the toolbar button to fold or unfold them all, and a file's **Open file** button to open the file as it is now in your worktree; a file the commit deleted has none. In the list, expand a row with its chevron and pick a file to see only that file's diff, including renamed paths; **All files** returns to the whole commit. A commit opens with its files folded, so it reads as a list first; a single file picked from the list opens unfolded. Opening a commit reads only its list of files: a file's diff is read when you unfold it, unfolding them all reads the whole commit once, and a diff already read opens again without asking.

The commit's **⋯** menu copies the full hash, opens a published commit on GitHub, undoes the commit, and closes the viewer. In the list, click a short hash to copy the full one.

Only the latest commit can be undone, and only when OpenTig can prove it is still local and safe to undo. The undo button appears with the chevron when you hover or focus its row, and both stay visible on touch screens. On a phone the row is a single target: open the commit, and undo it from its **⋯**.

**History of a file**

To see the commits that changed one file, open its history from the file: the history button at the right of its tab in **Files**, **Show History** in its context menu in the Files tree, or **File history** beside a diff's **Open file** in a change, a commit, or a pull request. On a phone, **File history** is in the file's **⋯** sheet, in the Files list's sheet for a file, and in a change's **⋯** menu. A file that has been deleted has no file to start from, so these places don't offer it.

**History** then lists only the commits that changed the file, newest first, with the same rows, 100 at a time with **Load more**, and a bar above them that names the file. It follows the file across renames as `git log --follow` does: the commit that renamed it says **from** and its old path, as a diff's header does, and older commits say **as** and the path it had then. Each row also shows the lines the commit added and removed in the file, and **deleted** for the commit that deleted it. On a wide screen the newest commit opens at once; choose another to see that file's diff in it, and **All files** above the diff opens the whole commit. The arrow at the left of the bar returns to the file, or wherever the history was opened from, as it was; the **×** at its right goes back to every commit and stays in History. Opening another repository or worktree closes a file's history.

A file's history is read from your local repository, never from GitHub: it lists what you have fetched, and a file Git has never recorded, such as one that's new or in an ignored folder, has no commits. A file deleted since keeps its history, ending with the commit that deleted it. A folder has no history here, and a path that was once a folder lists only the commits since it became a file. It ends at the commit that created the file under the name it follows. The list stops after a file's newest 10,000 commits, or when Git's answer passes 32 MB, and says so; a page that takes longer than 45 seconds stops with an error. Each page is read again from the commit the first page started at, so a commit made meanwhile doesn't shift the pages; refreshing reads the list again from the current branch.

**Find a commit**

History loads incrementally. Search subjects, authors, hashes, and references in the **loaded history**; **Load more** at the end of the list adds older commits. Rows that don't match fade without leaving the list. The field counts matches: press `Enter` or use the next-match button to jump between them.

**Read a row**

Each row has a dot, the title, and one line with the date, author, short hash, any `#123` reference, and branch and tag names. Hover a dot for what it means:

| Dot | Meaning |
| --- | --- |
| Amber | Not published |
| Gray | Published. Its hint says when the commit is reachable from the locally known base branch |
| Hollow | There is no upstream to compare with |
| Ring | Merge commit, in the color of its state |

When the loaded commits branch and rejoin, quiet lanes connect the dots; a linear history shows only the dots. The lanes follow current-branch history and actual parent relationships. OpenTig does not fetch in the background or include unmerged branches outside HEAD. Each row's text starts right after the lanes that row carries, so a stretch of crossed merges further down doesn't push the text of the rows above it, and **Load more** doesn't shift the rows already listed. A lane keeps its place from row to row, so the lines stay joined while the text follows them.

On a branch other than its base, the line through the branch's own commits is drawn in the accent color, down to the commit where the base starts, and the branch's name takes the same color; from there the line is gray. This applies even to a linear history, so you can see what the branch adds. A base merged into the branch keeps its gray line, and a commit's dot hint says when it is only on this branch. The dots keep meaning only publication. On the base branch itself, or when no base is known, the history looks as described above. The base is the locally known default branch of the upstream's remote, usually `origin/main`.

GitHub-style merge messages and trailing `(#123)` references are hints, not verified PR status or proof of squash/rebase. On GitHub repositories, the reference opens the PR viewer on the right; that viewer handles issue numbers or unavailable PRs. Squash/rebase histories remain linear.

<details>
<summary>Merge grouping and comparisons</summary>

Turn on **Group merges** in the filter menu beside the find field to group complete, exclusive, linear side branches under their merge commit. It is available once the loaded history has a merge. Click the grouped count to reveal them; search temporarily reveals all grouped commits. Partial pages, shared branches, and nested side merges stay expanded.

Merge commits list only their own file changes relative to every parent. The viewer shows these as a unified diff against the first parent and labels the comparison. Commits without file changes still show metadata and the full message, followed by an empty-diff message.

The base comes from the upstream remote's symbolic default when available, then conventional main/master refs. Missing information stays unknown.

</details>

<details>
<summary>History layout, caching, and message links</summary>

**Compact** in the filter menu switches between 46 px and 56 px rows without changing the sidebar width or diff viewer. Selecting a commit or its expanded files keeps the row highlighted. Expanded rows show a three-line description preview with an ellipsis when needed; click the row for the full message. A long file name is cut to the sidebar's width, with its counts and status letter in view; its whole path shows in a tooltip beside the sidebar. Row spacing is preserved when search or merge grouping changes.

Refreshes retain loaded pages without duplicating commits. Expanded file lists use a memory-bounded cache. Commits with hundreds of files draw only the rows in view, so they open and scroll without a pause; past 100 files they open at once, without the opening animation. Very large lists remain fully available in the open row, but are fetched again after leaving and revisiting it once the row unmounts. Switching repositories clears the cache.

Web links in commit subjects, messages, expanded descriptions, and the PR commit timeline show their destination and **Open in new tab** (**Open in browser** on desktop) on hover or keyboard focus. They open a browser tab, or the system browser on desktop; email links open the mail client. Other commit-message text keeps its plain-text formatting.

In a GitHub repository, a link to one of its pull requests, commits (by full hash) or releases opens in OpenTig when clicked, and the small icon after it, **Open in GitHub**, opens it on GitHub instead. So does a row's `#123` reference; resting the pointer on it says when it may be an issue rather than a pull request, and a number that turns out to be an issue says so in the viewer, with **Open in GitHub**. This applies wherever such links appear, including PR descriptions, comments, release notes, the commits in a pull request's **Timeline**, and the commit of a workflow run. The branch's PR number in the top bar still opens its summary first. A commit opens in OpenTig even when History hasn't listed it yet. One that isn't in your local clone, such as a commit from a fork's pull request, says so with **Open in GitHub**; a commit of a branch you haven't fetched yet opens here once you fetch or pull.

</details>

### Branches and worktrees

**Switch branches**

Open the branch menu in the top bar, search local and remote branches, then select one. Selecting a remote branch creates or uses its local tracking branch. A branch already checked out in another worktree can't be switched to here, so choosing it opens that worktree instead.

With no branch checked out, the top bar names the commit HEAD is on, such as **Detached at 823a26e**, and so do the phone header and the worktree lists. The branch menu then opens with a note above the branches that says which local and remote branches have that commit as their tip, up to four of them and how many more, and the commit's title when one does; when none does, it names only the commit. There, and in the worktree lists, a commit's id is Git's own abbreviation of it when OpenTig has one, and otherwise as long as the longest Git uses in the repository, so Git accepts it. Tags aren't named there.

When the repository has more than one worktree, the part beside the repository in the top bar lists them, and names the one open when it isn't the main one. On a phone, **Worktrees** in the branch list shows them. A worktree that Git marks as **Locked**, as tools such as Claude Code do with the worktrees their sessions use, opens like any other; the lock only stops it from being removed, and its details in **Manage worktrees** show the reason Git recorded. Missing and bare worktrees can't be opened.

If switching would overwrite local changes, OpenTig offers to move all tracked and untracked changes to the destination and leave them unstaged. Conflicts open in **Changes**, with a safety stash kept for recovery.

**Agents in worktrees**

A branch belongs to its folder, so switching branches also switches it for every program working in that folder. OpenTig marks worktrees where a coding agent is working with the agent's logo and name, such as **Claude Code**, and a pulsing dot: in the worktree menu, beside the branch it works on in the branch menu, and in **Manage worktrees**. A worktree that an agent made and where none is working shows that agent in gray, without the dot, so you can tell where it came from and whether it can go; its details say **Created by**. It checks again every 10 seconds while OpenTig is visible. Choose that worktree, or the agent's branch, to open its folder, where its changes appear as it makes them and you can edit them too.

If an agent is working in the folder OpenTig has open, switching branches there asks first, because the agent would carry on with the other branch's files and its uncommitted changes would go along. **Switch anyway** continues. To keep agents unaffected, run them in their own worktrees, such as with `claude --worktree`.

OpenTig recognizes Claude Code, Codex, OpenCode, Grok Build, Gemini CLI, Copilot CLI, Cursor Agent, Antigravity, and Aider running on the computer where its server runs. On Linux and macOS it finds them by the folder each one works in. Windows doesn't let a program read another program's working folder, so there it finds only Claude Code and Codex, from the sessions they keep on disk. Codex sessions run by an app or an editor are found that way on every system, from the start of a turn until it ends, or until 10 minutes pass without activity. OpenTig looks for those sessions in `~/.claude` and `~/.codex`, in folders beside them such as `~/.claude-work`, and where `CLAUDE_CONFIG_DIR` and `CODEX_HOME` point; if an agent changes how it keeps them, it goes unmarked.

OpenTig knows who made a worktree by its folder, for Claude Code (`.claude/worktrees` in the repository), Codex (`~/.codex/worktrees`), Gemini CLI (`.gemini/worktrees` in the repository), Cursor (`~/.cursor/worktrees`), and OpenCode (`~/.local/share/opencode/worktree`), and also by the lock Claude Code puts on its own. Agents that OpenTig starts itself, such as for commit messages, and other users' processes don't count. Terminals and editors open in a folder aren't detected.

**Inspect and refresh branches**

Open **Manage branches** to search, choose **All**, **Local**, or **Remote**, and group or filter by configured remote. Select a branch or worktree for details rather than a hover tooltip.

Remote references reflect the last fetch. **Fetch** updates all configured remotes and prunes obsolete remote references without removing local branches, worktrees, or tags. Already-deleted server branches are marked as cached and offer **Fetch and clean up**, not creation or remote deletion.

| Selection | Details available |
| --- | --- |
| Local branch | Tip, upstream, ahead/behind state, unique commits, owning worktrees |
| Remote branch | Fetched tip, local tracking branches, associated GitHub PRs for `origin`, including merged status |
| Worktree | Path, branch, HEAD, lock/prunable/broken-link state, local changes, agents working there, agent that created it |

From a remote's **Local branches** details, create a tracking branch at the fetched tip with an editable name. This does not switch the current checkout or touch uncommitted changes.

**Delete branches or remove worktrees**

- **Local branch:** deletion uses Git's non-forced, fully merged path. When Git can't confirm the merge, such as after a squash or rebase merge, force deletion remains available and the branch's GitHub PR is shown as evidence: a merged PR whose head is exactly the branch tip means every commit reached GitHub, while a different tip warns that the branch may have commits that were never merged.
- **Remote branch:** confirm the named remote and branch individually. OpenTig rechecks the remote tip and destination with an expected-commit lease. Default branches cannot be deleted; unknown defaults, ambiguous fetch mappings, or differing/multiple fetch/push destinations also block deletion. Git permissions and server branch protection still apply. Local branches and worktrees remain; bulk remote deletion is unavailable.
- **Linked worktree:** open or remove an eligible worktree. A locked worktree opens but can't be removed until it's unlocked in Git. Its branch is deleted only if you select **Also delete branch**. The main worktree cannot be removed, nor the one you are in. A tab, window or device that has the removed worktree open moves to the main worktree once the removal is over, with a notice that names the worktree and says whether unsaved changes in it were lost. Deleting a large folder can take a few minutes: the worktree shows **Removing**, you can close the dialog, and the list updates when the server finishes. Quitting OpenTig stops the removal. A worktree with local changes or initialized submodules needs **Force remove worktree**, and so does one whose local changes Git can't read, shown as **Local changes: Not readable** with Git's reason. On Windows, OpenTig deletes the folder before Git's record, so if another program, such as a development server, terminal, or editor, is using a file in it, the worktree stays in the list and the window names that file: close the program and remove it again, using Force if the files already deleted now show as local changes. On Linux and macOS, Git removes the worktree; if it leaves Git's list but files stay on disk, the window explains what remains and shows the folder's path. The window also says when the branch can't be deleted. A removal that stops midway leaves an **Incomplete** worktree that Git can no longer use: **Clean up entry** drops Git's record of it without deleting files, so delete the remaining folder yourself. It is refused if the folder becomes usable again. The same action clears a **Missing** worktree whose folder is gone.
- **Broken link:** a worktree whose folder is still there but whose `.git` no longer leads back to this repository. Git can neither use nor remove it, even with force, so OpenTig runs no Git command inside it: the details show **Local changes: Not readable**, explain the case, and offer neither **Open worktree** nor **Force remove worktree**. OpenTig calls a link broken only on proof from the file system, and its entry is the one that names this worktree's `.git` both by path and by file identity. A worktree it can't examine, for example behind a folder it may not read, or whose `.git` points onto a drive or share that isn't connected, is shown and read as before.
  - **Moved repository or damaged `.git` file:** offered when the place the `.git` file names doesn't exist, or the file isn't in Git's `gitdir: ` format. The details say where it points, and when that place is on another drive than the repository, that the drive may only be disconnected. **Repair link** asks no confirmation because it deletes nothing: it points only this worktree's `.git` file at this repository's entry for it and leaves every other worktree and repository as it was. On Linux and macOS the file is replaced in one step; on Windows it is rewritten in place, so it is never missing and keeps attributes such as hidden. A read-only `.git` file is left as it was. The details then show the worktree's real changes, and the usual removal works from there. If the repair fails, the window says why and what state the file is in, and **Clean up entry** stays available. When a repository that stores its worktrees' paths relative to each other (`worktree.useRelativePaths`) moves to a folder at another depth, Git lists those worktrees as **Missing** instead, so only **Clean up entry** is offered there; renamed in place, its worktrees can be repaired.
  - **Folder taken over:** when the place the `.git` names exists and isn't this repository's entry for the worktree, the folder belongs elsewhere now: another repository's worktree, a repository of its own (including one whose Git folder lives apart, or a submodule's), or a folder that isn't this repository's. The details name that place and offer only **Clean up entry**, which removes this repository's left-over entry and touches neither the folder nor what its `.git` names.
  - **Clean up entry** drops only this worktree's entry, is refused if the link works again by the time it would act, and never deletes the branch, whose checkout stays in the folder. The entry holds the worktree's HEAD, what was staged, its reflog and any merge or rebase in progress, so the confirmation says what Git forgets. When its HEAD is a commit on no branch or tag, the details and the confirmation name it, because cleaning up leaves that commit unreachable: create a branch on it first to keep it. The details say no work would be lost only when the folder holds nothing but its `.git` file and empty folders, HEAD is on a branch or tag, nothing is staged, and no operation is in progress. After a clean-up the folder stays on disk, with the same notice as above when it is left for you to delete.

Worktree selection and removal recognize filesystem aliases, including Windows short paths, while preserving Linux case-sensitive path distinctions.

### GitHub pull requests

With an authenticated GitHub CLI, use **GitHub** to review metadata, descriptions, cumulative or per-commit diffs, individual checks, comments and reviews, and native stacks. An open PR shows its current status and refreshes while you view it, and you can merge it, update its branch, use auto-merge and merge queues, comment and review, edit or close it, or revert it once merged, from the viewer. Open PRs in OpenTig or GitHub, or create an editable draft before publishing. Its **Actions** tab lists workflow runs and shows each one as a graph of its jobs and steps, with each finished job's log opened on its first error, and lets you run workflows. Its **Releases** tab lists releases, where you can create drafts, edit releases, and publish and delete drafts. GitHub creates a new tag when its release is published.

Repository accounts, the default account, and commit authorship are separate controls. See [GitHub: pull requests, Actions, and releases](github.md) for setup, settings, access checks, direct push behavior across clients, and credential boundaries.

### Optional AI assistance

Locally installed Codex, Claude Code, OpenCode 2, or Grok Build can draft commit messages, propose complete-file commit groups, and write PR descriptions. **You review and confirm every commit or PR.**

See [AI assistance](ai-assistance.md) for supported versions, CLI detection, model selection, coverage reports, optional repository instructions, and usage history. [AI privacy](security-and-privacy.md#ai-privacy) explains provider isolation and supplied context.

### Preferences

Open **Settings** to choose themes, fonts, interface scale, change-list layout, viewer wrapping, ignored-file visibility, remote-check intervals, and shortcuts.

OpenTig remembers viewer and workspace preferences, project ordering, expanded folders, and worktree tabs. See [interface, preferences, and mobile use](interface.md) for controls, phone navigation, and saved state.

## Keyboard shortcuts

These are the defaults. Rebind most shortcuts in **Settings → Shortcuts**. Shortcuts marked *fixed* follow platform or file-manager conventions and cannot be changed. In a paired browser, combinations the browser keeps for itself, such as `Ctrl+W` and `Ctrl+Tab`, do not reach OpenTig; see [shortcuts in a browser](interface.md#shortcuts).

| Shortcut | Action |
| --- | --- |
| `Ctrl` `Ctrl` (double-tap, fixed, desktop app) | Bring OpenTig to the front from any application; turn it off in **Settings → Shortcuts** |
| `Ctrl+O` | Open a repository |
| `Ctrl+P` | Open the [command palette](#command-palette-and-repository-search) on files |
| `Ctrl+K` | Open the command palette on commands |
| `Ctrl+R` | Refresh repository state |
| `Ctrl+1` … `Ctrl+5` (fixed) | Open Changes, Files, History, GitHub, or Search. A browser tab often keeps these keys for its own tabs |
| `G`, then `C`, `F`, `H`, `P` or `S` (fixed) | Open Changes, Files, History, GitHub, or Search, in any browser; press the letter within about a second |
| `?` (fixed) | Open **Settings → Shortcuts** |
| `↑` `↓` or `J` `K` (fixed) | Move to the previous or next row of a list. With the viewer open, it follows the row, as a click would |
| `Home`, `End` (fixed) | Move to the first or last row of a list |
| `Enter` (fixed) | Open the row in the viewer and move the keyboard there |
| `←`, `→` (fixed) | Fold or unfold a folder in Files, Changes, or Search |
| `J`, `K` in the viewer (fixed) | Open the next or previous row of the list without leaving the viewer |
| `N`, `P` in the viewer (fixed) | Move to the next or previous file of a diff; in Changes, the next or previous change |
| `Esc` (fixed) | Close the viewer and return to its row; on a phone, the same as the back arrow. A file stays open |
| `Alt+←`, `Alt+→` (fixed, desktop app) | Go [back or forward](interface.md#back-and-forward) through the places you visited; the mouse's back and forward buttons do the same. In a browser, its own keys do it: `Cmd+[` and `Cmd+]` on a Mac |
| `Ctrl+B` | Collapse or expand the desktop sidebar |
| `Ctrl+S` | Save the open editable file |
| `Ctrl+W` | Close the active file tab |
| `Ctrl+Tab`, `Ctrl+Shift+Tab` | Move to the next or previous file tab |
| `Ctrl+Shift+PageUp`, `Ctrl+Shift+PageDown` | Move the active file tab left or right |
| `Enter` or `Space`, `Delete` (fixed) | Activate or close the focused file tab |
| `Ctrl+F` | Open the integrated panel with both Find and Replace fields in the open editable file |
| `Ctrl+Alt+F` (fixed) | Alternative shortcut that always opens Find and Replace, alongside the rebindable one above |
| `Ctrl+Enter` | Run the commit button while the commit message field is focused; add `Shift` to commit and push when available |
| `Ctrl+A` (fixed) | Select all visible Files entries |
| `Ctrl+C`, `Ctrl+X`, `Ctrl+V` (fixed) | Copy, cut, or paste selected Files entries |
| `Ctrl+Z`, `Ctrl+Shift+Z` | Undo or redo a supported Files operation |
| `F2` (fixed) | Rename the selected Files entry |
| `Delete` (fixed) | Delete selected Files entries |
| `Q`, then a number | Open the repository switcher, then the repository at that saved position |
| `+`, `-`, `0`, `F` (fixed) | Zoom in, zoom out, reset, or fit an image preview |
