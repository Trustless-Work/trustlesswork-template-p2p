"use client"

import {
  DashboardSquare01Icon,
  Invoice01Icon,
  JusticeScale01Icon,
  Menu01Icon,
  Store01Icon,
  Tag01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import Link from "next/link"
import { usePathname } from "next/navigation"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLinkItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

const SECTIONS = [
  { href: "/market", label: "Market", icon: Store01Icon },
  { href: "/offers", label: "My offers", icon: Tag01Icon },
  { href: "/orders", label: "Orders", icon: Invoice01Icon },
  { href: "/dashboard", label: "Dashboard", icon: DashboardSquare01Icon },
  { href: "/profile", label: "Profile", icon: UserIcon },
]
const ARBITER_SECTION = {
  href: "/arbiter",
  label: "Disputes",
  icon: JusticeScale01Icon,
}

interface AppNavigationProps {
  isArbiter: boolean
}

export const AppNavigation = ({ isArbiter }: AppNavigationProps) => {
  const pathname = usePathname()
  const sections = isArbiter ? [...SECTIONS, ARBITER_SECTION] : SECTIONS
  const currentOf = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`) ? "page" : undefined

  return (
    <>
      <nav aria-label="Sections" className="hidden self-stretch lg:flex">
        {sections.map(({ href, label }) => (
          <Link
            key={href}
            href={href}
            aria-current={currentOf(href)}
            className={cn(
              "-mb-px flex items-center border-b border-transparent px-3 text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-primary",
              "aria-[current=page]:border-primary aria-[current=page]:text-foreground"
            )}
          >
            {label}
          </Link>
        ))}
      </nav>
      <div className="lg:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button variant="outline" size="icon" aria-label="Sections" />
            }
          >
            <HugeiconsIcon icon={Menu01Icon} aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {sections.map(({ href, label, icon }) => (
              <DropdownMenuLinkItem
                key={href}
                closeOnClick
                aria-current={currentOf(href)}
                className="aria-[current=page]:font-medium"
                render={<Link href={href} />}
              >
                <HugeiconsIcon icon={icon} aria-hidden />
                {label}
              </DropdownMenuLinkItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  )
}
