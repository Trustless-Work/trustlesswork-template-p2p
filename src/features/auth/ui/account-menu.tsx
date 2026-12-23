"use client"

import {
  ComputerIcon,
  Copy01Icon,
  Logout01Icon,
  Moon02Icon,
  Sun03Icon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTheme } from "next-themes"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { shortenAddress } from "@/helpers/stellar.helper"

const THEMES = [
  { value: "light", label: "Light", icon: Sun03Icon },
  { value: "dark", label: "Dark", icon: Moon02Icon },
  { value: "system", label: "System", icon: ComputerIcon },
]

interface AccountMenuProps {
  address: string
  onSignOut: () => void
  isSigningOut: boolean
}

export const AccountMenu = ({
  address,
  onSignOut,
  isSigningOut,
}: AccountMenuProps) => {
  const { theme, setTheme } = useTheme()

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(address)
      toast.success("Address copied")
    } catch {
      toast.error("The browser did not allow copying")
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            aria-label={`Account ${shortenAddress(address)}`}
            disabled={isSigningOut}
          />
        }
      >
        <HugeiconsIcon icon={UserCircleIcon} aria-hidden />
        <span className="font-mono text-xs">{shortenAddress(address)}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onClick={copyAddress}>
          <HugeiconsIcon icon={Copy01Icon} aria-hidden />
          Copy address
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
            {THEMES.map(({ value, label, icon }) => (
              <DropdownMenuRadioItem key={value} value={value}>
                <HugeiconsIcon icon={icon} aria-hidden />
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onSignOut}>
          <HugeiconsIcon icon={Logout01Icon} aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
