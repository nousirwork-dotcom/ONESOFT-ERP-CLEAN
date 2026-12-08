/** Amounts in words, as printed on invoices and vouchers. */

const MASCULINE = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة'];
const FEMININE = ['', 'واحدة', 'اثنتان', 'ثلاث', 'أربع', 'خمس', 'ست', 'سبع', 'ثمان', 'تسع', 'عشر'];
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];
const SCALES = [[], ['ألف', 'ألفان', 'آلاف', 'ألفًا'], ['مليون', 'مليونان', 'ملايين', 'مليونًا'], ['مليار', 'ملياران', 'مليارات', 'مليارًا'], ['تريليون', 'تريليونان', 'تريليونات', 'تريليونًا']];

function below1000(n: number, feminine: boolean): string {
  const rest = n % 100; const ones = feminine ? FEMININE : MASCULINE;
  const small = rest <= 10 ? ones[rest] : rest < 20 ? `${rest === 11 ? (feminine ? 'إحدى' : 'أحد') : rest === 12 ? (feminine ? 'اثنتا' : 'اثنا') : ones[rest - 10]} ${feminine ? 'عشرة' : 'عشر'}`
    : [ones[rest % 10], TENS[Math.floor(rest / 10)]].filter(Boolean).join(' و');
  return [HUNDREDS[Math.floor(n / 100)], small].filter(Boolean).join(' و');
}
export function arabicNumber(n: number, feminine = false): string {
  if (!n) return 'صفر';
  const parts: string[] = [];
  for (let scale = SCALES.length - 1; scale >= 0; scale--) {
    const group = Math.floor(n / 1000 ** scale) % 1000; if (!group) continue;
    const [one, two, few, many] = SCALES[scale]; const last = group % 100;
    parts.push(!scale ? below1000(group, feminine) : group === 1 ? one : group === 2 ? two : `${below1000(group, false)} ${last >= 3 && last <= 10 ? few : last > 10 ? many : one}`);
  }
  return parts.join(' و');
}

const EN = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const EN_TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
export function englishNumber(n: number): string {
  if (!n) return 'Zero';
  const small = (v: number): string => [v >= 100 && `${EN[Math.floor(v / 100)]} Hundred`, v % 100 < 20 ? EN[v % 100] : [EN_TENS[Math.floor((v % 100) / 10)], EN[v % 10]].filter(Boolean).join('-')].filter(Boolean).join(' ');
  return ['Trillion', 'Billion', 'Million', 'Thousand', ''].flatMap((name, i) => { const group = Math.floor(n / 1000 ** (4 - i)) % 1000; return group ? [`${small(group)} ${name}`.trim()] : []; }).join(' ');
}

/** Name, its part, whether the part is feminine; English. */
const CURRENCIES: Record<string, [string, string, boolean, string, string, number?]> = {
  SAR: ['ريال سعودي', 'هللة', true, 'Saudi Riyal', 'Halala'], EGP: ['جنيه مصري', 'قرش', false, 'Egyptian Pound', 'Piastre'], AED: ['درهم إماراتي', 'فلس', false, 'UAE Dirham', 'Fils'], QAR: ['ريال قطري', 'درهم', false, 'Qatari Riyal', 'Dirham'], YER: ['ريال يمني', 'فلس', false, 'Yemeni Rial', 'Fils'],
  USD: ['دولار أمريكي', 'سنت', false, 'US Dollar', 'Cent'], EUR: ['يورو', 'سنت', false, 'Euro', 'Cent'], KWD: ['دينار كويتي', 'فلس', false, 'Kuwaiti Dinar', 'Fils', 3], BHD: ['دينار بحريني', 'فلس', false, 'Bahraini Dinar', 'Fils', 3], JOD: ['دينار أردني', 'فلس', false, 'Jordanian Dinar', 'Fils', 3], OMR: ['ريال عماني', 'بيسة', true, 'Omani Rial', 'Baisa', 3],
};
export function amountInWords(amount: number, currency: string): { ar: string; en: string } {
  const [unit, part, feminine, unitEn, partEn, digits = 2] = CURRENCIES[currency] ?? [currency, 'جزء', false, currency, '']; const scale = 10 ** digits;
  const all = Math.round(Math.abs(amount) * scale); const whole = Math.floor(all / scale); const rest = all % scale;
  return {
    ar: `فقط ${arabicNumber(whole)} ${unit}${rest ? ` و${arabicNumber(rest, feminine)} ${part}` : ''} لا غير`,
    en: `${englishNumber(whole)} ${unitEn}${rest ? ` and ${englishNumber(rest)} ${partEn}` : ''}`,
  };
}
