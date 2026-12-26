# Legal text that is still missing

The four legal pages are built. They show approved text only, and none has been approved, so each page now says that its text is not published yet.
The old pages held working notes ("Production deployments should configure…", "The current MVP requires…"). Those are gone.

To publish a text, put it into `src/legal/legalText.ts` with who approved it, the version, the date it applies from and the company name. English, Hindi and Odia can come one after another; a reader is told when the text is in another language.

This list says what each page has to answer. It is not legal advice and holds no proposed terms. A lawyer has to decide and approve every answer.

## For all pages
- Full legal name, form and registered address of the company behind VoiceUp, with its registration number and GSTIN if it has one.
- Date from which each text applies, and how people are told about changes.
- Which law applies and which courts decide.
- Which language counts when translations differ.
- A verified e-mail address and telephone number. The program takes them from `VITE_VOICEUP_SUPPORT_EMAIL`, `VITE_VOICEUP_SUPPORT_PHONE`, `VITE_VOICEUP_SUPPORT_WHATSAPP` and `VITE_VOICEUP_SUPPORT_HOURS`.

## `/privacy` Privacy policy
- Who decides about the data of people who sign: VoiceUp, the organisation running the campaign, or both, and for what.
- What is stored. The program can store: name, phone, e-mail, address and place, signature time, consent choices, photos of paper sheets, letters, donations noted, sign-in data, and for shops orders, delivery addresses, payments noted and messages.
- Why each kind is stored, and on what legal ground.
- How long each kind is kept, including photos of paper sheets and records of consent.
- Who else receives it: hosting, e-mail, SMS, WhatsApp, maps, payment and AI services, by name and country. At present the program can use Supabase and Vercel; SMS, WhatsApp, payment and AI services are not switched on.
- What authorities receive when a petition is handed over, and whether names are public on the page.
- Rules for children and for people who sign for somebody else.
- How somebody withdraws consent, sees, corrects or deletes data, and within how many days they get an answer.
- Name and contact of the grievance officer.
- What happens and who is told after a data breach.
- What is stored in the browser.

## `/terms` Terms of use
- Who may open an account and run a campaign or a shop, and what must be shown first.
- What is forbidden in campaigns, shops, messages and uploads, and what happens then.
- Who answers for the content of a campaign, for a shop's goods, and for deliveries.
- Responsibilities between VoiceUp, a business that licenses marketplaces, a marketplace owner, sellers and buyers.
- Plans, prices, taxes, trial periods, limits and what happens at a limit.
- Availability and support that is promised, if any.
- Liability, ending an account, and what happens to the data afterwards.
- Who owns uploaded pictures, texts and signatures.

## `/refund` Refunds and cancellation
- How and until when a plan can be cancelled, and from when it no longer counts.
- When money is returned, how much, how, and within how many days.
- What applies to extra credits, yearly plans and trial periods.
- Orders in marketplaces: who refunds, and what VoiceUp does if the seller does not.
- Contributions to a campaign: whether they can be returned and by whom.
- Taxes and invoices for refunds.

## `/data-deletion` Delete my data
- Where a request is sent and what the person has to show.
- Within how many days it is answered and carried out.
- What has to be kept in spite of the request, and why (for example signatures already handed over, invoices, records of consent).
- What happens to a signature in a running campaign.
- The same questions for shop customers and sellers.

## Texts inside the product that also need approval
- Consent sentences on the signing page, on the paper form and for SMS, WhatsApp and e-mail.
- Terms and privacy notice each marketplace owner shows to buyers and sellers (the shop asks for them; the owner writes them).
- Words on certificates and on the letter to an authority.
