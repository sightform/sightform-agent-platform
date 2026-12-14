import * as React from "react";
import { cn } from "@/lib/utils";

export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea className={cn("sf-field outline-none focus-visible:outline focus-visible:outline-offset-2", className)} {...props} />;
}
