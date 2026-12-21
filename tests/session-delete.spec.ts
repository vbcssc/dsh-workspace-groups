import { describe, expect, it } from "vitest"
import {
  SESSION_DELETE_PATH, SessionDeleteUnavailableError, currentMainSessionId, requestSessionDelete,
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
