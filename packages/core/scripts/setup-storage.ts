/**
 * Creates the PRIVATE storage buckets for job photos, check-in selfies and expense slips in the Supabase project, if they are not there yet:
 *
 *     npm run storage:setup -w @ace/core
 *
 * Needs the owner's permission first. It uses the secret service role key from the root .env.local and
 * never prints it. It never makes a public bucket: if a bucket of either name exists and is public, it stops
 * and changes nothing. A private bucket that already exists is left exactly as it is.
 */
import path from "node:path";
import { config } from "dotenv";
import { ATTENDANCE_BUCKET, ATTENDANCE_PHOTO_MAX_BYTES } from "../src/attendance/config";
import { EXPENSE_SLIP_BUCKET, SLIP_MAX_BYTES } from "../src/expenses/config";
import { PHOTO_BUCKET } from "../src/jobs/config";
import { PHOTO_MAX_BYTES } from "../src/jobs/photo-rules";
import { getSupabaseAdmin } from "../src/supabase-admin";

config({ path: path.resolve(process.cwd(), "../../.env.local"), quiet: true });

/** Prints fixed words only: never an error from the storage, a key or an address. */
function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

async function findBucket(supabase: ReturnType<typeof getSupabaseAdmin>, name: string) {
  const { data, error } = await supabase.storage.listBuckets();
  if (error) stop("Could not read the list of storage buckets. Nothing was changed.");
  return data.find((bucket) => bucket.id === name) ?? null;
}

/** Makes one private bucket if it is not there. A public bucket of that name stops everything. */
async function ensureBucket(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  name: string,
  fileSizeLimit: number,
) {
  const existing = await findBucket(supabase, name);
  if (existing) {
    if (existing.public) {
      stop(
        `The bucket ${name} exists and is PUBLIC. Nothing was changed. Make it private in Supabase, then run this again.`,
      );
    }
    console.log(`The private bucket ${name} already exists. Nothing was changed.`);
    return;
  }

  const { error } = await supabase.storage.createBucket(name, {
    public: false,
    fileSizeLimit,
    allowedMimeTypes: ["image/jpeg"],
  });
  if (error) stop(`The bucket ${name} could not be created.`);

  const created = await findBucket(supabase, name);
  if (!created) stop(`The bucket ${name} could not be found after creating it.`);
  if (created.public)
    stop(`The bucket ${name} was created PUBLIC. Make it private in Supabase now.`);
  console.log(
    `The private bucket ${name} was created (JPEG only, at most ${fileSizeLimit} bytes a file).`,
  );
}

async function main() {
  let supabase: ReturnType<typeof getSupabaseAdmin>;
  try {
    supabase = getSupabaseAdmin();
  } catch {
    stop("The Supabase settings are missing from .env.local. Nothing was changed.");
  }

  await ensureBucket(supabase, PHOTO_BUCKET, PHOTO_MAX_BYTES);
  await ensureBucket(supabase, ATTENDANCE_BUCKET, ATTENDANCE_PHOTO_MAX_BYTES);
  // Expense slips are kept for 5 years (tax records). Nothing in the app ever removes one.
  await ensureBucket(supabase, EXPENSE_SLIP_BUCKET, SLIP_MAX_BYTES);
}

main().catch(() => {
  stop("Setting up the storage buckets failed. Nothing more was done.");
});
