"use client"

import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

const ANY = "any"

interface FilterMenuProps {
  label: string
  value: string | undefined
  options: ReadonlyArray<{ readonly code: string; readonly name: string }>
  onValueChange: (value: string | undefined) => void
}

export const FilterMenu = ({
  label,
  value,
  options,
  onValueChange,
}: FilterMenuProps) => (
  <DropdownMenu>
    <DropdownMenuTrigger render={<Button variant="outline" size="lg" />}>
      {label}: {options.find(({ code }) => code === value)?.name ?? "Any"}
      <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start">
      <DropdownMenuRadioGroup
        value={value ?? ANY}
        onValueChange={(next: string) =>
          onValueChange(next === ANY ? undefined : next)
        }
      >
        <DropdownMenuRadioItem value={ANY} closeOnClick>
          Any
        </DropdownMenuRadioItem>
        {options.map(({ code, name }) => (
          <DropdownMenuRadioItem key={code} value={code} closeOnClick>
            {name}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
)
