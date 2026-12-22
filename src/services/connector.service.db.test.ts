import { afterAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { PoolClient } from "pg";
import { db } from "@/db";
import { auditLogs, connectorKeys, users } from "@/db/schema";
import { GROUPS } from "@/lib/sales/item-question";
import { HEAVY_TEST_TIMEOUT, caught, pgErrorOf, withRollback } from "@/test/db";
import {
  connectorServer, createConnectorKey, hashKey, IDLE_DAYS, keyFromHeaders, listConnectorKeys, resolveConnectorKey, revokeConnectorKey, touchConnectorKey,
} from "./connector.service";
import type { Tx } from "./types";

async function someone(tx: Tx, role: "OWNER" | "ACCOUNTANT" = "OWNER"): Promise<string> {
  const [u] = await tx.insert(users).values({ email: `t-${Date.now()}-${Math.random()}@test.local`, role }).returning({ id: users.id });
  return u.id;
}

describe("مفتاح ربط Claude", () => {
  it("يُحفظ بصمةً لا نصاً، ويُفتح به، ويُقيَّد إنشاؤه بلا سره", () =>
    withRollback(async (tx) => {
      const owner = await someone(tx);
      const { id, key } = await createConnectorKey({ label: " جوالي ", includesPayroll: false }, owner, tx);
      const [row] = await tx.select().from(connectorKeys).where(eq(connectorKeys.id, id));
      expect(row).toMatchObject({ label: "جوالي", keyHash: hashKey(key), includesPayroll: false });
      expect(JSON.stringify(row)).not.toContain(key);
      expect(await resolveConnectorKey(key, tx)).toMatchObject({ id, includesPayroll: false });
      const [log] = await tx.select().from(auditLogs).where(and(eq(auditLogs.entityId, id), eq(auditLogs.action, "CONNECTOR_KEY_CREATED")));
      expect(log.actorId).toBe(owner);
      expect(JSON.stringify(log)).not.toContain(key);
    }));

  it("المفتاح الملغى لا يفتح شيئاً ولا يُعرض، ولا يُلغى مرتين", () =>
    withRollback(async (tx) => {
      const owner = await someone(tx);
      const { id, key } = await createConnectorKey({ label: "قديم", includesPayroll: false }, owner, tx);
      expect(await revokeConnectorKey(id, owner, tx)).toBe(true);
      expect(await resolveConnectorKey(key, tx)).toBeNull();
      expect((await listConnectorKeys(tx)).some((k) => k.id === id)).toBe(false);
      expect(await revokeConnectorKey(id, owner, tx)).toBe(false);
    }));

  it("من خرج من دور المالك أو أُوقف توقف مفتاحه معه", () =>
    withRollback(async (tx) => {
      const owner = await someone(tx);
      const { key } = await createConnectorKey({ label: "م", includesPayroll: true }, owner, tx);
      await tx.update(users).set({ role: "ACCOUNTANT" }).where(eq(users.id, owner));
      expect(await resolveConnectorKey(key, tx)).toBeNull();
      await tx.update(users).set({ role: "OWNER", isActive: false }).where(eq(users.id, owner));
      expect(await resolveConnectorKey(key, tx)).toBeNull();
      await tx.update(users).set({ isActive: true }).where(eq(users.id, owner));
      expect(await resolveConnectorKey(key, tx)).not.toBeNull();
    }));

  it("المنسيّ تسعين يوماً يتوقف وحده، والمستعمل يبقى", () =>
    withRollback(async (tx) => {
      const owner = await someone(tx);
      const { id, key } = await createConnectorKey({ label: "منسي", includesPayroll: false }, owner, tx);
      await tx.update(connectorKeys).set({ createdAt: new Date(Date.now() - (IDLE_DAYS + 1) * 86_400_000) }).where(eq(connectorKeys.id, id));
      expect(await resolveConnectorKey(key, tx)).toBeNull();
      expect((await listConnectorKeys(tx)).find((k) => k.id === id)?.idle).toBe(true);
      await tx.update(connectorKeys).set({ lastUsedAt: new Date() }).where(eq(connectorKeys.id, id));
      expect(await resolveConnectorKey(key, tx)).not.toBeNull();
    }));

  it("آخر استعمال يُكتب مرة في الساعة لا مع كل سؤال", () =>
    withRollback(async (tx) => {
      const owner = await someone(tx);
      const { id } = await createConnectorKey({ label: "م", includesPayroll: false }, owner, tx);
      const at = async () => (await tx.select({ at: connectorKeys.lastUsedAt }).from(connectorKeys).where(eq(connectorKeys.id, id)))[0].at;
      const first = new Date("2026-12-22T08:00:00Z");
      await touchConnectorKey({ id, lastUsedAt: null }, first, tx);
      await touchConnectorKey({ id, lastUsedAt: first }, new Date("2026-12-22T08:30:00Z"), tx);
      expect(await at()).toEqual(first);
      await touchConnectorKey({ id, lastUsedAt: first }, new Date("2026-12-22T09:30:00Z"), tx);
      expect(await at()).toEqual(new Date("2026-12-22T09:30:00Z"));
    }));

  it("القاعدة ترفض ما ليس بصمة، واسماً فارغاً", () =>
    withRollback(async (tx) => {
      const owner = await someone(tx);
      for (const [values, constraint] of [
        [{ label: "م", keyHash: "tph_secret", createdById: owner }, "connector_keys_hash_shape"],
        [{ label: "  ", keyHash: hashKey("x"), createdById: owner }, "connector_keys_label_present"],
      ] as const) {
        const e = await caught(tx.transaction((t) => t.insert(connectorKeys).values(values)));
        expect(pgErrorOf(e)?.message).toContain(constraint);
      }
    }));

  it("المفتاح من الترويسة وحدها، وما ليس بشكله لا يبلغ القاعدة", async () => {
    expect(keyFromHeaders(new Headers({ authorization: "Bearer tph_a" }))).toBe("tph_a");
    expect(keyFromHeaders(new Headers({ "x-api-key": " tph_b " }))).toBe("tph_b");
    expect(keyFromHeaders(new Headers({ authorization: "Basic abc" }))).toBeNull();
    for (const bad of [null, "", "tph_قصير", "x".repeat(47)]) expect(await resolveConnectorKey(bad)).toBeNull();
  });
});

describe("ما يقرؤه Claude لا يكتب شيئاً", () => {
  /* كلُّ اتّصالٍ يُؤخذ من التجمّع يصير «قراءةً فقط» عند Postgres نفسِه: أداةٌ تكتب تسقط هنا لا في الإنتاج */
  const pool = globalThis.__tphPool!;
  const mode = (value: "on" | "off") => (client: PoolClient) => { void client.query(`set default_transaction_read_only = ${value}`); };
  const readOnly = mode("on");
  const writable = mode("off");
  afterAll(async () => {
    pool.off("acquire", readOnly);
    pool.on("acquire", writable);
    await Promise.all(Array.from({ length: pool.totalCount }, () => db.execute(sql`select 1`)));
    pool.off("acquire", writable);
  });

  it("كل أداة تجيب والقاعدة للقراءة وحدها — والكتابة تُردّ فعلاً", async () => {
    pool.on("acquire", readOnly);
    expect(pgErrorOf(await caught(db.execute(sql`update users set name = name`)))?.code).toBe("25006");

    const server = connectorServer({ createdById: "nobody", includesPayroll: true }, "https://example.test");
    const names = server.tools.map((t) => t.name);
    expect(names).toContain("attention_items");
    expect(names).toContain("payroll_month");
    expect(names).not.toContain("save_plan_item");
    expect(names).not.toContain("update_plan_item");
    const args: Record<string, Record<string, unknown>> = {
      find_records: { query: "مختبرات" },
      sales_query: { from: "2026-11-01", to: "2026-11-30", group: GROUPS[0] },
      service_speed: { days: 30 },
    };
    for (const name of names) {
      const out = await server.call(name, args[name] ?? { month: "2026-11" });
      expect({ name, isError: out.isError, text: out.isError ? out.text : "" }).toEqual({ name, isError: false, text: "" });
      expect(out.text.length).toBeGreaterThan(0);
    }
  }, HEAVY_TEST_TIMEOUT);

  it("بلا اختيار الرواتب لا أداة رواتب، ولا تُستدعى باسمها", async () => {
    const server = connectorServer({ createdById: "nobody", includesPayroll: false }, "https://example.test");
    expect(server.tools.map((t) => t.name)).not.toContain("payroll_month");
    expect((await server.call("payroll_month", { month: "2026-11" })).isError).toBe(true);
  });
});
