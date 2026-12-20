import { Link } from 'react-router-dom';

/** The AnnMitra bowl mark (decorative; the wordmark carries the name). */
export function BrandMark({ className = 'size-10' }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <path d="M32 26c-4-8-12-10-18-9 1 7 7 12 18 9z" fill="#8bd08b" />
      <path d="M32 26c3-10 12-14 20-13-1 9-9 15-20 13z" fill="#3d8f57" />
      <rect x="8" y="28" width="48" height="6" rx="3" fill="#ef9f3d" />
      <path d="M11 34h42c0 12-9 20-21 20S11 46 11 34z" fill="#1f5c40" />
      <path d="M32 50c-6-4-8-7-8-10a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 3-2 6-8 10z" fill="#e0612f" />
    </svg>
  );
}

export function Brand({ to = '/' }) {
  return (
    <Link to={to} className="inline-flex min-h-11 items-center gap-2 no-underline">
      <BrandMark />
      <span className="font-heading text-2xl font-bold">
        <span className="text-[#1f5c40]">Ann</span>
        <span className="text-primary-700">Mitra</span>
      </span>
    </Link>
  );
}
