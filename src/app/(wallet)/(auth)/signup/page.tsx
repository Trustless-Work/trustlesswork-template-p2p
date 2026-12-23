import { SignInView } from "@/features/auth/views/sign-in-view"
import { serverEnv } from "@/lib/env/server"

import { readArrival } from "../read-arrival"

export default async function SignupPage({
  searchParams,
}: PageProps<"/signup">) {
  return (
    <SignInView
      mode="signup"
      asset={serverEnv.escrow.asset}
      {...readArrival(await searchParams)}
    />
  )
}
