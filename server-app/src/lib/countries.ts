/**
 * Choosing the organization's country sets its base currency. `rate` is in
 * riyals; a pegged currency's rate is exact, the others are a starting point.
 */
export const COUNTRIES = [
  { code: 'SA', nameAr: 'المملكة العربية السعودية', rate: 1, pegged: true, currency: { code: 'SAR', nameAr: 'ريال سعودي', nameEn: 'Saudi Riyal', symbol: 'ر.س', decimalPlaces: 2, mainUnitAr: 'ريال', subUnitAr: 'هللة', mainUnitEn: 'Riyal', subUnitEn: 'Halala' } },
  { code: 'AE', nameAr: 'الإمارات العربية المتحدة', rate: 1.021103, pegged: true, currency: { code: 'AED', nameAr: 'درهم إماراتي', nameEn: 'UAE Dirham', symbol: 'د.إ', decimalPlaces: 2, mainUnitAr: 'درهم', subUnitAr: 'فلس', mainUnitEn: 'Dirham', subUnitEn: 'Fils' } },
  { code: 'KW', nameAr: 'الكويت', rate: 12.2, pegged: false, currency: { code: 'KWD', nameAr: 'دينار كويتي', nameEn: 'Kuwaiti Dinar', symbol: 'د.ك', decimalPlaces: 3, mainUnitAr: 'دينار', subUnitAr: 'فلس', mainUnitEn: 'Dinar', subUnitEn: 'Fils' } },
  { code: 'BH', nameAr: 'البحرين', rate: 9.973404, pegged: true, currency: { code: 'BHD', nameAr: 'دينار بحريني', nameEn: 'Bahraini Dinar', symbol: 'د.ب', decimalPlaces: 3, mainUnitAr: 'دينار', subUnitAr: 'فلس', mainUnitEn: 'Dinar', subUnitEn: 'Fils' } },
  { code: 'QA', nameAr: 'قطر', rate: 1.03022, pegged: true, currency: { code: 'QAR', nameAr: 'ريال قطري', nameEn: 'Qatari Riyal', symbol: 'ر.ق', decimalPlaces: 2, mainUnitAr: 'ريال', subUnitAr: 'درهم', mainUnitEn: 'Riyal', subUnitEn: 'Dirham' } },
  { code: 'OM', nameAr: 'سلطنة عُمان', rate: 9.753, pegged: true, currency: { code: 'OMR', nameAr: 'ريال عُماني', nameEn: 'Omani Rial', symbol: 'ر.ع', decimalPlaces: 3, mainUnitAr: 'ريال', subUnitAr: 'بيسة', mainUnitEn: 'Rial', subUnitEn: 'Baisa' } },
  { code: 'JO', nameAr: 'الأردن', rate: 5.289139, pegged: true, currency: { code: 'JOD', nameAr: 'دينار أردني', nameEn: 'Jordanian Dinar', symbol: 'د.أ', decimalPlaces: 3, mainUnitAr: 'دينار', subUnitAr: 'فلس', mainUnitEn: 'Dinar', subUnitEn: 'Fils' } },
  { code: 'EG', nameAr: 'مصر', rate: 0.08, pegged: false, currency: { code: 'EGP', nameAr: 'جنيه مصري', nameEn: 'Egyptian Pound', symbol: 'ج.م', decimalPlaces: 2, mainUnitAr: 'جنيه', subUnitAr: 'قرش', mainUnitEn: 'Pound', subUnitEn: 'Piastre' } },
] as const;

export const findCountry = (value: string) =>
  COUNTRIES.find((country) => country.nameAr === value.trim() || country.code === value.trim().toUpperCase());
