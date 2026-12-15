import { PANELS } from "../panels/registry";
import type { PanelProps } from "../panels/types";

export function PanelGrid(props: PanelProps) {
  return (
    <div className="mt-8 grid grid-cols-1 gap-x-10 gap-y-8 md:grid-cols-2">
      {PANELS.map(({ id, Component }) => (
        <Component key={id} {...props} />
      ))}
    </div>
  );
}
