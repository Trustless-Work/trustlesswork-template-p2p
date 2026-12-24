"use client"

import { Download04Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

interface ImageViewerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  src: string
  name: string
  /** Author and time, in one line. */
  byline: string
  /** Type, size and hash. */
  details: string
}

/**
 * §5.14: one image, whole. The dialog closes with Escape and gives the focus back to the button that
 * opened it. The image comes from the API, which serves it sandboxed.
 */
export const ImageViewer = ({
  open,
  onOpenChange,
  src,
  name,
  byline,
  details,
}: ImageViewerProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle className="truncate">{name}</DialogTitle>
        <DialogDescription>{byline}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex items-center justify-center bg-muted/50 p-4">
        {/* Served by the API with permission checks: next/image would fetch it from elsewhere. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={name}
          className="max-h-[60svh] max-w-full object-contain"
        />
      </DialogBody>
      <DialogFooter className="flex-row flex-wrap items-center justify-between">
        <span className="font-mono text-xs break-all text-muted-foreground">
          {details}
        </span>
        <a
          href={src}
          download={name}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <HugeiconsIcon
            icon={Download04Icon}
            aria-hidden
            data-icon="inline-start"
          />
          Download
        </a>
      </DialogFooter>
    </DialogContent>
  </Dialog>
)
