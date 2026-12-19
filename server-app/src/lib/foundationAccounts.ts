/**
 * The columns of the Foundation tables that hold an account. An account id belongs to the database it was
 * exported from, so the export writes each beside its system key (`_<field>_fk`) and the apply turns that key
 * into this database's id. One list for both, so a new account column cannot be carried as a foreign id:
 * the customers books' parent account once was, and every new database refused them.
 */
export const FOUNDATION_ACCOUNT_FIELDS: Record<string, string> = {
  salesAccountId: 'حساب المبيعات',
  cashAccountId: 'حساب النقد',
  creditAccountId: 'حساب الدائن',
  taxAccountId: 'حساب الضريبة',
  discountAccountId: 'حساب الخصم',
  purchaseAccountId: 'حساب المشتريات',
  supplierAccountId: 'حساب المورد',
  inventoryAccountId: 'حساب المخزون',
  cogsAccountId: 'حساب تكلفة المبيعات',
  settlementAccountId: 'حساب التسوية',
  partyParentAccountId: 'الحساب الرئيسي لعملاء أو موردي الدفتر',
  invAccountId: 'حساب مخزون الفرع',
  cogsAccount1Id: 'حساب تكلفة المبيعات 1',
  cogsAccount2Id: 'حساب تكلفة المبيعات 2',
  bankAccountId: 'حساب البنك',
  salesAccount1Id: 'حساب مبيعات الفرع',
  accountId: 'الحساب',
};

export const FOUNDATION_ACCOUNT_FIELD_NAMES = Object.keys(FOUNDATION_ACCOUNT_FIELDS);

/** As the database names them (sales_account_id, cogs_account1_id ...). */
export const FOUNDATION_ACCOUNT_COLUMNS = FOUNDATION_ACCOUNT_FIELD_NAMES.map((field) => field.replace(/([A-Z])/g, '_$1').toLowerCase());

/** The Foundation tables that have any of them. */
export const FOUNDATION_TABLES_WITH_ACCOUNTS = new Set(['document_journals', 'posting_definitions', 'document_types', 'warehouses', 'payment_methods']);
