import type { SVGProps } from "react";

export function ArchMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M4 21V11a8 8 0 0 1 16 0v10M8 21V11.5a4 4 0 0 1 8 0V21"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="square"
      />
    </svg>
  );
}
