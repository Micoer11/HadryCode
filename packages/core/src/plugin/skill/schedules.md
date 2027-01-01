# Scheduled tasks

Use this when the request involves a time or a condition — a reminder, a task
at a specific time, every interval, a cron job, or when a condition becomes
true. A schedule wakes **this session** later by admitting a prompt, so the
session continues the work unattended. With `bot`, it wakes that bot's shared
scheduler session instead. Scheduler sessions live in the isolated scheduled-tasks
workspace (`<data>/schedules`), never in a project folder; shell checks run in
the target session's directory, which for a bot task or a scheduler session is
that workspace. The user may be away: never ask questions in a scheduled prompt,
make reasonable assumptions, and finish. Schedules are durable and survive
restarts. A one-shot that falls due while the app is closed fires late when it
resumes; a repeating schedule skips missed slots and continues at its next slot.

Use schedules whenever the request involves a time or a condition — never sleep,
poll in a loop, or tell the user to come back. A request such as "remind me in
20 minutes", "every morning at 9", "check CI until it passes", or "when this file
changes" is a schedule.

## Create

Call `hadrycode_schedule_create` (Code Mode:
`tools.hadrycode.schedule_create`):

| Field | Required | Meaning |
| --- | --- | --- |
| `prompt` | Yes | The instruction the session receives when the schedule fires. Write it to stand alone. |
| `when` | Yes unless `until` is set | Exactly one trigger (below). |
| `name` | No | Short label shown in `schedule_list`. |
| `if` | No | Recurring gate checked on each slot (below). |
| `until` | No | One-shot gate polled until it passes (below). Cannot be combined with `if`. |
| `ends` | No | Stop limit for a repeating schedule: `{ "after": "8 hours" }`, `{ "at": "2026-10-27T18:00" }`, or `{ "times": 3 }`. The first limit reached wins. |
| `model` | No | `{ "providerID": "…", "id": "…" }` to run this task with its own model instead of the session's selected model. |
| `bot` | No | Bot agent id to run this task in that bot's shared scheduler session in the scheduled-tasks workspace. Use it when the user asks a specific bot to do something later; the task stays manageable from this session. |

Durations use full words: `"90 seconds"`, `"20 minutes"`, `"1 hour"`,
`"2 days"`. Short forms such as `"5m"` are rejected. Set `tz` to an IANA zone
(for example `"Africa/Cairo"`) when the user's time zone differs from the app's
configured time zone; otherwise times use the configured time zone, then the
server's local zone. Always pass `tz` when the user names a zone.

### `when` triggers

| Shape | Use | Behavior |
| --- | --- | --- |
| `{ "in": "20 minutes", "tz": "…" }` | One-shot delay from now. | Fires once. |
| `{ "at": "2026-10-27T09:00", "tz": "Africa/Cairo" }` | One-shot wall-clock time. An ISO string with an offset is also accepted. | Must be in the future; fires once. |
| `{ "every": "1 hour", "tz": "…" }` | Repeating interval. | Minimum 1 minute, or 15 seconds when a check is attached. Keeps its phase and skips missed slots instead of firing a burst. |
| `{ "cron": "0 9 * * 1-5", "tz": "…" }` | Calendar schedule. | Standard five-field cron (minute, hour, day of month, month, day of week); an optional leading seconds field is accepted. It must fire at most once a minute. Use `*/15 * * * *` for every 15 minutes and `0 9 * * 1-5` for weekdays at 09:00. |

The trigger is required unless `until` is set, in which case the default is
`{ "every": "30 seconds" }`. The schedule ends before it starts if `ends` falls
before the first run; the tool rejects that.

### `if` — recurring gate

Checked on every slot **before** the model is called. The prompt fires only on
slots where the check passes; failed slots advance the schedule normally. Use it
for "only tell me when something changed" without burning model calls.

### `until` — one-shot gate

Polled without a model call until it passes, then the prompt fires once and the
schedule is done. Defaults to `{ "every": "30 seconds" }` and `ends.after` of
24 hours. If it already passes at creation, the schedule is done immediately
and reports "Matched immediately". On timeout the schedule wakes once with an
expired note and stops.

Both gates accept one of:

```json
{ "run": "gh pr checks 59962" }
```

```json
{ "code": "const r = await tools.hadrycode.schedule_list({}); return r.schedules.length > 0" }
```

Shell checks run in the session's directory. Alone, exit 0 passes and any
non-zero exit means "not yet". With `is`, `matches`, or `changes`, non-zero is
an error and exit 0 passes when trimmed stdout equals `is`, matches the `matches`
regular expression, or differs from the previous run (`changes`, which baselines
at creation).

Code checks run in a confined Code Mode runtime with no `fetch`, a 30-second
limit, 20 tool calls, and a 32 KB output cap. Call tools statically as
`tools.<namespace>.<tool>(...)` or `tools["namespace-name"].tool(...)`; each is
authorized once at creation to run unattended. The program receives `state`
(initially `null`), `now` (epoch milliseconds), and `runs` (completed checks),
and returns a boolean or `{ wake, state?, message? }`; `message` is appended to
the prompt when it wakes. An `if` check baselines `state` at creation without
waking. A code check that throws at creation fails `schedule_create` — fix the
script instead of retrying blindly. After a check fails three times the
schedule pauses and sends a failure note.

## Manage

| Tool | Use |
| --- | --- |
| `hadrycode_schedule_list` | Show this session's schedules, including tasks it created for bots, with status, next run, last outcome, and the current time (UTC). |
| `hadrycode_schedule_pause` | Stop firing but keep the settings. |
| `hadrycode_schedule_resume` | A one-shot that fell due while paused fires once now; a repeating schedule resumes at its next slot. |
| `hadrycode_schedule_delete` | Remove the schedule permanently. |

Statuses are `active`, `paused`, and `done`. `nextDueAt` and `lastFiredAt` are
rendered in the schedule's own zone. The tools see the calling session's own
schedules plus those it created for another session or bot; anything else is
reported as not found. The user can also edit a task from the app's Scheduled
tasks page, which runs it in the isolated workspace.

The `/schedule <request>` command hands a request to the model with these same
instructions. If `experimental.schedules` is `false`, the tools and command are
unavailable and calls fail with "Scheduled tasks are disabled".

## Mapping requests

| User asks | Create |
| --- | --- |
| "Remind me in 20 minutes" | `when: { in: "20 minutes" }` and a prompt that restates the reminder with its context. |
| "Every day at 9 summarize the repo" | `when: { cron: "0 9 * * *", tz }` and a prompt describing the summary and where to send it. |
| "Check the build every 30 minutes" | `when: { every: "30 minutes" }`. Add `ends` when the user names a limit. |
| "Tell me when CI passes" | `until: { run: "gh pr checks <n>" }` with a one-shot success prompt. |
| "Only when the branch changes" | `if: { run: "git rev-parse HEAD", changes: true }` on an `every` schedule. |
| "Run this on another model" | Add `model: { providerID, id }`. |
| "Ask the research bot to do this tomorrow" | Add `bot: "research-bot"`; the prompt runs in that bot's shared scheduler session. |
| "Stop after 3 times" | `ends: { times: 3 }`. |

After creating, report the schedule ID, the trigger, and the next run time in
the user's time zone. Confirm pause, resume, and delete with the resulting
status. Never claim a schedule exists without the tool result.
