// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { http, HttpError } from "@/lib/http"
import { orderQueryKeys } from "@/lib/query-keys"

import type { ChatItem, ChatPage } from "../schemas/chat-response.schema"
import { ChatPanel } from "./chat-panel"

const get = vi.spyOn(http, "get")
const post = vi.spyOn(http, "post")

const PATH = "/api/orders/o1/messages"

let sequence = 0
function item(
  overrides: Partial<ChatItem> & { role?: "buyer" | "seller" } = {}
): ChatItem {
  const { role = "seller", ...rest } = overrides
  sequence += 1
  return {
    id: `m${sequence}`,
    author: {
      role,
      displayName: role === "seller" ? "Sofía" : "Bruno",
      shortAddress: "GABC…WXYZ",
    },
    body: `message ${sequence}`,
    createdAt: new Date(Date.UTC(2026, 11, 25, 12, 0, sequence)).toISOString(),
    ...rest,
  }
}

const page = (overrides: Partial<ChatPage> = {}): ChatPage => ({
  messages: [],
  hasOlder: false,
  canWrite: true,
  nextPollSeconds: 5,
  ...overrides,
})

/** Answers by cursor: the latest page, `after=` polls, `before=` older pages. */
function serve(answers: {
  latest: ChatPage
  after?: ChatPage[]
  before?: ChatPage
}) {
  const polls = [...(answers.after ?? [])]
  get.mockImplementation(async (path: string) => {
    if (path.includes("after=")) return polls.shift() ?? page()
    if (path.includes("before=")) return answers.before ?? page()
    return answers.latest
  })
}

function show(
  order: { role: string; state: string } = {
    role: "buyer",
    state: "IN_CUSTODY",
  }
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(orderQueryKeys.detail("o1"), { id: "o1", ...order })
  render(
    <QueryClientProvider client={client}>
      <ChatPanel orderId="o1" />
    </QueryClientProvider>
  )
  return client
}

const live = () =>
  document.querySelector<HTMLElement>("[aria-live=polite]")?.textContent ?? ""

const pollOnce = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(5_000)
  })

const afterCalls = () =>
  get.mock.calls.filter(([path]) => String(path).includes("after=")).length

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  sequence = 0
})
afterEach(() => {
  cleanup()
  focusManager.setFocused(undefined)
  vi.useRealTimers()
})

describe("text only (FR-022, SC-006)", () => {
  it("shows a script and a URL as plain text, with no element or link", async () => {
    serve({
      latest: page({
        messages: [
          item({ body: "<script>alert(1)</script>" }),
          item({ body: "pay at https://evil.example/pay now" }),
        ],
      }),
    })
    show()

    expect(await screen.findByText("<script>alert(1)</script>")).toBeTruthy()
    expect(screen.getByText("pay at https://evil.example/pay now")).toBeTruthy()
    expect(document.querySelector("[role=region] script")).toBeNull()
    expect(screen.queryByRole("link")).toBeNull()
  })
})

describe("polling (FR-025)", () => {
  it("asks for what is newer than the last message every 5 s", async () => {
    const first = item()
    const next = item()
    serve({
      latest: page({ messages: [first] }),
      after: [page({ messages: [next] })],
    })
    show()
    await screen.findByText(first.body)
    // The first load never takes the focus away from the page.
    expect(document.activeElement).toBe(document.body)

    await pollOnce()

    expect(await screen.findByText(next.body)).toBeTruthy()
    expect(get).toHaveBeenCalledWith(
      `${PATH}?after=${first.id}`,
      expect.anything()
    )
  })

  it("pauses while the page is hidden and reads again when it comes back", async () => {
    serve({ latest: page({ messages: [item()] }) })
    show()
    await screen.findByText("message 1")

    act(() => focusManager.setFocused(false))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    expect(afterCalls()).toBe(0)

    act(() => focusManager.setFocused(true))
    await waitFor(() => expect(afterCalls()).toBe(1))
  })

  it("turns read-only as soon as the order room sees the order closed", async () => {
    serve({ latest: page({ messages: [item()] }) })
    const client = show()
    expect(await screen.findByRole("button", { name: "Send" })).toBeTruthy()

    act(() =>
      client.setQueryData(orderQueryKeys.detail("o1"), {
        id: "o1",
        role: "buyer",
        state: "COMPLETED",
      })
    )

    expect(await screen.findByText("This chat is read-only")).toBeTruthy()
    expect(screen.queryByRole("textbox")).toBeNull()
  })

  it("loads older pages on request, without announcing them", async () => {
    const latest = item({ body: "latest" })
    serve({
      latest: page({ messages: [latest], hasOlder: true }),
      before: page({ messages: [item({ body: "older" })], hasOlder: false }),
    })
    show()
    await screen.findByText("latest")

    fireEvent.click(
      screen.getByRole("button", { name: "Show earlier messages" })
    )

    expect(await screen.findByText("older")).toBeTruthy()
    expect(get).toHaveBeenCalledWith(
      `${PATH}?before=${latest.id}`,
      expect.anything()
    )
    expect(
      screen.queryByRole("button", { name: "Show earlier messages" })
    ).toBeNull()
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Messages" })
    )
    expect(live()).toBe("")
  })
})

describe("announcements (FR-026)", () => {
  it("announces only the other party's new messages, never the first load", async () => {
    serve({
      latest: page({ messages: [item({ role: "seller" })] }),
      after: [
        page({
          messages: [item({ role: "buyer", body: "mine from another tab" })],
        }),
        page({ messages: [item({ role: "seller", body: "Got it" })] }),
      ],
    })
    show({ role: "buyer", state: "IN_CUSTODY" })
    await screen.findByText("message 1")
    expect(live()).toBe("")

    await pollOnce()
    await screen.findByText("mine from another tab")
    expect(live()).toBe("")

    await pollOnce()
    await screen.findByText("Got it")
    expect(live()).toBe("New message from Sofía, seller")
  })

  it("the arbiter hears both parties", async () => {
    serve({
      latest: page({ canWrite: false }),
      after: [],
    })
    get.mockImplementationOnce(async () => page({ canWrite: false }))
    get.mockImplementationOnce(async () =>
      page({
        canWrite: false,
        messages: [item({ role: "buyer" }), item({ role: "seller" })],
      })
    )
    show({ role: "arbiter", state: "IN_DISPUTE" })
    expect(
      await screen.findByText("You read this chat as the arbiter")
    ).toBeTruthy()

    await pollOnce()

    await waitFor(() =>
      expect(live()).toBe("2 new messages, the last from Sofía, seller")
    )
  })
})

describe("sending", () => {
  it("Enter sends, the field empties, and the own message is not announced", async () => {
    const sent = item({ role: "buyer", body: "Paid at 14:05" })
    serve({ latest: page(), after: [] })
    get.mockImplementationOnce(async () => page())
    get.mockImplementationOnce(async () => page({ messages: [sent] }))
    post.mockResolvedValue(sent)
    show({ role: "buyer", state: "IN_CUSTODY" })
    const field = await screen.findByRole("textbox", { name: "Message" })

    field.focus()
    fireEvent.change(field, { target: { value: "  Paid at 14:05 " } })
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true })
    expect(post).not.toHaveBeenCalled()
    fireEvent.keyDown(field, { key: "Enter" })

    await waitFor(() => expect((field as HTMLTextAreaElement).value).toBe(""))
    expect(post).toHaveBeenCalledWith(PATH, { body: "Paid at 14:05" })
    expect(await screen.findByText("Paid at 14:05")).toBeTruthy()
    expect(live()).toBe("")
    expect(document.activeElement).toBe(field)
  })

  it("a refused send keeps the text and says how long to wait", async () => {
    serve({ latest: page() })
    post.mockRejectedValue(
      new HttpError("Wait", {
        kind: "rate_limited",
        status: 429,
        code: "CHAT_RATE_LIMITED",
        retryAfterSeconds: 42,
      })
    )
    show()
    const field = await screen.findByRole("textbox", { name: "Message" })

    fireEvent.change(field, { target: { value: "one more" } })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))

    expect(await screen.findByText("Wait before you send more")).toBeTruthy()
    expect(screen.getByText(/Try again in 42 s/)).toBeTruthy()
    expect((field as HTMLTextAreaElement).value).toBe("one more")
  })

  it("a lost answer keeps the text and asks to check the chat first", async () => {
    serve({ latest: page() })
    post.mockRejectedValue(
      new HttpError("lost", { kind: "network", status: null })
    )
    show()
    const field = await screen.findByRole("textbox", { name: "Message" })

    fireEvent.change(field, { target: { value: "are you there?" } })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))

    expect(
      await screen.findByText("We could not confirm it was sent")
    ).toBeTruthy()
    expect((field as HTMLTextAreaElement).value).toBe("are you there?")
  })

  it("refuses an empty or invisible-only message before sending", async () => {
    serve({ latest: page() })
    show()
    const field = await screen.findByRole("textbox", { name: "Message" })
    const button = screen.getByRole("button", { name: "Send" })

    fireEvent.change(field, { target: { value: "   " } })
    expect(button.hasAttribute("disabled")).toBe(true)
    fireEvent.change(field, { target: { value: "hi\u202E" } })
    expect(button.hasAttribute("disabled")).toBe(true)
    expect(screen.getByText(/Remove the invisible characters/)).toBeTruthy()
  })
})
