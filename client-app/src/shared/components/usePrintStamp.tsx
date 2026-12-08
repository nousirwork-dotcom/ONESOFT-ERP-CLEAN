import { useMemo, useState } from "react";
import { isPicture, readSignatures, signaturesFor, SIGNATURES_KEY, type PrintStamp } from "@/shared/lib/signatures";
import { trpc } from "@/shared/lib/trpc";

const REMEMBER = "onesoft_print_stamp";
const remembered = (): { stamp: boolean; signature: boolean } => {
  try { return { stamp: true, signature: true, ...JSON.parse(localStorage.getItem(REMEMBER) ?? "{}") }; } catch { return { stamp: true, signature: true }; }
};

/** The signatures linked to a document, or to a report of the program. */
export function useSignatures(doc: string) {
  const { data, isFetched } = trpc.appSettings.get.useQuery({ key: SIGNATURES_KEY });
  return { ready: isFetched, signs: useMemo(() => signaturesFor(readSignatures(data), doc), [data, doc]) };
}

/** Two ticks beside a print button, and what they chose: the company's stamp, and the signatures linked to this document. */
export function usePrintStamp(doc: string) {
  const { data: images, isFetched } = trpc.appSettings.get.useQuery({ key: "logo_stamp_settings" });
  const { ready, signs } = useSignatures(doc);
  const [on, setOn] = useState(remembered);
  const stamp = isPicture(images?.officialStamp) ? images.officialStamp : undefined;
  const choose = (next: typeof on) => { setOn(next); localStorage.setItem(REMEMBER, JSON.stringify(next)); };
  const tick = (key: "stamp" | "signature", label: string, has: boolean, where: string) => (
    <label className={`flex items-center gap-1 ${has ? "cursor-pointer" : "opacity-60"}`} title={has ? undefined : where}>
      <input type="checkbox" disabled={!has} checked={has && on[key]} onChange={e => choose({ ...on, [key]: e.target.checked })} /> {label}
    </label>
  );
  const chosen: PrintStamp = { ...(on.stamp && stamp ? { stamp } : {}), ...(on.signature && signs.length ? { signs } : {}) };
  return { ready: isFetched && ready, chosen, choices: <>{tick("stamp", "الختم", !!stamp, "ارفع الصورة من الإعدادات، إعدادات الشعار والختم")}{tick("signature", signs.length ? signs.map(one => one.label).join(" و") : "التوقيع", signs.length > 0, "اربط توقيعًا بهذا المستند من الإعدادات ← التوقيعات")}</> };
}
