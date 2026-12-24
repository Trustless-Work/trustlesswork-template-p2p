"use client"

import { useEffect, useRef, useState } from "react"

import {
  detectFileType,
  findFileProblem,
  MAX_FILE_BYTES,
} from "@/domain/evidence"

export interface ChosenFile {
  readonly file: File
  /** A blob URL for an image, revoked when the file is removed or replaced. */
  readonly previewUrl: string | null
  /** The code of the check that refuses it, as the server would, or null. */
  readonly problem: string | null
}

async function check(file: File) {
  if (file.size > MAX_FILE_BYTES)
    return { problem: "FILE_TOO_LARGE", type: null }
  const bytes = new Uint8Array(await file.arrayBuffer())
  return {
    problem: findFileProblem(bytes, file.name, file.type),
    type: detectFileType(bytes),
  }
}

/** The file chosen before sending, checked in the browser first (FR-024). The server checks again. */
export function useChosenFile() {
  const [chosen, setChosen] = useState<ChosenFile | null>(null)
  // The latest pick; a slower check of an older pick, or one that ends after unmount, is dropped.
  const latest = useRef(0)

  useEffect(() => () => void (latest.current = -1), [])

  useEffect(() => {
    const url = chosen?.previewUrl
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [chosen?.previewUrl])

  const choose = async (file: File) => {
    const pick = ++latest.current
    const { problem, type } = await check(file)
    if (pick !== latest.current) return
    setChosen({
      file,
      problem,
      // The content decides, as on the server: a preview only for a real image.
      previewUrl:
        !problem && type?.startsWith("image/")
          ? URL.createObjectURL(file)
          : null,
    })
  }

  const clear = () => {
    latest.current++
    setChosen(null)
  }

  return { chosen, choose, clear }
}
