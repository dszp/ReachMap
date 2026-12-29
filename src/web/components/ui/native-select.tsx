import * as React from "react"
import { cn } from "cn"
import { ChevronDownIcon } from "lucide-react"

// From shadcn/ui. Its text is 16 px at every width: below that, iOS zooms in on focus.
function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <div className={cn("relative w-fit", className)} data-slot="native-select-wrapper">
      <select
        data-slot="native-select"
        className="h-11 w-full min-w-0 appearance-none rounded-lg border border-input text-ellipsis bg-card pr-9 pl-3 text-base disabled:opacity-100 [&[disabled]]:border-dashed [&[disabled]]:bg-muted [&[disabled]]:text-foreground aria-invalid:border-destructive"
        {...props}
      />
      <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
    </div>
  )
}

function NativeSelectOption(props: React.ComponentProps<"option">) {
  return <option data-slot="native-select-option" className="bg-[Canvas] text-[CanvasText]" {...props} />
}

export { NativeSelect, NativeSelectOption }
