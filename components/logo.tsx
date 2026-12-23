import Image from "next/image"

import { cn } from "@/lib/utils"

interface LogoProps {
  className?: string
}

export const Logo = ({ className }: LogoProps) => (
  <>
    <Image
      src="/logo-dark.png"
      alt="Trustless Work"
      width={1225}
      height={1092}
      priority
      className={cn("h-10 w-auto dark:hidden", className)}
    />
    <Image
      src="/logo-light.png"
      alt="Trustless Work"
      width={1163}
      height={1035}
      priority
      className={cn("hidden h-10 w-auto dark:block", className)}
    />
  </>
)
