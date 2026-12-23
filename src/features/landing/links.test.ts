import { existsSync, readdirSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

import { externalLinks, internalLinks, repositoryLinks } from "./links"

/** `/login` for `src/app/(wallet)/(auth)/login/page.tsx`. */
const routes = readdirSync("src/app", { recursive: true, encoding: "utf8" })
  .filter((file) => /(^|\/)page\.tsx$/.test(file))
  .map(
    (file) =>
      "/" +
      file
        .split("/")
        .slice(0, -1)
        .filter((segment) => !segment.startsWith("("))
        .join("/")
  )

/** GitHub's anchor for a heading: lowercase, spaces to hyphens. */
const anchorsOf = (file: string) =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => /^#+ /.test(line))
    .map((line) =>
      line
        .replace(/^#+ /, "")
        .toLowerCase()
        .replace(/[^\w\- ]/g, "")
        .replaceAll(" ", "-")
    )

describe("landing links", () => {
  it.each(Object.values(internalLinks))("%s is a page of the app", (href) => {
    expect(routes).toContain(href)
  })

  const documents = Object.values(repositoryLinks)
    .filter((href) => href.includes("/blob/HEAD/"))
    .map((href) => href.split("/blob/HEAD/")[1])

  it("links documents of this repository", () => {
    expect(documents).toHaveLength(4)
  })

  it.each(documents)("%s exists, with its section", (document) => {
    const [file, anchor] = document.split("#")

    expect(existsSync(file)).toBe(true)
    if (anchor) expect(anchorsOf(file)).toContain(anchor)
  })

  it("uses https in every external link", () => {
    expect(
      externalLinks.filter((href) => !href.startsWith("https://"))
    ).toEqual([])
  })
})
