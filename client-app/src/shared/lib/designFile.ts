import type { Design, Group } from "./freeDesign";

/** Print designs as a file, to take them from one company to another. */

/** A field the user defined. Its value (an IBAN, say) is the company's own and stays behind. */
export type FileField = { code: string; nameAr: string; nameEn: string; fieldType: string; category: string };
/** `base` is the program's design it changes; `uses` the documents it was printing. */
export type FileDesign = { base: string; group: Group; name: string; design: Design; uses: string[]; fields: FileField[] };
export type DesignFile = { app: typeof DESIGN_FILE; version: number; designs: FileDesign[] };
export const DESIGN_FILE = "onesoft-print-designs";
export const DESIGN_FILE_VERSION = 1;

/** Enough of a check to list what is in it. The server checks each design before it is saved. */
export function readDesignFile(text: string): FileDesign[] {
  let file: any; try { file = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { file = null; }
  if (file?.app !== DESIGN_FILE || !Array.isArray(file.designs)) throw new Error("هذا الملف ليس ملف نماذج طباعة من ون سوفت");
  if (!(file.version <= DESIGN_FILE_VERSION)) throw new Error("الملف صادر من إصدار أحدث. حدّث البرنامج ثم أعد المحاولة.");
  const designs = file.designs.filter((one: any) => typeof one?.name === "string" && typeof one.group === "string" && Array.isArray(one.design?.pieces));
  if (!designs.length) throw new Error("لا توجد نماذج في الملف");
  return designs.map((one: any) => ({ ...one, base: typeof one.base === "string" ? one.base : "", uses: Array.isArray(one.uses) ? one.uses : [], fields: Array.isArray(one.fields) ? one.fields : [] }));
}
