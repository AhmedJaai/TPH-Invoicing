/**
 * مسارُ الخلفيّة في تجمّع الاتّصالات — ما تحسبه القشرةُ لعدّاداتها لا يحجز الصفحة.
 *
 * عدّاداتُ الشريط («يحتاج قرارك» ومساحاتُه) تجري مع كلّ تحميلٍ كامل: نحو مئةٍ وأربعين
 * استعلاماً تُطلَق معاً قبل أن تسأل الصفحةُ عن شيء. والتجمّعُ في السحابة خمسةُ اتّصالات
 * وطابورُه بالترتيب — فكانت صفحةُ «دفعة الشهر» (سبعةُ استعلاماتٍ لها) تنتظر خلف عدّاد
 * الشريط كلِّه، وتظهر حين يظهر هو بعد ثوانٍ.
 *
 * فما يجري داخل `inBackgroundLane` لا يأخذ أكثر من `max − 1` اتّصالاً معاً: يبقى للصفحة
 * اتّصالٌ لا ينتظر، وما تحرّر يصل إلى طابور التجمّع بعد ما سبقه من طلبات الصفحة.
 * والمسارُ يغيّر **الترتيبَ وحده** — لا ذاكرةَ ولا نتيجةَ تُحفظ، فلا رقمَ يتغيّر.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const lane = new AsyncLocalStorage<true>();

/** يجري العملَ في مسار الخلفيّة؛ وكلُّ ما يبدؤه من استعلامٍ يرث المسار. */
export function inBackgroundLane<T>(fn: () => T): T {
  return lane.run(true, fn);
}

export function isBackgroundLane(): boolean {
  return lane.getStore() === true;
}

/** كم اتّصالاً يأخذه مسارُ الخلفيّة معاً — والتجمّعُ ذو الاتّصال الواحد لا يُحجز منه شيء. */
export function backgroundLimit(poolMax: number): number {
  return poolMax <= 1 ? poolMax : poolMax - 1;
}

/** بوّابةٌ بعددٍ أقصى: ما زاد ينتظر بترتيبه حتى يتحرّر مكان. */
export function createGate(limit: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  const release = () => {
    active--;
    const next = waiting.shift();
    if (next) {
      active++;
      next();
    }
  };
  return {
    async run<T>(fn: () => Promise<T>): Promise<T> {
      if (active < limit) active++;
      else await new Promise<void>((resolve) => waiting.push(resolve));
      try {
        return await fn();
      } finally {
        release();
      }
    },
    get active() {
      return active;
    },
    get waiting() {
      return waiting.length;
    },
  };
}
