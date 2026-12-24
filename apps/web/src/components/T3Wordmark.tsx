import type { SVGProps } from "react";

// Keeps upstream's name so its callers stay unchanged; the drawing is Swarm Galaxy's mark.
export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M16.35 11.35 L16.80 12.37 L16.99 13.57 L16.86 14.86 L16.40 16.16 L15.58 17.39 L14.42 18.44 L12.97 19.23 L11.28 19.67 L9.44 19.71 L7.56 19.29 L5.75 18.40 L4.12 17.06 L2.80 15.30 L1.88 13.19 L1.46 10.84 M7.65 12.65 L7.20 11.63 L7.01 10.43 L7.14 9.14 L7.60 7.84 L8.42 6.61 L9.58 5.56 L11.03 4.77 L12.72 4.33 L14.56 4.29 L16.44 4.71 L18.25 5.60 L19.88 6.94 L21.20 8.70 L22.12 10.81 L22.54 13.16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
    </svg>
  );
}
