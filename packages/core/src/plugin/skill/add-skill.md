# Add a skill

Use this when the user asks to add or create a skill, or wants a reusable
workflow saved as a skill. A skill is a `SKILL.md` file with a name, a
description, and Markdown instructions. The description is what the model sees,
so it must say what the skill does **and when to use it**. Skills can sit next
to scripts, references, and templates; paths inside the skill are relative to
the folder containing `SKILL.md`.

## Add a skill

Call `hadrycode_skill_add` (Code Mode: `tools.hadrycode.skill_add`) with:

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | Yes | Human-readable display name. |
| `description` | Yes | What the skill does and when to use it. |
| `content` | Yes | Markdown instructions, rules, examples, and workflow. |
| `id` | No | Folder name and skill ID. Defaults to a slug of `name`. |
| `autoinvoke` | No | Default `true`. Set `false` only when the user wants the skill loadable by ID but not advertised to the model. |
| `overwrite` | No | Default `false`. Pass `true` only when the user explicitly asked to replace an existing skill. |

The tool writes
`<global-config>/skills/<id>/SKILL.md` (normally
`~/.config/hadrycode/skills/<id>/SKILL.md`) with this frontmatter:

```markdown
---
name: "Deploy"
description: "Use when deploying this project"
metadata:
  hadrycode/autoinvoke: true
---

Instructions…
```

It becomes available on the next skill reload (the app watches the skills
directory), so do not ask the user to restart. Call `hadrycode_skill_list` first
when you are unsure whether the ID is taken. There is no skill removal tool:
delete the folder only when the user explicitly asks.

## Global, project, and compatibility paths

| Scope | Path |
| --- | --- |
| Global | `~/.config/hadrycode/skills/<id>/SKILL.md` |
| Global compatibility | `~/.claude/skills`, `~/.agents/skills` |
| Project | `.hadrycode/skills/<id>/SKILL.md` |
| Project compatibility | `.claude/skills`, `.agents/skills` |

`skill_add` always writes the global scope. When the user wants a skill for one
project only, create `.hadrycode/skills/<id>/SKILL.md` with the write tool instead.
Project discovery walks from the current directory up to the project root, and
each directory containing `SKILL.md` is one skill. Hidden folders and
`node_modules` are skipped.

## Supporting files

Put scripts, references, and templates beside `SKILL.md`:

```text
.hadrycode/skills/deploy/
├── SKILL.md
├── scripts/release.sh
└── references/policy.md
```

Create those files with the write tool. Reference them by relative path in
`SKILL.md`, and mention when to read or run each one. `name` in frontmatter is
only a display label; the folder name is the skill ID.

## Writing a good skill

- Say when to use it in `description`, and repeat the trigger at the top of the
  body.
- Give an ordered workflow, exact commands and paths, and the expected result.
- Include the project's real conventions and the checks that must pass.
- Keep secrets and user-specific data out of the skill.
- Use an Arabic `description` when the user works in Arabic so the model
  matches their wording.
