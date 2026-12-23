import { describe, expect, it } from "vitest";
import { HABIT_RUN, ownerPaidHabit, readOwnerPaidHabit, type PaidHow } from "./owner-paid-habit";

const paid = (n: number, source: PaidHow["source"] = "TRANSFERS", totalMinor = 125_00): PaidHow[] => Array.from({ length: n }, () => ({ source, totalMinor }));

describe("ما يدفعه صاحبُ المقهى بنفسه عادةً", () => {
  it("خمسٌ متتاليةٌ من بابٍ واحد عادة، وأربعٌ ليست عادة", () => {
    expect(ownerPaidHabit(paid(HABIT_RUN), 130_00)).toEqual({ choice: "TRANSFERS", run: HABIT_RUN });
    expect(ownerPaidHabit(paid(HABIT_RUN - 1), 130_00)).toBeNull();
    expect(ownerPaidHabit([], 130_00)).toBeNull();
  });

  it("آخرُ فاتورةٍ هي الحَكَم: واحدةٌ لم تُسدَّد أو بحوالة المقهى تقطعها", () => {
    expect(ownerPaidHabit([...paid(1, null), ...paid(18)], 130_00)).toBeNull();
    expect(ownerPaidHabit([...paid(11), ...paid(1, null), ...paid(3)], 130_00)).toEqual({ choice: "TRANSFERS", run: 11 });
  });

  it("بابان مختلفان لا يُجمعان في عادةٍ واحدة", () => {
    expect(ownerPaidHabit([...paid(3), ...paid(9, "PERSONAL")], 130_00)).toBeNull();
    expect(ownerPaidHabit(paid(6, "PERSONAL"), 130_00)).toEqual({ choice: "PERSONAL", run: 6 });
  });

  it("ما زاد على ضِعف أكبر ما دفعه يُسأل كغيره، وما لم يُقرأ مبلغُه لا يُمنع", () => {
    expect(ownerPaidHabit(paid(6), 250_00)).not.toBeNull();
    expect(ownerPaidHabit(paid(6), 250_01)).toBeNull();
    expect(ownerPaidHabit(paid(6), null)).not.toBeNull();
  });

  it("الردُّ يُفحص", () => {
    expect(readOwnerPaidHabit({ choice: "TRANSFERS", run: 18 })).toEqual({ choice: "TRANSFERS", run: 18 });
    expect(readOwnerPaidHabit({ choice: "BANK", run: 18 })).toBeNull();
    expect(readOwnerPaidHabit(null)).toBeNull();
    expect(readOwnerPaidHabit(undefined)).toBeNull();
  });
});
