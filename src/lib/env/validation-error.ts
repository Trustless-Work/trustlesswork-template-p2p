interface EnvIssue {
  readonly message: string
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>
}

export function throwInvalidEnv(issues: readonly EnvIssue[]): never {
  const details = issues.map(({ message, path = [] }) => {
    const name = path
      .map((part) => String(typeof part === "object" ? part.key : part))
      .join(".")
    return `  - ${name}: ${message}`
  })

  throw new Error(
    `Invalid environment variables (see .env.example):\n${details.join("\n")}`
  )
}
