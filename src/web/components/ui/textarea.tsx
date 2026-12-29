import * as React from "react"
import { cn } from "cn"

// From shadcn/ui. Its text is 16 px at every width: below that, iOS zooms in on focus.
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "block field-sizing-content min-h-24 w-full min-w-0 rounded-lg border border-input bg-card px-3 py-2 text-base [&[readonly]]:border-dashed [&[readonly]]:bg-muted aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
