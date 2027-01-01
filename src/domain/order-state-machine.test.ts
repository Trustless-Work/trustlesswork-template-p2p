import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

import { type Actor, ACTORS, ORDER_STATES, type OrderState } from "./order"
import {
  actionsOf,
  areWalletsDistinct,
  canTransition,
  checkTransition,
  deadlineOf,
  deadlineOnEntering,
  escrowStepOf,
  isFinalState,
  needsActionOf,
  NEXT_STEPS,
  ORDER_ACTIONS,
  type OrderAction,
  type OrderActor,
  type OrderToMove,
  isDisputeBeforeIntent,
  roleIn,
} from "./order-state-machine"

const DEADLINE = new Date("2030-01-01T12:00:00.000Z")
const BEFORE = new Date(DEADLINE.getTime() - 1)

function orderIn(
  state: OrderState,
  overrides: Partial<OrderToMove> = {}
): OrderToMove {
  return {
    state,
    buyerId: "buyer-id",
    sellerId: "seller-id",
    settlementIntent: null,
    depositDeadlineAt: DEADLINE,
    paymentDeadlineAt: DEADLINE,
    confirmationDeadlineAt: DEADLINE,
    ...overrides,
  }
}

function actorOf(role: Actor): OrderActor {
  return role === "platform" ? { role } : { role, userId: `${role}-id` }
}

/** At the only moment that could be right for this actor. */
function attempt(
  state: OrderState,
  action: OrderAction,
  role: Actor,
  overrides: Partial<OrderToMove> = {}
) {
  return checkTransition(orderIn(state, overrides), {
    action,
    actor: actorOf(role),
    at: role === "platform" ? DEADLINE : BEFORE,
    hasDeclaration: true,
  })
}

function rows(file: string, section: string): string[][] {
  const text = readFileSync(
    new URL(`../../docs/product/${file}`, import.meta.url),
    "utf8"
  )
  const body = text.split(/^## /m).find((part) => part.startsWith(section))
  return (body ?? "")
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map((line) => line.split("|").map((cell) => cell.trim()))
}

const statesIn = (cell = "") =>
  ORDER_STATES.filter((state) => cell.includes(`\`${state}\``))

/** `from>to` of business-context.md §5. */
const documentedMoves = rows("business-context.md", "5. ").flatMap(
  ([, from, , to]) =>
    statesIn(from).flatMap((state) =>
      statesIn(to).map((next) => `${state}>${next}`)
    )
)

/** `from>to by actor` of domain-model.md §4. */
const documentedActors = (() => {
  const [header = [], , ...body] = rows("domain-model.md", "4. ")
  return body.flatMap((cells) =>
    statesIn(cells[1]).flatMap((from) =>
      cells.slice(2).flatMap((cell, index) =>
        statesIn(header[index + 2]).flatMap((to) =>
          ACTORS.filter((actor) =>
            // The platform confirms the deposit, but the seller makes it.
            cell
              .replace(", confirmed by platform", "")
              .toLowerCase()
              .includes(actor)
          ).map((actor) => `${from}>${to} by ${actor}`)
        )
      )
    )
  )
})()

const PAIRS = ORDER_STATES.flatMap((from) =>
  ORDER_STATES.map((to) => [from, to] as const)
)

describe("transitions (business-context §5)", () => {
  it("reads both documents", () => {
    expect(documentedMoves).toHaveLength(9)
    expect(documentedActors).toHaveLength(15)
  })

  it.each(PAIRS)("%s to %s is allowed only if documented", (from, to) => {
    const isDocumented = documentedMoves.includes(`${from}>${to}`)
    const reachable = ORDER_ACTIONS.some((action) =>
      ACTORS.some((role) => {
        const result = attempt(from, action, role)
        return "to" in result && result.to === to
      })
    )

    expect(canTransition(from, to)).toBe(isDocumented)
    expect(reachable).toBe(isDocumented)
  })

  it.each(["COMPLETED", "CANCELLED"] as const)(
    "%s accepts nothing",
    (state) => {
      expect(isFinalState(state)).toBe(true)
      for (const action of ORDER_ACTIONS) {
        for (const role of ACTORS) {
          expect(attempt(state, action, role)).toEqual({
            problem: "TRANSITION_NOT_ALLOWED",
          })
        }
      }
    }
  )

  it("only those two are final", () => {
    expect(ORDER_STATES.filter(isFinalState)).toEqual([
      "COMPLETED",
      "CANCELLED",
    ])
  })
})

describe("actors (domain-model §4)", () => {
  it("each move is open exactly to the documented actors", () => {
    const allowed = ORDER_STATES.flatMap((from) =>
      ORDER_ACTIONS.flatMap((action) =>
        ACTORS.flatMap((role) => {
          const result = attempt(from, action, role)
          return "to" in result ? [`${from}>${result.to} by ${role}`] : []
        })
      )
    )
    expect(allowed.sort()).toEqual([...documentedActors].sort())
  })

  it.each([
    ["CREATED", "DEPOSIT_VERIFIED", "seller"],
    ["IN_CUSTODY", "PAYMENT_NOTICE", "buyer"],
    ["PAYMENT_MARKED", "SELLER_CONFIRMATION", "seller"],
  ] as const)(
    "in %s, %s is only for the %s of the order",
    (state, action, role) => {
      const order = orderIn(state)
      for (const userId of ["another-id", "buyer-id", "seller-id"]) {
        const result = checkTransition(order, {
          action,
          actor: { role, userId },
          at: BEFORE,
          hasDeclaration: true,
        })
        if (userId === `${role}-id`) expect(result).toHaveProperty("to")
        else expect(result).toEqual({ problem: "ACTOR_NOT_ALLOWED" })
      }
    }
  )

  it("OD-B06: a party cannot decide as the arbiter", () => {
    expect(
      checkTransition(orderIn("IN_DISPUTE"), {
        action: "ARBITER_FOR_BUYER",
        actor: { role: "arbiter", userId: "buyer-id" },
        at: BEFORE,
        hasDeclaration: true,
      })
    ).toEqual({ problem: "ACTOR_NOT_ALLOWED" })
  })
})

describe("time (BR-08, BR-09, BR-12)", () => {
  const at = (
    state: OrderState,
    action: OrderAction,
    role: Actor,
    time: Date
  ) =>
    checkTransition(orderIn(state), {
      action,
      actor: actorOf(role),
      at: time,
      hasDeclaration: true,
    })

  it.each([
    ["CREATED", "DEPOSIT_VERIFIED", "seller"],
    ["IN_CUSTODY", "PAYMENT_NOTICE", "buyer"],
    ["PAYMENT_MARKED", "SELLER_CONFIRMATION", "seller"],
  ] as const)(
    "in %s, %s is too late at the deadline",
    (state, action, role) => {
      expect(at(state, action, role, BEFORE)).toHaveProperty("to")
      expect(at(state, action, role, DEADLINE)).toEqual({
        problem: "DEADLINE_PASSED",
      })
    }
  )

  it.each([
    ["CREATED", "DEPOSIT_TIMEOUT", "CANCELLED"],
    ["IN_CUSTODY", "PAYMENT_TIMEOUT", "CANCELLED"],
    ["PAYMENT_MARKED", "CONFIRMATION_TIMEOUT", "IN_DISPUTE"],
  ] as const)("in %s, %s waits for the deadline", (state, action, to) => {
    expect(at(state, action, "platform", BEFORE)).toEqual({
      problem: "DEADLINE_NOT_REACHED",
    })
    expect(at(state, action, "platform", DEADLINE)).toEqual({ to })
  })

  it("BR-13: after the notice, a party can open a dispute after the deadline", () => {
    const later = new Date(DEADLINE.getTime() + 3600_000)
    for (const role of ["buyer", "seller"] as const) {
      expect(at("PAYMENT_MARKED", "PARTY_DISPUTE", role, later)).toEqual({
        to: "IN_DISPUTE",
      })
    }
  })

  const AFTER = new Date(DEADLINE.getTime() + 1)

  it.each([
    ["CREATED", "BUYER_CANCELLATION", "buyer"],
    ["IN_CUSTODY", "BUYER_CANCELLATION", "buyer"],
    ["CREATED", "SELLER_CANCELLATION", "seller"],
    ["IN_CUSTODY", "PARTY_DISPUTE", "buyer"],
    ["IN_CUSTODY", "PARTY_DISPUTE", "seller"],
  ] as const)(
    "FR-028, OD-B25: in %s, %s by the %s is allowed at deadline −1 ms, refused at it and after",
    (state, action, role) => {
      expect(at(state, action, role, BEFORE)).toHaveProperty("to")
      expect(at(state, action, role, DEADLINE)).toEqual({
        problem: "DEADLINE_PASSED",
      })
      expect(at(state, action, role, AFTER)).toEqual({
        problem: "DEADLINE_PASSED",
      })
    }
  )

  it("a wallet dispute is judged by when it was sent, not when it was seen", () => {
    // Sent 1 ms before the payment deadline: allowed, whatever time it is now.
    expect(at("IN_CUSTODY", "PARTY_DISPUTE", "buyer", BEFORE)).toEqual({
      to: "IN_DISPUTE",
    })
    expect(at("IN_CUSTODY", "PARTY_DISPUTE", "buyer", DEADLINE)).toEqual({
      problem: "DEADLINE_PASSED",
    })
  })

  it("an accepted cancellation still finishes after the deadline: its time was checked on acceptance", () => {
    const settling = orderIn("IN_CUSTODY", {
      settlementIntent: "BUYER_CANCELLATION",
    })
    expect(
      checkTransition(settling, {
        action: "BUYER_CANCELLATION",
        actor: actorOf("buyer"),
        at: AFTER,
        hasDeclaration: true,
      })
    ).toEqual({ to: "CANCELLED" })
  })

  describe("a party's dispute against an accepted intent (FR-020, #77)", () => {
    const ACCEPTED = new Date(BEFORE.getTime() - 60_000)
    const settling = (state: OrderState) =>
      orderIn(state, {
        settlementIntent: "BUYER_CANCELLATION",
        settlementIntentAt: ACCEPTED,
      })
    const dispute = (order: OrderToMove, at: Date, role: Actor = "buyer") =>
      checkTransition(order, {
        action: "PARTY_DISPUTE",
        actor: actorOf(role),
        at,
        hasDeclaration: false,
      })

    it.each(["buyer", "seller"] as const)(
      "sent by the %s 1 ms before the intent: judged as without it, it wins",
      (role) => {
        const at = new Date(ACCEPTED.getTime() - 1)
        expect(dispute(settling("IN_CUSTODY"), at, role)).toEqual({
          to: "IN_DISPUTE",
        })
        expect(
          isDisputeBeforeIntent(settling("IN_CUSTODY"), "PARTY_DISPUTE", at)
        ).toBe(true)
      }
    )

    it("sent at the intent's time or after: refused by the lock", () => {
      expect(dispute(settling("IN_CUSTODY"), ACCEPTED)).toEqual({
        problem: "SETTLEMENT_PENDING",
      })
      expect(dispute(settling("IN_CUSTODY"), BEFORE)).toEqual({
        problem: "SETTLEMENT_PENDING",
      })
    })

    it("before the intent still keeps the time rule: after the payment deadline it is refused (OD-B25)", () => {
      const late = orderIn("IN_CUSTODY", {
        settlementIntent: "PAYMENT_TIMEOUT",
        settlementIntentAt: new Date(DEADLINE.getTime() + 60_000),
      })
      expect(dispute(late, DEADLINE)).toEqual({ problem: "DEADLINE_PASSED" })
    })

    it("only a party's dispute: no other action passes the lock, whatever its time", () => {
      const before = new Date(ACCEPTED.getTime() - 1)
      expect(
        checkTransition(settling("IN_CUSTODY"), {
          action: "PAYMENT_NOTICE",
          actor: actorOf("buyer"),
          at: before,
          hasDeclaration: false,
        })
      ).toEqual({ problem: "SETTLEMENT_PENDING" })
      expect(
        isDisputeBeforeIntent(settling("IN_CUSTODY"), "PAYMENT_NOTICE", before)
      ).toBe(false)
    })

    it("without the intent's time the lock holds", () => {
      const order = orderIn("IN_CUSTODY", {
        settlementIntent: "BUYER_CANCELLATION",
      })
      expect(dispute(order, new Date(0))).toEqual({
        problem: "SETTLEMENT_PENDING",
      })
    })
  })

  /** What each action gives just after the deadline of each state it leaves: only three changed. */
  const AFTER_DEADLINE: readonly [OrderAction, OrderState, Actor, string][] = [
    ["DEPOSIT_VERIFIED", "CREATED", "seller", "DEADLINE_PASSED"],
    ["PAYMENT_NOTICE", "IN_CUSTODY", "buyer", "DEADLINE_PASSED"],
    ["SELLER_CONFIRMATION", "PAYMENT_MARKED", "seller", "DEADLINE_PASSED"],
    ["BUYER_CANCELLATION", "CREATED", "buyer", "DEADLINE_PASSED"],
    ["BUYER_CANCELLATION", "IN_CUSTODY", "buyer", "DEADLINE_PASSED"],
    ["SELLER_CANCELLATION", "CREATED", "seller", "DEADLINE_PASSED"],
    ["DEPOSIT_TIMEOUT", "CREATED", "platform", "CANCELLED"],
    ["PAYMENT_TIMEOUT", "IN_CUSTODY", "platform", "CANCELLED"],
    ["CONFIRMATION_TIMEOUT", "PAYMENT_MARKED", "platform", "IN_DISPUTE"],
    ["PARTY_DISPUTE", "IN_CUSTODY", "buyer", "DEADLINE_PASSED"],
    ["PARTY_DISPUTE", "PAYMENT_MARKED", "buyer", "IN_DISPUTE"],
    ["ARBITER_FOR_BUYER", "IN_DISPUTE", "arbiter", "COMPLETED"],
    ["ARBITER_FOR_SELLER", "IN_DISPUTE", "arbiter", "CANCELLED"],
  ]

  it("every action just after the deadline: the time rule of each state, nothing else changed", () => {
    const covered = new Set(AFTER_DEADLINE.map(([action]) => action))
    expect([...covered].sort()).toEqual([...ORDER_ACTIONS].sort())
    for (const [action, state, role, expected] of AFTER_DEADLINE) {
      const result = at(state, action, role, AFTER)
      expect(
        "to" in result ? result.to : result.problem,
        `${action} in ${state}`
      ).toBe(expected)
    }
  })

  it("OD-B02: gives each waiting state its own deadline", () => {
    const start = new Date("2030-01-01T00:00:00.000Z")
    const minutes = (count: number) =>
      new Date(start.getTime() + count * 60_000)

    expect(deadlineOnEntering("CREATED", start, 30)).toEqual({
      depositDeadlineAt: minutes(15),
    })
    expect(deadlineOnEntering("IN_CUSTODY", start, 30)).toEqual({
      paymentDeadlineAt: minutes(30),
    })
    expect(deadlineOnEntering("PAYMENT_MARKED", start, 30)).toEqual({
      confirmationDeadlineAt: minutes(60),
    })
    expect(deadlineOnEntering("IN_DISPUTE", start, 30)).toEqual({})
  })

  it("BR-14: a dispute has no deadline", () => {
    const [deposit, payment, confirmation] = [1, 2, 3].map(
      (day) => new Date(day)
    )
    const order = (state: OrderState) => ({
      state,
      depositDeadlineAt: deposit as Date,
      paymentDeadlineAt: payment as Date,
      confirmationDeadlineAt: confirmation as Date,
    })
    expect(ORDER_STATES.map((state) => deadlineOf(order(state)))).toEqual([
      deposit,
      payment,
      confirmation,
      null,
      null,
      null,
    ])
  })
})

describe("cancellation", () => {
  it.each(["CREATED", "IN_CUSTODY"] as const)(
    "BR-10: the buyer declares first in %s, also while it settles",
    (state) => {
      for (const settlementIntent of [null, "BUYER_CANCELLATION"] as const) {
        const result = checkTransition(orderIn(state, { settlementIntent }), {
          action: "BUYER_CANCELLATION",
          actor: actorOf("buyer"),
          at: BEFORE,
          hasDeclaration: false,
        })
        expect(result).toEqual({ problem: "DECLARATION_MISSING" })
      }
    }
  )

  it("while one settles, nothing else moves the order", () => {
    const settling = { settlementIntent: "PAYMENT_TIMEOUT" } as const

    expect(attempt("IN_CUSTODY", "PAYMENT_NOTICE", "buyer", settling)).toEqual({
      problem: "SETTLEMENT_PENDING",
    })
    expect(attempt("IN_CUSTODY", "PARTY_DISPUTE", "seller", settling)).toEqual({
      problem: "SETTLEMENT_PENDING",
    })
    expect(
      attempt("IN_CUSTODY", "PAYMENT_TIMEOUT", "platform", settling)
    ).toEqual({ to: "CANCELLED" })
  })
})

describe("escrow steps (escrow-integration §5)", () => {
  it("asks for proof of everything but a cancellation before custody", () => {
    expect(escrowStepOf("DEPOSIT_VERIFIED", "CREATED")).toEqual({
      step: "FUND",
      isRequired: true,
    })
    expect(escrowStepOf("BUYER_CANCELLATION", "IN_CUSTODY")).toEqual({
      step: "RESOLVE_DISPUTE",
      isRequired: true,
    })
    for (const action of [
      "BUYER_CANCELLATION",
      "SELLER_CANCELLATION",
      "DEPOSIT_TIMEOUT",
    ] as const) {
      expect(escrowStepOf(action, "CREATED").isRequired).toBe(false)
    }
  })
})

describe("what a person can do", () => {
  const actions = (state: OrderState, role: Actor, now = BEFORE) =>
    actionsOf(orderIn(state), actorOf(role), now)

  it("lists their actions in each state", () => {
    expect(actions("CREATED", "buyer")).toEqual(["BUYER_CANCELLATION"])
    expect(actions("CREATED", "seller")).toEqual([
      "DEPOSIT_VERIFIED",
      "SELLER_CANCELLATION",
    ])
    // BR-11: the seller cannot cancel once in custody.
    expect(actions("IN_CUSTODY", "seller")).toEqual(["PARTY_DISPUTE"])
    expect(actions("PAYMENT_MARKED", "buyer")).toEqual(["PARTY_DISPUTE"])
    expect(actions("IN_DISPUTE", "seller")).toEqual([])
    expect(actions("IN_DISPUTE", "arbiter")).toEqual([
      "ARBITER_FOR_BUYER",
      "ARBITER_FOR_SELLER",
    ])
  })

  it("takes away what is late, and everything while it settles", () => {
    expect(actions("PAYMENT_MARKED", "seller", DEADLINE)).toEqual([
      "PARTY_DISPUTE",
    ])
    // FR-028, OD-B25: no cancellation and no custody dispute from the deadline on.
    expect(actions("CREATED", "buyer", DEADLINE)).toEqual([])
    expect(actions("CREATED", "seller", DEADLINE)).toEqual([])
    expect(actions("IN_CUSTODY", "buyer", DEADLINE)).toEqual([])
    expect(actions("IN_CUSTODY", "seller", DEADLINE)).toEqual([])
    expect(actions("IN_CUSTODY", "buyer")).toEqual([
      "PAYMENT_NOTICE",
      "BUYER_CANCELLATION",
      "PARTY_DISPUTE",
    ])
    expect(
      actionsOf(
        orderIn("IN_CUSTODY", { settlementIntent: "BUYER_CANCELLATION" }),
        actorOf("buyer"),
        BEFORE
      )
    ).toEqual([])
  })

  it("the order waits for one person, only in time", () => {
    const waitsFor = (state: OrderState, now: Date) =>
      ["buyer-id", "seller-id", "arbiter-id"].filter((userId) =>
        needsActionOf(orderIn(state), userId, now)
      )

    expect(ORDER_STATES.map((state) => waitsFor(state, BEFORE))).toEqual([
      ["seller-id"],
      ["buyer-id"],
      ["seller-id"],
      [],
      [],
      [],
    ])
    for (const { state } of NEXT_STEPS) {
      expect(waitsFor(state, DEADLINE)).toEqual([])
    }
  })

  it("knows the role of each party", () => {
    const order = orderIn("CREATED")
    expect(
      ["buyer-id", "seller-id", "x"].map((id) => roleIn(order, id))
    ).toEqual(["buyer", "seller", null])
  })
})

describe("wallets (OD-B06)", () => {
  it("are all different", () => {
    const check = (sellerAddress: string, platformAddresses: string[]) =>
      areWalletsDistinct({
        buyerAddress: "B",
        sellerAddress,
        platformAddresses,
      })

    expect(check("S", ["A", "P"])).toBe(true)
    expect(check("S", ["B"])).toBe(false)
    expect(check("S", ["S"])).toBe(false)
    expect(check("B", [])).toBe(false)
    expect(check("S", ["A", "A"])).toBe(false)
  })
})
