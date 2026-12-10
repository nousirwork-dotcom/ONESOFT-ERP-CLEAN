import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, ImagePlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { trpc } from "@/shared/lib/trpc";

/** The longest side a photo is kept at: enough to read a plate or a serial number, small enough to store. */
const SIDE = 1600;

/** A photo as the server takes it: made smaller when it is large, as a JPEG unless it is small already. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= 1_500_000 && /^image\/(png|jpeg|webp)$/.test(file.type)) {
    bitmap.close();
    return await new Promise<string>((done, fail) => { const reader = new FileReader(); reader.onload = () => done(String(reader.result)); reader.onerror = () => fail(reader.error); reader.readAsDataURL(file); });
  }
  const canvas = document.createElement("canvas"); canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** An asset's photos, one at a time: attach, delete, step through, open full size. */
export function AssetPhotos({ assetId, disabled }: { assetId: number; disabled?: boolean }) {
  const utils = trpc.useUtils(); const { data: photos = [], isLoading } = trpc.fixedAssets.photos.useQuery({ assetId });
  const [at, setAt] = useState(0); const file = useRef<HTMLInputElement>(null);
  const shown = photos[Math.min(at, photos.length - 1)]; const place = photos.length ? Math.min(at, photos.length - 1) : 0;
  const add = trpc.fixedAssets.addPhoto.useMutation({ onSuccess: async () => { await utils.fixedAssets.photos.invalidate({ assetId }); setAt(photos.length); toast.success("تم إرفاق الصورة"); }, onError: e => toast.error(e.message) });
  const remove = trpc.fixedAssets.removePhoto.useMutation({ onSuccess: async () => { await utils.fixedAssets.photos.invalidate({ assetId }); setAt(i => Math.max(0, i - 1)); toast.success("تم حذف الصورة"); }, onError: e => toast.error(e.message) });
  const busy = add.isPending || remove.isPending;
  const attach = async (chosen: File | undefined) => {
    if (!chosen) return;
    if (!chosen.type.startsWith("image/")) return void toast.error("اختر ملف صورة");
    try { add.mutate({ assetId, image: await shrink(chosen) }); } catch { toast.error("تعذرت قراءة الصورة"); }
  };
  return (
    <div className="col-span-2 space-y-2">
      <div className="flex h-64 items-center justify-center overflow-hidden rounded-lg border bg-muted/30">
        {isLoading ? <span className="text-sm text-muted-foreground">جاري التحميل...</span>
          : shown ? <img src={shown.url} alt={`صورة الأصل ${place + 1} من ${photos.length}`} className="h-full w-full object-contain" />
          : <span className="text-sm text-muted-foreground">لا توجد صور مرفقة</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={e => { void attach(e.target.files?.[0]); e.target.value = ""; }} />
        <Button type="button" size="sm" variant="outline" disabled={disabled || busy} onClick={() => file.current?.click()}><ImagePlus className="h-4 w-4" />إرفاق</Button>
        <Button type="button" size="sm" variant="outline" disabled={disabled || busy || !shown} onClick={() => { if (shown && window.confirm("حذف هذه الصورة؟")) remove.mutate({ id: shown.id }); }}><Trash2 className="h-4 w-4" />حذف</Button>
        <Button type="button" size="sm" variant="outline" aria-label="الصورة السابقة" disabled={place <= 0} onClick={() => setAt(place - 1)}><ChevronRight className="h-4 w-4" />سابق</Button>
        <Button type="button" size="sm" variant="outline" aria-label="الصورة التالية" disabled={place >= photos.length - 1} onClick={() => setAt(place + 1)}>تالي<ChevronLeft className="h-4 w-4" /></Button>
        <Button type="button" size="sm" variant="outline" disabled={!shown} onClick={() => shown && window.open(shown.url, "_blank", "noopener")}><ExternalLink className="h-4 w-4" />فتح</Button>
        {photos.length > 0 && <span className="ms-auto text-xs text-muted-foreground" aria-live="polite">{place + 1} من {photos.length}</span>}
      </div>
    </div>
  );
}
