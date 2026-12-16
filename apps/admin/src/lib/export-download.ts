import {
  DomainError,
  getDb,
  type Actor,
  type ExportFile,
  type ExportInput,
  type ExportStore,
} from "@ace/core";

type Exporter = (store: ExportStore, actor: Actor, input: ExportInput) => Promise<ExportFile>;

/** One value from the address bar. A repeated key (?from=a&from=b) is treated as absent. */
function one(params: URLSearchParams, key: string): string | null {
  const values = params.getAll(key);
  return values.length === 1 ? (values[0] ?? null) : null;
}

/** A plain message instead of a file (a bad range, or too many rows). Never cached. */
function problem(message: string): Response {
  return new Response(message, {
    status: 400,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/**
 * Runs one of the accountant's exports for the range in the address bar and hands the file over as a
 * download. Call ONLY after `requireStaff(["OWNER"])` (the core function checks for the owner again).
 */
export async function downloadExport(
  request: Request,
  actor: Actor,
  exporter: Exporter,
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  let file: ExportFile;
  try {
    file = await exporter(getDb(), actor, { from: one(params, "from"), to: one(params, "to") });
  } catch (error) {
    if (error instanceof DomainError) return problem(error.message);
    throw error;
  }
  return new Response(file.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
