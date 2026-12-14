import * as React from "react";
import { cn } from "@/lib/utils";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input className={cn("sf-field outline-none focus-visible:outline focus-visible:outline-offset-2", className)} {...props} />;
}
