import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { hasContact, readSupportContact, showNumber } from "../src/support/contact.ts";
import { legalOrder, legalSections, legalText } from "../src/legal/legalText.ts";

test("without a contact nothing is shown, and no address or number stands in the program", () => {
  assert.equal(hasContact(readSupportContact({})), false);
  assert.equal(hasContact(readSupportContact({ VITE_VOICEUP_SUPPORT_HOURS: "9 to 6" })), false);
  for (const file of ["src/support/contact.ts", "src/support/SupportContact.tsx", "src/pages/LegalPage.tsx", "src/legal/legalText.ts"]) assert.doesNotMatch(fs.readFileSync(file, "utf8"), /[a-z0-9]@voiceup|\+91\d{10}(?!\d)(?! →)(?!→)(?! →)/i, file);
});
test("a wrong or an example contact is left out instead of being shown", () => {
  const read = (email, phone) => readSupportContact({ VITE_VOICEUP_SUPPORT_EMAIL: email, VITE_VOICEUP_SUPPORT_PHONE: phone });
  for (const email of ["help", "help@example.com", "help@localhost", "a b@mail.in", "<x>@mail.in"]) assert.equal(read(email).email, undefined, email);
  for (const phone of ["9812345678", "+91 abc", "+0123456789", "1800"]) assert.equal(read("", phone).phone, undefined, phone);
  assert.deepEqual(read(" Help@Mail.in ", "+91 98123-45678"), { email: "help@mail.in", phone: "+919812345678" });
  assert.equal(showNumber("+919812345678"), "+91 98123 45678");
});
test("legal pages show approved text only: none is approved yet, and working notes are gone", () => {
  assert.deepEqual(Object.keys(legalText), []);
  const page = fs.readFileSync("src/pages/LegalPage.tsx", "utf8");
  assert.doesNotMatch(page, /Production deployments|MVP|Razorpay|hardening/);
  const good = { approvedBy: "A. Person", version: "1", inForceFrom: "2027-01-01", company: "A company", sections: { en: [{ heading: "One", paragraphs: ["Words"] }] } };
  assert.equal(legalSections({ ...good, approvedBy: " " }, "en"), undefined);
  assert.equal(legalSections({ ...good, inForceFrom: "soon" }, "en"), undefined);
  assert.equal(legalSections(good, "or").language, "en", "another language is offered and said to be another one");
  const needed = fs.readFileSync("docs/LEGAL_CONTENT_NEEDED.md", "utf8");
  for (const key of legalOrder) assert.match(needed, new RegExp(`\`/${key}\``));
});
