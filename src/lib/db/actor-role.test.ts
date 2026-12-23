import { describe, expect, it } from "vitest"

import { ACTORS } from "@/domain/order"
import { ActorRole } from "@/generated/prisma/enums"

import { actorRoleOf } from "./actor-role"

describe("actorRoleOf", () => {
  it("gives every actor its own database role, with none left over", () => {
    expect(ACTORS.map(actorRoleOf).sort()).toEqual(
      Object.values(ActorRole).sort()
    )
    expect(actorRoleOf("buyer")).toBe("BUYER")
    expect(actorRoleOf("seller")).toBe("SELLER")
  })
})
