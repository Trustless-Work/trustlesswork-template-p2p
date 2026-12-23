import "server-only"

import type { Actor } from "@/domain/order"
import type { ActorRole } from "@/generated/prisma/enums"

const ACTOR_ROLES: Readonly<Record<Actor, ActorRole>> = {
  buyer: "BUYER",
  seller: "SELLER",
  arbiter: "ARBITER",
  platform: "PLATFORM",
}

export function actorRoleOf(actor: Actor): ActorRole {
  return ACTOR_ROLES[actor]
}
