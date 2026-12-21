/** Host-side durable group document: load, quarantine, serialized atomic writes. */
import { randomBytes } from "node:crypto"
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, isAbsolute, join } from "node:path"
import { emptyState, parseState, reduce, type GroupCommand, type GroupState } from "./protocol.ts"

/** Minimal logger face the store needs. */
export interface StoreLogger {
  warn(message: string): void
}

/**
 * Resolve the dsh home directory.
 * @param env - environment carrying optional DSH_HOME.
 * @returns absolute dsh home path.
 */
export function dshHome(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env["DSH_HOME"]
  if (raw !== undefined && raw.trim() !== "") {
    const trimmed = raw.trim()
    if (trimmed === "~") return homedir()
    if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) return join(homedir(), trimmed.slice(2))
    return isAbsolute(trimmed) ? trimmed : join(process.cwd(), trimmed)
  }
  return join(homedir(), ".dsh")
}

/**
 * Default state document path: `$DSH_HOME/plugin-data/dsh-workspace-groups/state.json`.
 * @param env - environment carrying optional DSH_HOME.
 * @returns absolute path.
 */
export function defaultStatePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(dshHome(env), "plugin-data", "dsh-workspace-groups", "state.json")
}

/** @returns a fresh stable group id. */
export function newGroupId(): string {
  return `g_${randomBytes(6).toString("hex")}`
}

function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT"
}

function stampOf(info: { mtimeMs: number; size: number }): string {
  return `${info.mtimeMs}:${info.size}`
}

/** File-backed group state with serialized read-reduce-write cycles. */
export class GroupStore {
  private state: GroupState = emptyState()
  private queue: Promise<void> = Promise.resolve()
  private stamp: string | null = null
  private opened: Promise<void> | undefined

  /** @param path - state document path. @param logger - optional warnings sink. @param makeId - group id factory. */
  constructor(
    private readonly path: string,
    private readonly logger?: StoreLogger,
    private readonly makeId: () => string = newGroupId,
  ) {}

  /** Load the document once; resolves even when the file is missing or corrupt. */
  open(): Promise<void> {
    this.opened ??= this.openOnce()
    return this.opened
  }

  private async openOnce(): Promise<void> {
    try {
      await mkdir(dirname(this.path), { recursive: true })
    } catch (error) {
      this.logger?.warn(`workspace-groups: cannot create state directory (${String(error)})`)
    }
    await this.loadFromDisk(true)
  }

  /** @returns the latest loaded/applied state. */
  getState(): GroupState {
    return this.state
  }

  /**
   * Apply one command after reloading external changes; the cycle is queued.
   * @param command - validated command.
   * @returns the applied state.
   */
  apply(command: GroupCommand): Promise<GroupState> {
    const run = this.queue.then(() => this.applyQueued(command))
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  private async applyQueued(command: GroupCommand): Promise<GroupState> {
    await this.loadFromDisk(false)
    const next = reduce(this.state, command, this.makeId)
    await this.write(next)
    this.state = next
    return next
  }

  private async loadFromDisk(initial: boolean): Promise<void> {
    let text: string
    let info: { mtimeMs: number; size: number }
    try {
      const [fileText, fileInfo] = await Promise.all([readFile(this.path, "utf8"), stat(this.path)])
      text = fileText
      info = fileInfo
    } catch (error) {
      if (isEnoent(error)) {
        if (initial) {
          this.state = emptyState()
          this.stamp = null
        }
        return
      }
      this.logger?.warn(`workspace-groups: cannot read state file (${String(error)})`)
      return
    }
    const stamp = stampOf(info)
    if (!initial && stamp === this.stamp) return
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      this.logger?.warn(`workspace-groups: state file is not JSON (${String(error)})`)
      await this.quarantine()
      this.state = emptyState()
      return
    }
    const state = parseState(parsed)
    if (state === null) {
      this.logger?.warn("workspace-groups: state file has an unsupported document; quarantining it")
      await this.quarantine()
      this.state = emptyState()
      return
    }
    this.state = state
    this.stamp = stamp
  }

  private async quarantine(): Promise<void> {
    const target = `${this.path}.corrupt-${Date.now()}`
    try {
      await rename(this.path, target)
      this.logger?.warn(`workspace-groups: moved unreadable state file to ${target}`)
    } catch (error) {
      this.logger?.warn(`workspace-groups: cannot quarantine state file (${String(error)})`)
    }
    this.stamp = null
  }

  private async write(state: GroupState): Promise<void> {
    const tmp = `${this.path}.tmp-${process.pid}-${Date.now()}-${randomBytes(3).toString("hex")}`
    try {
      await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, "utf8")
      await rename(tmp, this.path)
    } catch (error) {
      try {
        await unlink(tmp)
      } catch {
        // The temporary file may already be gone; the original error is what matters.
      }
      throw error
    }
    try {
      this.stamp = stampOf(await stat(this.path))
    } catch {
      this.stamp = null
    }
  }
}
