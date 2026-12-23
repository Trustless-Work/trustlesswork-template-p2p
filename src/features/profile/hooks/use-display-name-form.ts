"use client"

import { useState } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import {
  displayNameSchema,
  type DisplayNameChange,
  type DisplayNameInput,
} from "@/lib/schemas/display-name.schema"

import { saveDisplayName } from "../services/profile.service"

export function useDisplayNameForm(initialName: string | null) {
  const router = useRouter()
  const [savedName, setSavedName] = useState(initialName)
  const form = useForm<DisplayNameInput, unknown, DisplayNameChange>({
    resolver: zodResolver(displayNameSchema),
    defaultValues: { displayName: initialName ?? "" },
  })

  const { mutate, isPending, error } = useMutation({
    mutationFn: saveDisplayName,
    onSuccess: (name) => {
      setSavedName(name)
      form.reset({ displayName: name ?? "" })
      toast.success(name ? "Name saved" : "Name removed")
      // The browser keeps the page that the server rendered with the old name.
      router.refresh()
    },
  })

  return {
    form,
    savedName,
    onSubmit: form.handleSubmit((values) => mutate(values)),
    isSaving: isPending,
    error,
  }
}
