import { describe, expect, it } from "vitest"
import {
  SESSION_DELETE_PATH, SESSION_RELEASE_PATH, SessionDeleteUnavailableError, currentMainSessionId,
  deleteSessionWithRelease, requestSessionDelete, requestSessionRelease,
} from "../src/client/session-delete.ts"
import type { SessionListLike } from "../src/client/tree.ts"

function json(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

describe("requestSessionDelete", () => {
  it("posts the session id and current session id to the archive delete route", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = []
    const outcome = await requestSessionDelete("session-1", {
      baseURI: () => "http://host/sub/",
      currentSessionId: "session-9",
      fetch: async (url, init) => {
        calls.push({ url, init })
        return json({ results: [{ id: "session-1", status: "ok" }], freedBytes: 42 })
      },
    })
    expect(outcome).toEqual({ status: "ok" })
    expect(calls[0]?.url).toBe(`http://host/sub${SESSION_DELETE_PATH}`)
    expect(calls[0]?.init?.method).toBe("POST")
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ ids: ["session-1"], currentSessionId: "session-9" })
  })

  it("omits an empty current session id and reports the first blocked reason", async () => {
    let body: unknown
    const blocked = await requestSessionDelete("session-1", {
      baseURI: () => "http://host/",
      currentSessionId: "",
      fetch: async (_url, init) => {
        body = JSON.parse(String(init?.body))
        return json({
          results: [
            { id: "session-2", status: "ok" },
            { id: "session-1", status: "skipped", reason: "attached", detail: "held" },
          ],
          freedBytes: 0,
        })
      },
    })
    expect(body).toEqual({ ids: ["session-1"] })
    expect(blocked).toEqual({ status: "blocked", reason: "attached", detail: "held" })
  })

  it("treats an empty result list as not-found and defaults missing reasons", async () => {
    const empty = await requestSessionDelete("session-1", {
      baseURI: () => "http://host/",
      fetch: async () => json({ results: [], freedBytes: 0 }),
    })
    expect(empty).toEqual({ status: "blocked", reason: "not-found", detail: undefined })
    const bare = await requestSessionDelete("session-1", {
      baseURI: () => "http://host/",
      fetch: async () => json({ results: [{ id: "session-1", status: "failed" }], freedBytes: 0 }),
    })
    expect(bare).toEqual({ status: "blocked", reason: "error", detail: undefined })
  })

  it("surfaces HTTP errors and treats missing or non-JSON routes as unavailable", async () => {
    await expect(requestSessionDelete("session-1", {
      baseURI: () => "http://host/",
      fetch: async () => json({ ok: false, error: "busy: another archive operation is running" }, 409),
    })).rejects.toThrow("busy: another archive operation is running")
    await expect(requestSessionDelete("session-1", {
      baseURI: () => "http://host/",
      fetch: async () => new Response("not found", { status: 404 }),
    })).rejects.toBeInstanceOf(SessionDeleteUnavailableError)
    await expect(requestSessionDelete("session-1", {
      baseURI: () => "http://host/",
      fetch: async () => new Response("<html>spa fallback</html>", { status: 200 }),
    })).rejects.toBeInstanceOf(SessionDeleteUnavailableError)
    await expect(requestSessionDelete("session-1", {
      baseURI: () => "http://host/",
      fetch: async () => json({ unexpected: true }),
    })).rejects.toThrow("invalid delete response")
  })
})

describe("requestSessionRelease", () => {
  it("posts the session id and current session id to this plugin's release route", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = []
    const outcome = await requestSessionRelease("session-1", {
      baseURI: () => "http://host/sub/",
      currentSessionId: "session-9",
      fetch: async (url, init) => {
        calls.push({ url, init })
        return json({ status: "released" })
      },
    })
    expect(outcome).toEqual({ status: "ok" })
    expect(SESSION_RELEASE_PATH).toBe("/api/workspace-groups/sessions/release")
    expect(calls[0]?.url).toBe(`http://host/sub${SESSION_RELEASE_PATH}`)
    expect(calls[0]?.init?.method).toBe("POST")
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ sessionId: "session-1", currentSessionId: "session-9" })
  })

  it("omits an empty current session id and maps refusal reasons", async () => {
    let body: unknown
    const refused = await requestSessionRelease("session-1", {
      baseURI: () => "http://host/",
      currentSessionId: "",
      fetch: async (_url, init) => {
        body = JSON.parse(String(init?.body))
        return json({ status: "refused", reason: "running" })
      },
    })
    expect(body).toEqual({ sessionId: "session-1" })
    expect(refused).toEqual({ status: "blocked", reason: "running", detail: undefined })
    const detailed = await requestSessionRelease("session-1", {
      baseURI: () => "http://host/",
      fetch: async () => json({ status: "refused", reason: "release-failed", detail: "writer busy" }),
    })
    expect(detailed).toEqual({ status: "blocked", reason: "release-failed", detail: "writer busy" })
  })

  it("maps missing routes, HTTP failures, and malformed answers to release notices", async () => {
    const answer = (response: Response): Promise<unknown> => requestSessionRelease("session-1", {
      baseURI: () => "http://host/",
      fetch: async () => response,
    })
    await expect(answer(json({ error: "cross-origin writes are refused" }, 403))).resolves.toEqual({
      status: "blocked", reason: "release-failed", detail: "cross-origin writes are refused",
    })
    await expect(answer(json({ error: "internal error" }, 500))).resolves.toEqual({
      status: "blocked", reason: "release-failed", detail: "internal error",
    })
    await expect(answer(new Response("{}", { status: 500 }))).resolves.toEqual({
      status: "blocked", reason: "release-failed", detail: "HTTP 500",
    })
    await expect(answer(new Response("missing", { status: 404 }))).resolves.toEqual({
      status: "blocked", reason: "release-unavailable", detail: undefined,
    })
    await expect(answer(new Response("<html>spa fallback</html>", { status: 200 }))).resolves.toEqual({
      status: "blocked", reason: "release-unavailable", detail: undefined,
    })
    await expect(answer(json({ unexpected: true }))).resolves.toEqual({
      status: "blocked", reason: "release-unavailable", detail: undefined,
    })
  })
})

describe("deleteSessionWithRelease", () => {
  interface Script {
    readonly deletes: Array<() => Response>
    readonly releases?: Array<() => Response>
  }
  function scripted(script: Script) {
    const calls: Array<{ readonly kind: string; readonly body: unknown }> = []
    const fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      const body: unknown = init?.body === undefined ? undefined : JSON.parse(String(init.body))
      if (input.includes(SESSION_RELEASE_PATH)) {
        calls.push({ kind: "release", body })
        const next = script.releases?.shift()
        if (next === undefined) throw new Error("unexpected release request")
        return next()
      }
      if (input.includes(SESSION_DELETE_PATH)) {
        calls.push({ kind: "delete", body })
        const next = script.deletes.shift()
        if (next === undefined) throw new Error("unexpected delete request")
        return next()
      }
      throw new Error(`unexpected url ${input}`)
    }
    return { calls, fetch, options: { baseURI: () => "http://host/", currentSessionId: "session-9", fetch } }
  }
  const attached = (): Response => json({ results: [{ id: "session-1", status: "skipped", reason: "attached" }], freedBytes: 0 })
  const deleted = (): Response => json({ results: [{ id: "session-1", status: "ok" }], freedBytes: 12 })
  const skipped = (reason: string): Response => json({ results: [{ id: "session-1", status: "skipped", reason }], freedBytes: 0 })

  it("releases an attached idle session once and retries the deletion", async () => {
    const h = scripted({ deletes: [attached, deleted], releases: [() => json({ status: "released" })] })
    expect(await deleteSessionWithRelease("session-1", h.options)).toEqual({ status: "ok" })
    expect(h.calls).toEqual([
      { kind: "delete", body: { ids: ["session-1"], currentSessionId: "session-9" } },
      { kind: "release", body: { sessionId: "session-1", currentSessionId: "session-9" } },
      { kind: "delete", body: { ids: ["session-1"], currentSessionId: "session-9" } },
    ])
  })

  it("returns direct successes and other archive blocks without touching the release route", async () => {
    const ok = scripted({ deletes: [deleted] })
    expect(await deleteSessionWithRelease("session-1", ok.options)).toEqual({ status: "ok" })
    expect(ok.calls.map(call => call.kind)).toEqual(["delete"])
    const running = scripted({ deletes: [() => skipped("running")] })
    expect(await deleteSessionWithRelease("session-1", running.options)).toEqual({ status: "blocked", reason: "running", detail: undefined })
    expect(running.calls.map(call => call.kind)).toEqual(["delete"])
    const current = scripted({ deletes: [() => skipped("current")] })
    expect(await deleteSessionWithRelease("session-1", current.options)).toEqual({ status: "blocked", reason: "current", detail: undefined })
    expect(current.calls.map(call => call.kind)).toEqual(["delete"])
  })

  it("never releases the session on screen even if the archive route reports it as attached", async () => {
    const h = scripted({ deletes: [attached] })
    const outcome = await deleteSessionWithRelease("session-1", { ...h.options, currentSessionId: "session-1" })
    expect(outcome).toEqual({ status: "blocked", reason: "current", detail: undefined })
    expect(h.calls.map(call => call.kind)).toEqual(["delete"])
  })

  it("does not release anything when the session on screen is unknown", async () => {
    const unknown = scripted({ deletes: [attached] })
    const { currentSessionId: _ignored, ...withoutCurrent } = unknown.options
    expect(await deleteSessionWithRelease("session-1", withoutCurrent)).toEqual({ status: "blocked", reason: "attached", detail: undefined })
    expect(unknown.calls.map(call => call.kind)).toEqual(["delete"])
    const empty = scripted({ deletes: [attached] })
    expect(await deleteSessionWithRelease("session-1", { ...empty.options, currentSessionId: "" })).toEqual({ status: "blocked", reason: "attached", detail: undefined })
    expect(empty.calls.map(call => call.kind)).toEqual(["delete"])
  })

  it("surfaces release refusals without retrying deletion", async () => {
    for (const reason of ["running", "settling", "in-use", "current"]) {
      const h = scripted({ deletes: [attached], releases: [() => json({ status: "refused", reason })] })
      expect(await deleteSessionWithRelease("session-1", h.options)).toEqual({ status: "blocked", reason, detail: undefined })
      expect(h.calls.map(call => call.kind)).toEqual(["delete", "release"])
    }
    const failed = scripted({ deletes: [attached], releases: [() => json({ status: "refused", reason: "release-failed", detail: "writer busy" })] })
    expect(await deleteSessionWithRelease("session-1", failed.options)).toEqual({ status: "blocked", reason: "release-failed", detail: "writer busy" })
    expect(failed.calls.map(call => call.kind)).toEqual(["delete", "release"])
  })

  it("reports a missing release route or a transport failure without retrying deletion", async () => {
    const missing = scripted({ deletes: [attached], releases: [() => new Response("missing", { status: 404 })] })
    expect(await deleteSessionWithRelease("session-1", missing.options)).toEqual({ status: "blocked", reason: "release-unavailable", detail: undefined })
    expect(missing.calls.map(call => call.kind)).toEqual(["delete", "release"])
    const offline = scripted({ deletes: [attached], releases: [() => { throw new Error("connection reset") }] })
    expect(await deleteSessionWithRelease("session-1", offline.options)).toEqual({ status: "blocked", reason: "release-failed", detail: "connection reset" })
    expect(offline.calls.map(call => call.kind)).toEqual(["delete", "release"])
  })

  it("retries deletion only once and reports the final archive reason", async () => {
    const stillAttached = scripted({ deletes: [attached, attached], releases: [() => json({ status: "released" })] })
    expect(await deleteSessionWithRelease("session-1", stillAttached.options)).toEqual({ status: "blocked", reason: "attached", detail: undefined })
    expect(stillAttached.calls.map(call => call.kind)).toEqual(["delete", "release", "delete"])
    const missingSeam = scripted({ deletes: [attached, () => skipped("missing-seam")], releases: [() => json({ status: "released" })] })
    expect(await deleteSessionWithRelease("session-1", missingSeam.options)).toEqual({ status: "blocked", reason: "missing-seam", detail: undefined })
    expect(missingSeam.calls.map(call => call.kind)).toEqual(["delete", "release", "delete"])
  })
})

describe("currentMainSessionId", () => {
  it("picks the retained main-view session from the list snapshot", () => {
    const list: SessionListLike = {
      ids: ["a", "b"],
      byId: {
        a: { id: "a", running: false, blank: false, updatedAt: 1, retainedBy: { mainView: 0 } },
        b: { id: "b", running: false, blank: false, updatedAt: 2, retainedBy: { mainView: 1 } },
      },
    }
    expect(currentMainSessionId(list)).toBe("b")
    expect(currentMainSessionId(undefined)).toBeUndefined()
    expect(currentMainSessionId({ ids: [], byId: {} })).toBeUndefined()
  })
})
