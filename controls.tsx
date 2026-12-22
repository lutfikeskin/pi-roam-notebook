import type { ButtonHTMLAttributes } from "react";
const paths = {
  play: "M5 2.5 13.5 8 5 13.5Z",
  all: "M2 3l6 5-6 5z M9 3l6 5-6 5z",
  debug:
    "M5 5h6v5a3 3 0 0 1-6 0z M6 5V4a2 2 0 0 1 4 0v1 M2 4l3 3m6 0 3-3 M2 9h3m6 0h3 M2 14l3-3m6 0 3 3M8 9v4",
  shutdown: "M8 1v6 M4 3a6 6 0 1 0 8 0",
  stop: "M3 3h10v10H3z",
  restart: "M3 3v4h4M3 7a5.5 5.5 0 1 1 1 5",
  edit: "M3 10l8-8 3 3-8 8-4 1z M9 4l3 3",
  done: "M2 8l4 4 8-8",
  up: "M3 8l5-5 5 5M8 3v10",
  down: "M3 8l5 5 5-5M8 13V3",
  trash: "M2 4h12 M6 4V2h4v2 M4 4l.7 10h6.6L12 4 M7 7v4m2-4v4",
  undo: "M2 7l4-4M2 7l4 4M3 7h6q5 0 5 6",
  save: "M2 2h9l3 3v9H2z M5 2v4h5V2 M5 14V9h6v5",
  download: "M8 2v8M4 6l4 4 4-4M2 11v3h12v-3",
  fold: "M4 1l4 4 4-4 M4 15l4-4 4 4 M2 8h12",
  expand: "M4 5l4-4 4 4 M4 11l4 4 4-4 M2 8h12",
  vs: "M2 5l2-1 8 7V5l-8 7-2-1 10-9 2 1v10l-2 1z",
  plus: "M8 2v12 M2 8h12",
  kernel: "M4 4h8v8H4z M6 1v3m4-3v3M6 12v3m4-3v3M1 6h3m-3 4h3m8-4h3m-3 4h3",
  copy: "M6 6h8v8H6z M3 10H2V2h8v1",
  clear: "M2 4h11M2 8h5M2 12h4M9 9l5 5m0-5-5 5",
};
export function Tool({
  icon,
  label,
  text,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: keyof typeof paths;
  label: string;
  text?: string;
}) {
  return (
    <button type="button" title={label} aria-label={label} {...rest}>
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={paths[icon]} />
      </svg>
      {text && <span>{text}</span>}
    </button>
  );
}
