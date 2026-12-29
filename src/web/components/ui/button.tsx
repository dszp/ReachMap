import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

// From shadcn/ui, with only the variants that are used. Every size is at least 44 px, for touch.
// The focus outline is in styles.css, the same for everything.
const buttonVariants = cva(
  "inline-flex h-11 shrink-0 items-center justify-center rounded-lg border font-medium whitespace-nowrap [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/85",
        outline: "border-input bg-background hover:bg-muted",
        ghost: "border-transparent hover:bg-muted",
      },
      size: { default: "px-4", icon: "w-11" },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
)

function Button({
  className,
  variant,
  size,
  type = "button",
  ...props
}: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      data-slot="button"
      type={type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button }
