"use client";

import type { JpegPage } from "@/lib/images-to-pdf";
import { fitScale } from "@/lib/scan/geometry";

/**
 * صورةٌ من رابطها المحلّيّ إلى صفحة JPEG بأطول ضلعٍ `maxSide` — لضمّ الصفحات.
 * تُرسَم على لوحٍ فتخرج JPEG مهما كان أصلُها (PNG · WebP)، وبحجمٍ يُبقي الملفَّ
 * المضموم تحت حدّ الرفع.
 */
async function pageFromImage(url: string, maxSide: number, quality: number): Promise<JpegPage> {
  const img = new Image();
  img.src = url;
  await img.decode();
  /* الإيصالُ الطويل يُحفَظ له عرضُه هنا كذلك — كان ضمُّه إلى صفحةٍ أخرى يُضيّقه إلى النصف */
  const scale = fitScale(img.naturalWidth, img.naturalHeight, maxSide);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("تعذّر رسم الصورة في هذا المتصفح.");
  /* أرضيّةٌ بيضاء: JPEG بلا شفافيّة، وPNG شفّافٌ كان يخرج أسود */
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw new Error("تعذّر تحويل الصورة.");
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
}

/** درجاتُ الضمّ: الأدقُّ أوّلاً، ثمّ أصغرُ حتّى يقع الملفُّ تحت حدّ الرفع. */
const MERGE_STEPS: readonly (readonly [number, number])[] = [[2000, 0.85], [1600, 0.78], [1300, 0.7]];

/** الصفحاتُ مصغَّرةً بأوّل درجةٍ يقع مجموعُها تحت `maxBytes` — `null` إن لم تكفِ درجة. */
export async function pagesWithin(urls: readonly string[], maxBytes: number): Promise<JpegPage[] | null> {
  for (const [side, quality] of MERGE_STEPS) {
    const pages: JpegPage[] = [];
    for (const url of urls) pages.push(await pageFromImage(url, side, quality));
    if (pages.reduce((n, p) => n + p.jpeg.length, 0) <= maxBytes) return pages;
  }
  return null;
}
