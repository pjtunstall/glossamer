type BrandMarkProps = {
  className?: string;
  title?: string;
};

/** Cobweb mark for the Glossamer wordmark. Uses currentColor for the stroke. */
export function BrandMark({ className, title }: BrandMarkProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 32 32"
      width="1em"
      height="1em"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
    >
      {title ? <title>{title}</title> : null}
      <g
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M16 14.4V2.4M17.18 14.91 26.08 6.69M17.6 15.95 29.5 15.59M17.07 17.19 25.22 26.2M16.03 17.6 16.27 29.54M14.84 17.1 6.03 25.39M14.4 16.06 2.53 16.54M14.89 14.85 6.54 6.15" />
        <path d="M16 3.8 25.26 7.45 27.89 15.64 24.52 25.42 16.24 28 6.9 24.57 4.21 16.47 7.41 7.06Z" />
        <path d="M16 7.4 21.95 10.51 24.8 15.74 21.5 22.08 16.17 24.7 10.14 21.52 7.36 16.35 10.28 10.05Z" />
        <path d="M16 11.55 19.56 12.71 20.4 15.87 19.29 19.63 16.09 20.35 12.54 19.26 11.5 16.18 12.67 12.54Z" />
        <circle cx="16" cy="16" r="1.25" fill="currentColor" stroke="none" />
      </g>
    </svg>
  );
}
