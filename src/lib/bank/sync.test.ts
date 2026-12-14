import { describe, expect, it } from "vitest";
import { toCanonical, type RawBankRow } from "./canonical";
import { operationRef, operationRefs } from "./identity";
import {
  beneficiaryKey, factKey, identityText, looseKey, storedMissingFromFile, syncRows,
  type Incoming, type KnownRow,
} from "./sync";

const ACC = "acct-1";
const day = (d: string) => new Date(`${d}T00:00:00Z`);

type Row = RawBankRow & { tag: string };

const row = (tag: string, over: Partial<RawBankRow>): Row => ({
  tag,
  valueDate: day("2026-09-01"),
  amountMinor: 3_000_00,
  direction: "DEBIT",
  ...over,
});

const incoming = (rows: readonly Row[]): Incoming<Row>[] =>
  rows.map((r) => ({ row: r, tx: toCanonical(r) }));

/** يحاكي ما يُقيَّد في القاعدة بعد قبول صفوف. */
function store(rows: readonly Row[], accountId: string | null = ACC): KnownRow[] {
  return rows.map((r) => {
    const tx = toCanonical(r);
    return {
      id: `db-${r.tag}`,
      accountId,
      refs: operationRefs(tx),
      operationRef: operationRef(tx),
      factKey: factKey(tx),
      looseKey: looseKey(tx),
      amountMinor: tx.amountMinor,
      direction: tx.direction,
      beneficiary: beneficiaryKey(tx),
    };
  });
}

const TRF_OLD = "حوالات تحت الطلب20260901S ANCBKNCBK6B82412005390704 AL FALAH TRADING مرجع123456789";
const TRF_NEW = "LOCAL TRANSFER AL FALAH TRADING CO. مرجع123456789";
const FEE = "CITY:Digital Channel";

describe("أ · الملفّ نفسه مرّتين", () => {
  const file = [row("a", { description: TRF_OLD }), row("b", { description: FEE, amountMinor: 50 })];

  it("أوّل رفع: كلّها جديدة", () => {
    const r = syncRows(incoming(file), [], ACC);
    expect(r.fresh).toHaveLength(2);
    expect(r.known).toHaveLength(0);
  });

  it("ثاني رفع: لا شيء جديد", () => {
    const r = syncRows(incoming(file), store(file), ACC);
    expect(r.fresh).toHaveLength(0);
    expect(r.known).toHaveLength(2);
  });

  it("وعشرون رفعاً لا تزيد حركة", () => {
    const stored = store(file);
    for (let i = 0; i < 20; i++) {
      expect(syncRows(incoming(file), stored, ACC).fresh).toHaveLength(0);
    }
  });
});

describe("ب · التصدير يتغيّر والعمليّة واحدة", () => {
  it("الوصف يتغيّر والمرجع واحد ← ليست جديدة", () => {
    const before = [row("a", { description: TRF_OLD })];
    const after = [row("a2", { description: TRF_NEW })];
    const r = syncRows(incoming(after), store(before), ACC);
    expect(r.fresh).toHaveLength(0);
    expect(r.known[0].verdict.basis).toBe("REFERENCE");
  });

  it("والفراغ والترقيم وحالة الأحرف لا تصنع حركة", () => {
    const before = [row("a", { description: "رسوم  خدمة  شهرية" })];
    const after = [row("a2", { description: "رسوم خدمه، شهريه." })];
    expect(syncRows(incoming(after), store(before), ACC).fresh).toHaveLength(0);
  });

  it("ولا تُجمَع جهتان مختلفتان بحجّة التوحيد", () => {
    expect(identityText("مؤسسة عمار")).not.toBe(identityText("مؤسسة عماد"));
  });
});

describe("ج · كشفٌ أوسع يحوي القديم", () => {
  it("لا يدخل إلّا الفرق", () => {
    const old = [row("a", { description: TRF_OLD }), row("b", { description: FEE, amountMinor: 50 })];
    const wider = [
      ...old,
      row("c", { description: "حوالة أخرى مرجع999888777", valueDate: day("2026-09-05") }),
    ];
    const r = syncRows(incoming(wider), store(old), ACC);
    expect(r.fresh).toHaveLength(1);
    expect(r.fresh[0].row.tag).toBe("c");
    expect(r.known).toHaveLength(2);
  });
});

describe("د · كشفان متداخلان", () => {
  it("المشترك يُعرَف مرّةً واحدة", () => {
    const first = [row("a", { description: TRF_OLD }), row("b", { description: "حوالة ب مرجع222" })];
    const second = [row("b2", { description: "حوالة ب مرجع222" }), row("c", { description: "حوالة ج مرجع333" })];
    const r = syncRows(incoming(second), store(first), ACC);
    expect(r.known).toHaveLength(1);
    expect(r.fresh).toHaveLength(1);
    expect(r.fresh[0].row.tag).toBe("c");
  });
});

describe("هـ · حركتان متطابقتان حقيقيّتان", () => {
  const twice = [
    row("f1", { description: FEE, amountMinor: 50 }),
    row("f2", { description: FEE, amountMinor: 50 }),
  ];

  it("تبقيان اثنتين ولا تُبتلَع إحداهما", () => {
    const r = syncRows(incoming(twice), [], ACC);
    expect(r.fresh).toHaveLength(2);
    expect(r.fresh.map((f) => f.verdict.occurrence)).toEqual([0, 1]);
  });

  it("وإعادة الرفع لا تزيدهما", () => {
    expect(syncRows(incoming(twice), store(twice), ACC).fresh).toHaveLength(0);
  });

  it("وإن ذكرهما كشفٌ ثالثاً دخلت الثالثة وحدها", () => {
    const thrice = [...twice, row("f3", { description: FEE, amountMinor: 50 })];
    const r = syncRows(incoming(thrice), store(twice), ACC);
    expect(r.fresh).toHaveLength(1);
    expect(r.fresh[0].verdict.occurrence).toBe(2);
  });
});

describe("و · الترتيب ليس هويّة", () => {
  it("صفوفٌ أُعيد ترتيبها لا تُنتج تكراراً", () => {
    const first = [
      row("a", { description: FEE, amountMinor: 50 }),
      row("b", { description: FEE, amountMinor: 50 }),
      row("c", { description: "حوالة ج مرجع333" }),
    ];
    const reordered = [first[2], first[0], first[1]];
    expect(syncRows(incoming(reordered), store(first), ACC).fresh).toHaveLength(0);
  });

  it("وحركةٌ دُسّت بين متطابقتين لا تُضاعفهما", () => {
    const first = [
      row("a", { description: FEE, amountMinor: 50 }),
      row("b", { description: FEE, amountMinor: 50 }),
    ];
    const withInsert = [first[0], row("x", { description: "حوالة س مرجع555" }), first[1]];
    const r = syncRows(incoming(withInsert), store(first), ACC);
    expect(r.fresh).toHaveLength(1);
    expect(r.fresh[0].row.tag).toBe("x");
  });
});

describe("ز · الحساب نطاقٌ", () => {
  it("الحركة نفسها في حسابين حركتان", () => {
    const one = [row("a", { description: TRF_OLD })];
    const r = syncRows(incoming(one), store(one, "acct-2"), ACC);
    expect(r.fresh).toHaveLength(1);
  });
});

describe("ح · التاريخ يُؤخَذ بيومه", () => {
  it("اختلاف الساعة لا يصنع حركة أخرى", () => {
    const a = [row("a", { description: FEE, amountMinor: 50, valueDate: new Date("2026-09-01T00:00:00Z") })];
    const b = [row("a2", { description: FEE, amountMinor: 50, valueDate: new Date("2026-09-01T21:30:00Z") })];
    expect(syncRows(incoming(b), store(a), ACC).fresh).toHaveLength(0);
  });
});

describe("ط · المرجع يُتعلَّم ولا يُنشئ حركة", () => {
  it("حركةٌ قُيّدت بلا مرجع ثمّ عُرف مرجعُها ← تُثرى لا تُكرَّر", () => {
    const before = [row("a", { description: "حوالة بلا مرجع ظاهر" })];
    const stored = store(before);
    expect(stored[0].operationRef).toBeNull();

    const after = [row("a2", { description: "حوالة بلا مرجع ظاهر مرجع777666" })];
    const r = syncRows(incoming(after), stored, ACC);
    expect(r.fresh).toHaveLength(0);
    expect(r.enrich).toHaveLength(1);
    expect(r.enrich[0].operationRef).toContain("777666");
    expect(r.known[0].verdict.basis).toBe("FACTS");
  });
});

describe("ي · مرجعان مختلفان عمليّتان — والالتباس غيرُ ذلك", () => {
  it("البنك يعطي كلّ عمليّةٍ رقمها، فاختلافُ الرقمين اختلافُ عمليّتين", () => {
    const before = [row("a", { description: "حوالة مرجع111111" })];
    const after = [row("a2", { description: "حوالة مرجع222222" })];
    const r = syncRows(incoming(after), store(before), ACC);
    expect(r.fresh).toHaveLength(1);
    expect(r.ambiguous).toHaveLength(0);
  });

  it("والالتباس: واردٌ بلا مرجع يقابل مقيَّداً له مرجع", () => {
    const before = [row("a", { description: "حوالة مرجع111111" })];
    const after = [row("a2", { description: "حوالة" })];
    const r = syncRows(incoming(after), store(before), ACC);
    expect(r.ambiguous).toHaveLength(1);
    expect(r.fresh).toHaveLength(0);
    expect(r.known).toHaveLength(0);
  });
});

describe("ك · المتساهل لا يبتلع حركةً حقيقيّة", () => {
  it("حوالتان لا يفرّقهما إلّا رقمٌ في النصّ — الثانية جديدة", () => {
    /*
      وهذا أخطر من التكرار: التكرار يُرى في الرصيد، والنقص لا يُرى.
    */
    const stored = store([row("a", { description: "TRF ABC 123456" })]);
    const incoming2 = incoming([row("b", { description: "TRF ABC 654321" })]);
    const r = syncRows(incoming2, stored, ACC);
    expect(r.fresh).toHaveLength(1);
    expect(r.known).toHaveLength(0);
  });

  it("ولا رقمُ دفعةٍ ولا رقمُ تاجرٍ يُبتلَعان", () => {
    const stored = store([row("a", { description: "POS BATCH 998877 FEE" })]);
    const r = syncRows(incoming([row("b", { description: "POS BATCH 112233 FEE" })]), stored, ACC);
    expect(r.fresh).toHaveLength(1);
  });
});

describe("ل · الحساب: نطاقٌ لا هويّة", () => {
  it("المرجع نفسه في حسابين حركتان", () => {
    const one = [row("a", { description: "حوالة مرجع555444" })];
    const r = syncRows(incoming(one), store(one, "acct-2"), ACC);
    expect(r.fresh).toHaveLength(1);
  });

  it("مقيَّدةٌ بحسابٍ مجهول ثمّ عُرف الحساب ← تُعرَف ولا تُكرَّر", () => {
    /*
      وهذا هو العطب الذي أدخل الكشف كلّه مرّةً ثانية: القديم في نطاق
      «المجهول» والوارد بحسابٍ عُرف الآن.
    */
    const one = [row("a", { description: "حوالة مرجع777111" })];
    const storedUnknown = store(one, null);
    const r = syncRows(incoming(one), storedUnknown, ACC);
    expect(r.fresh).toHaveLength(0);
    expect(r.known).toHaveLength(1);
  });

  it("والوارد المجهولُ حسابُه يُقابَل بما هو مقيَّد بحساب", () => {
    const one = [row("a", { description: "حوالة مرجع777222" })];
    const r = syncRows(incoming(one), store(one, ACC), null);
    expect(r.fresh).toHaveLength(0);
  });
});

/* ═══════════════════════════════════════════════════════════════
   ل · المرجع لا يعبر الحسابات، والمرجعُ المتناقض ليس معرفة

   هذه الحالات جاءت من مراجعةٍ خارجية. والفرض أنّ المرجع البنكيّ
   فريدٌ داخل حسابه لا في البنك كلّه — فحسابان قد يحملان رقمَ عمليّةٍ
   واحداً وهما عمليّتان.

   وأخطرُ منها: مرجعٌ واحد بمبلغين. ذلك تناقضٌ في المصدر لا معرفة —
   إمّا عطبُ قارئ وإمّا شذوذُ تصدير. وابتلاعُه صمتاً يُخفي المال.
   ═══════════════════════════════════════════════════════════════ */
describe("ل · المرجع نطاقُه حسابُه", () => {
  it("المرجع نفسه في حسابٍ آخر لا يجعلها معروفة", () => {
    const a = [row("a", { description: "حوالة مرجع998877" })];
    const r = syncRows(incoming(a), store(a, "acct-2"), ACC);
    expect(r.known).toHaveLength(0);
    expect(r.fresh).toHaveLength(1);
  });
});

describe("م · المرجع الواحد بمبلغين تناقضٌ لا معرفة", () => {
  it("المرجع نفسه ومبلغٌ مختلف ← تضارب هويّة", () => {
    const before = [row("a", { description: "حوالة مرجع555444", amountMinor: 3_000_00 })];
    const after = [row("b", { description: "حوالة مرجع555444", amountMinor: 4_500_00 })];
    const r = syncRows(incoming(after), store(before), ACC);

    expect(r.known).toHaveLength(0);
    expect(r.fresh).toHaveLength(0);
    expect(r.conflict).toHaveLength(1);
    expect(r.conflict[0].verdict.reason).toContain("المبلغ");
  });

  it("والمرجع نفسه واتّجاهٌ مختلف ← تضارب أيضاً", () => {
    const before = [row("a", { description: "حوالة مرجع555444", direction: "DEBIT" })];
    const after = [row("b", { description: "حوالة مرجع555444", direction: "CREDIT" })];
    const r = syncRows(incoming(after), store(before), ACC);
    expect(r.conflict).toHaveLength(1);
  });

  it("والمرجع نفسه بالمبلغ نفسه معرفةٌ كما كان", () => {
    const a = [row("a", { description: "حوالة مرجع555444" })];
    const r = syncRows(incoming(a), store(a), ACC);
    expect(r.known).toHaveLength(1);
    expect(r.conflict).toHaveLength(0);
  });
});

/* ═══════════════════════════════════════════════════════════════
   ن · المستفيد مانعٌ لا صانع

   وصفٌ عامّ («TRANSFER») في يومٍ واحد بمبلغٍ واحد إلى مورّدين
   مختلفين كان يُنتج مفتاحاً واحداً — فتُبتلَع الثانية ويختفي مالٌ
   خرج. وأخطرُ من التكرار: التكرار يُرى في الرصيد والنقصُ لا يُرى.

   والاتّجاه الآخر يجب أن يبقى مصوناً: صفٌّ صُدّر مرّةً باسم المستفيد
   ومرّةً بدونه حركةٌ واحدة لا حركتان.
   ═══════════════════════════════════════════════════════════════ */
describe("ن · المستفيد مانعٌ لا صانع", () => {
  const generic = { description: "TRANSFER", amountMinor: 3_000_00 };

  it("مستفيدان مذكوران ومختلفان ← حركتان", () => {
    const before = [row("a", { ...generic, beneficiaryRaw: "مؤسسة أوراق الزيتون" })];
    const after = [row("b", { ...generic, beneficiaryRaw: "مصنع الكوب الذهبي" })];
    const r = syncRows(incoming(after), store(before), ACC);
    expect(r.fresh).toHaveLength(1);
    expect(r.known).toHaveLength(0);
  });

  it("المستفيد نفسه ← حركةٌ واحدة", () => {
    const a = [row("a", { ...generic, beneficiaryRaw: "مؤسسة أوراق الزيتون" })];
    const r = syncRows(incoming(a), store(a), ACC);
    expect(r.known).toHaveLength(1);
    expect(r.fresh).toHaveLength(0);
  });

  it("وغيابُه عن أحد الطرفين ليس تناقضاً — فلا يُنشئ تكراراً", () => {
    const before = [row("a", { ...generic, beneficiaryRaw: null })];
    const after = [row("b", { ...generic, beneficiaryRaw: "مؤسسة أوراق الزيتون" })];
    expect(syncRows(incoming(after), store(before), ACC).known).toHaveLength(1);

    const before2 = [row("a", { ...generic, beneficiaryRaw: "مؤسسة أوراق الزيتون" })];
    const after2 = [row("b", { ...generic, beneficiaryRaw: null })];
    expect(syncRows(incoming(after2), store(before2), ACC).known).toHaveLength(1);
  });

  it("والفراغ والترقيم في اسم المستفيد لا يصنعان حركة", () => {
    const before = [row("a", { ...generic, beneficiaryRaw: "مؤسسة  أوراق الزيتون" })];
    const after = [row("b", { ...generic, beneficiaryRaw: "مؤسسه أوراق الزيتون" })];
    expect(syncRows(incoming(after), store(before), ACC).known).toHaveLength(1);
  });
});

describe("ي · ما عندنا وليس في الكشف", () => {
  /* رسمُ ٢ سبتمبر قُيِّد مرّتين، والكشفُ يذكره مرّة — الثانية تُعلَن */
  const fee = row("fee", { description: FEE, amountMinor: 100, valueDate: day("2026-09-02") });
  const trf = row("trf", { description: TRF_OLD, valueDate: day("2026-09-02") });
  const known = [...store([fee, trf]), { ...store([fee])[0], id: "db-fee-dup" }];
  const at = (k: KnownRow, d = "2026-09-02", acc: string | null = ACC) => ({ id: k.id, valueDate: day(d), bankAccountId: acc });
  const stored = known.map((k) => at(k));
  const period = { start: day("2026-05-05"), end: day("2026-09-28") };

  it("الرسمُ المكرَّر يُعلَن وحده", () => {
    const r = syncRows(incoming([fee, trf]), known, ACC);
    expect(r.fresh).toHaveLength(0);
    expect(storedMissingFromFile(stored, r, period, ACC).map((s) => s.id)).toEqual(["db-fee-dup"]);
  });

  it("وما خارج مدّة الكشف، أو من حسابٍ آخر أو مجهول، أو بلا حسابٍ للكشف — لا يُحكم فيه", () => {
    const r = syncRows(incoming([fee, trf]), known, ACC);
    const outside = [at(known[2], "2026-09-29"), at(known[2], "2026-09-02", "acct-2"), at(known[2], "2026-09-02", null)];
    expect(storedMissingFromFile(outside, r, period, ACC)).toEqual([]);
    expect(storedMissingFromFile(stored, r, period, null)).toEqual([]);
    expect(storedMissingFromFile(stored, r, { start: null, end: null }, ACC)).toEqual([]);
  });
});

describe("الآيبان ليس مرجعَ عمليّة — يتكرّر في كلّ حوالةٍ للمستفيد نفسه", () => {
  const IBAN = "SA0380000000608010167519";
  const pay = (tag: string, d: string, amountMinor: number, ref?: string) =>
    row(tag, { valueDate: day(d), amountMinor, description: `حوالة محلية ${IBAN} AL FALAH TRADING${ref ? ` مرجع${ref}` : ""}` });

  it("لا يُلتقَط رمزاً، ورمزُ الحوالة الحقيقيّ يبقى", () => {
    expect(operationRefs(toCanonical(pay("a", "2026-09-01", 100)))).not.toContain(`TOK:${IBAN}`);
    expect(operationRef(toCanonical(pay("a", "2026-09-01", 100)))).toBeNull();
    expect(operationRefs(toCanonical(row("t", { description: TRF_OLD })))).toContain("TOK:ANCBKNCBK6B82412005390704");
  });

  for (const [name, second] of [
    ["بالمبلغ نفسه", pay("b", "2026-09-04", 3_000_00, "222222222")],
    ["بمبلغٍ آخر", pay("b", "2026-09-04", 4_500_00, "222222222")],
    ["بلا مرجع", pay("b", "2026-09-04", 3_000_00)],
  ] as const) {
    it(`حوالتان للآيبان نفسه ${name} خلال أسبوع: كلتاهما جديدة أيّاً كان الترتيب`, () => {
      const first = pay("a", "2026-09-01", 3_000_00, "111111111");
      const later = syncRows(incoming([second]), store([first]), ACC);
      expect(later.fresh).toHaveLength(1);
      expect(later.conflict).toHaveLength(0);
      const earlier = syncRows(incoming([first]), store([second]), ACC);
      expect(earlier.fresh).toHaveLength(1);
      expect(earlier.conflict).toHaveLength(0);
    });
  }
});
