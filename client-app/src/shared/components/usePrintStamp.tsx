import { useState } from "react";
import { trpc } from "@/shared/lib/trpc";

/** The manager's signature and the company's stamp, for the foot of a printed page. */
export type PrintStamp = { stamp?: string; signature?: string; name?: string; title?: string };

const REMEMBER = "onesoft_print_stamp";
const remembered = (): { stamp: boolean; signature: boolean } => {
  try { return { stamp: true, signature: true, ...JSON.parse(localStorage.getItem(REMEMBER) ?? "{}") }; } catch { return { stamp: true, signature: true }; }
};
const image = (value: unknown) => (typeof value === "string" && value.startsWith("data:image/") ? value : undefined);

/** Two ticks beside a print button, and what they chose. The images come from the stamp and signature settings. */
export function usePrintStamp() {
  const { data: images, isFetched: imagesRead } = trpc.appSettings.get.useQuery({ key: "logo_stamp_settings" });
  const { data: signatures, isFetched: signaturesRead } = trpc.appSettings.get.useQuery({ key: "signature_settings" });
  const [on, setOn] = useState(remembered);
  const stamp = image(images?.officialStamp); const signature = image(signatures?.director?.image);
  const choose = (next: typeof on) => { setOn(next); localStorage.setItem(REMEMBER, JSON.stringify(next)); };
  const tick = (key: "stamp" | "signature", label: string, has: unknown, where: string) => (
    <label className={`flex items-center gap-1 ${has ? "cursor-pointer" : "opacity-60"}`} title={has ? undefined : `ارفع الصورة من الإعدادات، ${where}`}>
      <input type="checkbox" disabled={!has} checked={!!has && on[key]} onChange={e => choose({ ...on, [key]: e.target.checked })} /> {label}
    </label>
  );
  const chosen: PrintStamp = {
    ...(on.stamp && stamp ? { stamp } : {}),
    ...(on.signature && signature ? { signature, name: signatures?.director?.name || undefined, title: signatures?.director?.jobTitle || "المدير" } : {}),
  };
  return { ready: imagesRead && signaturesRead, chosen, choices: <>{tick("stamp", "الختم", stamp, "إعدادات الشعار والختم")}{tick("signature", "توقيع المدير", signature, "إعدادات التوقيع الإلكتروني")}</> };
}
