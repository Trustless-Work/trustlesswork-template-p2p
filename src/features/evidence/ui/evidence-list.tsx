"use client"

import { useState } from "react"
import { Download04Icon, ViewIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { CopyButton } from "@/components/shared/copy-button"
import { Button, buttonVariants } from "@/components/ui/button"

import type { EvidenceItem } from "../schemas/evidence-response.schema"
import { evidenceFileUrl } from "../services/evidence.service"
import {
  CONTEXT_LABELS,
  KIND_LABELS,
  sizeText,
  TYPE_LABELS,
} from "../utils/evidence-text"
import { ImageViewer } from "./image-viewer"

const timeFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
})

const ROLE_LABELS = { buyer: "Buyer", seller: "Seller" }

const shortHash = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-8)}`

function bylineOf({ author, createdAt }: EvidenceItem): string {
  const name = author.displayName ?? author.shortAddress
  return `${ROLE_LABELS[author.role]} · ${name} · ${timeFormat.format(new Date(createdAt))}`
}

function detailsOf(file: NonNullable<EvidenceItem["file"]>): string {
  return `${TYPE_LABELS[file.mimeType] ?? file.mimeType} · ${sizeText(file.sizeBytes)} · SHA-256 ${file.sha256}`
}

interface EvidenceListProps {
  orderId: string
  items: readonly EvidenceItem[]
}

/**
 * §5.11: every item of the order, oldest first. Names and texts come from the parties: they are
 * shown as text only, never as markup or links.
 */
export const EvidenceList = ({ orderId, items }: EvidenceListProps) => {
  const [viewing, setViewing] = useState<EvidenceItem | null>(null)
  // Kept after closing, so that the dialog can close and return the focus.
  const [isOpen, setIsOpen] = useState(false)

  return (
    <>
      <ol className="flex flex-col divide-y">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-sm font-medium break-words">
                {item.file?.name ?? KIND_LABELS[item.kind]}
              </p>
              <p className="text-sm text-muted-foreground">
                <span>{bylineOf(item)}</span>
                <span className="label-mono">
                  {" "}
                  · {CONTEXT_LABELS[item.context]}
                </span>
              </p>
              {item.text !== null && (
                <p className="text-sm break-words whitespace-pre-wrap">
                  {item.text}
                </p>
              )}
              {item.file && (
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-muted-foreground">
                    {TYPE_LABELS[item.file.mimeType] ?? item.file.mimeType} ·{" "}
                    {sizeText(item.file.sizeBytes)} · SHA-256{" "}
                    {shortHash(item.file.sha256)}
                  </span>
                  <CopyButton
                    text={item.file.sha256}
                    label={`SHA-256 of ${item.file.name}`}
                  />
                </div>
              )}
            </div>
            {item.file && (
              <div className="shrink-0">
                {item.file.mimeType.startsWith("image/") ? (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`View ${item.file.name}`}
                    onClick={() => {
                      setViewing(item)
                      setIsOpen(true)
                    }}
                  >
                    <HugeiconsIcon
                      icon={ViewIcon}
                      aria-hidden
                      data-icon="inline-start"
                    />
                    View
                  </Button>
                ) : (
                  <a
                    href={evidenceFileUrl(orderId, item.id)}
                    download={item.file.name}
                    aria-label={`Download ${item.file.name}`}
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                  >
                    <HugeiconsIcon
                      icon={Download04Icon}
                      aria-hidden
                      data-icon="inline-start"
                    />
                    Download
                  </a>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      {viewing?.file && (
        <ImageViewer
          open={isOpen}
          onOpenChange={setIsOpen}
          src={evidenceFileUrl(orderId, viewing.id)}
          name={viewing.file.name}
          byline={bylineOf(viewing)}
          details={detailsOf(viewing.file)}
        />
      )}
    </>
  )
}
