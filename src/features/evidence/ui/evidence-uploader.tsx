"use client"

import { useId, useRef, useState } from "react"
import {
  Camera01Icon,
  Cancel01Icon,
  CloudUploadIcon,
  Pdf01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { ChoiceGroup, ChoiceOption } from "@/components/ui/choice-option"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Notice } from "@/components/ui/notice"
import { Textarea } from "@/components/ui/textarea"
import type {
  EvidenceContext,
  EvidenceKind,
  EvidenceTextKind,
} from "@/domain/evidence"
import { MAX_FILES, TEXT_LIMITS } from "@/domain/evidence"
import { findTextProblem, toPlainText } from "@/domain/plain-text"
import { cn } from "@/lib/utils"

import { type ChosenFile, useChosenFile } from "../hooks/use-chosen-file"
import {
  type SubmitState,
  useSubmitEvidence,
} from "../hooks/use-submit-evidence"
import {
  describeProblem,
  KIND_LABELS,
  LIMITS_TEXT,
  sizeText,
  textsFullText,
  textsLeftText,
} from "../utils/evidence-text"

interface EvidenceUploaderProps {
  orderId: string
  context: EvidenceContext
  /** From the server (`canAdd`): what this person may add here now. */
  kinds: readonly EvidenceKind[]
  filesLeft: number
  /** From the server: texts of each kind this person can still add to the order (`OD-B18`). */
  textsLeft: Partial<Record<EvidenceTextKind, number>>
  /** In a step that can be skipped, its button is not the primary one (§5.10). */
  isOptional?: boolean
  onSubmitted?: (id: string) => void
}

const SEND_LABELS: Readonly<Record<EvidenceKind, string>> = {
  FILE: "Send file",
  BANK_REFERENCE: "Send reference",
  NOTE: "Send note",
}

const PLACEHOLDERS: Readonly<Record<EvidenceTextKind, string>> = {
  BANK_REFERENCE: "e.g. TRX-20261224-0042",
  NOTE: "e.g. I paid at 14:05 from my savings account; my bank shows it as sent.",
}

/** Why a kind is no longer offered here. */
const fullText = (kind: EvidenceKind) =>
  kind === "FILE"
    ? `You already added ${MAX_FILES} files here.`
    : textsFullText(kind)

const percent = (fraction: number) => `${Math.round(fraction * 100)} %`

/** Announced in quarters, so that a screen reader is not flooded. */
function progressMessage(state: SubmitState): string {
  if (state.status === "checking") return "Checking whether it was saved…"
  if (state.status === "unconfirmed" && state.isReading) {
    return "Reading the list…"
  }
  if (state.status !== "sending") return ""
  if (state.progress === null) return "Sending…"
  return `Uploading, ${percent(Math.floor(state.progress * 4) / 4)}`
}

/**
 * One uploader for every context: F-05 places it for the payment receipt and the Evidence area for
 * disputes. The server says what is allowed; nothing shows as saved before it answers.
 */
export const EvidenceUploader = ({
  orderId,
  context,
  kinds,
  filesLeft,
  textsLeft,
  isOptional = false,
  onSubmitted,
}: EvidenceUploaderProps) => {
  const id = useId()
  const leftOf = (kind: EvidenceKind) =>
    kind === "FILE" ? filesLeft : (textsLeft[kind] ?? 0)
  const offered = kinds.filter((kind) => leftOf(kind) > 0)
  const full = kinds.filter((kind) => leftOf(kind) === 0)
  const [kind, setKind] = useState<EvidenceKind | undefined>(offered[0])
  const [text, setText] = useState("")
  const [saved, setSaved] = useState("")
  const { chosen, choose, clear } = useChosenFile()
  const { state, submit, checkAgain, refresh, reset } = useSubmitEvidence(
    orderId,
    context,
    (evidenceId, sent) => {
      setSaved(`${KIND_LABELS[sent]} saved.`)
      onSubmitted?.(evidenceId)
    }
  )
  const current = kind && offered.includes(kind) ? kind : offered[0]
  const isBusy = state.status === "sending" || state.status === "checking"

  if (!current) {
    return (
      <Notice title="You already added the most evidence here">
        {full.map(fullText).join(" ")}
      </Notice>
    )
  }

  const plain = toPlainText(text)
  const textProblem =
    current === "FILE" ? null : findTextProblem(plain, TEXT_LIMITS[current])
  const canSend =
    !isBusy &&
    state.status !== "unconfirmed" &&
    !(state.status === "failed" && state.isStale) &&
    (current === "FILE" ? chosen !== null && !chosen.problem : !textProblem)

  const send = async () => {
    setSaved("")
    const done = await submit(
      current === "FILE" && chosen
        ? { kind: "FILE", file: chosen.file }
        : { kind: current as EvidenceTextKind, text: plain }
    )
    if (done) {
      clear()
      setText("")
    }
  }

  const pick = (file: File | undefined) => {
    if (!file) return
    reset()
    setSaved("")
    void choose(file)
  }

  return (
    <div className="flex flex-col gap-4">
      {offered.length > 1 && (
        <div className="flex flex-col gap-2">
          <span id={`${id}-kind`} className="label-mono text-muted-foreground">
            What you add
          </span>
          <ChoiceGroup
            variant="segment"
            aria-labelledby={`${id}-kind`}
            value={current}
            onValueChange={(value) => {
              setKind(value as EvidenceKind)
              reset()
            }}
            disabled={isBusy}
          >
            {offered.map((option) => (
              <ChoiceOption key={option} value={option} variant="segment">
                {KIND_LABELS[option]}
              </ChoiceOption>
            ))}
          </ChoiceGroup>
        </div>
      )}
      {full.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {full.map(fullText).join(" ")}
        </p>
      )}

      {current === "FILE" ? (
        chosen ? (
          <ChosenFileRow
            chosen={chosen}
            disabled={isBusy}
            onRemove={() => {
              clear()
              reset()
            }}
          />
        ) : (
          <DropZone filesLeft={filesLeft} disabled={isBusy} onFile={pick} />
        )
      ) : (
        <TextField
          id={`${id}-text`}
          kind={current}
          left={leftOf(current)}
          value={text}
          disabled={isBusy}
          problem={text === "" ? null : textProblem}
          onChange={(value) => {
            setText(value)
            if (state.status === "failed") reset()
          }}
        />
      )}

      {chosen?.problem && current === "FILE" && (
        <Notice variant="error" title={describeProblem(chosen.problem).title}>
          {describeProblem(chosen.problem).description}
        </Notice>
      )}

      {state.status === "sending" && state.progress !== null && (
        <div className="flex items-center gap-3">
          <div
            className="h-px flex-1 bg-muted"
            role="progressbar"
            aria-label="Upload progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(state.progress * 100)}
          >
            <div
              className="h-px bg-foreground transition-[width]"
              style={{ width: percent(state.progress).replace(" ", "") }}
            />
          </div>
          <span className="font-mono text-xs text-muted-foreground">
            {percent(state.progress)}
          </span>
        </div>
      )}

      <p role="status" data-slot="uploader-status" className="sr-only">
        {progressMessage(state) || saved}
      </p>

      {(state.status === "failed" || state.status === "unconfirmed") && (
        <Notice
          variant="error"
          title={state.error.title}
          action={
            state.status === "unconfirmed" ? (
              <Button
                variant="outline"
                size="sm"
                disabled={state.isReading}
                onClick={() => checkAgain()}
              >
                {state.isReading ? "Reading the list…" : "Read the list again"}
              </Button>
            ) : (
              state.isStale && (
                <Button variant="outline" size="sm" onClick={() => refresh()}>
                  Show what I can do now
                </Button>
              )
            )
          }
        >
          {state.error.description}
        </Notice>
      )}

      <Notice title="Evidence cannot be deleted">
        Cover account numbers and anything else that is not needed before you
        send it. The other party and, in a dispute, the arbiter will see it.
      </Notice>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant={isOptional ? "outline" : "default"}
          onClick={send}
          disabled={!canSend}
        >
          {isBusy ? "Sending…" : SEND_LABELS[current]}
        </Button>
        {saved && !isBusy && (
          <span className="text-sm text-muted-foreground" aria-hidden>
            {saved}
          </span>
        )}
      </div>
    </div>
  )
}

const DropZone = ({
  filesLeft,
  disabled,
  onFile,
}: {
  filesLeft: number
  disabled: boolean
  onFile: (file: File | undefined) => void
}) => {
  const chooser = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const [isOver, setIsOver] = useState(false)

  return (
    <div
      data-slot="drop-zone"
      onDragOver={(event) => {
        event.preventDefault()
        if (!disabled) setIsOver(true)
      }}
      onDragLeave={() => setIsOver(false)}
      onDrop={(event) => {
        event.preventDefault()
        setIsOver(false)
        if (!disabled) onFile(event.dataTransfer.files[0])
      }}
      className={cn(
        "flex flex-col items-center gap-3 rounded-control border border-dashed bg-field px-4 py-8 text-center transition-colors hover:border-foreground/30",
        isOver && "border-solid border-foreground"
      )}
    >
      <HugeiconsIcon
        icon={CloudUploadIcon}
        aria-hidden
        className="size-6 text-muted-foreground"
      />
      <p className="text-sm">Drop a file here or choose one</p>
      {/* `foreground`: `muted-foreground` on `field` is below 4.5:1 at this size. */}
      <p className="font-mono text-xs">
        {LIMITS_TEXT} · {filesLeft} of {MAX_FILES} files left
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          variant="outline"
          disabled={disabled}
          onClick={() => chooser.current?.click()}
        >
          Choose a file
        </Button>
        <Button
          variant="outline"
          className="md:hidden"
          disabled={disabled}
          onClick={() => camera.current?.click()}
        >
          <HugeiconsIcon
            icon={Camera01Icon}
            aria-hidden
            data-icon="inline-start"
          />
          Take photo
        </Button>
      </div>
      {/* Hidden: the buttons above are the way in, by keyboard too. */}
      <input
        ref={chooser}
        type="file"
        hidden
        accept="image/jpeg,image/png,image/webp,application/pdf"
        onChange={(event) => {
          onFile(event.target.files?.[0])
          event.target.value = ""
        }}
      />
      <input
        ref={camera}
        type="file"
        hidden
        accept="image/*"
        capture="environment"
        onChange={(event) => {
          onFile(event.target.files?.[0])
          event.target.value = ""
        }}
      />
    </div>
  )
}

const ChosenFileRow = ({
  chosen: { file, previewUrl },
  disabled,
  onRemove,
}: {
  chosen: ChosenFile
  disabled: boolean
  onRemove: () => void
}) => (
  <div className="flex items-center gap-3 rounded-control border p-3">
    {previewUrl ? (
      // A blob URL of the person's own file: next/image cannot optimize it.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={previewUrl}
        alt=""
        width={56}
        height={56}
        className="size-14 shrink-0 rounded-control border object-cover"
      />
    ) : (
      <span className="flex size-14 shrink-0 items-center justify-center rounded-control border">
        <HugeiconsIcon icon={Pdf01Icon} aria-hidden className="size-6" />
      </span>
    )}
    <div className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-sm">{file.name}</span>
      <span className="font-mono text-xs text-muted-foreground">
        {sizeText(file.size)}
      </span>
    </div>
    <Button
      variant="outline"
      size="icon-sm"
      aria-label={`Remove ${file.name}`}
      disabled={disabled}
      onClick={onRemove}
    >
      <HugeiconsIcon icon={Cancel01Icon} aria-hidden />
    </Button>
  </div>
)

const TextField = ({
  id,
  kind,
  left,
  value,
  disabled,
  problem,
  onChange,
}: {
  id: string
  kind: EvidenceTextKind
  left: number
  value: string
  disabled: boolean
  problem: string | null
  onChange: (value: string) => void
}) => {
  const { max } = TEXT_LIMITS[kind]
  const Field = kind === "NOTE" ? Textarea : Input
  const count = [...toPlainText(value)].length

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{KIND_LABELS[kind]}</Label>
      <Field
        id={id}
        value={value}
        disabled={disabled}
        placeholder={PLACEHOLDERS[kind]}
        autoComplete="off"
        spellCheck={kind === "NOTE"}
        aria-invalid={problem ? true : undefined}
        aria-describedby={`${id}-count`}
        onChange={(
          event: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>
        ) => onChange(event.target.value)}
      />
      <p
        id={`${id}-count`}
        className={cn(
          "font-mono text-xs text-muted-foreground",
          problem && "text-destructive"
        )}
      >
        {count} / {max} · {textsLeftText(kind, left)}
        {problem && ` · ${problem}`}
      </p>
    </div>
  )
}
