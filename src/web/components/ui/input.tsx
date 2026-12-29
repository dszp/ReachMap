import * as React from "react"
import { cn } from "cn"

// From shadcn/ui. Its text is 16 px at every width: below that, iOS zooms in on focus.
function Input({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      className={cn(
        "h-11 w-full min-w-0 rounded-lg border border-input bg-card px-3 text-base [&[readonly]]:border-dashed [&[readonly]]:bg-muted aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

export { Input }
