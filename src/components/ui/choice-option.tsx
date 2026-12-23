"use client"

import * as React from "react"
import { Radio } from "@base-ui/react/radio"
import { RadioGroup } from "@base-ui/react/radio-group"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const choiceGroupVariants = cva("flex gap-2", {
  variants: {
    variant: { list: "flex-col", segment: "flex-row flex-wrap" },
  },
  defaultVariants: { variant: "list" },
})

const choiceOptionVariants = cva(
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-input px-4 py-2 text-sm text-foreground transition-colors hover:border-foreground/30 has-focus-visible:border-primary has-focus-visible:ring-1 has-focus-visible:ring-primary has-data-checked:border-foreground has-data-disabled:pointer-events-none has-data-disabled:opacity-50",
  {
    variants: {
      variant: { list: "w-full", segment: "flex-1" },
    },
    defaultVariants: { variant: "list" },
  }
)

type ChoiceVariant = VariantProps<typeof choiceOptionVariants>

function ChoiceGroup<Value extends string>({
  className,
  variant,
  ...props
}: RadioGroup.Props<Value> & ChoiceVariant) {
  return (
    <RadioGroup
      data-slot="choice-group"
      className={cn(choiceGroupVariants({ variant }), className)}
      {...props}
    />
  )
}

function ChoiceOption({
  value,
  variant,
  children,
}: ChoiceVariant & { value: string; children: React.ReactNode }) {
  return (
    <label
      data-slot="choice-option"
      className={cn(choiceOptionVariants({ variant }))}
    >
      <Radio.Root
        value={value}
        className="flex size-4 shrink-0 items-center justify-center rounded-full border border-input outline-none data-checked:border-foreground data-checked:bg-foreground"
      >
        <Radio.Indicator className="size-1.5 rounded-full bg-background" />
      </Radio.Root>
      {children}
    </label>
  )
}

export { ChoiceGroup, ChoiceOption, choiceOptionVariants }
