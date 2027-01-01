"use client"

import { useRef } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { orderQueryKeys } from "@/lib/query-keys"

import { cancelOrder } from "../services/cancellation.service"

/**
 * Sends the cancellation once. After it is accepted, the order the room reads is asked again, so
 * the page follows it without a reload; an error stays for the dialog to show.
 */
export function useCancelOrder(orderId: string, onDone: () => void) {
  const queryClient = useQueryClient()
  // Two clicks in the same frame would start two requests before `isPending` renders.
  const isSending = useRef(false)
  const { mutate, isPending, isSuccess, error } = useMutation({
    mutationFn: (withDeclaration: boolean) =>
      cancelOrder(orderId, withDeclaration),
    onSuccess: async ({ isSettling }) => {
      toast.success(
        isSettling
          ? "Cancellation accepted: returning funds"
          : "Order cancelled"
      )
      await queryClient.invalidateQueries({
        queryKey: orderQueryKeys.detail(orderId),
      })
      onDone()
    },
    onError: () => {
      isSending.current = false
    },
  })

  return {
    send: (withDeclaration: boolean) => {
      if (isSending.current) return
      isSending.current = true
      mutate(withDeclaration)
    },
    // Also while the order is read again after a success.
    isSending: isPending || isSuccess,
    error,
  }
}
