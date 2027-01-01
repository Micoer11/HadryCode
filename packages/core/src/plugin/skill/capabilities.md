# HadryCode capabilities

Use this guide to pick the right extension workflow when the user asks you to
extend the agent or to run work at a specific time. Skills, MCP servers, and
schedules are built into the app: use the `hadrycode` tools instead of telling the
user to edit configuration by hand. Decide which case matches, read that skill
before acting, then do the work yourself.

Every tool named here is available both directly (`hadrycode_<tool>`) and through
Code Mode (`tools.hadrycode.<tool>(...)`). Inputs are the same on both paths.

## When to use each skill

| User asks to… | Skill to read | Main tool |
| --- | --- | --- |
| Add or create a skill, save a reusable workflow, or write a `SKILL.md` file | `add-skill` | `hadrycode_skill_add` (`hadrycode_skill_list` to check existing IDs before adding) |
| Add, connect, or remove an MCP server from a remote URL or a local command | `mcp` | `hadrycode_mcp_add` (`hadrycode_mcp_list` to check names and status, `hadrycode_mcp_remove` to remove) |
| Remind me later, run something every morning or every interval, use cron, or wake when a condition becomes true | `schedules` | `hadrycode_schedule_create` (`hadrycode_schedule_list`, `hadrycode_schedule_pause`, `hadrycode_schedule_resume`, `hadrycode_schedule_delete`) |

- Read `add-skill` when the goal is to teach the agent a new reusable workflow
  that lives in the skills directory.
- Read `mcp` when the goal is to give the agent tools from an external service
  or a local MCP process.
- Read `schedules` when the goal is to run a prompt later, repeatedly, or when
  a check passes instead of waiting in the current turn.
- If a request combines several of these, handle each part with its own skill.

## Working rules

Inspect the real files before changing configuration, keep writes inside the
workspace unless the user asked for a global change, and verify with the
project's own checks. Read the `base` skill for the full programming, path,
command, and debugging rules.
