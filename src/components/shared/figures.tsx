/** Names and values, one per line. */
export const Figures = ({
  rows,
}: {
  rows: ReadonlyArray<{ readonly label: string; readonly value: string }>
}) => (
  <dl className="flex flex-col gap-3">
    {rows.map(({ label, value }) => (
      <div
        key={label}
        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
      >
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="font-mono text-sm break-all">{value}</dd>
      </div>
    ))}
  </dl>
)
