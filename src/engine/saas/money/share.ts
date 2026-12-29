/** The same sum the database makes: the percentage of the goods after the discount, without delivery. In the smallest unit. */
export const shareOwed = (goodsMinor: number, discountMinor: number, bps: number) => Math.round((goodsMinor - discountMinor) * bps / 10000);
