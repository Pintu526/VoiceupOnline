/** English text → its Hindi and Odia, and plainer English where the wording in the code is technical. */
export type Phrases = Readonly<Record<string, readonly [hi: string, or: string, en?: string]>>;
