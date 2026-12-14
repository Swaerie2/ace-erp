// The "Next stop" box at the top of the team's day. Server component: links only.

import type { NextStop } from "@ace/core";
import Link from "next/link";
import { dayButtonClass, sectionClass, sectionTitleClass } from "./ui";

export function NextStopCard({ next }: { next: NextStop }) {
  return (
    <section aria-labelledby="next-stop-title" className={`${sectionClass} space-y-1 bg-forest/10`}>
      <h2 id="next-stop-title" className={sectionTitleClass}>
        Next stop
      </h2>
      <p className="break-words font-display text-lg font-semibold text-charcoal">
        {next.propertyLabel}
      </p>
      <p className="break-words text-sm text-charcoal">{next.customerName}</p>
      <p className="break-words text-sm text-charcoal/80">{next.address}</p>
      {next.windowText ? <p className="text-sm text-charcoal/80">{next.windowText}</p> : null}
      {next.how ? <p className="text-sm font-semibold text-forest">{next.how}</p> : null}
      {next.jointNote ? <p className="text-sm text-charcoal">{next.jointNote}</p> : null}
      <div className="flex flex-wrap gap-2 pt-1">
        {next.visitId ? (
          <Link href={`/day/${next.visitId}`} className={dayButtonClass}>
            Open<span className="sr-only">: {next.propertyLabel}</span>
          </Link>
        ) : null}
        <a href={next.mapUrl} target="_blank" rel="noopener noreferrer" className={dayButtonClass}>
          Map<span className="sr-only">: {next.propertyLabel}</span>
        </a>
      </div>
    </section>
  );
}
