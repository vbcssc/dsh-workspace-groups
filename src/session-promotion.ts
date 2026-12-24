/**
 * Host-side promotion on a real user prompt. Sending a message records the
 * session as recently promoted so the sidebar can lift it to the front of its
 * section without waiting for a manual drop or relying on updatedAt.
 */
import type { Context } from "@deepseek-ai/cordis"
import { GroupError, type GroupCommand, type GroupState } from "./protocol.ts"

/** Message source metadata carried by user-role messages. */
export interface PromptMessageSource {
  readonly kind?: string | undefined
}

/** User-role message fields carried by inbox splices and user/message events. */
export interface PromptActivityMessage {
  readonly id?: string | undefined
  readonly source?: PromptMessageSource | undefined
}

/** Session event surface consumed from the live Host session store. */
export interface PromptActivityEvent {
  readonly type: string
  readonly data?: {
    readonly id?: string | undefined
    readonly source?: PromptMessageSource | undefined
    readonly inserted?: readonly PromptActivityMessage[] | undefined
  } | undefined
}

/** Subset of the Host Session object needed to name the event subject. */
export interface PromptActivitySession {
  readonly id: string
}

declare module "@deepseek-ai/cordis" {
  interface Events {
    "session/event"(session: PromptActivitySession, event: PromptActivityEvent): void
  }
}

/** Durable store face used by the promoter. */
export interface PromotionStore {
  getState(): GroupState
  apply(command: GroupCommand): Promise<GroupState>
}

/** Bounded memory of admitted user message ids, preventing requeue/append duplicates. */
const MAX_REMEMBERED_PROMPTS = 4096

interface WorkspaceMembership {
  readonly id: string
  readonly sessionIds: readonly string[]
}

interface WorkspaceRegistryLike {
  list(): readonly WorkspaceMembership[]
}

/** Optional readiness and diagnostics for the asynchronous promotion. */
export interface PromoterOptions {
  readonly ready?: Promise<void> | undefined
  readonly log?: ((message: string) => void) | undefined
}

function isDirectUserSource(source: PromptMessageSource | undefined): boolean {
  return typeof source === "object" && source !== null && source.kind === "user"
}

function directUserMessageId(message: PromptActivityMessage | undefined): string | undefined {
  if (typeof message !== "object" || message === null) return undefined
  if (!isDirectUserSource(message.source)) return undefined
  return typeof message.id === "string" && message.id !== "" ? message.id : undefined
}

/**
 * Message ids announced as direct human prompts by one session event. The
 * earliest signal is agent/inbox/spliced: the Agent appends it when it admits
 * the user's prompt into its inbox, before the turn reaches a model step and
 * appends user/message with the same message id. Automated user-role messages,
 * retry placeholders, goal continuations, claim removals, and malformed rows
 * yield no ids.
 * @param event - session/event payload.
 * @returns stable ids of the direct user-authored messages carried by the event.
 */
export function userPromptMessageIds(event: PromptActivityEvent): readonly string[] {
  if (event.type === "user/message") {
    const id = directUserMessageId(event.data)
    return id === undefined ? [] : [id]
  }
  if (event.type !== "agent/inbox/spliced") return []
  const inserted = event.data?.inserted
  if (!Array.isArray(inserted)) return []
  const ids: string[] = []
  for (const message of inserted) {
    const id = directUserMessageId(message)
    if (id !== undefined) ids.push(id)
  }
  return ids
}

/**
 * Whether an event announces a direct human prompt rather than a model, tool,
 * system, or automated user-role message.
 * @param event - session/event payload.
 * @returns true when the event inserts or appends a direct user-authored message.
 */
export function isUserPromptEvent(event: PromptActivityEvent): boolean {
  return userPromptMessageIds(event).length > 0
}

function readRegistry(ctx: Context): WorkspaceRegistryLike | undefined {
  const service: unknown = ctx.get("workspaceRegistry")
  if (typeof service !== "object" || service === null) return undefined
  const registry = service as { list?: unknown }
  return typeof registry.list === "function" ? registry as WorkspaceRegistryLike : undefined
}

/**
 * Build the session/event listener that promotes a session when its user sends
 * a prompt. It reacts at inbox admission, before the model step that appends
 * user/message. Events are synchronous; the durable write runs detached and
 * never rejects into the session append path.
 * @param ctx - Host context carrying workspaceRegistry at event time.
 * @param store - durable group store.
 * @param options - initial-load gate and warning sink.
 * @returns the listener to register on session/event.
 */
export function createUserMessagePromoter(
  ctx: Context,
  store: PromotionStore,
  options: PromoterOptions = {},
): (session: PromptActivitySession, event: PromptActivityEvent) => void {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const remembered = new Set<string>()
  return (session, event) => {
    const promptIds = userPromptMessageIds(event)
    if (promptIds.length === 0) return
    const sessionId = typeof session?.id === "string" ? session.id : ""
    if (sessionId === "") return
    // Inbox admission records the message id; the later user/message append and
    // an interrupted-turn requeue carry the same id and must not promote again.
    const freshIds = promptIds.filter(id => !remembered.has(id))
    if (freshIds.length === 0) return
    for (const id of freshIds) {
      remembered.add(id)
      if (remembered.size > MAX_REMEMBERED_PROMPTS) {
        const oldest = remembered.values().next().value
        if (oldest !== undefined) remembered.delete(oldest)
      }
    }
    void (async () => {
      try {
        if (options.ready !== undefined) await options.ready
        const workspaceId = readRegistry(ctx)?.list().find(workspace => workspace.sessionIds.includes(sessionId))?.id
        if (workspaceId === undefined) return
        // Natural recency already leads sections without any stored group state; avoid creating a record for them.
        if (store.getState().workspaces[workspaceId] === undefined) return
        await store.apply({ type: "session.promote", workspaceId, sessionId })
      } catch (error) {
        if (error instanceof GroupError && error.code === "unknown_workspace") return
        log(`workspace-groups: failed to promote session on user message (${error instanceof Error ? error.message : String(error)})`)
      }
    })()
  }
}

/**
 * Register the promoter on the Host event bus for the lifetime of this plugin.
 * @param ctx - Host root context.
 * @param store - durable group store.
 * @param options - initial-load gate and warning sink.
 * @returns disposer removing the session/event listener.
 */
export function registerUserMessagePromotion(
  ctx: Context,
  store: PromotionStore,
  options: PromoterOptions = {},
): () => void {
  const listener = createUserMessagePromoter(ctx, store, options)
  return ctx.on("session/event", listener)
}
