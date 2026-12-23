import { toReturnPath } from "@/helpers/return-path.helper"

const KEY = "p2p:return-path"

/** The provider comes back to the registered URL, without a query: keep the page here meanwhile. */
export function savePendingReturnPath(path: string): void {
  sessionStorage.setItem(KEY, path)
}

export function takePendingReturnPath(): string {
  const path = sessionStorage.getItem(KEY)
  sessionStorage.removeItem(KEY)
  return toReturnPath(path)
}
