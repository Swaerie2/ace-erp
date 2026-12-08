import type { listCustomerActivity } from "@ace/core";
import { formatDateTime } from "@/lib/format";

type Entries = Awaited<ReturnType<typeof listCustomerActivity>>;

const label: Record<string, string> = {
  "customer.created": "Customer created",
  "customer.updated": "Details changed",
  "customer.archived": "Archived",
  "customer.restored": "Restored",
  "customer.activated": "Marked as active",
  "customer.contact_added": "Contact added",
  "customer.contact_updated": "Contact changed",
  "customer.contact_removed": "Contact removed",
  "customer.property_added": "Property added",
  "customer.property_updated": "Property changed",
  "customer.property_archived": "Property archived",
  "customer.property_complex_changed": "Complex setting changed",
  "customer.units_added": "Units added",
  "customer.unit_archived": "Unit archived",
  "customer.exported": "Data exported",
  "customer.anonymised": "Anonymised",
  "customer.manager_set": "Linked to a managing agency",
  "customer.manager_cleared": "Managing agency removed",
  "customer.complex_added": "Complex linked to this agency",
  "customer.complex_removed": "Complex unlinked from this agency",
  "customer.bills_to_changed": "Billing recipient changed",
  "customer.portal_invited": "Invited to the client portal",
  "customer.portal_access_granted": "Given portal access after an acceptance",
  "customer.portal_access_removed": "Portal access removed",
  "customer.portal_welcomed": "Completed the portal welcome",
  "portal.invite_sent": "Portal welcome email sent",
  "portal.invite_failed": "Portal welcome email could not be sent",
};

function labelFor(e: { action: string; after: unknown }): string {
  if (e.action === "customer.activated" && (e.after as { via?: unknown } | null)?.via === "quote") {
    return "Activated by quote acceptance";
  }
  return label[e.action] ?? e.action;
}

/** Field names only. The audit entry's other contents are never shown. */
function changedFields(after: unknown): string[] {
  const changed = (after as { changed?: unknown } | null)?.changed;
  return Array.isArray(changed) ? changed.filter((f): f is string => typeof f === "string") : [];
}

export function ActivityTab({ entries }: { entries: Entries }) {
  if (entries.length === 0) return <p className="text-charcoal/60">No activity yet.</p>;
  return (
    <ul className="divide-y divide-charcoal/10 rounded-2xl bg-white/70 ring-1 ring-charcoal/10">
      {entries.map((e) => {
        const fields = changedFields(e.after);
        return (
          <li key={e.id} className="px-4 py-3 text-sm">
            <p className="font-semibold text-forest">{labelFor(e)}</p>
            <p className="text-charcoal/60">
              {e.actorName} · {formatDateTime(e.at)}
              {fields.length ? ` · fields: ${fields.join(", ")}` : ""}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
