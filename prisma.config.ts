import { defineConfig } from "prisma/config"

import { cliDatabaseUrl } from "./src/lib/env/tooling-env-schema"

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: cliDatabaseUrl },
})
