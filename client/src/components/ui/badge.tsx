import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badge = cva("rounded-full px-3 py-1 text-sm font-medium", {
  variants: {
    tone: {
      checking: "bg-slate-100 text-slate-700",
      ready: "bg-emerald-100 text-emerald-900",
      unavailable: "bg-amber-100 text-amber-900",
    },
  },
});
export function Badge({
  tone,
  className,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...props} />;
}
