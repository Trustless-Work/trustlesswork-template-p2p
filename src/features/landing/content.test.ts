import { readFileSync } from "node:fs"
import { expect, it } from "vitest"

import { commands } from "./content"

it("shows the commands of the README, in the same order", () => {
  const section = readFileSync("README.md", "utf8")
    .split("## Run it locally")[1]
    .split("### What is running")[0]
  const blocks = [...section.matchAll(/```bash\n([\s\S]*?)\n```/g)].map(
    (match) => match[1]
  )

  expect(commands.map(({ command }) => command)).toEqual(blocks)
})
