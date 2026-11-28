# Working in core7meet

Read `README.md`, `docs/SELF_HOSTING.md`, and `docs/ARCHITECTURE.md` first.

## Stage: iterate

Core7 Meet is an open-source small-group video meeting app built on Cloudflare
Workers, Durable Objects, R2, and Cloudflare RealtimeKit. Compatibility with
superseded local state formats is not required unless noted in migration docs.

## Product boundaries

- Keep it simple for a small group: join from a link without an account, few
  controls, one screen share at a time. Reliability, call quality and low
  friction come before features.
- Build on Cloudflare: Workers and Cloudflare Realtime (RealtimeKit). Frameworks
  and libraries may change when that serves the above.
- Only the owner creates rooms and invites guests; see `docs/ARCHITECTURE.md`.
- Preserve Apache-2.0 licensing and attribution (`LICENSE`, `NOTICE`).

## Working here

- Keep implementation work on a feature branch and use a pull request.

### Configuration and validation

- **Layout.** `README.md` describes it. `docs/SELF_HOSTING.md`,
  `docs/CUSTOMIZATION.md`, `docs/API.md`, and `docs/ARCHITECTURE.md` cover
  deployment, branding, API contracts, and runtime behavior.
- **Configuration.** `wrangler.jsonc` is the Worker template (`wrangler.example.jsonc`
  is the full production reference). Run `pnpm types` after changing it.
- **RealtimeKit.** It owns meetings and participants, and the presets in
  `realtimekit/` (`host.json`, `guest.json`) own roles and call quality.
  Provision or update them with `pnpm setup`. Check current Cloudflare
  documentation before changing APIs or dependencies.
- **Secrets.** Keep them out of source control, command arguments and browser
  bundles; use stdin.
- **Install:** `pnpm install --frozen-lockfile` (Node.js 22).
- **Fast gate:** `pnpm check`. Verify the bundle with `pnpm build`.
- **Live call:** `pnpm smoke <team-link>` runs a real two-person call in
  headless browsers. Use it after changing the join path or the meeting page.
  Never claim a call works on real devices from it, unit tests or a build alone.

`t3.json` offers install, dev, check and build actions. The install action must
block agent startup (`runOnWorktreeCreate: true`, `async: false`).

<!-- agent-guidance:start -->
## Shared agent guidance

Deliver the requested outcome with code that is easy to read and change. The
task and the project's own instructions come first; these are defaults.

- Read the owning code and its callers before changing it. Give each behavior
  and each kind of state one clear owner. Keep related logic together,
  interfaces small, names concrete, and persistence and external calls visible.
- Take the smallest complete change: leave out what the task doesn't need, then
  reuse existing code, the platform and installed dependencies before writing
  new code. Avoid generic helper buckets, pass-through layers and speculative
  extension points. A focused refactor is often the simplest complete change.
- When you replace something, update its callers and delete the old path in the
  same change. Keep compatibility only for consumers the project's stage
  statement names; without one, ask before breaking something people use.
- Treat confusing ownership, duplicated policy and leftover old paths as defects
  when they'd make the next likely change harder, even if tests pass. Name the
  consequence and the fix; a different taste is not a defect.
- Make routine reversible decisions and keep going. Ask before changing product
  direction, authority or a support promise. Protect other people's work,
  secrets and real content.
- Work on a branch, never main; push every commit so a broken machine loses
  nothing. Finish at a ready pull request. Merge once checks pass if the owner
  asked for a merge or approved your plan ("let's build it"), unless they said
  they'd review or choose when. Remove a worktree once its branch is merged or
  dropped; builds reach tens of gigabytes.
- Whoever starts a check, review or watch owns its result until it is received
  or handed on.

### Verify in proportion

Check what the change could break, with the cheapest check that would catch it.
Stage sets what must keep working; the diff sets the proof. A changed shared
runtime path, process interaction or stored format gets one direct run of that
path before merging, by the project's command where one exists.

- Code changes: pick the tests your diff reaches before running any, rerun only
  failures, then run the fast gate (lint, types and unit tests by default) once.
  Look at user-visible results. Keep main green on that gate. Add a test for a
  meaningful failure, not one that restates the implementation.
- Slow suites, other platforms, live runtimes and the review seat belong at
  checkpoints: a release, a build others will use, the end of a batch, a spike
  whose experiment is the test, and any the project declares. Run those its
  changes bear on. Don't wait on the review seat; fold in its findings. A build
  for whoever directs the work, which they can undo, is tested by their use. Keep
  CI within budget. When a checkpoint fails, fix the change that broke it, and
  move a check that would have caught it sooner into the fast gate.
- Breaks you can't take back: either make the effect reversible and check that
  the undo works, or prove before it takes effect that it won't break. Take the
  cheaper one, never both, and say which and why.
- A failure the change can't cause doesn't hold it up: confirm it's unrelated,
  report it and carry on.

When you predict a cheaper way to the same confidence, take it and say so.

### Examples

- A button label: check the rendered wording. No plan document, no extra reviewer.
- A session-routing rewrite while iterating: the fast gate plus one real
  session through the new route. No full end-to-end suite.
- A data format no supported consumer relies on: change it, update readers and
  writers, rebuild fixtures and test data. No compatibility layer.

Report what changed, what you checked and what's unproved, linking files by
absolute path. Don't create plans, contracts or decision records for routine
work; leave a short note only when another session needs it.

This project's CI budget is US$7 a month (wayof7's default).

### Read when relevant

- `.agent-guidance/guidance/code-design.md`: Where code belongs, small interfaces, visible effects, replacing old paths and truthful contracts.
- `.agent-guidance/guidance/proportional-verification.md` (trial): Where expensive checks go (a fast gate per change, the rest at checkpoints), how to protect against breaks you can't take back, the review seat, and how proof grows by stage.
- `.agent-guidance/preferences/cloudflare.md`: Cloudflare Workers choices, where Cloudflare's current docs and skills live, and the date they were checked.
- `.agent-guidance/preferences/models.md`: Preferred models for kinds of work.
- `.agent-guidance/preferences/review-seat.md` (trial): Who fills the independent, adversarial review seat.
- `.agent-guidance/preferences/t3code.md` (trial): Which T3 Code feature serves which job.
- `.agent-guidance/preferences/technology.md`: Preferred stacks and providers.
- `.agent-guidance/roles/builder.md`: What good building work looks like.
- `.agent-guidance/roles/planner.md`: What a useful plan for a substantial or ambiguous request looks like.
- `.agent-guidance/roles/reviewer.md`: What a useful review looks like.
- `.agent-guidance/blueprints/web-app.md`: A starting shape for a web application or content site.
- Skill `guidance-design-change`: Design substantial code changes, new module boundaries or significant technology choices.
- Skill `guidance-review-change`: Review code changes for defects, unclear ownership, hidden effects and leftover old paths.
- Skill `ship` (trial): Carry a change to a ready pull request or a merge and own what arrives after.
- `.agent-guidance/REFERENCES.md`: The sources these ideas build on.

`python3 .agent-guidance/query.py find --task "<the task>"` suggests guidance for a task,
and `python3 .agent-guidance/query.py pref <key>` reads one preference. Run them from the
project root.

### Keeping guidance current

- If a pull or rebase brings changes to `.agent-guidance/` or this section mid-task,
  reread this section, say in your report what changed, and redo finished work only
  if the change requires it.
- When you're corrected on how you worked, find guidance that contradicts the task,
  the code or other guidance, or work out something another project would need,
  append one line to `.agent-guidance/evidence.jsonl`:
  `{"date": "YYYY-MM-DD", "item": "<item id, if one applies>", "note": "what happened"}`.

This section is generated from wayof7. Change shared guidance there, not here;
keep project instructions outside this section.
<!-- agent-guidance:end -->
