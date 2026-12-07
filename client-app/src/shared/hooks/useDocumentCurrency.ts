import { useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/shared/lib/trpc";

type Options = {
  currency: string;
  exchangeRate: string;
  setCurrency: (code: string) => void;
  setExchangeRate: (rate: string) => void;
  /** Reprices the lines when the document moves to another currency. */
  onReprice: (convert: (price: string) => string) => void;
  /** Sales: the branch's own price for a product, and the currency it is in. */
  branchPrice?: (productId: number) => { price: string; currency: string } | null;
};

/**
 * A document's currency, from the currencies screen. Item prices are in the base
 * currency; the rate says how much of it one unit of the document's currency is.
 */
export function useDocumentCurrency(options: Options) {
  const { data: currencies } = trpc.currencies.list.useQuery(undefined, { staleTime: 30_000 });
  const utils = trpc.useUtils();
  const seed = trpc.currencies.seedDefaults.useMutation({ onSettled: () => { void utils.currencies.list.invalidate(); } });
  const needsSeed = currencies?.length === 0 && seed.isIdle;
  useEffect(() => { if (needsSeed) seed.mutate(); }, [needsSeed]); // eslint-disable-line react-hooks/exhaustive-deps
  const base = currencies?.find(c => c.isBase)?.code ?? "SAR";
  const { currency, exchangeRate } = options;
  const isForeign = currency !== base;
  const rate = isForeign ? Number(exchangeRate) || 0 : 1;

  const choices = useMemo(() => (currencies ?? [])
    .filter(c => c.isActive || c.code === currency)
    .map(c => ({ value: c.code, label: c.nameAr, sublabel: c.code })), [currencies, currency]);

  const latest = useRef({ ...options, currencies, base, rate });
  latest.current = { ...options, currencies, base, rate };

  const [api] = useState(() => {
    const format = (price: number, code: string) =>
      String(Number(price.toFixed(code === latest.current.base ? 3 : 4)));
    return {
      /** Moves the document to a currency at its listed rate. */
      choose: (code: string, keepPrices = false) => {
        const now = latest.current;
        const next = code || now.base;
        const listed = now.currencies?.find(c => c.code === next);
        const nextRate = next === now.base ? 1 : Number(listed?.exchangeRate) || 0;
        if (next !== now.currency && !keepPrices && now.rate > 0 && nextRate > 0) {
          const factor = now.rate / nextRate;
          now.onReprice(price => (price.trim() ? format(Number(price) * factor, next) : price));
        }
        now.setCurrency(next);
        now.setExchangeRate(next === now.base ? "1" : String(nextRate || ""));
      },
      /** A product's price in the document's currency: the branch's own price, else the main one. */
      price: (basePrice: string | number | null | undefined, productId?: number) => {
        const now = latest.current;
        const own = productId ? now.branchPrice?.(productId) : null;
        if (own && own.currency === now.currency) return own.price;
        const value = Number(basePrice);
        if (!value) return "";
        return now.currency === now.base || !now.rate ? String(basePrice) : format(value / now.rate, now.currency);
      },
    };
  });

  // A new document starts as SAR; follow the base currency once it is known.
  useEffect(() => {
    if (currencies?.length && !currencies.some(c => c.code === currency)) api.choose(base, true);
  }, [currencies, currency, base, api]);

  return {
    ...api, base, isForeign, choices, rate,
    name: currencies?.find(c => c.code === currency)?.nameAr ?? currency,
    /** ZATCA's QR states the amounts in riyals. */
    qrRate: isForeign && base === "SAR" && rate > 0 ? rate : 1,
  };
}
