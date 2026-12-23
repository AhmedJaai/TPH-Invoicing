/** رقمٌ واحد كما تراه كلُّ شاشة — `null` لا تعرفه تلك الشاشة. */
export interface FigureView {
  figure: string;
  views: Readonly<Record<string, number | null>>;
}

/** «غير معروف» في شاشةٍ ورقمٌ في أخرى اختلافٌ كذلك: السؤالُ واحد فجوابُه واحد. */
export function sameFigures(f: FigureView): boolean {
  return new Set(Object.values(f.views)).size <= 1;
}

export function figureLine(f: FigureView): string {
  return `${f.figure}: ${Object.entries(f.views).map(([where, v]) => `${where} ${v === null ? "غير معروف" : v.toLocaleString("en-US")}`).join(" · ")}`;
}
