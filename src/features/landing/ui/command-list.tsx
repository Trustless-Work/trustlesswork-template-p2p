import { CopyButton } from "@/components/shared/copy-button"

import { commands } from "../content"

export const CommandList = () => (
  <ol className="flex flex-col divide-y rounded-card border bg-card shadow-card dark:shadow-none">
    {commands.map(({ title, command }, index) => (
      <li key={title} className="flex flex-col gap-1 px-5 py-3">
        <div className="flex items-center justify-between gap-4">
          <h3 className="text-sm font-medium">
            <span className="font-mono text-muted-foreground">{index + 1}</span>{" "}
            {title}
          </h3>
          <CopyButton text={command} label={title} />
        </div>
        <pre
          translate="no"
          className="font-mono text-xs wrap-anywhere whitespace-pre-wrap text-muted-foreground"
        >
          <code>{command}</code>
        </pre>
      </li>
    ))}
  </ol>
)
