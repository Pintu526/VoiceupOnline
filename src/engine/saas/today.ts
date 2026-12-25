/** The day it is in India, as the marketplaces count it. The day in UTC is still yesterday until 5:30 in the morning. */
export const today = (now = Date.now()) => new Date(now + 5.5 * 3600e3).toISOString().slice(0, 10);
