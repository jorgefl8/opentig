# Installation and CLI

[← Documentation](README.md)

Choose where OpenTig will run. Your repositories stay on that machine, whether you use the desktop app or connect through a browser.

| | [Windows app](#windows-desktop) | [Background service](#background-services) | [Terminal](#run-the-headless-cli) |
| --- | --- | --- | --- |
| **Best when** | You work on that PC. | You also use it from your phone or another computer. | You want to try it. |
| **It stops** | When you close its window, unless you [let it stay next to the clock](#keep-it-running-in-the-background). | When you stop it. On Windows and macOS, also when you sign out. | When you close the terminal. |
| **Starts by itself** | If you turn it on in Settings. | Yes. | No. |
| **Available on** | Windows | Linux, macOS, and Windows | Linux, macOS, and Windows |

All three have the same interface, and any of them can serve a [paired browser](web-access.md) while it runs. **Settings → General → How OpenTig runs** says which one you are using and when it stops, also from a paired browser.

## First launch

The start screen is the onboarding. Choose **Open a folder**, **Clone from URL**, or **Find on this computer** (**Find on the server** in a browser) to bring in a repository.

**Draft commit messages with AI**, below them, is optional. It shows Claude Code, Codex, OpenCode, and Grok Build with what each one needs: **Use** chooses one that is ready, **Sign in** opens its [sign-in](ai-assistance.md#detection-and-models), **Install** opens its guide, and **Set up** opens its settings. When the assistant set isn't on the computer or has no session, OpenTig starts with one that is ready. The start screen leaves this out once you have repositories.

If Git is missing, OpenTig shows the install command for the detected system instead of the actions. Install it, then choose **Check again**; no restart is needed.

**The rest is asked for when you need it.** Your first commit asks for the name and email that sign it when Git has none, for all repositories or only that one, and the **GitHub** section offers **Connect GitHub** when GitHub CLI has no account. Nothing appears when both are already set up. **Settings → General → Onboarding → Show again** shows the start screen again without changing repositories or preferences.

## Requirements

- **Desktop:** Windows 10 or later, x64, and Git 2.31 or later installed on the host.
- **CLI:** Linux, macOS, or Windows, with Node.js 24 or later and Git 2.31 or later on `PATH`. Background services also use npm, included with Node.js, to download dependencies from your npm registry.
- **Build from source:** Node.js 24.15 or later and pnpm 12 or later. See [development and packaging](development.md).

Linux and macOS desktop installers are not published yet. The CLI supports background services and browser updates on all three platforms.

GitHub and AI tools are optional. Install only the integrations you want to use; [their setup is below](#optional-integrations).

## Windows desktop

1. Install Git if it is not already available on your machine.
2. Download and run the Windows x64 installer from the [latest release](https://github.com/jorgefl8/opentig/releases/latest). It installs for your Windows user only, without administrator access.
3. Open OpenTig and choose a repository on that machine.

### Windows SmartScreen warning

**The installer is currently unsigned.** Microsoft Defender SmartScreen may show **Windows protected your PC** because the download has not established sufficient reputation. Windows may also identify the publisher as unknown. A reputation warning alone does not mean malware was detected, and it is not a guarantee that the file is safe.

Download OpenTig from [opentig.com](https://opentig.com) or the [official GitHub releases](https://github.com/jorgefl8/opentig/releases). If Windows reports a specific threat, treat that separately from a reputation warning. Smart App Control or your organization's policies may block unsigned apps entirely.

See [Microsoft's explanation of SmartScreen and app reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).

### Check the installer analysis

On [opentig.com](https://opentig.com), rest the pointer on **VirusTotal** beside the Windows download version for about two seconds (or focus it with the keyboard or tap it on touch screens) to see the scan state for that exact installer. When an analysis is complete, the details show malicious and suspicious counts separately, engines that could not assess the file, the analysis date, filename, and SHA-256. **View VirusTotal report** appears only when a public report link is available.

Pending, queued, in-progress, or unavailable states are not completed results. Missing metadata or a failed release lookup shows **Scan status unavailable**, never zero detections. Reload the page to request a newer status; cached release metadata can delay updates.

Zero detections is not a guarantee of safety. VirusTotal analysis does not sign the installer or remove SmartScreen warnings. Take any reported detections into account before choosing to run a download.

### Keep it running in the background

Closing the window quits OpenTig, and browsers paired with it lose their connection. To keep it running, use **Settings → General → How OpenTig runs**:

- **Keep running when the window is closed:** OpenTig stays next to the clock. Click its icon to open the window again; right-click it to see how many browsers are connected, open Settings, or quit.
- **Open when I sign in to Windows:** it starts next to the clock, without a window. Windows also lists it under **Settings → Apps → Startup**, where you can turn it off.

Both are off at first. The first time you close the window while a paired browser is connected, OpenTig asks whether to keep running, and remembers the answer. It needs no Node.js or separate service. It stops when you sign out of Windows.

### Update the desktop app

Open **Settings → About** to check for a new stable version, see download progress, and read release notes. The update icon beside Settings, or on the welcome screen, also lets you download an update and choose **Restart and install**.

Downloading an update does not install it when you close the app normally. **Restart and install** first lets you handle edited files, then shuts down the backend and settings safely.

<details>
<summary>Automatic checks, update icons, and release notes</summary>

Installed stable Windows releases check at startup, every ten minutes, and when the window regains focus if the last attempt was at least ten minutes ago.

The update icon shows:

- A notification dot when a download is available.
- A progress ring while downloading.
- A check badge when the update is ready to install.
- A spinner while installing.
- A warning icon when a download or installation failed. Its hover card names the version and the reason; select the icon to try again.

Hover or focus the icon to see the version, status, and up to eight release-note entries, with a link to the rest on GitHub. **Settings → About** links to the release notes for both the installed stable version and any offered update. Update availability appears in the icon and Settings, without toast notifications.

An automatic check that fails, for example without a connection, shows nothing and runs again at the next interval. **Check for updates** in Settings does say why it could not finish. The cause of any failed check, download, or installation is kept in Settings → About → **Problem history**.

</details>

Desktop updates apply only to installed stable Windows releases. Dev builds, local candidates, unpacked or copied apps, and browser clients do not install them.

<details>
<summary>Updating a development build</summary>

**OpenTig Dev** shows the base package version and instructions to rebuild/restart a source checkout or replace a Dev ZIP. Browser Dev instances show server rebuild/restart instructions. See [development profiles](development.md).

</details>

### If the desktop app cannot start

The offline screen offers **Restart OpenTig** and **Open server log** when the backend cannot start.

<details>
<summary>Where to find startup diagnostics</summary>

The rotating log is at `%APPDATA%\OpenTig\logs\server.log`. It records startup stages, version, port, elapsed time, error codes, and stack traces, with credentials redacted.

</details>

## Run the headless CLI

Run these commands on the machine that holds your repositories. Keep the process running while using OpenTig in a browser.

### Try it without a global installation

To start OpenTig and open a one-time browser pairing link:

```bash
npx --yes @opentig/cli@latest
```

On a server, or when you want to open the browser yourself, use `serve`:

```bash
npx --yes @opentig/cli@latest serve
```

This prints a pairing code, one-use link, and terminal QR without opening a browser. Use the link or code to pair your browser. For another device, follow [remote access and pairing](web-access.md).

**Use `latest` for evaluation.** Replace it with an exact version for repeatable deployments. Running through `npx` or `bunx` does not install a background service or make OpenTig start automatically.

<details>
<summary>Using bunx</summary>

```bash
bunx @opentig/cli@latest serve
```

Node.js is still required: plain `bunx` installs the package and launches its Node shebang. A Bun-only runtime is not supported.

</details>

### Install the CLI globally

```bash
npm install -g @opentig/cli@latest
opentig serve
```

If npm reports `EACCES` because its global prefix (often `/usr/local` with the Node.js macOS installer) is not writable, do not use `sudo`. Install a [background service with npx](#background-services) instead, which also provides an `opentig` command, or [configure a per-user npm prefix](https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally/).

Use `opentig` or `opentig start` to open the browser automatically; `opentig serve` prints the pairing details instead. `opentig help` or `opentig --help` lists all commands, examples, pairing/tunnel instructions, fixed-port behavior, and service commands.

Add, open, and switch repositories in the web UI using paths on the server. The CLI starts one project-independent instance; it does not select repositories through command-line arguments.

### Pair another browser

With the `opentig` command from a global installation or a [background service](#the-opentig-command), request a fresh pairing link from the **same OS account** that runs OpenTig:

```bash
opentig pair
```

If the instance uses a custom home, pass that same directory. For example, on Windows:

```powershell
opentig pair --home C:\path\to\opentig-home
```

By default, OpenTig listens on `127.0.0.1:6767` (this machine only) and stores data in `~/.opentig`. An occupied port causes an error instead of selecting another port, keeping reverse-proxy configuration predictable.

OpenTig does not include Docker packaging, built-in TLS, Tailscale/SSH automation, or multi-user roles. See [remote access and pairing](web-access.md) before connecting from another device.

<details>
<summary>Change the address or data directory</summary>

| Option | Environment variable | Default |
| --- | --- | --- |
| `--host` | `OPENTIG_HOST` | `127.0.0.1` |
| `--port` | `OPENTIG_PORT` | `6767` |
| `--home` | `OPENTIG_HOME` | `~/.opentig` |
| `--no-browser` | Not applicable | Supported only by `start`, to prevent opening a browser. |
| `--no-modify-path` | Not applicable | Supported only by `service install`, to leave shell profiles unchanged. |

</details>

<details>
<summary>Stored data and process shutdown</summary>

The private home contains settings, hash-only sessions and their hashing key, a local-admin credential, credential-free runtime state, saved Web access settings, AI and problem history, cached tool checks, and rotating logs. A background service adds its staged runtimes under `service/` and the `opentig` command under `bin/`.

SIGINT or SIGTERM closes WebSockets, the HTTP listener, watchers, Git/AI child processes, settings, and logs. A second signal, or a shutdown lasting over eight seconds, forces exit.

</details>

## Background services

A background service keeps OpenTig running after you close the terminal. It does not need a global installation or administrator access. Install it with the script for your system, which first checks Node.js and Git:

- **macOS and Linux:**

  ```bash
  curl -fsSL https://opentig.com/install.sh | sh
  ```

- **Windows PowerShell** (the [desktop app](#windows-desktop) already includes a server; use this to run the server alone):

  ```powershell
  irm https://opentig.com/install.ps1 | iex
  ```

Or, on any system with Node.js, run the same installation through npx:

```bash
npx --yes @opentig/cli@latest service install
```

With a global installation, run `opentig service install` instead. Add `--host` and `--port` to choose another address, for example `--host 127.0.0.1 --port 6768`. In an interactive terminal, installation then asks **Pair a device now? [Y/n]**: press Enter, `y`, or `yes` to print a one-time pairing link, code, and QR for the new service, or answer `n` and run `opentig pair` later. Non-interactive runs, such as scripts, print the pairing details without asking.

The service uses your OS account's repository access and CLI credentials. It does not copy credentials or run as root or LocalSystem. It is independent of any repository and separate from the desktop app's server. If port `6767` is taken, for example by the desktop app, installation in a terminal offers the next free one: press Enter to use it. Without a terminal, or when you asked for a port yourself, it stops and prints the command with a free port instead. Installing again keeps the service's address unless you give another.

`service install` starts the server in the background and registers startup persistence. Do not also run `serve` for the same home: `serve` stays in its terminal and stops when that terminal closes, while the installed service continues independently.

Installation checks the effective listening address and prerequisites before staging dependencies or registering the service. It prints preparation, registration, and startup phases, and reports success only after verifying the managed server's identity. A live service can be reinstalled using its own listener. Stop an unrelated foreground process using the same home in its terminal before installing the service.

### The install scripts

Both scripts do the same two steps:

1. Check the variables described below, and that Node.js 24 or later, with npx, and Git 2.31 or later are on `PATH`. If a value is not allowed, or a program is missing or too old, the script says what it found and how to fix it, then stops with a non-zero exit code without changing anything.
2. Run `npx --yes --package=@opentig/cli@latest opentig service install`, the same installation as the npx command above. On Windows the script starts npx's own script, `npx-cli.js` from the npm beside `npx.cmd` or `node.exe`, with `node.exe`, so no value passes through `cmd.exe`. It prints the same phases, adds the `opentig` command, and offers to pair a device.

They do not install Node.js or Git, use `sudo` or ask for administrator rights, or download anything other than the npm package. Everything else, including the shell profile or user `Path` change, is what `service install` itself does.

**Read a script before running it.** Open [install.sh](https://opentig.com/install.sh) or [install.ps1](https://opentig.com/install.ps1) in a browser, or print it with `curl -fsSL https://opentig.com/install.sh` or `irm https://opentig.com/install.ps1`. Everything that runs in each one sits inside a single pair of braces, which the shell cannot run before it has read the closing brace on the last line, so a download cut short at any point runs nothing. The PowerShell script never calls `exit` and leaves the session's variables and preferences as they were.

When `curl ... | sh` pipes the script into the shell, the pairing question reads your terminal directly. Without a terminal, for example in automation, nothing waits for input and the pairing details are printed instead.

Any value other than those below is refused before anything runs.

| Environment variable | Effect |
| --- | --- |
| `OPENTIG_VERSION` | CLI version such as `1.0.0`, or a tag such as `latest`. Default: `latest`. |
| `OPENTIG_PACKAGE` | What to install instead of `@opentig/cli@` followed by `OPENTIG_VERSION`: `@opentig/cli`, optionally followed by `@` and a version or tag, or the path of an existing `.tgz` file. A relative path such as `dist/opentig-cli-1.0.0.tgz` gets `./` (`.\` on Windows) in front, because npm reads `dist/opentig-cli-1.0.0.tgz` as a GitHub repository. |
| `OPENTIG_HOST`, `OPENTIG_PORT`, `OPENTIG_HOME` | Read by the CLI itself, as in [the address and data directory options](#pair-another-browser). |
| `NO_COLOR` | Turns off colored output. |

For example, to pin a version on macOS or Linux:

```bash
curl -fsSL https://opentig.com/install.sh | OPENTIG_VERSION=1.0.0 sh
```

In PowerShell, set `$env:OPENTIG_VERSION = '1.0.0'` before running the script. `install.sh` also passes options after `sh -s --` to `service install`, for example `curl -fsSL https://opentig.com/install.sh | sh -s -- --port 6768 --no-modify-path`.

On Linux, `service install` enables lingering through your login session. In a container or CI job without one, it stops with **Lingering is required**, even when an administrator has already enabled lingering; run `serve` there instead.

Uninstall a service installed by a script the same way as any other: `opentig service uninstall`.

### The `opentig` command

`service install` also creates an `opentig` command in `<home>/bin` (by default `~/.opentig/bin`) and adds that directory to your `PATH`, without administrator access. Open a new terminal to use it. The command always runs the service's current version, including after browser updates, and defaults to that service's home.

- **macOS and Linux:** the directory is added to the profile of the shell in `$SHELL`: `~/.zshrc` (or `$ZDOTDIR/.zshrc`) for zsh, `~/.bash_profile` on macOS or `~/.bashrc` on Linux for bash, and `~/.config/fish/conf.d/opentig.fish` (under `$XDG_CONFIG_HOME` if set) for fish. The change is a marked block updated in place on reinstall; symlinked dotfiles stay links. For other shells, installation prints the line to add yourself.
- **Windows:** `opentig.cmd` works from PowerShell and Command Prompt. The directory is appended to your user `Path` in the registry, preserving existing entries such as `%USERPROFILE%\...`. Terminals that were already open, including those inside an editor such as VS Code, keep their old `Path` until restarted.

If the directory is already on `PATH`, nothing else is changed. With `--no-modify-path`, installation leaves `PATH` unchanged and tells you what to add yourself. `service uninstall` removes the command and only the `PATH` entries that point to that home.

Commands printed by an `npx` run use the same pinned `npx -y @opentig/cli@<version>` form, so they work before the `opentig` command is available.

### When the service runs

| Platform | Starts and stops | Requirements |
| --- | --- | --- |
| Linux | Starts at boot and survives logout through a systemd user service with lingering. | If enabling lingering is denied, ask an administrator to run `sudo loginctl enable-linger <your-user>`, then retry installation as your normal user. |
| macOS | Starts at login and stops at logout. | Installation needs an active GUI login session. No administrator access or Apple signing is needed for the Node.js CLI. |
| Windows | Starts at login and stops at logout. | Requires Windows PowerShell and Task Scheduler access. Runs as the current user without a stored password or elevated privileges; organization policies may restrict registration. |

**After a crash, the service starts again by itself:** within seconds on Linux and macOS, and within about a minute on Windows. The same applies when it couldn't start, for example because another application had its port. A service you stop or uninstall stays stopped.

**Keep the host awake.** Sleep suspends access. Closing the terminal does not stop the service, but logging out on macOS or Windows does. Locking the screen is not a logout.

On macOS, Node may need privacy permission to access protected folders. Check **Login Items** if the background agent is disabled.

<details>
<summary>Service registration and runtime files</summary>

- Linux uses a systemd user service.
- macOS registers `~/Library/LaunchAgents/com.opentig.cli.plist`.
- Windows registers the Task Scheduler task `OpenTig CLI <user SID>`.

Installation stages the exact CLI/client version under the selected OpenTig home and uses that private home as the stable service working directory. Paths containing spaces, quotes, or percent signs are supported.

OpenTig does not install system-wide LaunchDaemons or Windows services that run before login. The startup behavior is the one described in the table above.

</details>

### Manage the service

| Command | What it does |
| --- | --- |
| `opentig service status` | Shows whether it runs, its version and address, since when, and its last error. |
| `opentig service stop` | Stops it. It stays stopped, also after restarting the computer, until you start it. |
| `opentig service start` | Starts it again. |
| `opentig service restart` | Restarts it. |
| `opentig service logs` | Prints the last 50 lines of its log. Choose how many with `--lines 200`; keep printing new ones with `--follow`. |
| `opentig update` | [Updates it](#updates-for-background-services) to the latest release. |
| `opentig doctor` | [Checks what OpenTig needs](#check-what-is-wrong) and how to fix what is missing. |
| `opentig service uninstall` | Removes it. |

Only one CLI service is registered per OS user. If you installed it with a custom `--home`, use that same home for all of these commands. Commands using a different home refuse to replace or remove the service.

Uninstalling the service preserves settings and paired browsers. Installation and updates are serialized so they cannot run concurrently.

### Change access or repair missing tools

The listener uses loopback unless `--host` or saved **Settings → Web access** configuration selects another address. Paired browsers can change the listener, port, and browser access; see [access configuration and recovery](web-access.md#configure-access-from-a-browser).

Reinstall the service from your terminal with `opentig service install` if:

- You move Git or an integration CLI. Installation captures the terminal's `PATH` so tools such as Git, Codex, Claude Code, and OpenCode remain discoverable. Browser updates preserve the running service's effective `PATH`, including systemd overrides.
- Your Node version manager removes the Node executable used at installation. The service and the `opentig` command capture its absolute path; the command reports a missing Node executable and how to reinstall.

## Check what is wrong

Run `opentig doctor` when something doesn't work. It looks at Node.js, Git, the port, the service, GitHub, AI assistants, and updates, and gives the command that fixes each problem. It changes nothing itself.

```text
✓ Node.js    24.22.1
✓ Git        2.56.1
✗ Port       6767 is in use by another application
             Fix it: opentig service install --port 6768
✗ Service    stopped
             Fix it: opentig service start
! GitHub     gh is installed, but not signed in
             Fix it: gh auth login
✓ AI         Claude Code, Codex
✓ Updates    1.2.0 is the latest version

2 problems and 1 warning. Run it again after fixing them.
```

`✗` is something that keeps OpenTig from working, `!` something to look at, and `–` something optional that isn't there: GitHub and AI assistants never count as problems. It works without a service too. It asks GitHub and npm for the latest version, and looks for programs in the terminal you run it from; the service uses the `PATH` it was installed with.

Consoles that cannot show these marks get `OK`, `X`, `!`, and `-`. Set `NO_COLOR` to turn colors off; output that isn't going to a terminal never has them.

## Command errors and recovery

The desktop and CLI run separate servers and use separate data directories by default. Installing the CLI does not migrate desktop settings or pairing. To use both on the same computer, give the CLI a port of its own; `service install` offers one when the desktop has the default. You can also choose it:

```powershell
opentig service install --host 127.0.0.1 --port 6768
opentig pair
```

For temporary foreground use, select it with `opentig serve --port 6768` instead. OpenTig never stops the application occupying a port or silently selects another port.

Saved **Settings → Web access** configuration overrides startup address and port options, even when the saved values equal the defaults. A conflict message identifies this case: changing `--port` alone cannot override that saved listener. Change it in the existing instance, or follow [local access recovery](web-access.md#recover-access-locally) with an understanding that resetting access also removes its saved switches.

Errors explain the problem and provide the relevant next step. Keep the same `--home` on every command when using a custom home; recommendations include it whenever it isn't the default one. Service operations run as your normal OS account, without a stored Windows password or general administrator requirement.

| Situation | What to do |
| --- | --- |
| Port already occupied | Accept the free port that `service install` offers in a terminal, close the application using the address, or select another port. A new service is not registered when the conflict is detected during preflight. |
| Same home already running in a terminal | Use `opentig pair` to access that instance. To replace it with a service, stop the foreground process first. |
| Git or npm unavailable | Install the required tool or correct the terminal's `PATH`. Reinstall the service from that terminal after changing tool locations. |
| Service manager or permissions unavailable | Check the user supervisor and the specific OS instructions above. Windows policies can restrict Task Scheduler; macOS requires an active GUI session. |
| Dependencies could not be prepared | Check the npm registry connection, proxy configuration, permissions, disk space, and the server log. The existing service has not yet been replaced. |
| Service failed during startup | Read the reported startup cause and final recovery state. A failed first installation attempts to remove its task; a failed replacement attempts to restore and verify its previous service. If recovery also fails, both failures are reported. |
| Service not installed or stopped | Use `service status` to inspect the selected home, then install or restart as appropriate. A running supervisor process with an unverified backend is reported separately. |
| Pairing cannot reach the server | Check its service status, selected home and server log. Invalid runtime state or an identity mismatch is not a reason to delete settings or credentials. |
| Browser access paused | Re-enable it from an authorized desktop session or use local access recovery, then restart the CLI instance. Paired browsers remain saved. |
| Installation or update already active | Wait for it to finish and check service status. Do not delete a lock without verifying that no operation is active. |

Startup failures, including those before normal server initialization, are recorded in the selected home's rotating `logs/server.log`. A private `service/startup.json` record tracks the current managed startup attempt without credentials; older records are not treated as the current result. On Windows, hidden task stderr is retained in `logs/service-stderr.log`, with one previous-start backup, rather than discarded. On Linux/macOS also inspect the user supervisor's logs. If startup times out without a known cause, the command reports that uncertainty rather than attributing it to a port or missing Git.

Successful commands return `0`, invalid command usage returns `2`, and operational failures return `1`. A foreground server returns `130` after SIGINT and `143` after SIGTERM. `update` returns `0` when there is nothing newer. `doctor` returns `1` when it finds a problem, and `0` with only warnings. `service status` returns `1` for an absent, stopped, disabled, starting, or unverified service. `service uninstall` succeeds when the service is already absent and preserves settings and paired browsers. `reset-access` also succeeds when there is no saved access configuration; it takes effect at the next restart.

Errors from `npm install -g` happen before OpenTig runs and are reported by npm. Check Node.js/npm installation, registry connectivity and npm's configured global installation permissions if that step fails.

## Updates for background services

Managed CLI services on Linux, macOS, and Windows can be updated from the terminal or from a paired browser.

**From the terminal**, run `opentig update`. It shows the new version and asks before downloading it and restarting the service; `--yes` skips the question, and so does running it without a terminal. Restarting interrupts operations in progress. If the new version doesn't start, the previous one comes back.

If your service's version has no `update` command, run `npx --yes @opentig/cli@latest update` instead.

**From a paired browser:**

1. Use the update icon or open **Settings → About**.
2. Download the offered update. The current server keeps running during preparation.
3. Choose **Restart and install** when ready.

**Restart and install** is refused while commands are running; retry when they finish. Browsers with unsaved edits or active operations do not reload automatically; other connected browsers reconnect and load the matching interface. See [connection behavior](web-access.md#connection-behavior) if an open browser needs to reload after an upgrade.

<details>
<summary>Update checks, verification, and recovery</summary>

The server checks every ten minutes and offers a stable GitHub release once the matching CLI version is available on npm. Checks and downloads always use the GitHub API and the public npm registry (`registry.npmjs.org`), not a custom npm registry or mirror. A failed automatic check shows nothing and runs again at the next interval; its cause is kept in Settings → About → **Problem history**.

Downloading verifies the npm package's SHA-512 integrity and prepares dependencies. **Restart and install** switches the managed runtime through a separate supervisor job, preserving the address and private home. If the new version fails its readiness check, the previous version is restored. Keep the previous runtime for recovery.

</details>

<details>
<summary>How browser updates affect the global CLI</summary>

Browser updates do not modify the global npm package. A global launcher that supports managed updates delegates commands to the newer service CLI; `opentig --version` then reports both versions. An older launcher cannot reinstall an earlier service version.

</details>

**Foreground, temporary `npx`, and Dev instances require terminal updates.** Stop the foreground process and run the desired pinned, immutable version. Use `latest` for evaluation and an exact version for repeatable deployments.

## Optional integrations

Install and authenticate each tool **on the machine running OpenTig**. You only need the integrations you intend to use: GitHub features require `gh` 2.81.0 or later; AI features require at least one supported AI CLI.

| Integration | Sign in after installing its CLI |
| --- | --- |
| GitHub | `gh auth login` |
| Codex | `codex login` |
| Claude Code | `claude auth login`. API-key and Bedrock/Vertex setups are not used for generation. |
| OpenCode 2.x | `opencode auth login` |
| Grok Build | `grok login`, or set `XAI_API_KEY` for the host process. |

For OpenCode, follow the [v2 installation instructions](https://opencode.ai/v2/docs/cli). If your compatible installation uses the `opencode2` executable, run `opencode2 auth login` instead.

For Grok, install the [official Grok Build CLI](https://docs.x.ai/build), version **1.0.46 or later in the 1.x series**, and select **Grok Build** in **Settings → AI assistance**. OpenTig discovers its built-in models and uses an isolated profile without custom CLI configuration.

Read [GitHub: pull requests, Actions, and releases](github.md) or [AI assistance](ai-assistance.md) for the available features and their settings.

## Uninstall

If you keep OpenTig's data, paired browsers can reconnect after a reinstall. To prevent that, choose **Revoke browsers** in **Settings → Web access** first.

- **Windows desktop:** uninstall OpenTig from Windows **Settings → Apps**. Settings, sessions, and logs remain in `%APPDATA%\OpenTig`; delete that folder to remove them.
- **CLI service:** run `opentig service uninstall`, with the same `--home` if you used one. It removes the service, its staged runtimes, and the `opentig` command, and keeps the home.
- **Global CLI:** run `npm uninstall -g @opentig/cli`.
- **CLI data:** after stopping every instance that uses it, delete the home (`~/.opentig` by default) to remove settings, paired sessions, credentials, history, and logs.

## Local tarball evaluation

<details>
<summary>Test a local CLI package on Windows</summary>

Use the tarball's absolute path:

```powershell
npx --yes --package C:\absolute\path\opentig-cli-<version>.tgz opentig --help
bunx --package C:\absolute\path\opentig-cli-<version>.tgz opentig --help
```

For building packages from source, see [development and packaging](development.md).

</details>
