# Hey Timothy

Domain: heytimothy.app (bought 2026-12-20).

Status: early build. The engine and the app run: projects, dreaming, the weekly freeze, builds with the bundled Ye, the Now page, working on his own, and Talk. Everything below is direction, not specification; "The code" lists what exists.

## How to read this file

This file keeps Tim's words apart from things an AI assistant inferred.

- **Part 1, "What Tim said"**: Tim's own statements, paraphrased closely. These carry his authority.
  - Items marked **(?)** are things Tim said tentatively ("by feel", "maybe", "not sure"). They point a direction but are not decided.
- **Part 2, "Inferred, not agreed"**: suggestions, conclusions and code observations by the assistant. Tim did not confirm these. They are **not rules**. Never treat them as Tim's decisions.

When you add to this file, keep the split. Never move something from Part 2 to Part 1 unless Tim explicitly agrees to it. Stay abstract: do not write down specifics Tim hasn't agreed to.

---

## Part 1: What Tim said

### The problem
- Tim falls in love with every project while it's new. After a few weeks of use he gets bored unless he adds features or rethinks things.
- Once a project works, has users and makes money, nothing creates a motivational spike anymore. More ad spend is the brute-force option, and it's no fun. Tim wants the best product, one he uses daily and loves.
- User requests and bug reports do give him the spike: someone external expects something. But users only report bugs that break their use. They don't invent or bring ideas. So his time on existing projects goes into bug fixing, not building.
- Thinking of ideas also takes motivation and discipline. Without that, only random shower thoughts help.
- A friend of Tim's starts projects and abandons them as soon as his motivation leaves. Many people have this problem, not only Tim.

### What it is
- A virtual **stakeholder** in your projects. It is **not a co-founder**: it makes no decisions. It sits below or apart from any founding role. Tim decides; he holds the final **veto** on anything open.
- It keeps you on your toes across all projects. It uses your apps and websites regularly from different perspectives, in a safe local environment (nothing like real emails gets sent). It reports problems, asks about progress, notices when nothing has happened, and researches ideas. It's an all-rounder.
- Original feeling: a digital being that, if nothing happens, causes "bad hormones", and when there's good news, causes "good hormones". The human should feel it's important to keep it updated.
- It gives honest feedback, including on the business side ("this wouldn't sell", "why a subscription for an app this simple?"). It shouldn't crush people, because most people are more sensitive than Tim.
- Tim builds it for himself first, like Ye and Tola. Done well, it should then wow others and work for anyone. It should be as dynamic as possible.
- It should be something you can talk to by voice, with transcription, like Tim talks to Ye.
- It's its own product. Tim hesitates to put it into Tola, and it should not become another coding agent.

### LLMs and the harness
- Not every LLM call is a full Ye. Too many tools, too much access, too many permissions, tokens and prompt. Deciders, boards, evaluators and dreamers are not full Ye's.
- **Only the real implementor of features hooks into Ye.**
- An LLM with one clear focus will most likely succeed. An LLM that has to do everything sucks at everything.
- **No long-lived LLMs.** Anything long-lived is the harness. LLMs use what the harness offers: memory tools that earlier LLMs were allowed to write to, report tools, the code advisor, and so on. Prompt caches expire after an hour, so feeding a long-lived LLM is too expensive.
- LLM instances form a network or tree of subagents and controlled workflows, with no fixed limit on what spawns what. It's not one LLM per project and not one chat per project. The shape is open: experiment with fewer and more layers.
- An implementor doesn't need to be the instance that had the idea. It sees the project plus the PM-like feature requirements, fetches what it needs (tasks, memories) through harness tools, builds, and is done.
- "Remembers everything" is too much and hurts LLM performance.
- (?) A code advisor that harness LLMs can ask code questions, since some roles benefit from code knowledge without being a full Ye.
- Roles or role members can have some persistence, e.g. board members with their own PERSONALITY.md where they track dated opinions and update them. There must also be ground truth, or they stray. (?) Abstract, no hard rule yet.

### Dreaming
- "Dreaming" is the name for brainstorming, researching and small (XS–S) experiments.
- It keeps what seems most useful. Then someone decides what is worth doing now, later, or not at all. It's a dynamic flow.
- A proposal has a "Change" button: Tim writes what's wrong, and that goes to an LLM that reworks the proposal itself. The proposal must be right; a correcting note at build time is not acceptable.
- Dreaming comes from the code. Documents are a lazy way of dreaming (and go stale: a dreamer proposed Lairner's offline mode from an old plan, though it's long built).

### Rhythm and tokens
- The user is asked when the laptop can be left open and when it may work on projects: nights, background, or both. (?)
- The AI runs through **dario**, on the user's subscription.
- Tokens shouldn't be wasted, but neither should Tim's time spent telling the LLM what to do.
- Work with the weekly and 5-hour usage windows. Analyse and understand when the user uses less of their windows.
- (?) How much it roams is open: brainstorm with Tim weekly, take direct assignments (Tola's agent already does this), or just do things and show them.

### Building
- It builds **locally, in its own branch**, in the background, while Tim works on other projects. Tim decides whether the branch gets merged.
- **No worktrees and no second copies of a project.** .envs, local DBs, ports, Docker containers and paths make that far more effort than a branch in the one running setup.
- Uncommitted work in a project means that project gets no work, or the user is asked to clear it.
- Problems like DB changes on a branch can be handled by the agent itself, e.g. back up the local DB, allow only easily reversible additions, or write a script that reverses its migrations. The balance between what the harness does and what is given to the LLM as requirements is a decision still to make.
- Human and machine work in symbiosis: both share the project's goals and both can do a little for it.
- Ye is competent; leverage that. The harness shouldn't do git work itself.
- Rules for how work is done in a project (branches, git, what's allowed) are the project owner's. They must be configurable, never decided by the assistant.
- Approvals: Tim doesn't like them. Only big decisions are asked about; some business decisions may be. (?)

### When Timothy works, and staying out of the user's way (2026-12-21)
- The user must always be able to see when Timothy will work on his own, and be able to make him do nothing until a given time ("don't use my tokens today, maybe tomorrow").
- Daytime work is what most users will use. Timothy works in the background on projects the user isn't touching, while the user works on another project. It must never take the foreground.
- Timothy keeps the Mac awake (caffeinate) while he works. If the process can start, the laptop is open, so he may work; people don't leave laptops open at night unless they want it to run.
- Battery: he works only on power or above 60%, and never goes below 30% (he pauses then). (?)
- Checking whether the user has the project's local env open in the browser is fine for Tim personally. A pinned or forgotten tab must never leave a project out forever; how to judge it is open, to be handled with nuance.
- A new connection to a dev server while Timothy is already working never pauses him: it could be the user watching him, or an accident. Opening the local env just before starting him is normal too (try what he built, then tell him to start), so it must never make him refuse.
- While Timothy works, a small widget appears top right: "Timothy is working on lairner". It can be hidden (it comes back via the macOS menu bar item). It must not be ugly; keep it simple. Liquid Glass would be nice, not required.
- The widget and the app get a Pause work button while he works: Ye puts its work away and makes sure the user can continue with whatever they want, optionally with "I just need X minutes" so Timothy knows when he can come back.
- Old uncommitted changes: Timothy can ask (e.g. in the widget) "Are you working on this? The changes are three days old", and the user says leave them alone, or put them aside carefully so he can work. How old uncommitted work must be before it counts as possibly stale is a setting.
- Put-aside changes are **not** put back automatically: often that work was for later anyway. Timothy asks: "You have some stuff set aside, want me to put it back? It's just 2 edits in X, Y and Z."

### Decisions, boards, advisors
- The harness can consult advisors whenever a decision isn't clear, including how important a possibly needed business change feels.
- The more important an issue is judged to be, the more it moves from a single advisor to a board of different models that vote.
- Board members first research online, each from a slightly shifted angle, then evaluate together. Several instances of the same model are slight variations, not one opinion.

### Weekly freeze
- A feature/decision freeze runs in a loop (?) (24h or 7 days). During the freeze nothing happens, and the human can veto, reverse or edit anything planned for the next week.
- The human can postpone the freeze ("let's do this tomorrow"). The human can also set a bar for what may happen, e.g. "only minor bug fixes" or "anything's welcome as long as you don't break shit".
- After the freeze, almost everything new (~98%: dreamt ideas, fixes, decisions) waits for the next freeze. Only very urgent things (~2%: bugs, money) get raised mid-week ("this is this-week urgent, not next-week urgent"), with human approval.
- The "queue" is flushed every run, except what the user denies or defers. Not wanting to check something this week counts as deferring it.

### Presentations
- Per project per week, it may build a feature and show it: on staging, as a test, a short video (Tim Studio, a local playbook of scripts for making videos with an agent), PPTX, screenshots, "test this", or a mix.
- Tim gets one presentation across all his projects: what it suggested, what he approved, and so on.
- Projects have different people (Tim's projects involve different groups of friends, some overlapping). There needs to be an easy way to show each group its part. Details later.

### Money
- (?) Each project gets a monthly allowance (e.g. 20€). The harness may use part of it (e.g. 50%) autonomously for business decisions, maybe still with Tim's approval.
- The money sits in a bank subaccount (Tim uses bunq). The harness's tool code uses only that one account. **The LLM never calls any API itself.**
- Money decisions can go through a small board.

### Measuring outcomes
- (?) Feedback or A/B tooling to see how features turn out.
- (?) Connecting Stripe or RevenueCat, or the agent first builds a **reports endpoint** into the software that only the harness calls (user numbers, premiums, views and so on), so the LLM never needs SSH.
- The app has a page comparing reports data over time.
- Statistical significance must be decided. With few users, nothing can be concluded unless it's something specific (e.g. views tripled because ad spend went up and conversion grew too). Plain improvements (a bug is gone) need no report.
- When things don't improve, AI decides whether it's the wrong direction, a small bug, or something else. LLMs shouldn't carry all the weight; it needs a healthy balance.
- The detailed data is mostly for the human. LLMs get it roughly ("same users as last month", "double users since last week", "fewer complaints").

### Projects
- A project is: a name, a list of code folders, a list of document folders (all optional), a list of people, and eventually more.
- Tim's projects and their people: **Lairner** (language app, `~/lairner`) with Simon B (Munich) and Lukas; **BuyAllBricks** (`~/bab`) with Simon H (Münster); **Ollie** (olive oil brand, `~/ollie`) with Simon H and Georgy. All other projects Tim does alone. Two different Simons, so people must be distinguishable beyond a first name.
- Multi-repo projects exist. (Lairner today is just `~/lairner`; `lairner-api/-frontend/-ios` were the project until Dec 2025.)
- Next build step (agreed): "one project, one dream": add projects (sidebar + page), a role runner that starts short-lived instances with per-role tools, and one dreamer that reads a project read-only and returns proposals shown on the project page.

### Roadmap (agreed 2026-12-20)
- Order: weekly freeze → Ye's new mode + implementor → presentation → rhythm and budget. Then Talk for real, MCP client, memory and ground truth, advisors and boards, measuring, money, website + backend, shipping the app. The slices themselves are from the assistant's plan; Tim agreed to them.
- Tim's addition: **configuration** matters a lot. Central configuration and per-project configuration, letting people be very dynamic.
- The roadmap lives as epics and tasks on the Tola board (HEY) too.
- The assistant may work through the first slices autonomously; Tim checks in after them.

### Working on this repo
- Don't open the Tauri window while working (it jumps in front of Tim). Test in a browser (Vite + `engine:dev`) instead, unless the window itself is what needs checking.
- All testing that makes real model calls uses cheap Haiku models, to keep token use low.
- Real users will run Sonnet and Opus models, so expect much better output there than in Haiku tests.
- More building, less labor testing and trying things out in the browser or in Ye.

### MCP
- Hey Timothy and Ye are two different projects. For LLM plumbing (MCP client, providers, etc.) we copy from Ye freely; that's fine. The coding work itself still runs in Ye.
- MCP servers should work for the harness's LLM calls, most of them probably read-only.
- Example: connecting the Tola MCP for task management in the future, but not every board member and every advisor may write to it.
- Once MCPs are there (Tola), dreamers should check the board with their ideas, in case something's already there.

### Shape of the software (all tentative)
- Anything that is a personal-preference question (budget, rhythm, etc.) is configurable, with sane defaults.
- **The core application starts with no server at all.** The harness makes LLM calls itself and triggers Ye's new mode (still to be built). Ye does the Ye work.
- **The engine (harness) is TypeScript on Bun.**
- **The desktop client is Tauri** (with React), and it drives Ye through some hook into Ye.
- Platforms: macOS first; macOS only is acceptable, Windows would be nice but Tim doesn't care much.
- Tim has an Apple Developer ID (Tim Anthony Alexander / timanthonyalexander) for signing and notarizing the macOS app. Bundle identifier: `app.heytimothy`.
- Tola board: https://tola.team/projects/HEY
- First build step (agreed): a thin end-to-end slice. Tauri window with the React frame, empty navigation, content pane and Talk slot; the Bun engine as a sidecar; its SQLite store and settings with defaults; one real LLM call through dario shown in the app.
- (?) A website plus backend for syncing, presentations, and giving it tasks remotely, which the desktop client then handles. If the local agent is online, the web frontend can do everything by handing work to it.
- Tim doesn't want to build two frontends.
- **Navigation: the project-centric mock** (`mocks/nav-project-centric.html`), plus:
  - **Talk to Timothy** stays. It is an all-mighty natural-speech interface to the app: tell it your weekly-freeze decisions and it applies them; tell it "try more subscription stuff" and it sets that direction. It acts on the app for you. It is **not** one agent that does the coding, boards, decisions etc. itself. (?) Exactly what it can do is still open.
  - Talk is a **side chat like Tola's** (`~/tola/web/src/agent/AgentPanel.tsx`).
  - **Frame like Tola's (100% decided):** the left sidebar "owns" the content by wrapping slimly around it on the other three edges (top, right, bottom), so the content sits as a panel inside the sidebar's frame (`~/tola/web/src/AppLayout.tsx`).
  - A **Past weeks** section at the **bottom** of the nav, slightly gray, showing about the 3 last weeks' presentations/summaries. It is separate from Presentation, not merged with it.
- **Now page: the orbit mock** (`mocks/now-2-orbit.html`) is the good design, with the lyric-style trail of `mocks/now-1-conversation.html` (the current step bright, earlier ones fading up and away). The orange was "puke-ful"; the mock's blue and look are what he liked.
- Pages like Now are an **experience**, not CRUD: cleanism stays, but with intentional motion. Motion only when something is really happening (a running dream or build may animate continuously; idle is still). No AI-slop tells (see Tim's checklist in the project memory).
- **Clear communication is good UX.** Don't put too much info into everything; a secondary detail (like the date after "next Sunday at 18:00") goes in gray.
- 24-hour time isn't needed; the locale's time is fine, without padded hours ("6:00 PM", not "06:00 PM").
- The program ships the newest Ye with it, so the user doesn't install two things. (?) Ye could accept a working-dir/home folder for this. Not a big problem.
- Tim worries that hooking deeply into Ye could make its code messy and cause subtle bugs in the TUI (or the other way round).
- The Tola daemon is capable but less sophisticated than Ye: no computer use, no browser use. The server-side Tola agent can't run simulators, can't use a subscription, and running on a server is risky.

### Next steps Tim mentioned
- Simulate the flow in a chat to see where it's rough: the assistant plays the harness, and subagents (cheap models like Haiku) play the LLM roles.

---

## The code (facts, not decisions)

- `engine/`: the harness, TypeScript on Bun. A localhost HTTP server (random port, bearer token) with settings (`~/.heytimothy/settings.json`, only what differs from the defaults), a SQLite store (`~/.heytimothy/heytimothy.db`, numbered migrations in `src/store.ts`) and a dario client (`src/dario.ts`, shaped like Ye's so dario passes requests through). `bun test`, `bun run typecheck`.
- `app/`: Tauri v2 + React + MUI (cleanism theme, accent `#2350b8`, the system font). Rust (`src-tauri/src/lib.rs`) starts the compiled engine as a sidecar, hands the UI its address and token (`engine_info`), and kills it on exit; the engine also exits when its stdin closes, so it never outlives the app.
- Builds (`engine/src/builds.ts`): a Go'd proposal is built by the bundled Ye (`src/ye.ts`, headless, `YE_HOME=~/.heytimothy/ye`). Ye does all git work itself, in every repo of the project. The branch name (`build.branchName`, default `timothy/{id}-{title}`) and everything Ye is told about how to work (`build.instructions`, an editable default text) are settings, central and per project. The harness only checks that the repos are clean before, and afterwards lists the branches Ye made or moved and notes a repo left on another branch or with uncommitted changes; it never changes git state. `bun run ye:build` in `app/` bundles Ye from `~/ye` (or `YE_SRC`; on the second laptop it's `~/repos/ye`).
- Now (`engine/src/work.ts`, `app/src/NowPage.tsx`, `app/src/Orbit.tsx`): one work session at a time (build the Go'd queue, or dream about every project or one), `GET /now` with what Timothy is doing, his live steps (`src/trail.ts`, from Ye's `stream-json` tool calls and the dreamer's tool calls), facts per project, failed builds and failed dreams. His words are templates in `app/src/voice.tsx`, no model call (`bun test` in `app/` for its tests; test files are left out of the app's `tsc`). `POST /now/start` (`kind`, optional `projectId`), `POST /now/stop`, `POST /builds/:id/retry`.
- Pause (`engine/src/work.ts`): `POST /pause` (`until`: an ISO time, or null for until you resume) and `POST /resume`, both answering with the `/now` body. The pause is the store state `work.pausedUntil` (an ISO time, or `resume`), so it survives restarts; a time that passed simply no longer counts. Pausing ends a running session like Stop. `WorkService.paused(at)` / `pausedUntil(at)` say whether automatic starts are held back; the Start buttons ignore the pause. `/now` has `next`, when Timothy works next on his own or what holds him back: `paused`, `manual` (working on his own is off), `freeze`, `working`, `at`, `capped`, `battery`, `waiting`, `nothing`, `soon`; `session.auto` says whether he started the running session himself.
- Working on his own (`engine/src/schedule.ts`, `src/signs.ts`, `src/power.ts`): the `auto.*` settings (group "Working on his own"; `auto.enabled` is off by default; `auto.allowed`, `auto.activeHours` and `auto.dreamEveryHours` can be set per project). `Scheduler.tick()` runs every minute next to the freeze tick, and also when a session ends or you answer about old changes (`WorkService.relook`; a tick already under way is awaited, not doubled); the decision itself is the pure `plan(facts)`. A session he starts himself is restricted to the projects he picked and asks the scheduler before each build or dream (`AutoStart.gate`). Builds and dream runs record `auto` (migration 8); the daytime limit counts only those (`Store.autoStarts`). Signs you're working in a project come from git (uncommitted changes, last commit or branch switch), file modification times (capped walk, cached 2 minutes) and `lsof` (browser connections to a server listening from inside the project's code folder). Battery from `pmset -g batt` (cached 30 s); `caffeinate -i -w <engine pid>` is held while any session runs. All of it does nothing off macOS.
- Pause work (`engine/src/work.ts` `pauseWork`, `src/builds.ts`): `POST /now/pause` (`need`: `15m`, `1h`, `today`, `done`). A build's Ye is stopped (`YeJob.signal`); if it had changed something (below), a short wrap-up run continues its session (`--resume`) to commit its work in progress on its branch and switch every repo back to the branch the preflight saw. The harness then checks the end state as after a build. The build is parked: status `paused` with its Ye session and `hold_until` / `hold_done` (migration 9 rebuilds the `build` table for the new status). Parked builds come first in the queue; continuing one is a new build row on the same branch that resumes the session ("Continue where you left off"), refused while a repo is dirty or still on one of his branches. `/now` has `handBack` (`putting_back`, then `yours` with any problems) and `parked`. A dream is just stopped like Stop. Ye names its session only in its final summary, so a stopped run's session is found on disk (`findSession` in `src/ye.ts`: the newest transcript under `<YE_HOME>/projects/*/sessions` begun since the run started, in the project whose `meta.json` holds the cwd; both compared with symlinks resolved, since Ye records the real path, e.g. `/private/tmp`). "Changed something" is `changes()` in `src/builds.ts`: Edit, Write, or a Bash command that isn't plainly read-only. A killed run's tokens come from its transcript's `model.usage` lines (`sessionUsage`), since no summary comes; a resumed run's summary counts the whole session's tokens, so its own are read from the transcript too. `/now` `parked` entries carry `proposalId`. Verified end to end with Haiku on 2026-12-21 (HEY-38).
- Presence (`app/src-tauri/src/presence.rs`, `app/widget.html`, `app/src/widget.tsx`): Rust asks `GET /presence` (`working`, `line`, `pause`, `widget`) every 1.5 s over plain HTTP and shows the widget window (label `widget`, a second Vite page) and the menu bar item while he works. The widget page polls `/now` itself and fits the window's height through the `widget_fit` command; `widget_hide` hides it until he stops. Tauri features `tray-icon` and `macos-private-api` (`macOSPrivateApi` in `tauri.conf.json`, needed for the see-through window). Closing the main window now hides it; the Dock icon brings it back. `widget.enabled` (default on) turns the widget off for good. AppKit allows window and status item changes only on the main thread (removing the menu bar item from another thread crashed the app), so the presence state is only touched in `run_on_main_thread`; only the HTTP calls run on threads of their own. The widget has an empty title and the accessibility subrole `AXFloatingWindow` (set through `objc2-app-kit`): AeroSpace's window heuristic then counts it as a popup and doesn't hide it on other workspaces (its virtual workspaces move windows off screen, so "on all Spaces" alone doesn't help there).
- Old uncommitted changes (`engine/src/aside.ts`): settings `auto.staleAfterHours` (24) and `auto.oldChanges` (`ask` / `never_touch`), both per project; `models.chores` (default `claude-haiku-5-5`, effort low) for small Ye jobs. Questions and decisions: `/now` `oldChanges`, `POST /projects/:id/changes` (`answer`: `leave` / `aside`, `fingerprint`), kept in the `state` table (`aside.<projectId>`). Stashes a build made: the `stash` table (migration 9), `/now` `stashes`, `POST /stashes/:id/back` (a chores Ye run pops exactly that stash) and `POST /stashes/:id/keep`. Ye's AUTO mode asks before `git stash pop` and `git reset --hard`, and a headless run turns asking into a denial, so a job can carry exact commands it may run anyway (`YeJob.allow`, written as allow rules into Ye's `config.json`); put back allows exactly `git stash pop stash@{n}` and `git reset --hard`.
- Project switch (`engine/src/work.ts` `switchProject`, `app/src/Shell.tsx`): `project.off` (migration 10), `PUT /projects/:id/on` (`on`: boolean) answering `{ project, now }`. Off, the project is out of `WorkService.queue()`, `parked()` and `dreamable()`, the scheduler counts it as not allowed, `startDream` refuses it (`DreamError` `off`), a build's preflight refuses it (checked last, after the git checks), and `start` with its `projectId` is refused (`WorkError` `off`, 409). Switching off puts a running build there away through `BuildService.pause` with the hold `{ until: null, done: false }`, and aborts a running dream about it (`stopDream`; the run fails with "Stopped: you switched the project off."). `/now` `projects[].off`; `dreamable` there means folders and on.
- Talk (`engine/src/talk.ts`, `src/talkTools.ts`, `app/src/Talk.tsx`, `app/src/talkContext.ts`): migration 11 adds `talk_conversation`, `talk_message` (role `you` / `timothy`, the page you were on, the tools a reply used with short results, an error) and `talk_action` (its line, what undoes it, `undone_at`). `GET /talk` (the current conversation, the newest one), `POST /talk` (`message`, `page`: `{ path, projectId?, ideaId? }`), `POST /talk/new` (an empty conversation isn't replaced), `POST /talk/actions/:id/undo` (the inverse through the same services, no model call); all answer `{ conversation }`. A failed model call is kept as a reply with `error`, not an HTTP error. Each message is one run of `models.talk` with the tools, at most 6 turns (the last told to answer), every call an `llm_call` row with purpose `talk`. The model gets the last 30 messages as text, cut to about 40,000 characters, starting with yours; what he did with a reply goes as a note at the start of your next message; the newest message carries the time and the page. Read tools: `get_now`, `list_projects` (with each project's gist and, shortened, the owner's notes), `get_project` (the full summary and the owner's notes, HEY-43), `list_ideas`, `get_idea`, `list_builds`, `list_dreams`, `get_freeze`, `get_settings`. Action tools: `decide_idea`, `rework_idea`, `start_work`, `stop_work`, `retry_build`, `pause`, `resume`, `pause_work`, `switch_project`, `change_freeze`, `set_setting`, `set_direction`, `answer_old_changes`, `put_back_changes`, `keep_changes_aside`. Undo exists for decisions, reworks (the idea's earlier text), pause and resume, the project switch and settings. The setting `dream.direction` (Dreaming, per project, empty by default) goes into the dreamer's prompt. The reviser's run moved into `rework()` in `src/roles/reviser.ts`, shared by the Change button and Talk. Pages listen for `heytimothy:changed` (`useOnChange`) to load again after Talk changed something; the freeze walkthrough tells Talk which idea it shows (`useIdeaInView`). Engine version 0.5.0. Tried against a separate engine with Haiku on 2026-12-21 (HEY-41).
- The intro to working on his own (`engine/src/habits.ts`, `src/intro.ts`, `src/talk.ts` `startIntro` / `answerSchedule`, `app/src/WeekView.tsx`): `workHabits()` reads every repo of each project's code folders (`git log --all`, the newest 20,000, no `--since` since git stops walking at the first older commit) and keeps the last 90 days of your commits (by `git config user.email`; everyone's when none is set; commits made during one of his builds plus 10 minutes don't count): per project commits by weekday and hour, the usual hours (the shortest run of hours, around midnight too, holding 85% of the commits; none under 5 commits), last commit and quiet days; overall the same with the rest of the day as quiet hours (a repo in two projects counts once). Talk tools `get_work_habits` (that, plus working on his own as set) and `propose_schedule` (`days`, `fromHour`, `toHour`, `daytimeCap`, per project `any_time` / `nights_only` / `never`; changes nothing, the week goes with his reply). Migration 12 adds `talk_message.hidden` (only the model sees it) and `talk_message.schedule` (the week and its state: `open`, `yes`, `not_yet`, `replaced`). `POST /talk/intro` (`page`) starts a new conversation (unless the current one is empty) with a hidden note carrying `get_work_habits`' result and runs his first turn; `POST /talk/schedules/:messageId` (`answer`: `yes` / `not_yet`; 409 for a week answered or replaced) stores your answer as a message and his templated reply, no model call; yes applies the settings through the settings service, then `auto.enabled`, as an action line with Undo (the `settings` undo puts every earlier own value back). `POST /intro/later` hides the offer for 7 days, answering the `/now` body. `/now` `intro`: offered while `next` is `manual`, `SettingsService.autoSetUp()` is false (never switched on, and `auto.enabled` never set in Settings: state `auto.setUp`), not put off, and a project that's on has a code folder. Before setup, `set_setting` refuses to switch `auto.enabled` on. New per-project setting `auto.daytime` ("By day too", default on): off, the scheduler holds the project during daytime until 10 PM like a pause with a set time. Engine version 0.6.0. Tried against a separate engine with Haiku on 2026-12-21 (HEY-42).
- Project summaries (`engine/src/summaries.ts`, `src/roles/summarizer.ts`, `app/src/ProjectAbout.tsx`): migration 13 adds `project_summary` (per project: `summary`, `gist`, `written_at`, `files_hash`, `written_with_notes`, `model`, and the owner's `owner_notes` / `notes_at`, which saving a summary never touches). The harness reads the central files itself (`centralFiles`): in each code folder CLAUDE.md, YE.md, AGENTS.md (up to 12,000 characters each), up to two READMEs (8,000) and the package manifests (4,000); in each document folder its top names and the start of three docs (2,500, likely main docs first); 60,000 in all, never secrets, hidden or dependency folders or binaries. The hash covers what was read plus the document folders' names. The summarizer (purpose `summary` in `llm_call`, at most 4 turns, 8,000 tokens, read-only `list_folders` / `list_dir` / `read_file`) gets them in its prompt and hands in `submit_summary` (`gist`, one sentence; `summary`, 150–400 words of plain prose). `Summaries.check` writes one when there's none, when the owner's notes differ from those it was written with, or when the hash changed and the last one is at least 6 hours old; checked at most every 10 minutes per project, never for a project that's off or has no folders, not while paused (`WorkService.paused`), a failure not retried for the same files and notes within the hour; writes run one at a time. The minute tick (`summaries.tick`, also at engine start) checks projects and queues at most one write at a time, so existing projects get summaries without their pages being opened; `GET /projects/:id` and Talk's tools check too. `GET /projects/:id` has `summary` (`summary`, `gist`, `writtenAt`, `ownerNotes`, `writing`); `PUT /projects/:id/notes` (`notes`, at most 4,000 characters) stores the owner's notes and writes the summary again at once (even while paused). Settings `models.summary.model` (empty by default: "Same as the dreamer", through the new `follows` / `followsLabel` on a setting, resolved in `SettingsService.effective`) and `models.summary.effort` (low), both per project. The dreamer's and reviser's prompts get the notes and the summary (`aboutProject`). Engine version 0.7.0.
- Markdown in Talk (`app/src/ui/Markdown.tsx`, adapted from Tola's): Timothy's replies render through react-markdown with remark-gfm; no raw HTML, pictures as their alt text, app paths through the router, other links to the default browser through the shell plugin's `open` (capability `shell:allow-open`; in a plain browser a new tab).
- A link to an idea is `/projects/:id?idea=:proposalId`: the project page scrolls to that row and tints it briefly. The Now page names what's ready this way.
- Roles (`engine/src/roles/runner.ts`): a role ends by calling its finish tool. A hand-in that fails its check on the last turn gets up to two more turns to fix it; the check names every problem exactly. Dreamer proposals: title asked ≤ 80 characters, accepted up to 120.
- Models: all calls go through dario (`dario.baseUrl`, default `http://localhost:3456`). Default model for dreamer, Talk and implementor is `claude-opus-5-5`, for chores `claude-haiku-5-5`, for summaries the dreamer's unless set; Settings changes it centrally or per project.
- Setting up a laptop: Bun, Rust (rustup; Tauri needs it), dario running, then `bun install` in `engine/` and `app/`. Paths differ per laptop: on the second one Ye is `~/repos/ye` and Tola `~/repos/tola`, so `YE_SRC=~/repos/ye bun run ye:build`. `~/.heytimothy` (projects, proposals, settings) is per laptop and isn't synced.
- Run the app: `cd app && bun run tauri dev` (builds the engine binary first). UI in a plain browser: `bun run engine:dev` and `bun run dev` in `app/`, then http://localhost:1420.

## Part 2: Inferred, not agreed (not rules)

Suggestions and observations from the assistant during the first brainstorm (2026-12-20). Tim did not confirm them.

- Framing: the stakeholder **is** the harness; LLM instances are its short-lived "thoughts".
- Framing: real users report pain, nobody reports desire. The missing piece is a user who keeps wanting more.
- Building happens only in projects Tim isn't touching right now. The neglected, idle projects are exactly the ones it should care about. (Tim agreed this follows from "branch in the running system", but the framing is the assistant's.)
- Principle: the harness guarantees only what must never fail (user's work untouched, user back on their branch, nothing merged or pushed to main, nothing real sent). Everything recoverable is instructions to the agent. The harness can cheaply verify the end state after a run.
- Principle: every obstacle can be handled by the harness, the agent or the human; the cheapest wins.
- Idea: a per-project playbook the agent writes on its first run (how to start, reset the DB, ports, containers) and keeps up to date.
- Conclusion: from "no long-lived LLMs", each build is a fresh Ye process, not a long-lived sidecar.
- Idea: the code advisor could be the same Ye engine in a tiny read-only profile.
- Caution: a bundled Ye must not share the user's own `~/.ye` (config, sessions, memory).
- Idea: calls that share context (e.g. board members) run close together in time and share a prompt prefix, to make use of the prompt cache.
- Observation: ideas are cheap in tokens and builds are expensive. Tim's time is expensive when he must give direction and cheap when he only reacts. A middle path: many cheap ideas, quick reactions, build only what he liked.
- Idea: silence after the freeze's veto window counts as yes; money might still need an explicit yes.
- Idea: the importance rating itself is a decision and should err upward for money and irreversible things.
- Idea: stats and significance are computed in code; models get the coarse picture and judge it.
- Idea: opinions in PERSONALITY files only count when they point at something real (a report, result or source), and the harness confronts a member when reality contradicts it.
- Idea: unused subscription capacity is close to free, so dreaming could run mostly on leftover windows.
- Observation: good feelings from real measured results ("this feature brought 40 premiums") avoid the "artificial expectation" problem.
- Risk: presentation quality. If demos are dull, the weekly ritual dies.
- Name reasoning: a character name fits a "being" better than a descriptive or invented name.

### Weekly freeze, as built (assistant's choices from Tim's words, not confirmed)
- Not deciding = defer (Tim's words). At close, undecided items within the project's bar go ahead (decided by "bar"); everything else waits. Items you deferred never go ahead on the bar. Business items never pass the bar.
- Bar levels: nothing / only minor fixes (fix, ≤ S) / small fixes and features (≤ S) / anything (except business). Default: only minor fixes. Per project.
- Proposals carry kind (fix/feature/business), size (XS/S/M/L) and urgent, set by the dreamer. Urgent ones get a banner with "Do it this week" / "Not now".
- Defaults: opens Sunday 18:00, closes by itself after 24 h. "Postpone a day" moves a coming freeze a day, or keeps an open one open a day longer. A missed freeze (app off) opens as soon as the engine runs; one opened by hand up to 4 days early counts as that week's.
- You can decide on proposals any time, not only during the freeze. Dreams started by hand still run during a freeze.

### Now page, as built (assistant's choices from Tim's words, not confirmed)
- Timothy is the blue ball in the middle; projects sit around him, farther out the longer since he last dreamt about or built in them. A project nobody committed to for 7+ days looks quiet. The one he works on moves close, joined by a moving line.
- He says what he'd do next ("Ollie has been quiet for 12 days."), and the one button is that suggestion ("Dream about Ollie", "Build both", "Stop after this one"). Idle he suggests dreaming about one project, the one looked at longest ago.
- While he works: a ring turns (building) or his eye wanders (dreaming), he blinks once per real step, and the steps scroll like lyrics under his words.
- What needs you is said as sentences with the answer next to each: a failed build (Try again re-queues it), a failed dream (Try again), a build that can't start (a dirty repo), an urgent proposal.
- A blocked build stays in the queue but isn't counted or started; Start working skips it. A failed build doesn't go back in the queue by itself.
- Stop finishes the current build or dream, then ends. A freeze opening mid-session ends it the same way.
- Accent `#2350b8` (from the orbit mock) and the system font everywhere, replacing the orange and Inter.
- A failed or thrown-away dream is costly (an Opus dream is ~25 turns): the harness should never throw finished work away over a format detail, and never fail silently.
- When a dream or build finishes, the Now page says what he came back with ("I'm back from Ollie with 2 ideas."), the ideas come in one by one with Go / Defer / Veto, and it stays until you say Done (or 3 days pass).

### Clarity on the Now page, as built (assistant's choices, not confirmed)
- With 2+ things ready, a gray line names them ("Offline lessons in Lairner · Set prices in BuyAllBricks"), at most 3 and "and N more", each a link to the idea on its project page; the advice about where you're working stays under it.
- One gray line above the freeze line says when he works next: "I only work when you start me", "Paused until tomorrow at 9:00 AM", "Paused for the rest of today", "Paused until you resume". Next to it a quiet Pause (or Resume in the accent).
- Pause opens inline, no popup: Rest of today (until midnight), Until tomorrow morning (9:00 AM), Until Monday morning (9:00 AM; hidden on Sundays, where it equals tomorrow; on a Monday it means next week's), Until I resume, Pick a time (a date-time field, tomorrow 9:00 AM to start), Cancel.
- Resume only lifts the pause; a session the pause stopped stays stopping. Changing a pause means Resume, then Pause again. The sidebar says "Paused" when idle and paused.

### Working on his own, as built (assistant's choices from Tim's words, not confirmed)
- His hours are one window: days (every day, weekdays or weekends) and from/until hours; from 22 until 7 means nights, and a night belongs to the day it began. Default: any time, every day. Hours are whole (fractions round down).
- Daytime, when the limit (default 3) counts, is fixed at 8:00 until 22:00; nights are unlimited. Only builds and dreams he started himself count, each one, not each session. When the limit is reached his session ends before the next one.
- Battery: he starts each build or dream only on power or at 60% and up; once going he goes on down to 30%, where his own session stops like Stop. A session you started is never stopped. No battery (desktop) or no pmset counts as power.
- He builds first, in projects that allow it and you're not in, then dreams about such a project not dreamt about in the last 24 hours (`auto.dreamEveryHours`, any dream counts, also yours). Each build or dream is checked again just before it starts.
- You're "in" a project for 2 hours (`auto.activeHours`) after your last commit, branch switch, saved file, or a browser newly connecting to its dev server; uncommitted changes keep him out regardless. Traces left during one of his builds (plus 10 minutes) aren't counted as yours, nor are connections that first appeared while he worked in that project. Connections already open when he starts watching (engine start, or switching it on) count as old.
- The file walk skips hidden entries, dependency/build/log folders and files apps write while running (logs, SQLite); it looks at most 10,000 entries per folder.
- A browser tab that keeps opening fresh connections (polling without keep-alive) looks like new visits each time; one that holds its connection (HMR websocket, keep-alive) doesn't.
- Builds he starts himself skip `build.quietMinutes` (the scheduler's active window covers it; otherwise his own previous build would block the next one in the same project). `build.quietMinutes` is now unused.
- The when line: "I'll start at 11:00 PM", "I'll start once you leave Lairner", "Lairner has your changes in it" / "Everything has your changes in it", "Done until 10:00 PM (3 of 3)" or "Done for today (3 of 3)", "Waiting for power", "Working on my own", "I'll start in a minute", "Nothing to do on my own for now". Off: "I only work when you start me" with a quiet "Work on your own" link to Settings in place of Pause.
- When his session ends, or you answer about old changes, he looks again at once instead of at the next minute, so the when line never keeps saying "I'll start in a minute" about work that's done, and "Put them aside" starts him right away.
- A project held only by a pause with a set time (no other sign of you there) gives "I'll start at 4:24 PM", when the hold ends, not "I'll start once you leave Units".

### Presence and pause, as built (assistant's choices from Tim's words, not confirmed)
- The widget: a 320 pt capsule at the top right of the main screen, below the menu bar: the small Timothy ball (moving only while he builds or dreams), "Working on Lairner" / "Dreaming about Ollie", and his current step in gray. On hover, or a click on it (hover may not reach a window of an app that isn't in front), Pause and ×. Liquid Glass through Tauri's built-in effect where macOS has it (26 and up), else the popover vibrancy; it follows the Mac's light or dark look, not the app's own choice. The text sits on a backing of its own (white or near-black at 82%), since the glass takes its color from what's behind it and was unreadable over a white window. It grows into a rounded panel for the old-changes question. Never focusable, no Dock entry, on all Spaces, always on top, and a first click counts without activating it first.
- The menu bar item exists only while he works: his status line, Pause work (a submenu with how long you need it for a build; for a dream it just stops it), Show widget (only when you hid it), Open Hey Timothy. Its icon is a template image of the ball with the eye cut out, drawn in code.
- Pause asks "How long do you need it?": 15 minutes, An hour, The rest of today (until midnight), Until I'm done. "Until I'm done" counts the pause as your last sign of work, then the usual active window (`auto.activeHours`) and signs decide when you've left.
- "He changed something" means Ye started an Edit or Write, or a Bash command that isn't plainly read-only, tracked as it happens (the trail keeps only the last 30 steps). Read-only is a short list: `git status/log/diff/show/rev-parse/…`, `git branch` with only listing flags, `git stash list/show`, `ls`, `cat`, `head`, `tail`, `grep`, `rg`, `find` without `-delete`/`-exec`, `sed -n`, `echo`, `cd`, chained with `&&`, `;` or pipes, with no output into a file and no `$(…)`. Ye nearly always starts by looking around with such commands, so counting every Bash would run a wrap-up for nothing. The wrap-up runs on the build's own model (same session, prompt cache still warm), at most 15 minutes. If Ye named no session, the wrap-up is a fresh run told the branches, and continuing later starts over from the build prompt with a note that the work so far is on the branch. When the pause left nothing committed (in the real run Haiku's first edits were refused and the wrap-up had nothing to commit), continuing tells Ye to start the work again on its branch rather than about a WIP commit that doesn't exist.
- The Now page doesn't call a paused build "ready to build": with nothing new ready it says "I paused Wishlist." with "I'll go on after 3:00 PM." and a quiet "Go on now" (the list below then doesn't repeat it). In a project he's asking about old changes, the question stands alone; the "I can't start … uncommitted changes" lines for its builds are left out.
- The hold only holds back what he starts on his own: a held project counts as one you're working in (no builds, no dreams there). The Start buttons ignore it, like Pause until; the session you paused in skips that project for the rest of it and goes on with others.
- "Putting Lairner back…" while Ye puts the work away; then "Lairner is yours." stays on the Now page for 10 minutes and in the widget for 8 seconds before it goes, or until he starts building there again. Anything not as it should be (wrap-up failed, a repo on his branch or not clean, changes not set aside) is said in the same sentence. A parked build shows as "I paused Wishlist. I'll go on after 3:00 PM." and on its idea row.
- Old changes are only asked about when he'd work in the project on his own (Go'd builds waiting or a dream due) and working on his own is on. Their age is the newest modification time among the changed files (deleted files don't count). The fingerprint is each repo's status plus those times. "Leave them alone" holds until the fingerprint changes. "Put them aside" lets builds (and dreams) start over them while the fingerprint still matches, and is used up by the next build.
- The stash message is "Hey Timothy: your changes from Dec 18, set aside to build Wishlist". After the build the harness finds the stash by that message and keeps its commit, so "exactly that stash" survives other stashes on top. A stash you pop yourself is forgotten. Its summary counts files as edits: "2 edits in app.ts and notes.md".
- Put back only when the repo is on the branch it was stashed from and clean, and he isn't building there. Ye pops `stash@{n}` (found by the commit) and, on a conflict, puts the repo back as it was and reports it. The harness reads the stash list afterwards: gone means back, still there means it didn't go back ("Try again" / "Keep them aside"); with no CONFLICT line from Ye, no reason is made up. Ye's own safety heuristics ask before `git stash pop` (and `git reset --hard`), which a headless run can't, so exactly those two commands are allowed for that run (the first real put back was refused that way).
- The trail says "Setting your old changes aside" and "Putting your changes back" for the stash commands, and skips Ye's habit of starting a command with `cd <repo> &&`.

### Project switch, as built (assistant's choices from Tim's words, not confirmed)
- On/off is stored with the project, not a setting with a time; `auto.allowed` stays the finer "may work on its own". Off beats everything: no dreams and no builds, on his own or from Start working / Start dreaming, and the buttons on its page are refused with "Ollie is switched off. Turn it on to let Timothy work there."
- Switching off mid-build is Pause work with no hold: Ye wraps up if it changed something, the build is parked, your branch comes back ("Putting Ollie back…", then "Ollie is yours."). The parked build isn't listed while the project is off; once on, it goes on the next time he may work there. The session he was in moves on to other projects. Switching off mid-dream aborts it at once (dreams are cheap to redo); it shows as "I stopped dreaming about Ollie when you switched it off." with Try again once the project is on. Like any failed dream it still counts for `auto.dreamEveryHours`.
- While off, the project leaves the queue, the parked list, failed dreams and old-changes questions on the Now page, and the when line and his suggestion ignore it. Failed builds and urgent ideas there still show (they're decisions, not work). With every project off he says "All your projects are off."
- Sidebar: a 20×12 switch at the right of each project row, shown under the pointer (always on touch screens), accent when on, gray when off, a hint after half a second. An off project's mark and name are faded. One click, shown at once and set back if the engine refuses.
- The project page says "Timothy leaves Ollie alone." with "No dreams and no builds here until you turn it back on." and Turn on. The orbit shows an off project like a quiet one, fainter, labeled "off".

### Talk, as built (assistant's choices from Tim's words, not confirmed)
- One conversation at a time, kept until you start a new one with the quiet + in the panel's header; older ones stay in the store but aren't shown. Closing the panel keeps it, and a message still on its way comes back when you open it again.
- Each message is a fresh, short run (no long-lived LLM): his tools reach the harness, never code. Actions go through the same services as the buttons, so a refusal is the button's refusal, said in his words. He acts when the request is clear and asks only when he can't tell which project or idea is meant.
- "This one" works from the page you're on: the project from the address, the idea from `?idea=` or the one the freeze walkthrough shows. On the Now page he's told it shows what `get_now` gives, which includes what he came back with.
- What he did shows under his reply as short gray lines with an accent check and Undo; an undone line is struck through with "Undone". Nothing that only starts or stops something (start, stop, Pause work, the freeze, old changes, put back) has an Undo, since its inverse isn't the same as before. Clearing a project's direction while there's a central one sets it to empty there rather than inheriting.
- In a real Haiku run he copied the "[What I did: …]" lines from his earlier replies into new ones and spoke of himself as Timothy (the tool descriptions said "Timothy"); what he did now goes with your next message, and the tools speak to him as "you".
- The panel: your messages right in a soft fill, his left beside a small still ball; while he thinks, the ball's eye wanders next to a shimmering "Thinking…". Enter sends, Shift+Enter is a new line. A failed reply shows in red in its place.
- Talk can take up to the engine's idle timeout (255 s) per message; a rework inside it takes a minute or two.

### The intro, as built (assistant's choices from Tim's words, not confirmed)
- The when line, while working on his own was never set up: "I only work when you start me. Want me to work on my own?" with Set it up (accent) and a quiet Not now (gone for 7 days, then back). Set it up opens Talk and he speaks first, in a fresh conversation; the note that starts it isn't shown. Once Not now has hidden it, the line is as before with "Work on your own" to Settings. Paused, the offer doesn't show (the pause line wins).
- Switching `auto.enabled` either way in Settings counts as set up, so the offer never comes back for someone who chose there.
- The settings stayed one window a day plus the daytime limit; what Tim's example needs ("2–9 AM every night, and by day only in Ollie and Ye") is the window 2 AM to 10 PM with the other projects night only, which is why `auto.daytime` was added rather than a second window. `never` is `auto.allowed` off; a switched-off project stays off and the week says so.
- The week under his reply: seven rows Monday first, 24 hour cells each, accent where he works freely at night, a lighter accent by day where the limit counts, empty elsewhere (a night belongs to the day it began, as in the scheduler); under it in words the hours, the night, the daily limit and the projects by mode; then Yes, do it and Not yet. A replaced week fades with "Changed below"; an answered one says "You said yes" or "Not yet". Undo after yes doesn't change the week's "You said yes"; the action line shows Undone.
- Yes and Not yet appear in the conversation as your messages, and his reply is a template: "Done. I'll work on my own as above.", with "You paused me until …, and that still holds." and "Ollie stays switched off." where true. Not yet: "Okay. I'll only work when you start me. Ask me again any time, or switch it on in Settings.", and the offer is put off like Not now.
- His own commits (Ye commits as you) are told apart only by time: commits during his builds don't count as your habits.
- A project held only by time (a pause with a set time, or night only by day) is no longer named in "I'll start once you leave …"; with nothing else holding him he says when it frees up ("I'll start at 10:00 PM"), and a dream not due before then waits for it too.
- In the Haiku run he proposed from the data right away (usual hours, Ollie quiet 38 days, Lairner night only since you're in it by day) without asking about the laptop; after "laptop closed at night, by day instead, not on weekends" he proposed weekdays 8 AM to 10 PM. He said "I've set Lairner to never" and explained the buttons, so the tool's note now says it's a proposal and not to explain the buttons.

### Freeze and project pages, as built (assistant's choices, not confirmed)
- The freeze page is a walkthrough: "Go through them" shows one idea at a time, big, with what happens if you leave it (from the project's bar), and Go / Defer / Veto (G, D, V; arrows skip and go back), Change, Stop here. It ends with "That's everything." and the counts; during a freeze, with Close the freeze. During a freeze it goes through everything waiting (deferred ones again too); outside, only undecided ideas.
- The project page: his line about the project, the live trail while he works there, then Waiting for you, Built (with the branch and Ye's summary), Going ahead, and earlier deferred or vetoed ideas folded away. Dreaming from it goes through the work session, and a dream about one project you start by hand runs during a freeze too.
- One idea row everywhere (`app/src/IdeaRow.tsx`), with Change, Undo and a build's status.
- Errors show in the error red; the blue accent is only for actions.

### Project summaries, as built (assistant's choices, not confirmed)
- The harness reads the central files and hands them over in the prompt, so the summarizer usually answers in one turn; its read tools are only for when something central is missing. Cheap and short-lived, as "not every LLM call is a full Ye" asks.
- A busy CLAUDE.md changes daily, so a changed hash rewrites the summary at most every 6 hours; a change to your notes rewrites it at once. Code files and code folder listings don't count toward the hash, document folder names do.
- Summaries are written whether or not working on his own is on (they're small and the chat needs them), but never for an off project and not while paused, unless you just corrected one.
- Your notes are ground truth like Part 1's "ground truth, or they stray": every consumer gets them next to the summary and is told they win; the summarizer writes with them; a rewrite never changes them. They're stored apart, not edits to the summary, so Timothy's next summary can't lose them.
- The project page: "What I know about Ollie" in gray prose, with "From its notes and README, 2 days ago" and a quiet "Correct it" (then "Edit your notes"); your notes show under it with a thin line at the left. While one is written the page asks again every 4 seconds. Nothing shows for an off project or one without folders that was never summed up.
- The summary model shows as "Same as the dreamer" in Settings until set; changing the dreamer's model changes it too.
- Talk's replies are Markdown now; he's told it works, sparingly. Tables, task lists and code are styled small for the panel.

### Code observations (2026-12-20, may be outdated)
- Ye's agent loop (`~/ye/src/pipeline`) doesn't import the TUI. It emits an event stream; approvals are events with reply callbacks. `ye -p` (headless) and subagents already run the same loop without the TUI.
- Ye's session control (queueing, wakeups, always-allow, hooks) lives inside the React component `~/ye/src/components/app.tsx`. A daemon that doesn't touch it can't break the TUI, but would need its own controller.
- Ye has no server or networking code, no config-dir flag (`~/.ye` is fixed in `src/config/paths.ts`), and process-wide singletons that assume one project per process.
- `ye -p` forces AUTO mode and turns permission prompts into denials. It supports `--output-format stream-json`, `--model` and `--resume`.
- The Tola daemon (`~/tola/daemon`) uses a copied, already outdated version of Ye's engine. It has pairing, a job protocol, approval UI and a signed Mac app, but no vision, no local MCP servers, and no browser, computer-use or simulator tools.
