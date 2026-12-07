import {
  SIGNATURE_HEIGHT,
  SIGNATURE_WIDTH,
  strokesToPath,
  type SignatureStrokes,
} from "@ace/core/jobs-client";

// A finger signature drawn from its stored pen strokes, for web pages. Hook-free, so it renders in server
// and client components alike. Nothing at all when there are no strokes (removed or unreadable).

export function SignatureSvg({
  strokes,
  label,
  className,
}: {
  strokes: SignatureStrokes | null;
  /** Read out by screen readers, for example "Signature of the team member". */
  label: string;
  className?: string;
}) {
  if (!strokes || strokes.length === 0) return null;
  return (
    <svg
      viewBox={`0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`}
      role="img"
      aria-label={label}
      className={className ?? "block h-auto w-full max-w-[15rem] text-charcoal"}
    >
      <path
        d={strokesToPath(strokes)}
        fill="none"
        stroke="currentColor"
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
