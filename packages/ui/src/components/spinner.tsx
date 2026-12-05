import { cn } from "@workspace/ui/lib/utils";
import { Loader } from "@backshelf/icons";

function Spinner({
  className,
  "aria-hidden": ariaHidden,
  role,
  "aria-label": ariaLabel,
  ...props
}: React.ComponentProps<"svg">) {
  const decorative = ariaHidden === true || ariaHidden === "true";
  return (
    <Loader
      data-slot="spinner"
      aria-hidden={ariaHidden}
      role={decorative ? undefined : (role ?? "status")}
      aria-label={decorative ? undefined : (ariaLabel ?? "Loading")}
      className={cn(
        "size-4 animate-spin motion-reduce:animate-none",
        className
      )}
      {...props}
    />
  );
}

export { Spinner };
