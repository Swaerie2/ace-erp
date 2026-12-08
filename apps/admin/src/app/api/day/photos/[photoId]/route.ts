import { DomainError, getDb, readPhoto, supabasePhotoStorage, type PhotoSize } from "@ace/core";
import { z } from "zod";
import { findJobActor } from "@/lib/job-actor";

// A photo file for the day screens: `?size=small` (the default) or `?size=full`. Only for whoever may see
// its job (owner and manager any job; crew and a handed-over phone their own team's job today). Who is
// asking is worked out here on every request; the proxy does not redirect this address to /login.

type Params = { params: Promise<{ photoId: string }> };

const PRIVATE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

const WORDS = {
  notFound: "Not found",
  signedOut: "Not signed in",
  storage: "The photo storage did not answer.",
} as const;

function text(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function GET(request: Request, { params }: Params) {
  const { photoId } = await params;
  const sizeParam = new URL(request.url).searchParams.get("size") ?? "small";
  if (!z.uuid().safeParse(photoId).success) return text(WORDS.notFound, 404);
  if (sizeParam !== "small" && sizeParam !== "full") return text(WORDS.notFound, 404);
  const size: PhotoSize = sizeParam;

  const who = await findJobActor();
  if (!who) return text(WORDS.signedOut, 401);

  let bytes: Uint8Array | null;
  try {
    bytes = await readPhoto(getDb(), supabasePhotoStorage(), who, photoId, size);
  } catch (error) {
    // A job or photo they may not see looks exactly like one that does not exist.
    if (error instanceof DomainError) return text(WORDS.notFound, 404);
    console.error("A job photo could not be read from storage.");
    return text(WORDS.storage, 500);
  }
  if (!bytes) return text(WORDS.notFound, 404);
  return new Response(new Uint8Array(bytes), {
    headers: { ...PRIVATE, "Content-Type": "image/jpeg" },
  });
}
