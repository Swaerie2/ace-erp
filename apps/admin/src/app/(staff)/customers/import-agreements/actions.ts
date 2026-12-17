"use server";

import {
  AGREEMENT_MESSAGES,
  commitAgreementImport,
  DomainError,
  formatMonthLabel,
  formatZAR,
  inTx,
  MAX_IMPORT_BYTES,
  previewAgreementImport,
  removeImportedAgreement,
} from "@ace/core";
import { redirect } from "next/navigation";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { failure } from "@/lib/form";

export type AgreementImportState =
  | {
      error?: string;
      /** Changes on every response so the form can move focus to the message. */
      nonce?: number;
      preview?: {
        createCount: number;
        total: string;
        blank: number;
        errorCount: number;
        rows: { line: number; name: string; property: string; price: string; month: string }[];
        errors: { line: number; message: string }[];
      };
      /** The uploaded text and chosen month, sent back with the confirm button. The file is never stored. */
      text?: string;
      firstMonth?: string;
      fileName?: string;
    }
  | undefined;

/** The confirm step posts the text back; a server action body is limited to 3 MB. */
const MAX_ROUNDTRIP_CHARS = 2_400_000;
const LONG = { timeoutMs: 120_000 };

export async function previewAgreementsAction(
  _prev: AgreementImportState,
  formData: FormData,
): Promise<AgreementImportState> {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);

  const firstMonth = String(formData.get("firstMonth") ?? "");
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose the filled-in CSV file first.", nonce: Date.now() };
  }
  if (file.size > MAX_IMPORT_BYTES) {
    return { error: "That file is bigger than 2 MB.", nonce: Date.now() };
  }
  if (!file.name.toLowerCase().endsWith(".csv")) {
    return { error: "Only .csv files can be imported.", nonce: Date.now() };
  }
  const text = await file.text();
  if (text.length > MAX_ROUNDTRIP_CHARS) {
    return {
      error: "This file is too large to preview safely. Split it into smaller files.",
      nonce: Date.now(),
    };
  }

  try {
    const preview = await inTx((tx) => previewAgreementImport(tx, actor, text, firstMonth), LONG);
    return {
      nonce: Date.now(),
      text,
      firstMonth,
      fileName: file.name.slice(0, 100),
      preview: {
        createCount: preview.create.length,
        total: formatZAR(preview.totalCents),
        blank: preview.blank,
        errorCount: preview.errors.length,
        rows: preview.create.slice(0, 200).map((r) => ({
          line: r.line,
          name: r.customerName,
          property: r.propertyLabel,
          price: formatZAR(r.amountCents),
          month: formatMonthLabel(r.billFromMonth),
        })),
        errors: preview.errors.slice(0, 200),
      },
    };
  } catch (error) {
    return failure(error);
  }
}

export async function commitAgreementsAction(
  _prev: AgreementImportState,
  formData: FormData,
): Promise<AgreementImportState> {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  const text = String(formData.get("text") ?? "");
  const firstMonth = String(formData.get("firstMonth") ?? "");

  let created: number;
  try {
    // Everything is read and checked again here, in one transaction: all of the good rows, or none.
    const result = await inTx((tx) => commitAgreementImport(tx, actor, text, firstMonth), LONG);
    created = result.created;
  } catch (error) {
    return failure(error);
  }
  redirect(`/customers?agreements=${created}`);
}

export async function removeImportedAgreementAction(formData: FormData): Promise<void> {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) redirect("/quotes");

  let notice = "removed";
  try {
    await inTx((tx) => removeImportedAgreement(tx, actor, id.data));
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    notice =
      error.message === AGREEMENT_MESSAGES.invoiced
        ? "invoiced"
        : error.message === AGREEMENT_MESSAGES.replaced
          ? "replaced"
          : "cannot";
  }
  redirect(`/quotes/${id.data}?notice=${notice}`);
}
