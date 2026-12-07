/**
 * Only the two PUBLIC sign-in settings are needed for signing in to the staff app. The secret key
 * (SUPABASE_SERVICE_ROLE_KEY) is never used for sign-in: staff are created from the command line,
 * not from the website. The staff app's server does read the secret key in one place only: core's
 * job photo storage (supabasePhotoStorage), to save and read photos in the private bucket. It is
 * read on the server when a photo is first stored or read, and never reaches a browser or the portal.
 */
export function supabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set. Copy .env.example to .env.local and fill them in.",
    );
  }
  return { url, key };
}
