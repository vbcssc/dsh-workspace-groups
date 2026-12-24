import { Context } from "@deepseek-ai/cordis"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { apply as applyHost } from "../src/index.ts"
import { GroupError, type GroupCommand, type GroupState } from "../src/protocol.ts"
import {
  createUserMessagePromoter, isUserPromptEvent, registerUserMessagePromotion, userPromptMessageIds,
  type PromptActivityEvent, type PromotionStore,
} from "../src/session-promotion.ts"

function stateWithWorkspace(): GroupState {
  return {
    version: 1, revision: 2,
    workspaces: { w1: { groups: [{ id: "g1", name: "A", sessionIds: ["s1"], order: ["s1"], orderAt: 10 }] } },
  }
}

function contextWithWorkspace(list: readonly { readonly id: string; readonly sessionIds: readonly string[] }[]): Context {
  const ctx = new Context()
  ctx.provide("workspaceRegistry", { list: () => list } as never)
  return ctx
}

let nextPromptId = 0
const promptId = (): string => `message-${++nextPromptId}`

const userMessage = (kind: string = "user", id: string = promptId()): PromptActivityEvent => ({
  type: "user/message", data: { id, source: { kind } },
})

const inboxMessages = (...messages: readonly { readonly id: string; readonly kind?: string | undefined }[]): PromptActivityEvent => ({
  type: "agent/inbox/spliced",
  data: { inserted: messages.map(message => ({ id: message.id, source: message.kind === undefined ? {} : { kind: message.kind } })) },
})

const inboxSplice = (...kinds: readonly (string | undefined)[]): PromptActivityEvent =>
  inboxMessages(...kinds.map(kind => ({ id: promptId(), ...(kind === undefined ? {} : { kind }) })))

function createStore(state: GroupState = stateWithWorkspace()) {
  const apply = vi.fn(async (command: GroupCommand) => {
    if (command.type === "session.promote" && command.workspaceId !== "w1") {
      throw new GroupError("unknown_workspace", "unknown workspace")
    }
    return state
  })
  const store: PromotionStore = { getState: () => state, apply }
  return { store, apply }
}

describe("isUserPromptEvent", () => {
  it("accepts only a direct user-authored user/message", () => {
    expect(isUserPromptEvent(userMessage())).toBe(true)
    expect(isUserPromptEvent(userMessage("model"))).toBe(false)
    expect(isUserPromptEvent(userMessage("tool"))).toBe(false)
    expect(isUserPromptEvent(userMessage("retry"))).toBe(false)
    expect(isUserPromptEvent(userMessage("goal"))).toBe(false)
    expect(isUserPromptEvent({ type: "assistant/message", data: { id: "m", source: { kind: "user" } } })).toBe(false)
    expect(isUserPromptEvent({ type: "user/message", data: { id: "m" } })).toBe(false)
    expect(isUserPromptEvent({ type: "user/message", data: { source: { kind: "user" } } })).toBe(false)
    expect(isUserPromptEvent({ type: "user/message", data: { id: "", source: { kind: "user" } } })).toBe(false)
    expect(isUserPromptEvent({ type: "user/message" })).toBe(false)
  })

  it("accepts the earlier inbox admission event only when it inserts a direct user message", () => {
    expect(isUserPromptEvent(inboxSplice("user"))).toBe(true)
    expect(isUserPromptEvent(inboxSplice("user", "model"))).toBe(true)
    expect(isUserPromptEvent(inboxSplice("retry"))).toBe(false)
    expect(isUserPromptEvent(inboxSplice("goal"))).toBe(false)
    expect(isUserPromptEvent(inboxSplice("model", "tool", undefined))).toBe(false)
    expect(isUserPromptEvent(inboxSplice())).toBe(false)
    expect(isUserPromptEvent({ type: "agent/inbox/spliced", data: { inserted: "user" as never } })).toBe(false)
    expect(isUserPromptEvent({ type: "agent/inbox/spliced", data: { source: { kind: "user" } } })).toBe(false)
    expect(isUserPromptEvent({ type: "agent/inbox/spliced" })).toBe(false)
    // A splice without a stable message id cannot be deduplicated safely.
    expect(isUserPromptEvent({ type: "agent/inbox/spliced", data: { inserted: [{ source: { kind: "user" } }] } })).toBe(false)
    expect(userPromptMessageIds(inboxSplice("user"))).toEqual([expect.stringMatching(/^message-/)])
  })
})

describe("createUserMessagePromoter", () => {
  it("promotes the sending session in the workspace that lists it after the store is ready", async () => {
    let release: () => void = () => {}
    const ready = new Promise<void>((resolve) => { release = resolve })
    const { store, apply } = createStore()
    const listener = createUserMessagePromoter(contextWithWorkspace([{ id: "w1", sessionIds: ["s1"] }]), store, { ready })
    listener({ id: "s1" }, userMessage())
    await Promise.resolve()
    expect(apply).not.toHaveBeenCalled()
    release()
    await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(1))
    expect(apply).toHaveBeenCalledWith({ type: "session.promote", workspaceId: "w1", sessionId: "s1" })
  })

  it("promotes immediately on inbox admission without waiting for a user/message append", async () => {
    const { store, apply } = createStore()
    const listener = createUserMessagePromoter(contextWithWorkspace([{ id: "w1", sessionIds: ["s1"] }]), store)
    listener({ id: "s1" }, inboxSplice("user"))
    await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(1))
    expect(apply).toHaveBeenCalledWith({ type: "session.promote", workspaceId: "w1", sessionId: "s1" })
    // Neither automated inbox insertion nor a later model/tool append promotes again.
    listener({ id: "s1" }, inboxSplice("goal"))
    listener({ id: "s1" }, userMessage("model"))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it("deduplicates admission, the later user/message append, and an interrupted-turn requeue by message id", async () => {
    const { store, apply } = createStore()
    const listener = createUserMessagePromoter(contextWithWorkspace([{ id: "w1", sessionIds: ["s1"] }]), store)
    const admitted = inboxMessages({ id: "m-dedupe-1", kind: "user" })
    listener({ id: "s1" }, admitted)
    await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(1))
    // The same admitted message is requeued after an interrupted turn, then appended at model step start.
    listener({ id: "s1" }, admitted)
    listener({ id: "s1" }, userMessage("user", "m-dedupe-1"))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(apply).toHaveBeenCalledTimes(1)
    listener({ id: "s1" }, inboxMessages({ id: "m-dedupe-2", kind: "user" }))
    await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(2))
  })

  it("ignores non-user events, malformed subjects, and sessions outside every workspace", async () => {
    const { store, apply } = createStore()
    const listener = createUserMessagePromoter(contextWithWorkspace([{ id: "w1", sessionIds: ["s1"] }]), store)
    listener({ id: "s1" }, userMessage("model"))
    listener({ id: "s1" }, { type: "assistant/message" })
    listener({ id: "" }, userMessage())
    listener({ id: "not-listed" }, userMessage())
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(apply).not.toHaveBeenCalled()
  })

  it("does not create group state for a workspace with no stored groups", async () => {
    const state: GroupState = { version: 1, revision: 0, workspaces: {} }
    const { store, apply } = createStore(state)
    const listener = createUserMessagePromoter(contextWithWorkspace([{ id: "w2", sessionIds: ["s1"] }]), store)
    listener({ id: "s1" }, userMessage())
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(apply).not.toHaveBeenCalled()
  })

  it("swallows an unknown-workspace race and logs other write failures without rejecting", async () => {
    const log = vi.fn()
    const state = stateWithWorkspace()
    const raceStore: PromotionStore = { getState: () => ({ ...state, workspaces: { w1: state.workspaces["w1"]! } }), apply: vi.fn(async () => { throw new GroupError("unknown_workspace", "gone") }) }
    const race = createUserMessagePromoter(contextWithWorkspace([{ id: "w1", sessionIds: ["s1"] }]), raceStore, { log })
    race({ id: "s1" }, userMessage())
    await vi.waitFor(() => expect(raceStore.apply).toHaveBeenCalledTimes(1))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(log).not.toHaveBeenCalled()

    const brokenStore: PromotionStore = { getState: () => state, apply: vi.fn(async () => { throw new Error("disk full") }) }
    const broken = createUserMessagePromoter(contextWithWorkspace([{ id: "w1", sessionIds: ["s1"] }]), brokenStore, { log })
    expect(() => broken({ id: "s1" }, userMessage())).not.toThrow()
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith("workspace-groups: failed to promote session on user message (disk full)"))
  })

  it("registers and removes the listener through ctx.on", () => {
    const ctx = contextWithWorkspace([{ id: "w1", sessionIds: ["s1"] }])
    const { store } = createStore()
    const stop = registerUserMessagePromotion(ctx, store)
    expect(typeof stop).toBe("function")
    stop()
  })
})

describe("host promotion wiring", () => {
  it("persists a promotion when the Host bus publishes a direct user message", async () => {
    const dir = await mkdtemp(join(tmpdir(), "workspace-groups-promote-"))
    const path = join(dir, "state.json")
    await writeFile(path, JSON.stringify(stateWithWorkspace(), null, 2), "utf8")
    const ctx = new Context()
    ctx.provide("workspaceRegistry", { list: () => [{ id: "w1", sessionIds: ["s1"] }] } as never)
    const fiber = await ctx.plugin({
      name: "workspace-groups-host-promotion-under-test",
      apply(child) { applyHost(child, { path }) },
    })
    try {
      ctx.emit("session/event", { id: "s1" }, userMessage())
      await vi.waitFor(async () => {
        const disk = JSON.parse(await readFile(path, "utf8")) as GroupState
        expect(disk.workspaces["w1"]?.promoted?.["s1"]).toEqual(expect.any(Number))
        expect(disk.workspaces["w1"]?.groups[0]?.order).toEqual(["s1"])
        expect(disk.workspaces["w1"]?.groups[0]?.orderAt).toBe(10)
      })
    } finally {
      await fiber.dispose()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("persists a promotion from the inbox admission event before any user/message is appended", async () => {
    const dir = await mkdtemp(join(tmpdir(), "workspace-groups-promote-inbox-"))
    const path = join(dir, "state.json")
    await writeFile(path, JSON.stringify(stateWithWorkspace(), null, 2), "utf8")
    const ctx = new Context()
    ctx.provide("workspaceRegistry", { list: () => [{ id: "w1", sessionIds: ["s1"] }] } as never)
    const fiber = await ctx.plugin({
      name: "workspace-groups-host-inbox-promotion-under-test",
      apply(child) { applyHost(child, { path }) },
    })
    try {
      ctx.emit("session/event", { id: "s1" }, inboxSplice("user"))
      await vi.waitFor(async () => {
        const disk = JSON.parse(await readFile(path, "utf8")) as GroupState
        expect(disk.workspaces["w1"]?.promoted?.["s1"]).toEqual(expect.any(Number))
        expect(disk.workspaces["w1"]?.groups[0]?.order).toEqual(["s1"])
        expect(disk.workspaces["w1"]?.groups[0]?.orderAt).toBe(10)
      })
    } finally {
      await fiber.dispose()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
