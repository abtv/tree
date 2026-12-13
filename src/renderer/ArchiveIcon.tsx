export function ArchiveIcon(): React.JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <rect x="1.25" y="2.25" width="13.5" height="3.5" rx="1" />
      <path d="M2.5 6v6.5c0 .7.55 1.25 1.25 1.25h8.5c.7 0 1.25-.55 1.25-1.25V6M6 8.75h4" />
    </svg>
  )
}

export function EmptyArchiveIcon(): React.JSX.Element {
  return (
    <svg aria-hidden="true" width="144" height="128" viewBox="0 0 144 128" fill="none">
      <defs>
        <linearGradient id="archive-box" x2="0.15" y2="1">
          <stop stopColor="#a4a6ae" />
          <stop offset=".26" stopColor="#dfe0e5" />
          <stop offset="1" stopColor="#b7bac3" />
        </linearGradient>
        <linearGradient id="archive-lid">
          <stop stopColor="#b3b6be" />
          <stop offset=".06" stopColor="#e0e2e7" />
          <stop offset=".34" stopColor="#f3f4f6" />
          <stop offset=".94" stopColor="#d0d2d9" />
          <stop offset="1" stopColor="#a9acb6" />
        </linearGradient>
        <linearGradient id="archive-top" x2="0" y2="1">
          <stop stopColor="#d1d3da" />
          <stop offset="1" stopColor="#fafbfc" />
        </linearGradient>
        <linearGradient id="archive-handle" x2="0" y2="1">
          <stop stopColor="#555965" />
          <stop offset="1" stopColor="#898e9b" />
        </linearGradient>
        <radialGradient id="archive-shadow">
          <stop stopColor="#191d29" stopOpacity=".32" />
          <stop offset="1" stopColor="#191d29" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="72" cy="109" rx="71" ry="10" fill="url(#archive-shadow)" />
      <rect x="19" y="43" width="106" height="66" rx="6" fill="url(#archive-box)" stroke="#989ba5" />
      <path d="M22 53v49q0 4 4 4h92" stroke="white" strokeOpacity=".38" />
      <path d="M19 48h106v9H19z" fill="#505461" opacity=".14" />
      <rect x="53" y="66" width="38" height="11" rx="5.5" fill="white" opacity=".7" />
      <rect x="53" y="65" width="38" height="10" rx="5" fill="url(#archive-handle)" />
      <path d="M14 38 26 21q2-3 6-3h80q4 0 6 3l12 17" fill="url(#archive-top)" stroke="#b6b9c1" />
      <rect x="13" y="36" width="118" height="17" rx="4" fill="url(#archive-lid)" stroke="#a2a4ad" />
      <path d="M16 38h112" stroke="white" strokeOpacity=".8" />
    </svg>
  )
}
