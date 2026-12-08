/**
 * Creates the PRIVATE storage bucket for job photos in the Supabase project, if it is not there yet:
 *
 *     npm run storage:setup -w @ace/core
 *
 * Needs the owner's permission first. It uses the secret service role key from the root .env.local and
 * never prints it. It never makes a public bucket: if a bucket of that name exists and is public, it stops
 * and changes nothing. A private bucket that already exists is left exactly as it is.
 */
import path from "node:path";
import { config } from "dotenv";
import { PHOTO_BUCKET } from "../src/jobs/config";
import { PHOTO_MAX_BYTES } from "../src/jobs/photo-rules";
import { getSupabaseAdmin } from "../src/supabase-admin";

config({ path: path.resolve(process.cwd(), "../../.env.local"), quiet: true });

/** Prints fixed words only: never an error from the storage, a key or an address. */
function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

async function findBucket(supabase: ReturnType<typeof getSupabaseAdmin>) {
  const { data, error } = await supabase.storage.listBuckets();
  if (error) stop("Could not read the list of storage buckets. Nothing was changed.");
  return data.find((bucket) => bucket.id === PHOTO_BUCKET) ?? null;
}

async function main() {
  let supabase: ReturnType<typeof getSupabaseAdmin>;
  try {
    supabase = getSupabaseAdmin();
  } catch {
    stop("The Supabase settings are missing from .env.local. Nothing was changed.");
  }

  const existing = await findBucket(supabase);
  if (existing) {
    if (existing.public) {
      stop(
        "The photo bucket exists and is PUBLIC. Nothing was changed. Make it private in Supabase, " +
          "then run this again.",
      );
    }
    console.log("The private photo bucket already exists. Nothing was changed.");
    return;
  }

  const { error } = await supabase.storage.createBucket(PHOTO_BUCKET, {
    public: false,
    fileSizeLimit: PHOTO_MAX_BYTES,
    allowedMimeTypes: ["image/jpeg"],
  });
  if (error) stop("The photo bucket could not be created.");

  const created = await findBucket(supabase);
  if (!created) stop("The photo bucket could not be found after creating it.");
  if (created.public) stop("The photo bucket was created PUBLIC. Make it private in Supabase now.");
  console.log("The private photo bucket was created (JPEG only, at most 1 MB a file).");
}

main().catch(() => {
  stop("Setting up the photo bucket failed. Nothing more was done.");
});
