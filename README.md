<p align="center">
  <img src="docs/app-icon.png" width="112" alt="HadryCode" />
</p>

<h1 align="center">HadryCode</h1>

<p align="center">
  A local-first AI agent for coding, automation, and everyday computer work.
</p>

<p align="center">
  <strong>Current release: 2.1.0</strong> · Windows 10/11 · Linux · CLI
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.ar.md">العربية</a>
</p>

---

HadryCode is a desktop app for Windows and Linux with a built-in terminal agent. It works
with the files on your computer: explain a codebase, make an edit, run tests,
inspect a failing build, or automate a repetitive task. It can read, edit, and
execute tools with your approval, and it keeps long work running when you move a
session to the background.

The app is built for people who want their own tools and models instead of a
locked cloud workspace. Projects, sessions, and settings stay on your machine.
Model requests go only to the provider you choose.

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/home.png" alt="HadryCode home screen with the unified sidebar" />
      <br />
      <sub>Home and unified sidebar</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/session-context.png" alt="Arabic session view with the redesigned context tab" />
      <br />
      <sub>Session and the redesigned context tab</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/session-details.png" alt="Session details popover and workspace menu" />
      <br />
      <sub>Session details and workspace menu</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/providers.png" alt="Provider settings with account management" />
      <br />
      <sub>Providers and account management</sub>
    </td>
  </tr>
</table>

## What's new in 2.1.0

- **Standalone CLI for Windows and Linux.** A single compiled binary that embeds
  its own runtime and needs no Node.js or Bun installed. On Linux one command
  downloads it, verifies its checksum, installs it and adds `hadrycode` to your
  `PATH`; `hadrycode serve` starts the local server and web interface on any
  machine, and `hadrycode upgrade` updates it in place.
- **Linux desktop downloads.** Windows and Linux desktop builds are published
  from the same release, alongside the CLI binaries and installer script.
### Highlights from 2.0.0

- **New branding and a cleaner shell.** A new application icon with soft rounded
  corners, a calmer dark interface, and a unified sidebar that brings projects,
  sessions, scheduled tasks, and connections together. Settings and session
  panels were restyled, and the conversations sidebar folds away while Settings
  is open.
- **Arabic-first experience.** An expanded Arabic interface with right-to-left
  layout, a first-launch language picker, localized provider settings and
  context details, and corrected RTL alignment for message metadata and menus.
- **DeepSeek Harness provider.** Sign in with a DeepSeek Harness account from the app
  and use the DeepSeek models available to your account.
- **A smarter composer.** Switch between Build, Plan, and Ask modes, pick the
  model's reasoning effort, search models, dictate messages by voice, attach
  images and videos with full previews, and check context usage while writing.
- **Redesigned context tab.** Session details, usage and token statistics, and
  raw messages now live on one frameless page in a calm neutral palette.
- **Better providers and connections.** Sign in to HadryCode Go and HadryCode
  Console, refresh model lists, browse connected and popular provider sections,
  rename or remove custom providers, switch accounts, and explore an expanded
  MCP connections catalog with entries for local tools such as Windows-MCP,
  Chrome, Blender, and Playwright.
- **Everyday improvements.** Quote selected text in a reply, pin sessions,
  create files and folders from the file explorer menu, keep reasoning collapsed
  by default, and use a cleaner details popover and settings scrollbar.

## What it does

- **Understands your project.** Search across files, follow references, read
  diffs, and work with the language servers already installed on your machine.
- **Acts, not just chats.** Edit files, run commands and tests, use git, open a
  browser, and connect to MCP servers. Risky actions ask for permission first.
- **Keeps work moving.** Move a long session to the background, or run parallel
  sessions in separate git worktrees without touching your main checkout.
- **Gives you model choice.** Connect your own keys for Anthropic, OpenAI,
  Google, OpenRouter, HadryCode, and other providers, sign in with a DeepSeek
  account, or use free models when available.
- **Extends with your workflow.** Add skills, plugins, custom commands, and MCP
  servers. The same agent can work in the desktop app or in a terminal.
- **Stays local by default.** Your project files and history live on your
  computer. Nothing is uploaded to a HadryCode account.

## Features you might miss

### Use it from another device

Run HadryCode on your PC, then open **Settings → Server → Public link** to
create a password-protected link that works from a phone, tablet, or another
computer. You can create several links, each with its own password, and they
stop working when the app closes.

For a device on your network, use **Settings → Pairing** or run `hadrycode pair`
on the host to get a pairing link or QR code. No account is required.

### Work on a remote machine

Add an SSH server from the app and run the agent on a Linux or macOS host while
you keep the desktop interface in front of you. On Windows, the same workflow
works with a WSL distribution. The remote session survives a disconnect, so you
can reconnect and continue where you left off.

### Parallel branches without stashing

Create a worktree for a session and let the agent work on a separate branch
while your main checkout stays clean. Worktrees are listed in Settings, where
you can review them and clean up disk space.

### A portable build

The portable zip runs without an installer. Extract it and start
`HadryCode.exe`; settings and sessions still live in your user profile.

## How it compares

|               | HadryCode                                            | Cursor                                | GitHub Copilot           | Claude Code                  |
| ------------- | ---------------------------------------------------- | ------------------------------------- | ------------------------ | ---------------------------- |
| Style         | Desktop app + terminal agent                         | AI code editor                        | IDE and GitHub assistant | Terminal agent               |
| Open source   | Yes, MIT                                             | No                                    | No                       | No                           |
| Model choice  | Many providers; bring your own key                   | Curated set                           | GitHub/OpenAI models     | Anthropic models             |
| Remote access | Pairing link/QR, password-protected public link, SSH | Remote development through the editor | Browser and IDE          | SSH/terminal                 |
| Project data  | Stays on your machine                                | Cloud features                        | Cloud features           | Local project, Anthropic API |

This table is a quick orientation, not a feature-by-feature benchmark.
Third-party products change often.

## Download

Every version is built automatically on GitHub and published on the
[Releases page](https://github.com/Micoer11/HadryCode/releases/latest).
Nothing needs to be compiled on your machine.

| What                          | File                                             |
| ----------------------------- | ------------------------------------------------ |
| Windows installer             | `hadrycode-desktop-windows-x64.exe`              |
| Windows portable (no install) | `hadrycode-desktop-windows-x64.zip`              |
| Linux AppImage                | `hadrycode-desktop-linux-x86_64.AppImage`        |
| Linux package (Debian/Ubuntu) | `hadrycode-desktop-linux-amd64.deb`              |
| Linux package (Fedora/RHEL)   | `hadrycode-desktop-linux-x86_64.rpm`             |
| CLI for Windows (x64)         | `hadrycode-cli-windows-x64.exe`                  |
| CLI for Linux (x64, glibc)    | `hadrycode-cli-linux-x64`                        |
| CLI for Linux (arm64, glibc)  | `hadrycode-cli-linux-arm64`                      |
| CLI for Linux (x64, musl)     | `hadrycode-cli-linux-x64-musl`                   |
| CLI for Linux (arm64, musl)   | `hadrycode-cli-linux-arm64-musl`                 |
| Linux CLI installer script    | `install-cli.sh`                                 |
| Update metadata               | `latest.yml`, `latest-linux.yml`, `version.json` |
| Checksums                     | `SHA256SUMS.txt`                                 |

These links always point at the newest release:

- Installer: `https://github.com/Micoer11/HadryCode/releases/latest/download/hadrycode-desktop-windows-x64.exe`
- Portable: `https://github.com/Micoer11/HadryCode/releases/latest/download/hadrycode-desktop-windows-x64.zip`
- Linux AppImage: `https://github.com/Micoer11/HadryCode/releases/latest/download/hadrycode-desktop-linux-x86_64.AppImage`
- Linux Debian package: `https://github.com/Micoer11/HadryCode/releases/latest/download/hadrycode-desktop-linux-amd64.deb`
- Linux RPM package: `https://github.com/Micoer11/HadryCode/releases/latest/download/hadrycode-desktop-linux-x86_64.rpm`
- Windows CLI: `https://github.com/Micoer11/HadryCode/releases/latest/download/hadrycode-cli-windows-x64.exe`
- Linux CLI installer: `https://github.com/Micoer11/HadryCode/releases/latest/download/install-cli.sh`
- Checksums: `https://github.com/Micoer11/HadryCode/releases/latest/download/SHA256SUMS.txt`

### Install the CLI on Linux from a terminal

The CLI is a standalone binary: no Node.js, npm, or Bun is required. Paste this
into a Linux terminal (x64 or arm64, glibc or musl/Alpine are detected
automatically):

```bash
curl -fsSL https://github.com/Micoer11/HadryCode/releases/latest/download/install-cli.sh | bash
```

The installer downloads the matching binary into `~/.hadrycode/bin/hadrycode`,
verifies `SHA256SUMS.txt`, makes it executable, links it into `/usr/local/bin`
or `~/.local/bin` when writable, and adds `~/.hadrycode/bin` to your `PATH` in
`~/.bashrc` and `~/.zshrc`. Open a new terminal and run:

```bash
hadrycode --version
hadrycode serve --hostname 0.0.0.0 --port 4096
```

`hadrycode serve` runs HadryCode as a local server and web interface; open the
printed address in a browser, or use it from your phone through a pairing link
or SSH. To pin a version or change the install directory:

```bash
curl -fsSL https://github.com/Micoer11/HadryCode/releases/latest/download/install-cli.sh | HADRYCODE_VERSION=2.1.0 bash
```

On Windows, download `hadrycode-cli-windows-x64.exe` from the Releases page,
place it in a folder on your `PATH` (for example `%LOCALAPPDATA%\HadryCode\bin`),
and run `hadrycode serve` from PowerShell or Windows Terminal.

### First run on Windows

The builds are not code signed yet, so Windows SmartScreen may show a warning:

1. Click **More info**.
2. Click **Run anyway**.

The portable zip only needs to be extracted and `HadryCode.exe` started.

### First run on Linux

Mark the AppImage executable and run it, or install the `.deb` or `.rpm` package
with your package manager:

```bash
chmod +x hadrycode-desktop-linux-x86_64.AppImage
./hadrycode-desktop-linux-x86_64.AppImage
```

## Updates

HadryCode checks the newest release when it starts and again every 30
minutes. When a newer version exists, it downloads the installer quietly in the
background, then shows an **Update now** button in the sidebar above Settings
once the download is ready. Press it to install and restart; your settings and
chats are kept. Every download is checked before it is installed, and a damaged
or partial file is fetched again automatically.

You can also check by hand from **Settings → Updates**, which shows the newest
published version, or download the newest installer from the
[Releases page](https://github.com/Micoer11/HadryCode/releases/latest) and
run it.

**Settings → About** shows the version you are running, so you can confirm that
an update was applied.

## Build from source

The build runs on GitHub Actions (`.github/workflows/build-release.yml`) and
publishes the result as a release. To build locally:

```bash
bun install
bun run --cwd packages/desktop dev
```

The repository contains source code only. `node_modules`, build output, and
binaries are never committed.

## License

MIT. See [LICENSE](./LICENSE).
