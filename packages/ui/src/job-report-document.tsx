import type { JobReportDocument, JobReportPhotoGroup, JobReportSigner } from "@ace/core";
import { DocumentLogo } from "./invoice-document";
import { SignatureSvg } from "./signature-svg";

// The job report as a web page (the office's visit page and the client's private link). Hook-free, no event
// handlers. Photo addresses come from the app through `photoSrc`: each small picture links to the full one.

/** Shown instead of the photos once retention removed them. */
export const PHOTOS_REMOVED = "Photos have been removed.";

export type PhotoSrc = (photoId: string, size: "small" | "full") => string;

function Photo({ photoId, alt, photoSrc }: { photoId: string; alt: string; photoSrc: PhotoSrc }) {
  return (
    <a
      href={photoSrc(photoId, "full")}
      target="_blank"
      rel="noreferrer"
      className="block overflow-hidden rounded-lg ring-1 ring-charcoal/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-forest"
    >
      {/* A plain <img>: the picture comes from the app's own private photo route. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photoSrc(photoId, "small")}
        alt={alt}
        loading="lazy"
        className="block aspect-[4/3] w-full bg-charcoal/5 object-cover"
      />
    </a>
  );
}

function PhotoColumn({
  heading,
  photos,
  groupTitle,
  photoSrc,
}: {
  heading: "Before" | "After";
  photos: JobReportPhotoGroup["before"];
  groupTitle: string;
  photoSrc: PhotoSrc;
}) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-charcoal/60">{heading}</p>
      {photos.length === 0 ? (
        <p className="mt-1 text-sm text-charcoal/60">No photo.</p>
      ) : (
        <ul className="mt-1 grid gap-2">
          {photos.map((p, i) => (
            <li key={p.photoId}>
              <Photo
                photoId={p.photoId}
                alt={`${heading} photo ${i + 1}, ${groupTitle}`}
                photoSrc={photoSrc}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Signer({
  title,
  signer,
}: {
  title: string;
  signer: JobReportSigner | { reason: string };
}) {
  return (
    <div>
      <dt className="text-charcoal/60">{title}</dt>
      {"reason" in signer ? (
        <dd>{signer.reason}</dd>
      ) : (
        <dd>
          <span className="font-semibold">{signer.name}</span>
          <SignatureSvg strokes={signer.strokes} label={`Signature of ${signer.name}`} />
        </dd>
      )}
    </div>
  );
}

export function JobReportView({
  doc,
  photoSrc,
  logoSrc,
}: {
  doc: JobReportDocument;
  photoSrc: PhotoSrc;
  logoSrc?: string | null;
}) {
  return (
    <article className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-charcoal/10 sm:p-8">
      <header>
        <DocumentLogo src={logoSrc} alt={doc.businessName} />
        <p className="font-display text-sm font-semibold uppercase tracking-wide text-ochre">
          {doc.businessName}
        </p>
        <h2 className="mt-1 font-display text-2xl font-semibold text-forest">Job report</h2>
      </header>

      <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-charcoal/60">Property</dt>
          <dd className="break-words">
            <span className="font-semibold">{doc.propertyLabel}</span>
            {doc.address ? <span className="block">{doc.address}</span> : null}
            {doc.unitCount !== null ? (
              <span className="block">
                {doc.unitCount} {doc.unitCount === 1 ? "unit" : "units"}
              </span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-charcoal/60">Date and times</dt>
          <dd>
            <span className="block font-semibold">{doc.dateLabel}</span>
            {doc.arrivedLabel ? <span className="block">Arrived {doc.arrivedLabel}</span> : null}
            {doc.completedLabel ? (
              <span className="block">Completed {doc.completedLabel}</span>
            ) : null}
            {doc.timeOnSite ? <span className="block">Time on site: {doc.timeOnSite}</span> : null}
          </dd>
        </div>
      </dl>

      <section className="mt-6 text-sm">
        <h3 className="font-display text-base font-semibold text-forest">Work done</h3>
        {doc.done.length === 0 ? (
          <p className="mt-1 text-charcoal/70">Nothing was ticked as done.</p>
        ) : (
          <ul className="mt-1 list-disc pl-5">
            {doc.done.map((line, i) => (
              <li key={i} className="break-words">
                {line}
              </li>
            ))}
          </ul>
        )}
        {doc.notDone.length > 0 ? (
          <>
            <h3 className="mt-4 font-display text-base font-semibold text-forest">Not done</h3>
            <ul className="mt-1 list-disc pl-5">
              {doc.notDone.map((line, i) => (
                <li key={i} className="break-words">
                  {line.description}
                  {line.reason ? (
                    <span className="block text-charcoal/70">Reason: {line.reason}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {doc.note ? (
          <>
            <h3 className="mt-4 font-display text-base font-semibold text-forest">Note</h3>
            <p className="mt-1 whitespace-pre-line break-words">{doc.note}</p>
          </>
        ) : null}
        {doc.corrections.length > 0 ? (
          <>
            <h3 className="mt-4 font-display text-base font-semibold text-forest">Corrections</h3>
            <ul className="mt-1 grid gap-2">
              {doc.corrections.map((c, i) => (
                <li key={i} className="break-words">
                  <span className="block text-xs text-charcoal/60">Added {c.dateLabel}</span>
                  <span className="whitespace-pre-line">{c.text}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      {doc.teamSigner || doc.siteSigner ? (
        <section className="mt-6 text-sm">
          <h3 className="font-display text-base font-semibold text-forest">Sign-off</h3>
          <dl className="mt-2 grid gap-4 sm:grid-cols-2">
            {doc.teamSigner ? <Signer title="Team" signer={doc.teamSigner} /> : null}
            {doc.siteSigner ? <Signer title="On site" signer={doc.siteSigner} /> : null}
          </dl>
        </section>
      ) : null}

      <section className="mt-6 text-sm">
        <h3 className="font-display text-base font-semibold text-forest">Photos</h3>
        {doc.mediaRemoved ? <p className="mt-1 text-charcoal/70">{PHOTOS_REMOVED}</p> : null}
        {!doc.mediaRemoved && doc.groups.length === 0 ? (
          <p className="mt-1 text-charcoal/70">No photos.</p>
        ) : null}
        {doc.groups.map((group, i) => (
          <div key={i} className="mt-4">
            {group.kind === "house" ? null : <h4 className="font-semibold">{group.title}</h4>}
            {group.note ? <p className="mt-1 break-words text-charcoal/70">{group.note}</p> : null}
            {doc.mediaRemoved ? null : (
              <div className="mt-2 grid grid-cols-2 gap-3">
                <PhotoColumn
                  heading="Before"
                  photos={group.before}
                  groupTitle={group.title}
                  photoSrc={photoSrc}
                />
                <PhotoColumn
                  heading="After"
                  photos={group.after}
                  groupTitle={group.title}
                  photoSrc={photoSrc}
                />
              </div>
            )}
          </div>
        ))}
      </section>
    </article>
  );
}
