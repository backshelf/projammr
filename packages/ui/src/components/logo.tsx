import { LOGO, logoShapeKey } from "@workspace/ui/lib/logo-paths";
import { cn } from "@workspace/ui/lib/utils";
import { type ComponentProps, createElement } from "react";

export function Logo({ className, ...props }: ComponentProps<"svg">) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={LOGO.viewBox}
      width="2em"
      height="2em"
      fill="none"
      aria-hidden={props["aria-label"] ? undefined : true}
      className={cn("inline-block shrink-0", className)}
      {...props}
    >
      <g className="fill-primary">
        {LOGO.shapes.map((shape) =>
          createElement(shape.tag, { key: logoShapeKey(shape), ...shape.attrs })
        )}
      </g>
    </svg>
  );
}
