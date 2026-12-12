export function EmptyTrashIcon(): React.JSX.Element {
  return (
    <svg aria-hidden="true" width="144" height="128" viewBox="25 47 144 128" fill="none">
      <defs>
        <linearGradient id="bin-body">
          <stop stopColor="#b4b5b8" />
          <stop offset=".18" stopColor="#e7e7e7" />
          <stop offset=".42" stopColor="#dcdcdf" />
          <stop offset=".87" stopColor="#a5a7ad" />
          <stop offset="1" stopColor="#bdbec3" />
        </linearGradient>
        <linearGradient id="bin-inside" x2="0" y2="1">
          <stop stopColor="#777981" />
          <stop offset="1" stopColor="#bfc0c5" />
        </linearGradient>
        <linearGradient id="bin-rim" x2=".2" y2="1">
          <stop stopColor="#ceced1" />
          <stop offset="1" stopColor="#fafafa" />
        </linearGradient>
        <radialGradient id="bin-shadow">
          <stop stopColor="#17171b" stopOpacity=".25" />
          <stop offset="1" stopColor="#17171b" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="97" cy="159" rx="60" ry="9" fill="url(#bin-shadow)" />
      <path d="M50 78h94l-11 71c-2 15-70 15-72 0Z" fill="url(#bin-body)" />
      <path d="M51 83c3 23 89 23 92 0" fill="#50525b" opacity=".15" />
      <g strokeLinecap="round" strokeWidth="5">
        <path d="M64 100l6 45m10-42 3 46m14-45v46m17-47-3 46m19-49-6 45" stroke="white" opacity=".5" />
        <path d="M63 99l6 45m10-42 3 46m14-45v46m17-47-3 46m19-49-6 45" stroke="#64666e" opacity=".32" />
      </g>
      <path d="M49 76v6c0 18 96 18 96 0v-6" fill="url(#bin-body)" />
      <ellipse cx="97" cy="76" rx="48" ry="14" fill="url(#bin-rim)" />
      <ellipse cx="97" cy="76" rx="42" ry="10" fill="url(#bin-inside)" />
    </svg>
  )
}

export function TrashIcon(): React.JSX.Element {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
      <path
        d="M2 3.6h12M5.8 3.5l.6-1.7h3.2l.6 1.7M3.5 6l.65 7.1c.06.66.6 1.15 1.25 1.15h5.2c.65 0 1.19-.49 1.25-1.15L12.5 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
