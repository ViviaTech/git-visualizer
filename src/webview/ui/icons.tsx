/** Simple line icons, drawn to match VS Code's codicons. */
import type { JSX } from 'preact';

const paths: Record<string, JSX.Element> = {
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5 14 14" />
    </>
  ),
  plus: <path d="M8 3v10M3 8h10" />,
  minus: <path d="M3 8h10" />,
  fit: <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />,
  target: (
    <>
      <circle cx="8" cy="8" r="3" />
      <path d="M8 1v3M8 12v3M1 8h3M12 8h3" />
    </>
  ),
  refresh: (
    <>
      <path d="M13 3v3h-3" />
      <path d="M13 6a5 5 0 1 0 .6 4" />
    </>
  ),
  sidebar: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M6 3v10" />
    </>
  ),
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  play: <path d="M5 3.2v9.6L12.8 8Z" />,
  pause: <path d="M5.5 3.5v9M10.5 3.5v9" />,
  eye: (
    <>
      <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M2 2l12 12M6.5 4C7 3.7 7.5 3.5 8 3.5c4 0 6.5 4.5 6.5 4.5s-.7 1.3-2 2.6M10 11.9c-.6.4-1.3.6-2 .6-4 0-6.5-4.5-6.5-4.5s.8-1.5 2.3-2.8" />
    </>
  ),
  chevron: <path d="M6 4l4 4-4 4" />,
  copy: (
    <>
      <rect x="5" y="5" width="8" height="8" rx="1.5" />
      <path d="M3 10.5V4a1 1 0 0 1 1-1h6.5" />
    </>
  ),
  help: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M6.3 6.3a1.8 1.8 0 1 1 2.5 1.6c-.5.3-.8.6-.8 1.1v.4M8 11.3v.2" />
    </>
  ),
  overlap: (
    <>
      <circle cx="6" cy="8" r="4.2" />
      <circle cx="10" cy="8" r="4.2" />
    </>
  ),
  sliders: (
    <>
      <path d="M2 5h5.5M11.5 5H14M2 11h2.5M8.5 11H14" />
      <circle cx="9.5" cy="5" r="2" />
      <circle cx="6.5" cy="11" r="2" />
    </>
  ),
  branch: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="5.5" r="1.5" />
      <path d="M4.5 5v6M11.5 7c0 2.5-3 2.5-7 4" />
    </>
  ),
  tag: (
    <>
      <path d="M2.5 2.5h5l6 6-5 5-6-6Z" />
      <circle cx="5.5" cy="5.5" r=".8" />
    </>
  ),
  merge: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="10" r="1.5" />
      <path d="M4.5 5v6M4.5 5c0 3 3 5 5.5 5" />
    </>
  ),
  file: <path d="M4 1.5h5l3 3v10H4Z M9 1.5v3h3" />,
  cloud: <path d="M4.5 12.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.6 1 2.5 2.5 0 0 1 .2 5Z" />,
  people: (
    <>
      <circle cx="6" cy="5.5" r="2.3" />
      <path d="M1.8 13.5c.4-2.4 2.1-3.8 4.2-3.8s3.8 1.4 4.2 3.8" />
      <path d="M10.5 3.4a2.2 2.2 0 0 1 0 4.2M12 9.9c1.2.5 2 1.7 2.2 3.6" />
    </>
  ),
  pr: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="12.5" r="1.5" />
      <path d="M4.5 5v6M11.5 11V6.5a2 2 0 0 0-2-2H7.5M9 3l-1.5 1.5L9 6" />
    </>
  ),
  external: <path d="M9.5 2.5h4v4M13.5 2.5 8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" />,
  arrowUp: <path d="M8 13.5v-11M4 6.5l4-4 4 4" />,
  publish: <path d="M8 10.5v-8M5 5.5l3-3 3 3M2.5 10v2.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V10" />,
  stash: <path d="M2.5 9h3l1 2h3l1-2h3M2.5 9l1.7-5.5h7.6L13.5 9v3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1Z" />,
  history: (
    <>
      <path d="M2.5 3v3h3" />
      <path d="M2.8 6a5.6 5.6 0 1 1-.4 2.6M8 5v3.3l2.2 1.4" />
    </>
  ),
  undo: <path d="M5.5 3l-3 3 3 3M2.5 6h6.2a4 4 0 0 1 0 8H6" />,
  pick: (
    <>
      <circle cx="4" cy="11.5" r="2.2" />
      <circle cx="11" cy="12" r="2.2" />
      <path d="M4.4 9.3C5 6.5 7 4 11.5 2.5c-1.1 2.5-1.2 5-.7 7.3" />
    </>
  ),
  colour: <path d="M8 2S3.5 6.7 3.5 9.7a4.5 4.5 0 0 0 9 0C12.5 6.7 8 2 8 2ZM8 11.8a2.2 2.2 0 0 1-2.2-2.2" />,
  running: (
    <>
      <circle cx="8" cy="8" r="5.5" stroke-dasharray="3 2.7" />
      <circle cx="8" cy="8" r="1.2" />
    </>
  ),
  arrowDown: <path d="M8 2.5v11M4 9.5l4 4 4-4" />,
  compare: (
    <>
      <circle cx="4" cy="4" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <path d="M4 5.6V9a3 3 0 0 0 3 3h3.4M12 10.4V7a3 3 0 0 0-3-3H5.6" />
    </>
  ),
  checkout: <path d="M3 8.5 6.5 12 13 4.5" />,
  list: (
    <>
      <circle cx="3.5" cy="4" r="1.3" />
      <circle cx="3.5" cy="8" r="1.3" />
      <circle cx="3.5" cy="12" r="1.3" />
      <path d="M7 4h7M7 8h7M7 12h7" />
    </>
  ),
  map: <path d="M1.5 3.5 5.5 2l5 1.5 4-1.5v10.5l-4 1.5-5-1.5-4 1.5ZM5.5 2v10.5M10.5 3.5V14" />,
  galaxy: (
    <>
      <circle cx="8" cy="8" r="1.4" />
      <path d="M8 4.2c3-.6 5 1.2 5 3.8 0 3.4-2.8 6-6.4 6M8 11.8c-3 .6-5-1.2-5-3.8C3 4.6 5.8 2 9.4 2" />
    </>
  ),
  trash: <path d="M2.5 4.5h11M6 4.5V2.8h4v1.7M4 4.5l.7 9h6.6l.7-9M6.7 7v4M9.3 7v4" />,
  check: <path d="M3 8.5 6.5 12 13 4.5" />,
  more: <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" stroke-width="2.4" />,
  message: <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2Z" />,
};

export function Icon({ name, size = 16 }: { name: keyof typeof paths | string; size?: number }) {
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}
