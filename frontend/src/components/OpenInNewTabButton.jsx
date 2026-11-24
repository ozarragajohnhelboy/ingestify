export function OpenInNewTabIcon({ size = 14 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M14 3h7v7" />
      <path d="M10 14L21 3" />
      <path d="M21 14v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6" />
    </svg>
  );
}

export function OpenInNewTabButton({
  onClick,
  className,
  title = "Open in new tab",
  iconSize = 14,
}) {
  return (
    <button
      type="button"
      aria-label={title}
      title={title}
      className={className}
      onClick={onClick}
    >
      <OpenInNewTabIcon size={iconSize} />
    </button>
  );
}
