# Add an MCP server

Use this when the user asks to add, connect, or remove an MCP server, or when
the agent needs tools from an external service. An MCP server adds tools,
prompts, resources, and instructions to the agent. Add or remove servers with
the `hadrycode` MCP tools; do not insert JSON into the configuration unless the
user asks for a manual edit.

## Add a server

Call `hadrycode_mcp_add` (Code Mode: `tools.hadrycode.mcp_add`) with:

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | Yes | Unique server name: lowercase letters, numbers, dots, dashes, underscores. |
| `config` | Yes | Remote or local server shape (below). |
| `connect` | No | Default `false`. Pass `true` only when the user explicitly asked to connect now. |

Remote server:

```json
{ "type": "remote", "url": "https://mcp.example.com/mcp", "headers": { "API_KEY": "{env:MCP_API_KEY}" }, "oauth": false }
```

Local server:

```json
{ "type": "local", "command": ["npx", "-y", "@modelcontextprotocol/server-everything"], "cwd": ".", "environment": { "LOG_LEVEL": "info" } }
```

Both shapes also accept:

| Field | Meaning |
| --- | --- |
| `disabled` | Do not connect. `mcp_add` sets this automatically when `connect` is false. |
| `codemode` | Default `true`. Set `false` to expose the server's tools directly instead of through Code Mode. |
| `timeout` | Per-server overrides in milliseconds: `{ "startup": …, "catalog": …, "execution": … }`. |
| `protocol` | `"legacy"` (default), `"auto"`, or `"2026-07-28"`. |

- Remote servers use OAuth by default. Do not add an API key header when the
  server supports OAuth. For key-only servers, set `oauth: false` and pass the
  credential as `{env:NAME}`, never as a literal secret.
- Local servers inherit the process environment; add variables under
  `environment`. `{env:NAME}` reads the value from the environment.
- Call `hadrycode_mcp_list` first when the name may already be taken, and call it
  again after connecting to confirm the status.
- After adding, tell the user to open **Settings → Extensions → MCP** (or run
  `/mcps` in the TUI), select the server, and sign in. Report it as configured
  but awaiting sign-in until the status is `connected`.
- `hadrycode_mcp_remove` removes the server from configuration and disconnects
  it. Ask before removing a server you did not add.

The saved configuration lives under `mcp.servers` in the global or project
`hadrycode.json(c)`. Prefer the tool because it preserves unrelated settings. The
CLI equivalent is `hadrycode mcp add <name> --url <remote-url>` (add `--global`
for every project); never run an interactive auth command through the shell.
