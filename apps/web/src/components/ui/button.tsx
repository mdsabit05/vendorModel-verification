import { cva, type VariantProps } from "class-variance-authority";
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-[13px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-45 cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-accent text-[#06101c] hover:bg-[#4a9bf2]",
        secondary: "bg-raised text-ink border border-line hover:bg-[#2a2b2d]",
        ghost: "text-ink-2 hover:text-ink hover:bg-raised",
        danger: "bg-transparent text-bad border border-[#5a2a27] hover:bg-[#2a1716]",
      },
      size: { sm: "h-7 px-2.5", md: "h-8.5 px-3.5", icon: "h-8 w-8" },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, ...p }, ref) => (
  <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...p} />
));
