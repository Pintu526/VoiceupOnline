// The bank statement reader: different banks, dates and money, and nothing guessed that is not there.
import test from "node:test";
import assert from "node:assert/strict";
import { readAmount, readDay, readSheet, statementRows } from "../src/engine/saas/customers/statement.ts";
test("days are read in the ways banks write them", () => {
  for (const [text, day] of [["2026-12-25", "2026-12-25"], ["25/12/2026", "2026-12-25"], ["25-12-26", "2026-12-25"], ["5 Dec 2026", "2026-12-05"], ["05-Dec-2026", "2026-12-05"], ["2026-12-25 14:05", "2026-12-25"]]) assert.equal(readDay(text), day, text);
  assert.equal(readDay("12/25/2026", false), "2026-12-25"); for (const bad of ["31/02/2026", "25/13/2026", "today", "", "12/25/2026"]) assert.equal(readDay(bad), undefined, bad);
});
test("money is read exactly or not at all", () => { for (const [text, minor] of [["1,45,000.50", 14500050], ["₹ 999", 99900], ["250.5", 25050], ["100.00 Cr", 10000]]) assert.equal(readAmount(text), minor, text); for (const bad of ["", "0", "-50", "abc", "1.234", "100 Dr"]) assert.equal(readAmount(bad), undefined, bad); });
test("the table is found below the bank's own lines, and only money received is kept", () => {
  const s = readSheet('Account,1234\nBranch,Khordha\n\nTxn Date,Narration,Withdrawal,Deposit,Balance\n25/12/2026,"UPI/44556677/MEERA, DAS",,1450.00,9000\n25/12/2026,ATM,500.00,,8500\n26/12/2026,NEFT 99,,"2,000",10500\n'); assert.deepEqual([s.day, s.ref, s.amount], [0, 1, 3]);
  assert.deepEqual(statementRows(s, true), [{ day: "2026-12-25", amountMinor: 145000, reference: "UPI/44556677/MEERA, DAS" }, { day: "2026-12-26", amountMinor: 200000, reference: "NEFT 99" }]); assert.equal(readSheet(""), undefined);
});
