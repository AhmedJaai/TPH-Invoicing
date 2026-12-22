import { describe, expect, it } from "vitest";
import { AREAS } from "./nav";
import { navDirection, placeOf } from "./nav-direction";

describe("اتّجاهُ الانتقال بين الصفحات", () => {
  it("من القائمة إلى سجلٍّ فيها تقدّم، والعودةُ رجوع", () => {
    expect(navDirection("/suppliers", "/suppliers/abc", AREAS)).toBe("forward");
    expect(navDirection("/suppliers/abc", "/suppliers", AREAS)).toBe("back");
  });

  it("المساحةُ التالية في الشريط تقدّم، والسابقةُ رجوع", () => {
    expect(navDirection("/", "/bank", AREAS)).toBe("forward");
    expect(navDirection("/bank", "/", AREAS)).toBe("back");
  });

  it("اللسانُ التالي في المساحة نفسها تقدّم", () => {
    expect(navDirection("/finance", "/finance/target", AREAS)).toBe("forward");
    expect(navDirection("/finance/target", "/finance", AREAS)).toBe("back");
  });

  it("الصفحةُ نفسها بتصفيةٍ أخرى لا تنزلق", () => {
    expect(navDirection("/bank?page=2", "/bank?page=3", AREAS)).toBe("none");
    expect(navDirection("/bank", "/bank#rules", AREAS)).toBe("none");
  });

  it("المسارُ المجهول لا يُخمَّن له اتّجاه", () => {
    expect(placeOf("/no-such-area-xyz", AREAS)).toBeNull();
    expect(navDirection("/no-such-area-xyz", "/bank", AREAS)).toBe("none");
  });

  it("الرئيسيّةُ لا تبتلع كلَّ مسار", () => {
    expect(placeOf("/", AREAS)?.area).toBe(0);
    expect(placeOf("/bank", AREAS)?.area).not.toBe(0);
  });
});
