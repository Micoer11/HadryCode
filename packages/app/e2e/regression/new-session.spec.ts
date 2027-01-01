import { expect, test, type Locator, type Page } from "@playwright/test"
import type { Schema } from "effect"
import type { HadryCodeEvent, WorktreeDirectory } from "@hadrycode/client/promise"
import { draftHref, expectPath, project, provider, sessionHref } from "../utils/app"
import type { MockAnswer } from "../utils/mock-server"
import {
  expandSidebarProject,
  openDraft,
  openSession,
  openSidebarProjectMenu,
  openSidebarSession,
  openWorktreeDraft,
  sidebarProjectRow,
  sidebarSessionRow,
  type WorkspaceInput,
} from "../utils/workspace"

const directory = "C:/HadryCode/WorkspacePending"

const workspace = "C:/HadryCode/pending-workspace"

const projectID = "proj_workspace_pending"

const draftID = "draft_workspace_pending"

const otherID = "ses_workspace_pending_other"

const text = "Create the workspace, then explain the pending session."

const followUp = "Then explain the setup scripts.\nInclude the install command."

const headers = { "access-control-allow-origin": "*" }

const editor = (page: Page) => page.locator('[data-component="composer-editor"]')

const submit = (page: Page) => page.locator('[data-action="composer-submit"]')

// A draft on the local project (C:/HadryCode/WorkspacePending) beside one other session tab.
const pendingDraft = {
  name: "WorkspacePending",
  draftID,
  project: { id: projectID, name: "workspace-pending" },
  provider: provider({ id: "pending-model", name: "Pending Model" }),
  sessions: [{ id: otherID, title: "Other session" }],
  createdSessionTitle: "Created workspace session",
} satisfies WorkspaceInput & { draftID: string }

const failFirstCreate = (_: Schema.JsonObject, attempt: number): MockAnswer | undefined =>
  attempt === 1 ? { status: 500, body: { message: "Session creation failed in the fixture" } } : undefined

test.use({
  serviceWorkers: "block",
  viewport: { width: 1280, height: 900 },
  permissions: ["clipboard-read", "clipboard-write"],
})

test("the new session screen does not show session details", async ({ page }) => {
  await openDraft(page, { name: "Summary" })
  await expect(page.getByRole("button", { name: "Session details", exact: true })).toHaveCount(0)
})

test("the dark new session panel exposes no lighter background at its rounded corners", async ({ page }) => {
  await page.setViewportSize({ width: 935, height: 522 })
  await openDraft(page, { name: "PanelCorner", seed: { theme: { id: "oc-2", scheme: "dark" } } })
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "dark")
  const box = await page.locator('[data-component="new-session"]').boundingBox()

  if (!box) throw new Error("New-session panel bounds are unavailable")
  const screenshot = await page.screenshot()

  // Sample the four corner pixels, which lie outside the rounded panel.
  const corners = await page.evaluate(
    async ({ source, points }) => {
      const image = new Image()
      image.src = source
      await image.decode()
      const canvas = document.createElement("canvas")
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext("2d")!
      context.drawImage(image, 0, 0)

      return points.map((point) => Array.from(context.getImageData(point.x, point.y, 1, 1).data))
    },
    {
      source: `data:image/png;base64,${screenshot.toString("base64")}`,
      points: [
        { x: Math.floor(box.x), y: Math.floor(box.y) },
        { x: Math.ceil(box.x + box.width) - 1, y: Math.floor(box.y) },
        { x: Math.floor(box.x), y: Math.ceil(box.y + box.height) - 1 },
        { x: Math.ceil(box.x + box.width) - 1, y: Math.ceil(box.y + box.height) - 1 },
      ],
    },
  )

  expect(corners.filter(([red, green, blue, alpha]) => red > 8 || green > 8 || blue > 8 || alpha !== 255)).toEqual([])
})

test("a pending worktree session shows immediately, keeps its draft, and hands off to the created session", async ({
  page,
}) => {
  const mock = await openWorktreeDraft(page, { ...pendingDraft, createdSessionTitle: "" })
  const preparing = page.locator('[data-component="session-preparing"]')
  const pending = await submitPending(page, mock)
  await expect(preparing.getByRole("heading", { level: 1 })).toHaveText("Session")
  await expect(pending.shimmer).toHaveAttribute("data-active", "true")

  await draftFollowUp(page)
  await expect(submit(page)).toBeDisabled()
  await editor(page).press("Enter")
  await editor(page).press("ControlOrMeta+Enter")
  await page.locator('[data-component="composer"]').dispatchEvent("submit")
  await expect(editor(page)).toHaveText(followUp)
  expect(mock.worktreeRequests.map((request) => request.body)).toEqual([expect.objectContaining({ from: directory })])

  await openSidebarSession(page, "Other session")
  await expectPath(page, sessionHref(otherID))
  await expect(pending.shimmer).toBeHidden()
  await page.keyboard.press("ControlOrMeta+Alt+ArrowLeft")
  await expect(page).toHaveURL(pending.url)
  await expect(pending.message).toHaveAttribute("data-timeline-part-id", `${pending.messageID}:text:0`)
  await expect(pending.shimmer).toHaveAttribute("data-active", "true")
  await expect(editor(page)).toHaveText(followUp)

  await sidebarSessionRow(page, "Other session").click()
  await expectPath(page, sessionHref(otherID))
  await editor(page).fill("Keep focus in this other session")
  await expect(editor(page)).toBeFocused()
  expect(mock.calls).toEqual(["worktree"])
  mock.worktree.resolve({ status: 200, json: { directory: workspace } })
  await expect
    .poll(() => mock.prompts)
    .toEqual([{ sessionID: pending.sessionID, body: expect.objectContaining({ id: pending.messageID, text }) }])
  expect(mock.creates).toEqual([expect.objectContaining({ id: pending.sessionID, location: { directory: workspace } })])
  expect(mock.calls).toEqual(["worktree", "session", "prompt"])
  await expectPath(page, sessionHref(otherID))
  await expect(editor(page)).toHaveText("Keep focus in this other session")
  await expect(editor(page)).toBeFocused()

  const createdRow = sidebarSessionRow(page, "New session")
  await expect(createdRow).toBeVisible()
  await createdRow.click()
  await expect(pending.shimmer).toHaveCount(0)
  await expect(pending.message.locator('[data-slot="user-message-text"]')).toHaveText(text)
  await expect(editor(page)).toHaveText(followUp)
  await expect(createdRow).toHaveAttribute("data-active", "true")
  await submit(page).click()
  await expect
    .poll(() => mock.prompts)
    .toEqual([
      { sessionID: pending.sessionID, body: expect.objectContaining({ id: pending.messageID, text }) },
      { sessionID: pending.sessionID, body: expect.objectContaining({ text: followUp }) },
    ])

  await mock.push([renamed(pending.sessionID)])
  await expect(sidebarSessionRow(page, "Generated session title")).toBeVisible()
  await expect(sidebarSessionRow(page, "Generated session title")).toHaveAttribute("data-active", "true")
})

test("a pending worktree session keeps Session as its mobile title until the generated title arrives", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const mock = await openWorktreeDraft(page, { ...pendingDraft, createdSessionTitle: "" })
  const label = page.locator('[data-slot="mobile-tab-title"]')
  await expect(label).toHaveText("Session")
  const pending = await submitPending(page, mock)
  await expect(
    page.locator('[data-slot="mobile-tabs-trigger"] [data-component="session-progress-indicator-v2"]'),
  ).toBeVisible()
  mock.worktree.resolve({ status: 200, json: { directory: workspace } })
  await expect(pending.shimmer).toHaveCount(0)
  await expect(submit(page)).toBeEnabled()
  await expect(label).toHaveText("Session")
  await mock.push([renamed(pending.sessionID)])
  await expect(label).toHaveText("Generated session title")
})

test("the title and message stay stable through worktree creation", async ({ page }) => {
  const mock = await openWorktreeDraft(page, pendingDraft)
  const pending = await submitPending(page, mock)
  await draftFollowUp(page)
  await editor(page).press("ControlOrMeta+Home")
  const title = page.locator("[data-session-title]").getByRole("heading", { level: 1 })
  const before = await title.boundingBox()
  const messageBefore = await pending.message.boundingBox()

  // Observe painted frames during the handoff, without using frame counts to wait for readiness.
  const observation = await page.evaluateHandle(() => {
    const frames: { title: string | null; message: boolean; draft: string | null }[] = []
    let frame = 0

    const visible = (element: Element | null) =>
      !!element?.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })

    const sample = () => {
      const title = document.querySelector<HTMLElement>("[data-session-title] h1")
      const editor = document.querySelector('[data-component="composer-editor"]')
      frames.push({
        title: visible(title) ? title!.textContent : null,
        message: visible(document.querySelector('[data-component="user-message"]')),
        draft: visible(editor) ? editor!.textContent : null,
      })
      frame = requestAnimationFrame(sample)
    }

    sample()

    return {
      // A frame painted after the synchronous first sample that already shows the created session's title.
      handedOff: () => frames.slice(1).some((frame) => frame.title === "Created workspace session"),
      stop: () => {
        cancelAnimationFrame(frame)

        return frames
      },
    }
  })

  mock.worktree.resolve({ status: 200, json: { directory: workspace } })

  await expect(title).toHaveText("Created workspace session")
  await expect(pending.shimmer).toHaveCount(0)
  await expect(pending.message.locator('[data-slot="user-message-text"]')).toHaveText(text)
  await expect(editor(page)).toHaveText(followUp)
  await expect(editor(page)).toBeFocused()
  // The DOM can reach the final state before the sampler's next frame; wait until a sample has observed it.
  await expect.poll(() => observation.evaluate((observation) => observation.handedOff())).toBe(true)
  const frames = await observation.evaluate((observation) => observation.stop())
  await observation.dispose()
  // At least one painted frame after the handoff, beyond the synchronous first sample.
  expect(frames.slice(1).some((frame) => frame.title === "Created workspace session")).toBe(true)
  expect(
    frames.filter(
      (frame) =>
        !frame.message ||
        frame.draft !== followUp ||
        !["Session", "Created workspace session"].includes(frame.title ?? ""),
    ),
  ).toEqual([])
  const after = await title.boundingBox()
  expect(after?.y).toBe(before?.y)
  expect(after?.height).toBe(before?.height)
  expect(await pending.message.boundingBox()).toEqual(messageBefore)
  await editor(page).pressSequentially("Also: ")
  await expect(editor(page)).toHaveText(`Also: ${followUp}`)
  await expect.poll(() => mock.calls).toEqual(["worktree", "session", "prompt"])
})

for (const row of [
  { failure: "worktree", followUp: true, calls: ["worktree"] },
  { failure: "session", followUp: true, calls: ["worktree", "session"] },
  { failure: "prompt", followUp: true, calls: ["worktree", "session", "prompt", "prompt"] },
  { failure: "worktree", followUp: false, calls: ["worktree"] },
]) {
  test(`a ${row.failure} failure restores the draft (follow-up: ${row.followUp})`, async ({ page }) => {
    const mock = await openWorktreeDraft(page, {
      ...pendingDraft,
      onSessionCreate: row.failure === "session" ? failFirstCreate : undefined,
    })

    const pending = await submitPending(page, mock)

    if (row.followUp) await draftFollowUp(page)

    if (row.failure === "prompt")
      await page.route(`**/api/session/${pending.sessionID}/prompt`, (route) =>
        route.fulfill({ status: 500, json: { message: "Prompt admission failed" }, headers }),
      )

    mock.worktree.resolve(
      row.failure === "worktree"
        ? { status: 500, json: { message: "Worktree creation failed" } }
        : { status: 200, json: { directory: workspace } },
    )

    if (row.failure !== "prompt") await expectPath(page, draftHref(draftID))
    await expect(editor(page)).toHaveText(row.followUp ? `${text}\n\n${followUp}` : text)
    await expect(submit(page)).toBeEnabled()
    await expect(pending.shimmer).toHaveCount(0)
    await expect.poll(() => mock.calls).toEqual(row.calls)
    expect(mock.prompts).toEqual([])

    if (row.followUp) return
    await expect(page.getByText("Failed to create worktree", { exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "New worktree", exact: true })).toBeVisible()
    await expect(pending.message).toHaveCount(0)
    await expect(sidebarSessionRow(page, "New session")).toHaveCount(0)
    expect(mock.creates).toEqual([])
  })
}

test("retains the draft and reuses the created workspace after session creation fails", async ({ page }) => {
  const mock = await openWorktreeDraft(page, { ...pendingDraft, onSessionCreate: failFirstCreate })
  const pending = await submitPending(page, mock)

  mock.worktree.resolve({ status: 200, json: { directory: workspace } })

  await expectPath(page, draftHref(draftID))
  await expect(page.getByText("Failed to create session", { exact: true })).toBeVisible()
  await expect(editor(page)).toHaveText(text)
  await expect(submit(page)).toBeEnabled()
  await expect(page.getByRole("button", { name: "pending-workspace", exact: true })).toBeVisible()
  await expect(pending.shimmer).toHaveCount(0)
  await expect(pending.message).toHaveCount(0)
  expect(mock.creates).toEqual([expect.objectContaining({ id: pending.sessionID, location: { directory: workspace } })])
  expect(mock.calls).toEqual(["worktree", "session"])
  expect(mock.prompts).toEqual([])

  await submit(page).click()

  await expect.poll(() => mock.prompts.length).toBe(1)
  expect(mock.creates).toHaveLength(2)
  expect(mock.creates[1]).toMatchObject({ location: { directory: workspace } })
  expect(mock.prompts[0]).toMatchObject({ sessionID: mock.creates[1]!.id, body: { text } })
  expect(mock.calls).toEqual(["worktree", "session", "session", "prompt"])
  await expectPath(page, sessionHref(String(mock.creates[1]!.id)))
  await expect(page.locator('[data-component="user-message"] [data-slot="user-message-text"]')).toHaveText(text)
})

test("restores the draft after closing and revisiting a pending session that fails", async ({ page }) => {
  const mock = await openWorktreeDraft(page, pendingDraft)
  const pending = await submitPending(page, mock)
  await draftFollowUp(page)

  await page.keyboard.press("ControlOrMeta+w")

  await expectPath(page, sessionHref(otherID))
  await expect(editor(page)).toBeEditable()
  await expect(pending.shimmer).toHaveCount(0)

  await page.goBack()

  await expect(page).toHaveURL(pending.url)
  await expect(pending.message.locator('[data-slot="user-message-text"]')).toHaveText(text)
  await expect(pending.message).toHaveAttribute("data-timeline-part-id", `${pending.messageID}:text:0`)
  await expect(pending.shimmer).toContainText("Creating worktree")
  await expect(pending.shimmer).toHaveAttribute("data-active", "true")
  await expect(editor(page)).toHaveText(followUp)
  expect(mock.calls).toEqual(["worktree"])

  mock.worktree.resolve({ status: 500, json: { message: "Worktree creation failed after revisiting the session" } })

  await expectPath(page, draftHref(draftID))
  await expect(page.getByText("Failed to create worktree", { exact: true })).toBeVisible()
  await expect(editor(page)).toHaveText(`${text}\n\n${followUp}`)
  await expect(submit(page)).toBeEnabled()
  await expect(page.getByRole("button", { name: "New worktree", exact: true })).toBeVisible()
  await expect(page.locator('[data-component="new-session"]')).toBeVisible()
  await expect(pending.message).toHaveCount(0)
  expect(mock.calls).toEqual(["worktree"])
  expect(mock.creates).toEqual([])
  expect(mock.prompts).toEqual([])
})

test("executes a selected slash command after creating its worktree", async ({ page }) => {
  const commands: { sessionID: string; body: unknown }[] = []

  const mock = await openWorktreeDraft(page, {
    ...pendingDraft,
    commands: [{ name: "review", description: "Review changes" }],
    onCommand: (input) => commands.push(input),
  })

  const expanded =
    "Review the latest commit for correctness and regressions. Check the relevant tests and report actionable findings."

  await editor(page).fill("/review")
  const suggestion = page.getByRole("button", { name: "/review Review changes", exact: true })
  await suggestion.click()
  await expect(editor(page)).toHaveText("/review")
  const pending = await submitPending(page, mock, "/review latest commit")
  await draftFollowUp(page)

  mock.worktree.resolve({ status: 200, json: { directory: workspace } })

  await expect
    .poll(() => commands)
    .toEqual([
      {
        sessionID: pending.sessionID,
        body: { name: "review", text: "latest commit", files: [], agents: [], skills: [], delivery: "steer" },
      },
    ])
  // The server owns command expansion; the client receives the expanded inbox item.
  await mock.push([
    {
      id: "evt_workspace_review",
      type: "session.inbox.enqueued",
      created: Date.now(),
      durable: { aggregateID: pending.sessionID, seq: 1, version: 1 },
      data: {
        sessionID: pending.sessionID,
        inboxID: "msg_workspace_review",
        item: { type: "user", payload: { text: expanded }, delivery: "steer" },
      },
    },
  ])
  await expect(pending.shimmer).toHaveCount(0)
  await expect(page.locator('[data-slot="user-message-text"]')).toHaveText(expanded)
  await expect(editor(page)).toHaveText(followUp)
  await expect(submit(page)).toBeEnabled()
  expect(mock.creates).toEqual([expect.objectContaining({ id: pending.sessionID, location: { directory: workspace } })])
  expect(mock.prompts).toEqual([])
})

const accentRoot = "C:/HadryCode/WorkspaceAccent"

const accentWorkspace = `${accentRoot}/.worktrees/feature`

for (const row of [
  { name: "a managed worktree", directory: accentWorkspace, accent: true },
  {
    name: "the main root written with Windows case and separators",
    directory: "c:\\HADRYCODE\\workspaceaccent\\",
    accent: false,
  },
]) {
  test(`workspace accent colors the user message only for ${row.name}`, async ({ page }) => {
    const inventory: WorktreeDirectory[] = [{ directory: accentRoot }, { directory: accentWorkspace, strategy: "git" }]

    const listed = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/worktree" &&
        new URL(response.url()).searchParams.get("projectID") === "proj_workspaceaccent" &&
        response.request().method() === "GET",
    )

    const view = await openSession(page, {
      name: "WorkspaceAccent",
      // The mock answers every location with the session directory while the project stays rooted at main.
      directory: row.directory,
      project: { worktree: accentRoot, canonical: accentRoot },
      provider: provider({ id: "accent-model", name: "Accent Model" }),
      sessions: [
        {
          id: "ses_workspace_accent",
          title: "Workspace accent",
          model: { id: "accent-model", providerID: "opencode" },
        },
      ],
      pageMessages: () => ({
        items: [
          { id: "msg_workspace_accent", type: "user", text: "Check this fixture workspace.", time: { created: 1 } },
        ],
      }),
      worktrees: () => inventory,
      seed: { theme: { id: "oc-2", scheme: "light" } },
    })

    expect((await listed).ok()).toBe(true)
    const composer = page.locator('[data-component="composer"]')
    const send = composer.getByRole("button", { name: "Send", exact: true })
    await expect(composer.locator('[data-action="composer-model"]')).toHaveText("Accent Model")
    await view.editor.fill("Inspect this fixture workspace.")
    await expect(send).toBeEnabled()
    await expectBackground(send, "icon-button-contrast")
    await send.hover()
    await expectBackground(send, "icon-button-contrast")
    await composer.locator('[data-action="composer-model"]').press("Tab")
    await expect(send).toBeFocused()
    await expectBackground(send, "icon-button-contrast")
    const message = page.locator('[data-slot="user-message-text"]')
    await expect(message).toHaveText("Check this fixture workspace.")
    await expectToken(message, "background-color", row.accent ? "--v2-background-bg-accent" : "--v2-blue-100")
    await expectToken(message, "color", row.accent ? "--v2-text-text-contrast" : "--v2-blue-700")

    if (!row.accent) return

    const url = page.url()

    const refreshed = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/worktree" && response.request().method() === "GET",
    )

    await view.push([
      {
        id: "evt_accent_inventory",
        created: 1700000001000,
        type: "worktree.updated",
        data: { projectID: "proj_workspaceaccent" },
      },
    ])
    expect((await refreshed).ok()).toBe(true)
    await expect(page).toHaveURL(url)
    await expect(view.editor).toHaveText("Inspect this fixture workspace.")
    await expectBackground(send, "icon-button-contrast")
    await view.push([
      {
        id: "evt_accent_running",
        created: 1700000002000,
        type: "session.execution.started",
        durable: { aggregateID: "ses_workspace_accent", seq: 1, version: 1 },
        data: { sessionID: "ses_workspace_accent" },
      },
    ])
    await view.editor.fill("")
    const stop = composer.getByRole("button", { name: "Stop", exact: true })
    await expect(stop).toBeEnabled()
    await expectBackground(stop, "icon-button-contrast")
  })
}

function renamed(sessionID: string): HadryCodeEvent {
  return {
    id: "evt_generated_title",
    type: "session.renamed",
    created: Date.now(),
    location: { directory: workspace },
    durable: { aggregateID: sessionID, seq: 1, version: 1 },
    data: { sessionID, title: "Generated session title" },
  }
}

async function draftFollowUp(page: Page) {
  await editor(page).pressSequentially("!")
  await expect(editor(page)).toHaveText("!")
  await expect(editor(page)).toHaveAttribute("dir", "auto")
  await editor(page).fill("")
  await page.evaluate((text) => navigator.clipboard.writeText(text), followUp)
  await editor(page).press("ControlOrMeta+V")
  await expect(editor(page)).toHaveText(followUp)
}

test("the new session composer offers changing the folder but no project delete button", async ({ page }) => {
  await openDraft(page, { name: "ComposerProjectActions", provider: provider() })
  const path = page.locator('[data-slot="new-session-project-path"]')
  await expect(path).toBeVisible()
  const actions = path.locator("xpath=..")
  await expect(actions.getByRole("button")).toHaveCount(1)
  await expect(actions.getByRole("button", { name: "Change project folder", exact: true })).toBeVisible()
  await expect(page.locator('[data-action="new-session-remove-project"]')).toHaveCount(0)
  await expect(page.locator('[data-component="new-session"] [title="Remove project"]')).toHaveCount(0)
})

test("the project selector confirms before deleting a project and switches to the next one", async ({ page }) => {
  const target = "C:/HadryCode/DeleteTarget"
  const keep = "C:/HadryCode/KeepTarget"
  const deleted: string[] = []
  const removed: string[] = []

  page.on("request", (request) => {
    const path = new URL(request.url()).pathname

    if (request.method() === "DELETE" && /^\/api\/session\/[^/]+$/.test(path)) deleted.push(path.split("/").at(-1)!)
  })

  await openDraft(page, {
    name: "DeleteTarget",
    provider: provider(),
    project: { id: "proj_delete_target", name: "DeleteTarget" },
    sessions: [{ id: "ses_delete_target", title: "Target session", directory: target }],
    projects: () => [
      project({ id: "proj_delete_target", directory: target, name: "DeleteTarget" }),
      project({ id: "proj_keep_target", directory: keep, name: "KeepTarget" }),
    ],
    onSessionRemove: (id) => removed.push(id),
    seed: {
      projects: { local: [{ worktree: target, expanded: true }, { worktree: keep, expanded: true }] },
      lastProject: { local: target },
    },
  })

  await expandSidebarProject(page, "DeleteTarget")
  await expect(sidebarSessionRow(page, "Target session")).toBeVisible()
  const trigger = page.locator('[data-action="prompt-project"]')
  await expect(trigger).toHaveText("DeleteTarget")
  await expect(page.locator('[data-slot="new-session-project-path"]')).toHaveText(target)

  const openRemove = async () => {
    await trigger.click()
    const menu = page.locator("#prompt-project-menu")
    await expect(menu).toBeVisible()
    const option = menu.locator('[data-option-key^="project:"]').filter({ hasText: "DeleteTarget" })
    await expect(option).toBeVisible()
    const remove = option.locator("xpath=..").locator('[data-action="prompt-project-remove"]')
    await expect(remove).toHaveAttribute("aria-label", "Remove project")
    await remove.click()

    return menu
  }

  const menu = await openRemove()
  const dialog = page.getByRole("dialog", { name: "Delete project", exact: true })
  await expect(dialog).toBeVisible()
  await expect(menu).toBeHidden()
  await expect(dialog.getByText('Delete "DeleteTarget"?', { exact: true })).toBeVisible()
  await expect(
    dialog.getByText(
      "This removes the project from the sidebar and deletes its sessions. Files on your computer are not deleted.",
      { exact: true },
    ),
  ).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toHaveText("DeleteTarget")
  await expect(page.locator('[data-slot="new-session-project-path"]')).toHaveText(target)
  await expect(sidebarProjectRow(page, "DeleteTarget")).toBeVisible()
  expect(deleted).toEqual([])
  expect(removed).toEqual([])

  await openRemove()
  await dialog.getByRole("button", { name: "Delete project", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toHaveText("KeepTarget")
  await expect(page.locator('[data-slot="new-session-project-path"]')).toHaveText(keep)
  await expect.poll(() => removed).toEqual(["ses_delete_target"])
  expect(deleted).toEqual(["ses_delete_target"])
  await expect(sidebarProjectRow(page, "DeleteTarget")).toHaveCount(0)
  await expect(sidebarSessionRow(page, "Target session")).toHaveCount(0)
  await expect(sidebarProjectRow(page, "KeepTarget")).toBeVisible()
})

test("the sidebar project actions confirm before deleting a project and close its sessions", async ({ page }) => {
  const target = "C:/HadryCode/DeleteSidebar"
  const keep = "C:/HadryCode/KeepSidebar"
  const deleted: string[] = []
  const removed: string[] = []

  page.on("request", (request) => {
    const path = new URL(request.url()).pathname

    if (request.method() === "DELETE" && /^\/api\/session\/[^/]+$/.test(path)) deleted.push(path.split("/").at(-1)!)
  })

  await openSession(page, {
    name: "DeleteSidebar",
    provider: provider(),
    project: { id: "proj_delete_sidebar", name: "DeleteSidebar" },
    sessions: [
      { id: "ses_delete_sidebar", title: "Sidebar target", directory: target },
      { id: "ses_keep_sidebar", title: "Sidebar keep", directory: keep, projectID: "proj_keep_sidebar" },
    ],
    projects: () => [
      project({ id: "proj_delete_sidebar", directory: target, name: "DeleteSidebar" }),
      project({ id: "proj_keep_sidebar", directory: keep, name: "KeepSidebar" }),
    ],
    onSessionRemove: (id) => removed.push(id),
    seed: {
      projects: { local: [{ worktree: target, expanded: true }, { worktree: keep, expanded: true }] },
      lastProject: { local: target },
    },
  })

  await expandSidebarProject(page, "DeleteSidebar")
  await expandSidebarProject(page, "KeepSidebar")
  await openSidebarProjectMenu(page, "DeleteSidebar")
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["Rename", "Delete project"])
  await page.getByRole("menuitem", { name: "Delete project", exact: true }).click()

  const dialog = page.getByRole("dialog", { name: "Delete project", exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Delete "DeleteSidebar"?', { exact: true })).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(sidebarProjectRow(page, "DeleteSidebar")).toBeVisible()
  await expect(sidebarSessionRow(page, "Sidebar target")).toBeVisible()
  expect(deleted).toEqual([])
  expect(removed).toEqual([])
  await expectPath(page, sessionHref("ses_delete_sidebar"))

  const row = sidebarProjectRow(page, "DeleteSidebar")
  await row.locator('[data-action="sidebar-project-toggle"]').hover()
  const deleteButton = row.locator('[data-action="sidebar-project-delete"]')
  await expect(deleteButton).toHaveAttribute("aria-label", "Delete project")
  await deleteButton.click()
  const confirm = page.getByRole("dialog", { name: "Delete project", exact: true })
  await expect(confirm).toBeVisible()
  await expect(confirm.getByText('Delete "DeleteSidebar"?', { exact: true })).toBeVisible()
  await confirm.getByRole("button", { name: "Delete project", exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await expectPath(page, sessionHref("ses_keep_sidebar"))
  await expect.poll(() => removed).toEqual(["ses_delete_sidebar"])
  expect(deleted).toEqual(["ses_delete_sidebar"])
  await expect(sidebarProjectRow(page, "DeleteSidebar")).toHaveCount(0)
  await expect(sidebarSessionRow(page, "Sidebar target")).toHaveCount(0)
  await expect(sidebarProjectRow(page, "KeepSidebar")).toBeVisible()
  await expect(sidebarSessionRow(page, "Sidebar keep")).toBeVisible()
})

test("the default HadryCode project cannot be deleted and clears its conversations only after confirmation", async ({ page }) => {
  const defaultDirectory = "C:/HadryCode/HadryCode Project"
  const other = "C:/HadryCode/OtherProject"
  const deleted: string[] = []
  const removed: string[] = []

  page.on("request", (request) => {
    const path = new URL(request.url()).pathname

    if (request.method() === "DELETE" && /^\/api\/session\/[^/]+$/.test(path)) deleted.push(path.split("/").at(-1)!)
  })

  await openDraft(page, {
    name: "HadryCode Project",
    directory: defaultDirectory,
    provider: provider(),
    project: { id: "proj_hadrycode_default", name: "" },
    sessions: [
      { id: "ses_default_one", title: "Default one", directory: defaultDirectory },
      { id: "ses_default_two", title: "Default two", directory: defaultDirectory },
      { id: "ses_other_keep", title: "Other keep", directory: other, projectID: "proj_other" },
    ],
    projects: () => [
      project({ id: "proj_hadrycode_default", directory: defaultDirectory, name: "" }),
      project({ id: "proj_other", directory: other, name: "OtherProject" }),
    ],
    onSessionRemove: (id) => removed.push(id),
    seed: {
      projects: { local: [{ worktree: defaultDirectory, expanded: true }, { worktree: other, expanded: true }] },
      lastProject: { local: defaultDirectory },
    },
  })

  const trigger = page.locator('[data-action="prompt-project"]')
  await expect(trigger).toHaveText("HadryCode Project")
  await expect(page.locator('[data-slot="new-session-project-path"]')).toHaveText(defaultDirectory)

  await openSidebarProjectMenu(page, "HadryCode Project")
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["Rename", "Delete all conversations"])
  await expect(page.getByRole("menuitem", { name: "Delete project", exact: true })).toHaveCount(0)
  await page.getByRole("menuitem", { name: "Delete all conversations", exact: true }).click()

  const dialog = page.getByRole("dialog", { name: "Delete all conversations", exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Delete all conversations in "HadryCode Project"?', { exact: true })).toBeVisible()
  await expect(
    dialog.getByText(
      "This deletes every conversation in this project. The project itself stays in the sidebar, and files on your computer are not deleted.",
      { exact: true },
    ),
  ).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(sidebarSessionRow(page, "Default one")).toBeVisible()
  await expect(sidebarSessionRow(page, "Default two")).toBeVisible()
  expect(deleted).toEqual([])
  expect(removed).toEqual([])
  await expect(
    sidebarProjectRow(page, "HadryCode Project").locator('[data-action="sidebar-project-delete"]'),
  ).toHaveCount(0)

  await openSidebarProjectMenu(page, "HadryCode Project")
  await page.getByRole("menuitem", { name: "Delete all conversations", exact: true }).click()
  const confirm = page.getByRole("dialog", { name: "Delete all conversations", exact: true })
  await expect(confirm).toBeVisible()
  await confirm.getByRole("button", { name: "Delete all conversations", exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await expect.poll(() => removed.toSorted()).toEqual(["ses_default_one", "ses_default_two"])
  expect(deleted.toSorted()).toEqual(["ses_default_one", "ses_default_two"])
  await expect(sidebarSessionRow(page, "Default one")).toHaveCount(0)
  await expect(sidebarSessionRow(page, "Default two")).toHaveCount(0)
  await expect(sidebarProjectRow(page, "HadryCode Project")).toBeVisible()
  await expect(sidebarSessionRow(page, "Other keep")).toBeVisible()

  await trigger.click()
  const menu = page.locator("#prompt-project-menu")
  await expect(menu).toBeVisible()
  const defaultOption = menu.locator('[data-option-key^="project:"]').filter({ hasText: "HadryCode Project" })
  await expect(defaultOption).toBeVisible()
  await expect(defaultOption.locator("xpath=..").locator('[data-action="prompt-project-remove"]')).toHaveCount(0)
  const otherOption = menu.locator('[data-option-key^="project:"]').filter({ hasText: "OtherProject" })
  await expect(otherOption.locator("xpath=..").locator('[data-action="prompt-project-remove"]')).toHaveCount(1)
  await expect(menu.locator('[data-action="prompt-project-remove"]')).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(menu).toBeHidden()
  await expect(sidebarProjectRow(page, "HadryCode Project")).toBeVisible()
  await expect(page.locator('[data-action="new-session-remove-project"]')).toHaveCount(0)
})

async function submitPending(page: Page, mock: Awaited<ReturnType<typeof openWorktreeDraft>>, prompt = text) {
  await editor(page).fill(prompt)
  await expect(submit(page)).toBeEnabled()
  await submit(page).click()
  const sessionPath = sessionHref("")
  await expect(page).toHaveURL((url) => url.pathname.startsWith(sessionPath) && /\/ses_[^/]+$/.test(url.pathname))
  const url = page.url()
  const sessionID = new URL(url).pathname.slice(sessionPath.length)
  const preparing = page.locator('[data-component="session-preparing"]')
  const message = page.locator('[data-component="user-message"]')
  const shimmer = preparing.getByRole("status").locator('[data-component="text-shimmer"]')
  await expect(preparing.getByRole("heading", { level: 1 })).toHaveText("Session")
  await expect(editor(page)).toBeEditable()
  await expect(submit(page)).toBeDisabled()
  await expect(preparing.locator('[data-component="user-message"]')).toHaveCount(1)
  await expect(message.locator('[data-slot="user-message-text"]')).toHaveText(prompt)
  await expect(message).toHaveAttribute("data-timeline-part-id", /^.+:text:0$/)
  const messageID = (await message.getAttribute("data-timeline-part-id"))!.replace(/:text:0$/, "")
  await expect(shimmer).toContainText("Creating worktree")
  await expect(shimmer).toHaveAttribute("data-active", "true")
  await expect.poll(() => mock.calls).toEqual(["worktree"])
  // Worktrees are created by project, without a location.
  expect(mock.worktreeRequests.map((request) => request.url.searchParams.has("location[directory]"))).toEqual([false])
  expect(mock.worktreeRequests.map((request) => request.body)).toEqual([expect.objectContaining({ projectID })])
  expect(mock.creates).toEqual([])
  expect(mock.prompts).toEqual([])

  return { url, sessionID, messageID, message, shimmer }
}

// Resolves semantic colors through the browser, without reproducing the button's gradient.
async function expectBackground(element: Locator, token: string) {
  const color = await element.evaluate((element, token) => {
    const probe = document.createElement("span")
    probe.hidden = true
    probe.style.backgroundColor = `var(--v2-background-bg-${token})`
    element.append(probe)
    const color = getComputedStyle(probe).backgroundColor
    probe.remove()

    return color
  }, token)

  await expect(element).toHaveCSS("background-image", new RegExp(color.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
}

async function expectToken(element: Locator, property: string, token: string) {
  const color = await element.evaluate((element, token) => {
    const probe = document.createElement("span")
    probe.hidden = true
    probe.style.color = `var(${token})`
    element.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()

    return color
  }, token)

  await expect(element).toHaveCSS(property, color)
}
