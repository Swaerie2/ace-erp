import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { DomainError, ForbiddenError, type Actor } from "./access";
import { addContact, removeContact, updateContact } from "./contacts";
import { createCustomer, getCustomer } from "./customers";
import { exportCustomerData } from "./privacy";
import { addProperty, archiveProperty, updateProperty } from "./properties";
import { contactSchema, customerSchema, propertySchema } from "./schemas";

const manager: Actor = { id: randomUUID(), role: "MANAGER" };
const crew: Actor = { id: randomUUID(), role: "CREW" };
const base = () => ({
  customer: customerSchema.parse({ type: "PERSON", displayName: "Child Test" }),
  contact: contactSchema.parse({ name: "First", email: `${randomUUID()}@example.com` }),
});

describe.skipIf(!dbTestsEnabled)("contact WhatsApp flag", () => {
  const owner: Actor = { id: randomUUID(), role: "OWNER" };
  const contactAudit = (tx: Parameters<Parameters<typeof withRollback>[0]>[0], id: string) =>
    tx.auditLog.findMany({
      where: { entityId: id, action: "customer.contact_updated" },
      select: { after: true },
    });

  it("is off by default and on when ticked, for owner and manager alike", async () => {
    await withRollback(async (tx) => {
      const { id } = await createCustomer(tx, manager, base());
      const plain = await addContact(
        tx,
        manager,
        id,
        contactSchema.parse({ name: "Plain", phone: "0821234567" }),
      );
      const ticked = await addContact(
        tx,
        owner,
        id,
        contactSchema.parse({ name: "Ticked", phone: "0821234568", whatsappOk: "on" }),
      );
      const rows = await tx.contact.findMany({
        where: { id: { in: [plain.id, ticked.id] } },
        select: { id: true, whatsappOk: true },
      });
      expect(rows.find((r) => r.id === plain.id)?.whatsappOk).toBe(false);
      expect(rows.find((r) => r.id === ticked.id)?.whatsappOk).toBe(true);
      // The first contact made together with the customer also starts off.
      const first = (await getCustomer(tx, manager, id))?.contacts.find((c) => c.name === "First");
      expect(first?.whatsappOk).toBe(false);
      // The person's own data export carries the flag too.
      const exported = await exportCustomerData(tx, owner, id);
      expect(exported.customer.contacts.filter((c) => c.whatsappOk).map((c) => c.name)).toEqual([
        "Ticked",
      ]);
      await expect(
        addContact(tx, crew, id, contactSchema.parse({ name: "X", phone: "0821234569" })),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("changing it audits the field name only, and a save that changes nothing writes nothing", async () => {
    await withRollback(async (tx) => {
      const { id } = await createCustomer(tx, manager, base());
      const c = await addContact(
        tx,
        manager,
        id,
        contactSchema.parse({ name: "Wanda", phone: "0821234567" }),
      );
      const same = contactSchema.parse({ name: "Wanda", phone: "0821234567" });
      await updateContact(tx, manager, c.id, same);
      expect(await contactAudit(tx, id)).toHaveLength(0);

      await updateContact(tx, manager, c.id, { ...same, whatsappOk: true });
      expect((await tx.contact.findUniqueOrThrow({ where: { id: c.id } })).whatsappOk).toBe(true);
      const lines = await contactAudit(tx, id);
      expect(lines).toHaveLength(1);
      expect(lines[0]?.after).toEqual({ contactId: c.id, changed: ["whatsappOk"] });
      expect(JSON.stringify(lines)).not.toContain("0821234567");

      // Same value again: nothing new is written.
      await updateContact(tx, owner, c.id, { ...same, whatsappOk: true });
      expect(await contactAudit(tx, id)).toHaveLength(1);

      await updateContact(tx, owner, c.id, same);
      expect((await tx.contact.findUniqueOrThrow({ where: { id: c.id } })).whatsappOk).toBe(false);
      expect(await contactAudit(tx, id)).toHaveLength(2);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("contact job report flag", () => {
  const owner: Actor = { id: randomUUID(), role: "OWNER" };

  it("is off unless ticked, is saved and exported, and changing it audits the field name only", async () => {
    await withRollback(async (tx) => {
      const { id } = await createCustomer(tx, manager, {
        ...base(),
        contact: contactSchema.parse({
          name: "First",
          phone: "0821234567",
          receivesJobReports: "on",
        }),
      });
      const same = contactSchema.parse({ name: "Rita", phone: "0821234568" });
      const c = await addContact(tx, manager, id, same);
      const flags = async () =>
        Object.fromEntries(
          (await tx.contact.findMany({ where: { customerId: id } })).map((x) => [
            x.name,
            x.receivesJobReports,
          ]),
        );
      expect(await flags()).toEqual({ First: true, Rita: false });

      const audit = () =>
        tx.auditLog.findMany({
          where: { entityId: id, action: "customer.contact_updated" },
          select: { after: true },
        });
      await updateContact(tx, manager, c.id, same);
      expect(await audit()).toHaveLength(0);

      await updateContact(tx, manager, c.id, { ...same, receivesJobReports: true });
      expect(await flags()).toEqual({ First: true, Rita: true });
      const lines = await audit();
      expect(lines).toEqual([{ after: { contactId: c.id, changed: ["receivesJobReports"] } }]);

      const exported = await exportCustomerData(tx, owner, id);
      expect(exported.customer.contacts.map((x) => x.receivesJobReports)).toEqual([true, true]);
      await expect(
        updateContact(tx, crew, c.id, { ...same, receivesJobReports: false }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      expect(await flags()).toEqual({ First: true, Rita: true });
    });
  });
});

describe.skipIf(!dbTestsEnabled)("contacts and properties", () => {
  it("adds, updates and removes contacts but keeps at least one", async () => {
    await withRollback(async (tx) => {
      const { id } = await createCustomer(tx, manager, base());
      const second = await addContact(
        tx,
        manager,
        id,
        contactSchema.parse({ name: "Second", phone: "0821234567" }),
      );
      expect((await getCustomer(tx, manager, id))?.contacts).toHaveLength(2);

      await updateContact(
        tx,
        manager,
        second.id,
        contactSchema.parse({ name: "Second B", phone: "0821234567" }),
      );
      const updated = await tx.contact.findUnique({ where: { id: second.id } });
      expect(updated?.name).toBe("Second B");

      await removeContact(tx, manager, second.id);
      const remaining = (await getCustomer(tx, manager, id))?.contacts ?? [];
      expect(remaining).toHaveLength(1);
      await expect(removeContact(tx, manager, remaining[0]!.id)).rejects.toBeInstanceOf(
        DomainError,
      );

      const actions = (
        await tx.auditLog.findMany({ where: { entityId: id }, orderBy: { at: "asc" } })
      ).map((a) => a.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          "customer.contact_added",
          "customer.contact_updated",
          "customer.contact_removed",
        ]),
      );
      const auditText = JSON.stringify(await tx.auditLog.findMany({ where: { entityId: id } }));
      expect(auditText).not.toContain("Second");
      expect(auditText).not.toContain("0821234567");
      expect(auditText).not.toContain("+27821234567");
    });
  });

  it("adds, updates and archives properties", async () => {
    await withRollback(async (tx) => {
      const { id } = await createCustomer(tx, manager, base());
      const p = await addProperty(
        tx,
        manager,
        id,
        propertySchema.parse({ label: "Cottage", addressLine1: "2 Test Road" }),
      );
      await updateProperty(
        tx,
        manager,
        p.id,
        propertySchema.parse({
          label: "Cottage",
          addressLine1: "2 Test Road",
          grassType: "Kikuyu",
        }),
      );
      expect((await getCustomer(tx, manager, id))?.properties[0]?.grassType).toBe("Kikuyu");
      await archiveProperty(tx, manager, p.id);
      expect((await getCustomer(tx, manager, id))?.properties).toHaveLength(0);

      const entries = await tx.auditLog.findMany({ where: { entityId: id } });
      expect(entries.map((a) => a.action)).toEqual(
        expect.arrayContaining([
          "customer.property_added",
          "customer.property_updated",
          "customer.property_archived",
        ]),
      );
      const updatedEntry = entries.find((a) => a.action === "customer.property_updated");
      expect((updatedEntry?.after as { changed: string[] }).changed).toEqual(["grassType"]);
      const auditText = JSON.stringify(entries);
      expect(auditText).not.toContain("Test Road");
      expect(auditText).not.toContain("Cottage");
      expect(auditText).not.toContain("Kikuyu");
    });
  });

  it("archiving an archived property is a no-op, and an archived property cannot be edited", async () => {
    await withRollback(async (tx) => {
      const { id } = await createCustomer(tx, manager, base());
      const input = { label: "Cottage", addressLine1: "2 Test Road" };
      const p = await addProperty(tx, manager, id, propertySchema.parse(input));
      await archiveProperty(tx, manager, p.id);
      const archived = await tx.property.findUnique({ where: { id: p.id } });
      const auditBefore = await tx.auditLog.count({
        where: { entityId: id, action: "customer.property_archived" },
      });
      await new Promise((resolve) => setTimeout(resolve, 15));

      await archiveProperty(tx, manager, p.id);
      const again = await tx.property.findUnique({ where: { id: p.id } });
      expect(again?.archivedAt?.getTime()).toBe(archived?.archivedAt?.getTime());
      expect(again?.updatedAt.getTime()).toBe(archived?.updatedAt.getTime());
      expect(
        await tx.auditLog.count({ where: { entityId: id, action: "customer.property_archived" } }),
      ).toBe(auditBefore);

      await expect(
        updateProperty(
          tx,
          manager,
          p.id,
          propertySchema.parse({ ...input, addressLine1: "3 Other Road" }),
        ),
      ).rejects.toThrow("This property is archived.");
      expect((await tx.property.findUnique({ where: { id: p.id } }))?.addressLine1).toBe(
        "2 Test Road",
      );
    });
  });

  it("a no-op contact or property save writes nothing; a real change locks the customer and audits", async () => {
    await withRollback(async (tx) => {
      const { id } = await createCustomer(tx, manager, base());
      const contactInput = { name: "Second", phone: "0821234567" };
      const second = await addContact(tx, manager, id, contactSchema.parse(contactInput));
      const propInput = { label: "Cottage", addressLine1: "2 Test Road", grassType: "Kikuyu" };
      const prop = await addProperty(tx, manager, id, propertySchema.parse(propInput));

      const countAudit = () => tx.auditLog.count({ where: { entityId: id } });
      const customerStamp = async () =>
        (await tx.customer.findUnique({ where: { id } }))!.updatedAt.getTime();
      const contactStamp = async () =>
        (await tx.contact.findUnique({ where: { id: second.id } }))!.updatedAt.getTime();
      const propStamp = async () =>
        (await tx.property.findUnique({ where: { id: prop.id } }))!.updatedAt.getTime();
      const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

      const auditBefore = await countAudit();
      const customerBefore = await customerStamp();
      const contactBefore = await contactStamp();
      const propBefore = await propStamp();
      await sleep(15);

      await updateContact(tx, manager, second.id, contactSchema.parse(contactInput));
      await updateProperty(tx, manager, prop.id, propertySchema.parse(propInput));
      expect(await countAudit()).toBe(auditBefore);
      expect(await customerStamp()).toBe(customerBefore);
      expect(await contactStamp()).toBe(contactBefore);
      expect(await propStamp()).toBe(propBefore);

      // Real changes: the row changes, the customer is locked (its updatedAt moves), one audit each.
      await updateContact(
        tx,
        manager,
        second.id,
        contactSchema.parse({ ...contactInput, name: "Second B" }),
      );
      expect(await contactStamp()).toBeGreaterThan(contactBefore);
      expect(await customerStamp()).toBeGreaterThan(customerBefore);
      await sleep(15);
      const customerMid = await customerStamp();
      await updateProperty(
        tx,
        manager,
        prop.id,
        propertySchema.parse({ ...propInput, grassType: "Buffalo" }),
      );
      expect(await propStamp()).toBeGreaterThan(propBefore);
      expect(await customerStamp()).toBeGreaterThan(customerMid);
      expect(await countAudit()).toBe(auditBefore + 2);
    });
  });

  it("refuses changes to a customer that does not exist", async () => {
    await withRollback(async (tx) => {
      await expect(
        addContact(
          tx,
          manager,
          randomUUID(),
          contactSchema.parse({ name: "X", email: "x@example.com" }),
        ),
      ).rejects.toBeInstanceOf(DomainError);
      await expect(
        addProperty(
          tx,
          manager,
          randomUUID(),
          propertySchema.parse({ label: "Y", addressLine1: "1 Nowhere Lane" }),
        ),
      ).rejects.toBeInstanceOf(DomainError);
    });
  });

  it("refuses changes to a contact or property that does not exist", async () => {
    await withRollback(async (tx) => {
      const c = contactSchema.parse({ name: "X", email: "x@example.com" });
      const p = propertySchema.parse({ label: "Y", addressLine1: "1 Nowhere Lane" });
      await expect(updateContact(tx, manager, randomUUID(), c)).rejects.toBeInstanceOf(DomainError);
      await expect(removeContact(tx, manager, randomUUID())).rejects.toBeInstanceOf(DomainError);
      await expect(updateProperty(tx, manager, randomUUID(), p)).rejects.toBeInstanceOf(
        DomainError,
      );
      await expect(archiveProperty(tx, manager, randomUUID())).rejects.toBeInstanceOf(DomainError);
    });
  });

  it("refuses crew every contact and property change", async () => {
    await withRollback(async (tx) => {
      const { id } = await createCustomer(tx, manager, base());
      const second = await addContact(
        tx,
        manager,
        id,
        contactSchema.parse({ name: "Second", phone: "0821234567" }),
      );
      const property = await addProperty(
        tx,
        manager,
        id,
        propertySchema.parse({ label: "Cottage", addressLine1: "2 Test Road" }),
      );
      const newContact = contactSchema.parse({ name: "Crew Added", phone: "0829876543" });
      const newProperty = propertySchema.parse({ label: "Crew", addressLine1: "9 Crew Street" });

      const attempts: Record<string, () => Promise<unknown>> = {
        addContact: () => addContact(tx, crew, id, newContact),
        updateContact: () => updateContact(tx, crew, second.id, newContact),
        removeContact: () => removeContact(tx, crew, second.id),
        addProperty: () => addProperty(tx, crew, id, newProperty),
        updateProperty: () => updateProperty(tx, crew, property.id, newProperty),
        archiveProperty: () => archiveProperty(tx, crew, property.id),
      };
      for (const [name, attempt] of Object.entries(attempts)) {
        await expect(attempt(), name).rejects.toBeInstanceOf(ForbiddenError);
      }

      // Nothing was changed by the refused attempts.
      const after = await getCustomer(tx, manager, id);
      expect(after?.contacts.map((c) => c.name).sort()).toEqual(["First", "Second"]);
      expect(after?.properties.map((p) => p.label)).toEqual(["Cottage"]);
      expect(after?.properties[0]?.addressLine1).toBe("2 Test Road");
    });
  });

  it("refuses changes to an anonymised customer", async () => {
    await withRollback(async (tx) => {
      const { id } = await createCustomer(tx, manager, base());
      const contact = (await getCustomer(tx, manager, id))!.contacts[0]!;
      await tx.customer.update({ where: { id }, data: { anonymisedAt: new Date() } });
      await expect(
        addContact(tx, manager, id, contactSchema.parse({ name: "Z", email: "z@example.com" })),
      ).rejects.toBeInstanceOf(DomainError);
      await expect(
        updateContact(
          tx,
          manager,
          contact.id,
          contactSchema.parse({ name: "Z", phone: "0821111111" }),
        ),
      ).rejects.toBeInstanceOf(DomainError);
    });
  });
});
