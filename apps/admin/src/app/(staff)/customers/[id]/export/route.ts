import { DomainError, exportCustomerData, formatCustomerNumber, inTx } from "@ace/core";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaff(["OWNER"]);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return new Response("Not found", { status: 404 });
  const actor = await toActor(staff);

  let data: Awaited<ReturnType<typeof exportCustomerData>>;
  try {
    data = await inTx((tx) => exportCustomerData(tx, actor, id));
  } catch (error) {
    // A valid id for a customer that does not exist; anything else is a real failure.
    if (error instanceof DomainError) return new Response("Not found", { status: 404 });
    throw error;
  }
  // createdById and broughtById are internal staff ids (the second is commission data), not data about the
  // customer. undefined is left out of JSON.
  const customer = { ...data.customer, createdById: undefined, broughtById: undefined };
  const name = formatCustomerNumber(customer.number);
  return new Response(JSON.stringify({ ...data, customer }, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}-data.json"`,
      "Cache-Control": "no-store",
    },
  });
}
