<h3 align="center">Self-hosted rooms where Claude Code, Codex, OpenCode and Gemini CLI keep working after you close the laptop.</h3>

<p align="center">
  <img src="docs/images/nous-orchestration-hero.gif" alt="Nous takes a goal, a Claude Code pane adds GET /health with a test, and Nous asks before the push to origin" width="760" />
</p>

```bash
npx --yes run-spaceapp@latest install
```

<p align="center"><a href="https://spaceapp.dev/spaceappmock/?utm_source=github&utm_medium=readme"><b>Try the live demo</b></a> in your browser, no sign-up · <a href="https://spaceapp.dev/?utm_source=github&utm_medium=readme">spaceapp.dev</a></p>

---

## 🌟 What is SpaceApp?

SpaceApp is a web app you run on your own machine with Docker. It replaces a wall of terminal windows with **rooms**: each room holds **panes**, and each pane is an AI coding CLI, a copilot, a browser or a tool.

<p align="center">
  Run <b>OpenCode</b>, <b>OpenAI Codex</b>, <b>Claude Code</b>, <b>Google Gemini</b>, <b>Qwen</b>, <b>Kimi</b>, <b>Grok</b>, and <b>DeepSeek</b> concurrently in persistent rooms on your own machine. Rooms organize sessions; they are not a security boundary between mutually untrusted users.
</p>

<table>
  <tr>
    <td align="center" width="24%">🧑‍💻<br><b>You</b><br><sub>browser · phone · Telegram</sub></td>
    <td align="center" width="4%">➜</td>
    <td align="center" width="28%">🧠<br><b>Nous, one mind</b><br><sub>does the routine work, asks you only what needs you</sub></td>
    <td align="center" width="4%">➜</td>
    <td align="center" width="40%">🗂️<br><b>Rooms of panes</b><br><sub>AI coding CLIs · copilots · studios · browsers · files</sub></td>
  </tr>
  <tr>
    <td colspan="5" align="center">Your panes share 💾 <b>Space Memory</b> · 🧩 <b>skills</b></td>
  </tr>
</table>

Work in any pane yourself, or give Nous a goal and let it run the panes. Every CLI runs on **your own account**.

<p align="center">
  <img src="https://spaceapp.dev/product/canonical-scale-devices-v2.gif" alt="SpaceApp rooms filling with AI coding CLI panes side by side: OpenCode, Codex, Gemini, Qwen, Grok, DeepSeek, Cursor, Copilot, Hermes, Oh My Pi, Qoder, Muse and Droid" width="900" />
</p>

## ✨ What's inside

<table>
  <tr>
    <td width="33%" valign="top"><h3>🤖 15 AI coding CLIs</h3>Run up to 16 AI coding assistants, terminals and tools per room. Rooms stay warm, so their sessions keep running when you switch.</td>
    <td width="33%" valign="top"><h3>🧠 Nous</h3>Reads every pane's progress, sends the next steps, works on your <code>/goal</code> and asks you only about releases, deletes, third parties and direction. Off until you turn on <b>Work on my behalf</b>.</td>
    <td width="33%" valign="top"><h3>🧭 6 copilots</h3>Mail, Job, Marketing, Freelance, Security and Monitoring: the work around the code, with as much autonomy as you choose.</td>
  </tr>
  <tr>
    <td width="33%" valign="top"><h3>🎨 3 studios</h3>Design, Video and App Studio make graphics, videos and mobile apps for any agent that asks.</td>
    <td width="33%" valign="top"><h3>🔑 Your own logins</h3>Each CLI signs in with your account or API key. The sign-ins stay in the CLI container's own volume, which the app's core does not mount.</td>
    <td width="33%" valign="top"><h3>💾 Shared memory</h3>Decisions and project knowledge that every agent session reads and writes, shown as a 3D graph.</td>
  </tr>
</table>

<p align="center">
  <img src="https://spaceapp.dev/product/v2/demo-copilots.webp" alt="The Copilots room in the interactive demo: Mail Copilot with a reply waiting for review, Job Copilot with its queue and Marketing Copilot with a LinkedIn post in review" width="900" />
  <br><sub>The Copilots room in the <a href="https://spaceapp.dev/spaceappmock/?utm_source=github&utm_medium=readme">interactive demo</a>, with invented data. Every tool is described in the <a href="https://spaceapp.dev/docs/tools/?utm_source=github&utm_medium=readme">tools guide</a>.</sub>
</p>

---

## ⚡ Quick start

One command on Linux, macOS or Windows 11. Docker is installed automatically if it is missing:

```bash
npx --yes run-spaceapp@latest install
```

1. The launcher checks CPU, RAM and disk, and installs or starts Docker.
2. It checks the SBOM and provenance attestations of SpaceApp's images, pulls them by the digest the npm package pins and starts the stack.
3. It prints a 15-minute setup token and opens `http://127.0.0.1:4911`.
4. You paste the token and create your owner account.
5. The Getting Started room opens with **OpenCode**: check its model, sign in if it asks, and give it a small task.

> **Windows:** use Command Prompt (`cmd.exe`). If PowerShell blocks scripts, run `npx.cmd --yes run-spaceapp@latest install`.

> **Hardware & VPS:** the `small` profile needs 4 CPUs, 7 GiB RAM and 6.5 GiB disk (browser panes need `large`: 8 CPUs, 15 GiB RAM).
> For agents that keep working after you close the laptop, install on an always-on Linux server or VPS of that size.
> SpaceApp listens on `127.0.0.1:4911` only; from your laptop run `ssh -N -L 4911:127.0.0.1:4911 you@your-server` and open `http://127.0.0.1:4911` ([other ways in](https://github.com/oll4com/spaceapp/blob/main/docs/operations.md#exposure-and-reverse-proxies)).

### Data on a second disk (Linux)

SpaceApp keeps its settings and secrets in `SPACEAPP_HOME` and everything else in Docker. To put both on a second disk, here mounted at `/mnt/data`, set this up **before** the first install, with Docker installed and stopped (`sudo systemctl stop docker docker.socket containerd`):

1. Mount the disk through `/etc/fstab` without `nofail`, so Docker never starts on an empty folder when the disk is missing.
2. Add `"data-root": "/mnt/data/docker"` to `/etc/docker/daemon.json` (a new file is `{ "data-root": "/mnt/data/docker" }`).
3. Docker 29 and later keeps images outside `data-root` on a fresh install: also set `root = "/mnt/data/containerd"` in `/etc/containerd/config.toml`, above any `[section]`.
4. Start Docker and install. Keep the `export` line in your shell profile, because every later command needs it:
   ```bash
   sudo systemctl start containerd docker
   sudo install -d -o "$USER" -m 700 /mnt/data/spaceapp
   export SPACEAPP_HOME=/mnt/data/spaceapp
   npx --yes run-spaceapp@latest install
   ```

> **This moves all Docker data on the machine, not only SpaceApp's:** the images, containers and volumes of every other project use the new location too. Docker does not copy what it already holds, so existing containers and volumes seem to be gone until you copy the old folders over. See [Docker's data directory guide](https://docs.docker.com/engine/daemon/#daemon-data-directory).

Copilots and studios are optional modules: turn one on in Settings → Maintenance → Modules, or with `optionalModules` in the launcher's `config.json` and `repair`. What a self-hosted install cannot do yet is in the [Known Limitations](docs/quality/KNOWN_LIMITATIONS.md).

## 🌅 First 5 minutes → Day 2

1. **One task on the free model.** In the Getting Started room, give OpenCode a small task on its free starter model, e.g. `Explain how this project is laid out`. No paid account or API key needed.
2. **One real repository.** Register a repo you work on, then open a Claude Code, Codex or OpenCode pane on it:
   ```bash
   npx --yes run-spaceapp@latest workspace add /path/to/your/repo
   ```
3. **One reason to come back tomorrow.** Switch on **Work on my behalf** in the Nous dock and give it an overnight goal, e.g. `/goal Make the test suite of my-repo pass, then push the fix to a new branch`. Nous works on it in turns of its own and asks you before the push; in the morning the Goals tab shows what it did and what waits for you.

## 🧠 Nous

Nous is SpaceApp's own agent. It reads every pane's progress, sends the next steps and works on your goals (`/goal <what you want>` in its composer) in turns of its own until they are done. It asks you before releases, deletes, anything to third parties or money, and changes of direction; the allowances that let it do more alone are off until you turn them on.

From `run-spaceapp` 1.2.0 Nous runs on a self-hosted install too: each turn is a headless Claude Code run in `spaceapp-cli` on **your own Claude Code login** (without one, on the free OpenCode Zen model), with lean defaults. Connect Claude Code for the best results, then switch on **Work on my behalf** in the Nous dock. Goals, allowances, tools, the install path, a goal from start to finish and the limits of a self-hosted install: [Nous guide](docs/nous.md).

## 🏗️ Under the hood

A Docker Compose stack. The launcher picks the largest profile your machine fits, or you pass `--profile <name>`:

| Profile | Containers | Needs |
| :--- | :--- | :--- |
| `small` | `spaceapp-core` (web app and API) · `spaceapp-cli` (the AI CLIs) · `postgres` (data and pgvector memory) | 4 CPUs, 7 GiB RAM, 6.5 GiB disk |
| `medium` | small + `temporal` (background workflows) | 4 CPUs, 11 GiB RAM, 8 GiB disk |
| `large` | medium + `spaceapp-browser` (managed Chrome) | 8 CPUs, 15 GiB RAM, 11 GiB disk |

- **Your files:** the containers see none of your host files until you register a folder with `workspace add <path>` (`--read-only` for reference repos). Containers are not a sandbox against a hostile workload; read the [trust boundaries](docs/security-model.md).
- **The code:** a TypeScript monorepo: `apps/web` (React), `apps/api` (Fastify), `apps/worker` (Temporal) and shared `packages/` (contracts, db, runtime, gateway, run-spaceapp launcher, …). Development requires Node **>=26.13 <27**; see [Contributing](CONTRIBUTING.md).

## 💻 Everyday commands

Run `npx --yes run-spaceapp@latest <command>`, or `spaceapp <command>` after `npm install -g run-spaceapp`:

| Command | What it does |
| :--- | :--- |
| `up` · `down` · `status` · `logs` | Start, stop and check the stack |
| `update` · `rollback` | Update the images, or go back to the previous ones (database changes stay; use `restore` for those) |
| `backup` · `restore` | A checksummed archive of the database, settings and memory |
| `workspace add <path>` | Let agents work in one of your folders |
| `provider install <name>` | Add an AI coding CLI (`codex`, `claude`, `gemini`, `qwen`, …) |
| `credentials set <provider>` | Save an API key through masked input |
| `doctor --fix` | Find and repair install problems |
| `owner reset-password` · `owner rotate-setup-token` | Forgotten password, or an expired setup token |

Every command and option: [Operations guide](https://github.com/oll4com/spaceapp/blob/main/docs/operations.md).

## 🧩 Supported AI Coding Agents

| Assistant | Sign-in |
| :--- | :--- |
| **OpenCode** | The first CLI in setup; its provider catalog decides models and sign-in |
| **OpenAI Codex / Claude Code / Gemini CLI / Kimi Code / Grok Build** | Your provider account |
| **Qwen Code / DeepSeek CLI / Cursor / Copilot / Hermes / Oh My Pi / Qoder / Muse / Droid** | Provider-dependent: an account login or API credentials |

Installed versions and your credentials decide what can run; see the [compatibility evidence and limitations](docs/quality/runtime-compatibility.md) and [CLI providers](https://github.com/oll4com/spaceapp/blob/main/docs/cli-providers.md).

## 📚 Learn more

[Getting started](https://github.com/oll4com/spaceapp/blob/main/docs/getting-started.md) ·
[Nous](docs/nous.md) ·
[Architecture](docs/architecture.md) ·
[Security model](docs/security-model.md) ·
[Claims audit](docs/quality/claims-audit.md) ·
[Contributing](CONTRIBUTING.md) ·
[Support](https://github.com/oll4com/spaceapp/blob/main/SUPPORT.md) ·
[Security disclosures](https://github.com/oll4com/spaceapp/blob/main/SECURITY.md) ·
[Discord](https://discord.gg/dUszP7HpmS)

## 💛 Sponsors

SpaceApp is hosted by Open Source Europe on Open Collective. Your support pays for the server SpaceApp is built and tested on, the install test machines and the spaceapp.dev domain, and every expense is shown publicly on the collective's page.

<a href="https://opencollective.com/spaceapp"><img src="https://img.shields.io/badge/Sponsor-Open%20Collective-ffe900?style=for-the-badge&logo=opencollective&logoColor=white&labelColor=0a0e13" alt="Sponsor SpaceApp on Open Collective" height="36"></a>

## 🏅 Programs and badges

<p align="center">
  <a href="https://oll4.com/?utm_source=github&utm_medium=readme"><img src="https://img.shields.io/badge/Created%20by-oll4.com-ffe900?style=for-the-badge&labelColor=0a0e13" alt="Created by oll4.com" height="36"></a>
  <a href="https://e2b.dev/startups"><img src="https://img.shields.io/badge/SPONSORED%20BY-E2B%20FOR%20STARTUPS-ff3001?style=for-the-badge&labelColor=black" alt="SPONSORED BY E2B FOR STARTUPS" height="36"></a>
</p>

<h3 align="center">Accepted into Anthropic’s Claude for Startups and E2B for Startups programs.<br>Enrolled in the OpenAI Partner Network.</h3>

<p align="center"><a href="https://academy.claude.com/verify/3dcfad6dfe10556e39b932bfd80ee5d0"><img src="https://spaceapp.dev/brand/badges/claude-101.png" alt="Claude 101, Claude Academy course completion badge" title="Verify Claude 101" height="72" /></a> <a href="https://academy.claude.com/verify/cd40493a4588a829730980cb2a63ad48"><img src="https://spaceapp.dev/brand/badges/claude-code-in-action.png" alt="Claude Code in action, Claude Academy course completion badge" title="Verify Claude Code in action" height="72" /></a> <a href="https://academy.claude.com/verify/3aae0c5a91cd89f380de740cc09a2335"><img src="https://spaceapp.dev/brand/badges/ai-fluency-framework-foundations.png" alt="AI Fluency: Framework and foundations, Claude Academy course completion badge" title="Verify AI Fluency: Framework and foundations" height="72" /></a> <a href="https://dev.to/space_app_fc7f6872808dc84"><img src="https://spaceapp.dev/brand/badges/dev-4-week-writing-streak.png" alt="4 Week Writing Streak, DEV Community badge" title="Verify 4 Week Writing Streak" height="72" /></a><br><sub>The maker's Claude Academy course completion badges and DEV Community badge (December 2026). Select one to verify it.</sub></p>

<p align="center"><sub>Through SpaceApp's maker, oll4.com, since October 2026. Membership in a program is not an endorsement of SpaceApp by Anthropic, E2B, OpenAI or NVIDIA.<br>© 2025 NVIDIA, the NVIDIA logo, and NVIDIA Inception are trademarks and/or registered trademarks of NVIDIA Corporation in the U.S. and other countries.</sub></p>

<p align="center"><br><img src="https://raw.githubusercontent.com/oll4com/spaceapp/main/docs/images/nvidia-inception-program-badge-rgb-for-screen.svg" alt="NVIDIA Inception program member badge" width="150" /><br><br>SpaceApp is a member of NVIDIA Inception.<br><br></p>

<p align="center">
  <a href="https://github.com/oll4com/spaceapp/releases"><img src="https://img.shields.io/github/v/release/oll4com/spaceapp?color=ffe900&labelColor=0a0e13&label=release" alt="GitHub Release"></a>
  <a href="https://www.npmjs.com/package/run-spaceapp"><img src="https://img.shields.io/npm/v/run-spaceapp?color=ffe900&labelColor=0a0e13&label=npm%20run-spaceapp" alt="npm package"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-ffe900.svg?labelColor=0a0e13" alt="License"></a>
  <img src="https://img.shields.io/badge/Linux%20%7C%20macOS%20%7C%20Windows%2011-Docker-ffe900.svg?labelColor=0a0e13" alt="Linux, macOS and Windows 11 with Docker">
  <a href="https://discord.gg/dUszP7HpmS"><img src="https://img.shields.io/badge/Discord-join-ffe900.svg?logo=discord&logoColor=white&labelColor=0a0e13" alt="Discord community"></a>
  <a href="https://sentry.io/?utm_source=spaceapp&utm_medium=readme"><img src="https://img.shields.io/badge/Error%20monitoring-Sentry-ffe900.svg?logo=sentry&logoColor=white&labelColor=0a0e13" alt="Error monitoring by Sentry"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/oll4com/spaceapp"><img src="https://api.scorecard.dev/projects/github.com/oll4com/spaceapp/badge" alt="OpenSSF Scorecard"></a>
</p>

## 📄 License

SpaceApp is licensed under the [MIT License](LICENSE). The copyright holder is INTRATRADE SINGLE MEMBER P.C. (Greek: INTRATRADE ΜΟΝΟΠΡΟΣΩΠΗ Ι.Κ.Ε.), the company that develops SpaceApp. Contributions are accepted under the MIT License with a Developer Certificate of Origin 1.1 sign-off.

<sub>Every published version keeps the license it was released under: v0.1.3 to v1.0.2 under the Apache License, Version 2.0, and v1.0.31 to 1.1.6 under the Business Source License 1.1; SpaceApp and the `run-spaceapp` launcher are MIT from 1.1.7. <!-- claims:historical --> Parts taken from other projects keep their own license (`THIRD_PARTY_LICENSES`), and the integrated AI CLIs stay under their providers' terms ([Third-Party Notices](https://github.com/oll4com/spaceapp/blob/main/THIRD_PARTY_NOTICES.md)).</sub>
