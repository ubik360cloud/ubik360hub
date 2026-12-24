// Small stroke icons, drawn to match the brand's plain style.
type P = { className?: string; filled?: boolean };
// Drawn on a 24-unit grid and shown at 24px by default, so lines land on whole pixels.
const base = (className = "h-6 w-6") => ({
  className,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  shapeRendering: "geometricPrecision" as const,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
});

export const FlagIcon = ({ className, filled }: P) => (
  <svg {...base(className)} fill={filled ? "currentColor" : "none"}>
    <path d="M5 21V4h11l-1.5 4L16 12H5" />
  </svg>
);
export const ClipIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M21 11.5 12.5 20a5 5 0 0 1-7-7l9-9a3.3 3.3 0 0 1 4.7 4.7l-9 9a1.7 1.7 0 0 1-2.4-2.4L16 7.5" />
  </svg>
);
export const ArchiveIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <rect x="3" y="4" width="18" height="4" rx="1" />
    <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" />
  </svg>
);
export const TrashIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
  </svg>
);
export const ReplyIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M10 8 4 13l6 5M4 13h10a6 6 0 0 1 6 6" />
  </svg>
);
export const ReplyAllIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M8 8 2 13l6 5M13 8l-6 5 6 5M7 13h7a6 6 0 0 1 6 6" />
  </svg>
);
export const ForwardIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="m14 8 6 5-6 5M20 13H10a6 6 0 0 0-6 6" />
  </svg>
);
export const PencilIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" />
  </svg>
);
export const SparkIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />
  </svg>
);
export const BackIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="m15 5-7 7 7 7" />
  </svg>
);
export const MenuIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </svg>
);
export const MailDotIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3 7 9 6 9-6" />
  </svg>
);
export const DownloadIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />
  </svg>
);
export const CloseIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const BellIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" />
  </svg>
);
export const CheckIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="m5 12 5 5 9-10" />
  </svg>
);
export const InboxIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M3 13h5l1.5 3h5l1.5-3h5M5 5h14l2 8v6H3v-6z" />
  </svg>
);
export const MailOpenIcon = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M3 10v9h18v-9l-9-6zM3 10l9 6 9-6" />
  </svg>
);
