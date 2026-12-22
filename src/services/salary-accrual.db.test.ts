import { describe, expect, it } from "vitest";
import { employeeRates, employees, monthCloses } from "@/db/schema";
import { HEAVY_TEST_TIMEOUT, withRollback } from "@/test/db";
import { currentMonthRiyadh, daysInMonth, todayInRiyadh } from "@/lib/riyadh-time";
import { loadLivePnl } from "./profit.service";
import type { Tx } from "./types";

const month = currentMonthRiyadh();
const salaryLine = async (tx: Tx) => {
  const v = await loadLivePnl(month, tx);
  return { view: v, row: v.opexRows.find((r) => r.source === "PAYROLL")?.amountMinor ?? 0, salary: v.pnl.opexByCategory.find((c) => c.category === "SALARY")?.amountMinor ?? 0 };
};

describe("رواتبُ ما مضى من الشهر في الربح", () => {
  it("موظّفٌ براتبٍ يدخل نصيبُه قبل صرفه، والمقفلُ لا يُضاف إليه شيء", () =>
    withRollback(async (tx) => {
      const before = await salaryLine(tx);
      const [e] = await tx.insert(employees).values({ name: "موظف تجريبي", kind: "MONTHLY", hiredOn: "2020-01-01" }).returning({ id: employees.id });
      await tx.insert(employeeRates).values({ employeeId: e.id, fromMonth: "2020-01", amountMinor: 3_100_00 });
      const after = await salaryLine(tx);
      const days = Number(todayInRiyadh().slice(8)) - 1;
      const share = (3_100_00 * days) / daysInMonth(month);
      expect(after.view.input.salaryAccrual?.monthMinor).toBe((before.view.input.salaryAccrual?.monthMinor ?? 0) + 3_100_00);
      expect(Math.abs(after.salary - before.salary - share)).toBeLessThanOrEqual(1);
      /* والصفُّ يُجمع في المصروفات كما يُعرض */
      expect(after.view.pnl.opexMinor).toBe(after.view.opexRows.reduce((s, r) => s + r.amountMinor, 0));
      expect(after.view.pnl.gaps.some((g) => g.id === "SALARY")).toBe(false);

      await tx.insert(monthCloses).values({ month, status: "CLOSED" }).onConflictDoUpdate({ target: monthCloses.month, set: { status: "CLOSED" } });
      const closed = await salaryLine(tx);
      expect(closed.view.input.salaryAccrual).toBeNull();
      expect(closed.row).toBe(0);
    }), HEAVY_TEST_TIMEOUT);
});
