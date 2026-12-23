import { requirePageSession } from "@/lib/auth/require-page-session"

/**
 * Nothing below is rendered without a session. Next.js does not run a layout again when moving
 * between its pages: a page that reads private data calls `requirePageSession` too.
 */
export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  await requirePageSession()

  return children
}
