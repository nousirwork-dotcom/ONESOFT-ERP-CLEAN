export type ChannelKey = "telegram" | "whatsapp" | "email";
export const CHANNEL_LABELS: Record<ChannelKey, string> = { telegram: "تليجرام", whatsapp: "واتساب", email: "الإيميل" };
/** What a message's status says, and its colour. */
export const STATUS: Record<string, [label: string, colour: string]> = {
  sent: ["اتبعتت", "text-emerald-700"], failed: ["فشلت", "text-destructive"], queued: ["مستنية", "text-amber-700"], sending: ["بتتبعت", "text-amber-700"],
  opened: ["اتفتحت في واتساب", "text-sky-700"], pending: ["ما اتبعتتش", "text-muted-foreground"],
};
