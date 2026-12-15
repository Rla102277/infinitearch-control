import { T } from "gt-react";
import type { ReactNode } from "react";

export const ACTION =
  "-mx-2 inline-flex min-h-11 cursor-pointer items-center px-2 underline decoration-arch-gold decoration-2 underline-offset-4 hover:text-arch-gold focus-visible:outline-2 focus-visible:outline-arch-gold";

export const RED = "text-error-foreground";

export function NotCollected() {
  return (
    <span className="text-arch-forest/75">
      <T>Not collected yet</T>
    </span>
  );
}

/** A small caps sub-head with a thin rule, one per entry type inside the section. */
export function SubHead({ id, children }: { readonly id: string; readonly children: ReactNode }) {
  return (
    <h3
      id={id}
      className="arch-label mt-8 border-b border-arch-forest/40 pb-1 text-base font-medium"
    >
      {children}
    </h3>
  );
}
