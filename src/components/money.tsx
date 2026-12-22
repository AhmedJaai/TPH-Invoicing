/**
 * عرض المال والفراغ.
 *
 * مفصولان عن `page-shell` عمداً: القشرة تجرّ قائمة المستخدم ومعها فعل
 * خادم، فإذا استوردها مكوّن عميل انكسر البناء. وهذان لا يحتاجان شيئاً
 * من ذلك، فيصلحان للطرفين.
 */

/**
 * المبلغ بالهللات يُكتب ريالاتٍ — والكسرُ أخفت من الصحيح: العين تقرأ
 * الريالات وتمرّ على الهللات، وعرضُ الخانات لا يتغيّر فيبقى العمود مصطفّاً.
 * و`currency` تُلحق «ر.س» للرقم البارز وحده؛ في الجدول تكفي ترويسةُ العمود.
 */
export function Money({
  minor,
  tone,
  currency = false,
  signed = false,
}: {
  minor: number;
  tone?: "warn" | "danger" | "ok";
  currency?: boolean;
  /** السالبُ يُلوَّن دائماً — لعمودٍ يختلط فيه الداخلُ بالخارج (صافٍ، فرق). */
  signed?: boolean;
}) {
  const shade = tone ?? (signed && minor < 0 ? "danger" : undefined);
  const cls = shade === "warn" ? "text-warn" : shade === "danger" ? "text-danger" : shade === "ok" ? "text-ok" : "";
  const whole = Math.floor(Math.abs(minor) / 100);
  const frac = String(Math.abs(minor) % 100).padStart(2, "0");
  const digits = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const figure = (
    <span className={`nums whitespace-nowrap ${cls}`} dir="ltr">
      {/*
        علامةُ الطرح الحقيقيّة (U+2212) لا شرطةُ لوحة المفاتيح: بعرض الرقم فتصطفّ
        الخانات، وأوضحُ من شرطةٍ قصيرة تُقرأ موجباً بنظرة. وقارئُ الشاشة يسمع «سالب».
      */}
      {minor < 0 && <><span aria-hidden>−</span><span className="sr-only">سالب </span></>}
      {digits}
      <span className="nums-frac">.{frac}</span>
    </span>
  );
  if (!currency) return figure;
  /* في سطرٍ من اليمين: الرقمُ أوّلاً ثمّ «ر.س» عن يساره، كما يُكتب المبلغ عربياً */
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      {figure}
      <span className="text-[max(0.5em,11px)] font-bold tracking-normal text-muted">ر.س</span>
    </span>
  );
}

/** الفرقُ ريالاتٍ بإشارته — النسبةُ وحدها لا تقول كم. الإشارةُ داخل `.nums` فتُخفى مع المبلغ. */
export function SignedDiff({ minor }: { minor: number }) {
  return (
    <bdi dir="ltr" className={`whitespace-nowrap font-bold ${minor > 0 ? "text-ok" : minor < 0 ? "text-warn" : "text-ink-soft"}`}>
      {minor > 0 && <span className="nums">+</span>}
      <Money minor={minor} />
    </bdi>
  );
}

/**
 * نصٌّ فيه مبلغ — يُلفّ المبلغُ وحده كي يُخفى مع ما يُخفى.
 *
 * ── لماذا هذا موجود ──
 *
 * زرُّ «أخفِ المبالغ» يعمل على صنف `.nums`، وهو موضوعٌ على كلّ رقمٍ
 * يُرسَم مكوّناً. لكنّ كثيراً من الأرقام تُبنى في الخادم **داخل جملة**:
 * «بقيمة ٣٢٬٦٨٨٫١٥ ريالاً» و«بعد خصم ١٬٤٠٨٫٧٥ دفعتَها». فكانت تبقى
 * ظاهرةً والزرُّ مضغوط — وهو أسوأ من ألّا يكون الزرّ: من يظنّ أنّه أخفى
 * يُري ما لا يريد أن يُري.
 *
 * فبدل تعديل مئةٍ وخمسةٍ وعشرين موضعاً يبني نصّاً، تُقرأ الجملةُ عند
 * عرضها ويُلفّ ما يشبه المبلغ وحده.
 *
 * والنمطُ مضيَّقٌ عمداً: عددٌ بكسرٍ من خانتين (٣٢٬٦٨٨٫١٥)، أو عددٌ
 * بفواصل آلاف (١٢٬٠٠٣). ولا يُلَفّ «٦٠ يوماً» ولا «١٣ دفعة» — تلك
 * أعدادٌ لا مبالغ، وإخفاؤها يُفقد الجملةَ معناها بلا داعٍ.
 */
const MONEY_IN_TEXT = /(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+\.\d{2})/g;

export function Prose({ text }: { text: string }) {
  const parts = text.split(MONEY_IN_TEXT);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {/*
        القسمةُ بمجموعةٍ ملتقَطة تجعل الفهرسَ الفرديَّ هو المبلغ دائماً.
        ولا يُسأل التعبيرُ ثانيةً: `test` على تعبيرٍ عامّ يحرّك `lastIndex`
        فيكذب في النداء الذي يليه.
      */}
      {parts.map((part, i) =>
        i % 2 === 1
          ? <span key={i} className="nums">{part}</span>
          : <span key={i}>{part}</span>,
      )}
    </>
  );
}
