import type { StaffRole } from "@ace/core";

/** Where a signed-in staff member lands: the owner on the Dashboard, everyone else on Customers. */
export function homePathFor(role: StaffRole): "/dashboard" | "/customers" {
  return role === "OWNER" ? "/dashboard" : "/customers";
}
