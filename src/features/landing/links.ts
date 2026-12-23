/** Every link of the landing page. A fork changes them here. */

const REPOSITORY =
  "https://github.com/Trustless-Work/trustlesswork-template-p2p"

/** `HEAD` is the default branch of the repository. */
const DOCUMENTS = `${REPOSITORY}/blob/HEAD`

export const internalLinks = {
  app: "/login",
} as const

export const repositoryLinks = {
  repository: REPOSITORY,
  readme: `${DOCUMENTS}/README.md`,
  status: `${DOCUMENTS}/README.md#what-works-today`,
  setupGuide: `${DOCUMENTS}/docs/guides/setup.md`,
  documentation: `${DOCUMENTS}/docs/README.md`,
} as const

export const trustlessWorkLinks = {
  site: "https://www.trustlesswork.com",
  docs: "https://docs.trustlesswork.com",
  backoffice: "https://backoffice.trustlesswork.com",
  viewer: "https://viewer.trustlesswork.com",
} as const

export const cavosLinks = {
  site: "https://cavos.xyz",
  docs: "https://docs.cavos.xyz",
} as const

export const externalLinks = [
  ...Object.values(repositoryLinks),
  ...Object.values(trustlessWorkLinks),
  ...Object.values(cavosLinks),
]
