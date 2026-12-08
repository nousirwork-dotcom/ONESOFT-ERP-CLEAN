import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * A sale the till made while it had no connection, saved now. The goods and
 * the money have changed hands, so what would refuse a new sale (stock, limits
 * on discounts, offers that changed since) lets it through, and it says so on
 * the invoice.
 */
const late = new AsyncLocalStorage<true>();
export const asLateSale = <T>(work: () => Promise<T>): Promise<T> => late.run(true, work);
export const isLateSale = () => late.getStore() === true;
