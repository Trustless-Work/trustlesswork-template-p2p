"use client"

import * as React from "react"
import { useRender } from "@base-ui/react/use-render"
import {
  Controller,
  FormProvider,
  useFormContext,
  useFormState,
  type ControllerProps,
  type FieldPath,
  type FieldValues,
} from "react-hook-form"

import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"

const Form = FormProvider

const FormFieldContext = React.createContext<string | null>(null)
const FormItemContext = React.createContext<string | null>(null)

function FormField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
>(props: ControllerProps<TFieldValues, TName>) {
  return (
    <FormFieldContext value={props.name}>
      <Controller {...props} />
    </FormFieldContext>
  )
}

function useFormField() {
  const name = React.use(FormFieldContext)
  const id = React.use(FormItemContext)

  if (name === null || id === null) {
    throw new Error("Form parts must be inside <FormField> and <FormItem>")
  }

  const { getFieldState } = useFormContext()
  const formState = useFormState({ name })
  const { error } = getFieldState(name, formState)

  return {
    error,
    controlId: `${id}-control`,
    descriptionId: `${id}-description`,
    messageId: `${id}-message`,
  }
}

function FormItem(props: React.ComponentProps<typeof Field>) {
  const id = React.useId()

  return (
    <FormItemContext value={id}>
      <Field {...props} />
    </FormItemContext>
  )
}

function FormLabel(props: React.ComponentProps<typeof FieldLabel>) {
  const { controlId } = useFormField()

  return <FieldLabel htmlFor={controlId} {...props} />
}

function FormControl({ children }: { children: React.ReactElement }) {
  const { error, controlId, descriptionId, messageId } = useFormField()

  return useRender({
    render: children,
    props: {
      id: controlId,
      "aria-describedby": error
        ? `${descriptionId} ${messageId}`
        : descriptionId,
      "aria-invalid": error !== undefined,
    },
  })
}

function FormDescription(props: React.ComponentProps<typeof FieldDescription>) {
  const { descriptionId } = useFormField()

  return <FieldDescription id={descriptionId} {...props} />
}

function FormMessage(props: React.ComponentProps<typeof FieldError>) {
  const { error, messageId } = useFormField()

  return <FieldError id={messageId} errors={[error]} {...props} />
}

export {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormDescription,
  FormMessage,
}
