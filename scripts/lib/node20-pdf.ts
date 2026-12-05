/**
 * Node 20 تنقصه `ArrayBuffer.prototype.transferToFixedLength` (أُضيفت في ٢١)، وpdf.js
 * يستعملها لصور الـPDF: يرسم الصفحة **بلا صورها** ويطبع تحذيراً ولا يرمي — فقيس رمزُ
 * الفاتورة محلّياً ٤ من ١٥٣ وهو نحو ٤٠٪. الإنتاجُ على Node 24 فلا يُصيبه؛ هذا للنصوص المحلّيّة.
 */
const proto = ArrayBuffer.prototype as unknown as Record<string, unknown>;
if (!proto.transferToFixedLength) {
  proto.transferToFixedLength = function (this: ArrayBuffer, length?: number): ArrayBuffer {
    const out = new ArrayBuffer(length ?? this.byteLength);
    new Uint8Array(out).set(new Uint8Array(this, 0, Math.min(this.byteLength, out.byteLength)));
    structuredClone(this, { transfer: [this] });
    return out;
  };
}
export {};
