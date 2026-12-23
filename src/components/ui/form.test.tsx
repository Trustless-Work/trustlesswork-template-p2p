// @vitest-environment happy-dom
import { zodResolver } from "@hookform/resolvers/zod"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { useForm } from "react-hook-form"
import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "./form"
import { Input } from "./input"

const schema = z.object({
  alias: z.string().min(3, "Use 3 characters or more"),
})
type Values = z.infer<typeof schema>

const AliasForm = ({ onSubmit }: { onSubmit: (values: Values) => void }) => {
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { alias: "" },
  })

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit((values) => onSubmit(values))}>
        <FormField
          control={form.control}
          name="alias"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Alias</FormLabel>
              <FormControl>
                <Input {...field} />
              </FormControl>
              <FormDescription>Visible to others</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <button type="submit">Save</button>
      </form>
    </Form>
  )
}

function describedText(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent)
    .join(" | ")
}

afterEach(cleanup)

describe("Form", () => {
  it("shows the schema error, links it to the input and blocks the submit", async () => {
    const onSubmit = vi.fn()
    render(<AliasForm onSubmit={onSubmit} />)
    const input = screen.getByLabelText("Alias")
    expect(input.getAttribute("aria-invalid")).toBe("false")

    fireEvent.click(screen.getByText("Save"))

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Use 3 characters or more"
    )
    expect(input.getAttribute("aria-invalid")).toBe("true")
    expect(describedText(input)).toBe(
      "Visible to others | Use 3 characters or more"
    )
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("submits the parsed values", async () => {
    const onSubmit = vi.fn()
    render(<AliasForm onSubmit={onSubmit} />)

    fireEvent.change(screen.getByLabelText("Alias"), {
      target: { value: "ana" },
    })
    fireEvent.click(screen.getByText("Save"))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ alias: "ana" }))
  })
})
