import { SignInView } from "@/features/auth/views/sign-in-view"
import { serverEnv } from "@/lib/env/server"

import { readArrival } from "../read-arrival"

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <SignInView
      mode="login"
      asset={serverEnv.escrow.asset}
      {...readArrival(await searchParams)}
    />
  )
}
