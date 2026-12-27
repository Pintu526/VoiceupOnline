# Your own marketplace with VoiceUp Engine, from an empty workspace

Everything is done on normal screens at http://localhost:5200. No code, no database access. The names of buttons are as on the screen.
**Goudhan has not been created and nothing is prepared in its name.** You enter it yourself in step 3.

This whole journey was run in a browser on a local copy with the real database functions, starting with an empty Engine. **It has not
yet been run signed in on Development.** Step 1 on Development is therefore the first real proof; say what you see if a step differs.

## 1. VoiceUp opens the Engine to customers (once, as VoiceUp's owner)
1. Sign in at `/login` with the platform owner's account, open `/engine/admin`.
2. **Offer all**: the ready trades (blueprints) can now be chosen by customers.
3. Under the plan: name, price, number of marketplaces, then **Publish plan**.

The page says "Customers cannot start yet" until both are done.

## 2. A workspace (the customer)
1. Sign in and open `/engine/apps/business`. The page lists what is still missing, who does it, and the way there.
2. Without a workspace, **Make a workspace** leads to `/campaignOS/create`. A workspace comes from starting a free campaign.
   This also makes a campaign page, which you can pause afterwards. An account that already administers a workspace skips this.

## 3. The business
1. `/engine/apps/business`: describe it in ordinary words, for example what is sold, by whom, where, your commission and the monthly price.
2. **Fill in the form**. Fixed rules read your text and show what they understood. This is not artificial intelligence. Correct what is wrong.
3. Choose name, colours and logo; the preview follows.
4. **Make it all now**. The business and its first marketplace are made and published.
5. The page shows the address: `http://localhost:5200/engine/{name}`. No domain and no registration is needed.

## 4. Sellers
1. A seller opens the shop, signs in and applies. You approve at `/engine/{name}/admin`.
2. The seller adds goods with pictures. You approve each one (**Approve**).

## 5. Buyers
Search, open an article, ask the seller, put it into the basket, order. The buyer sees the order under the account area.

## 6. Money: practice only
Payments are **simulated** and marked as practice. No real money moves, and no card data is asked for or stored. The connection to a
payment service is prepared, not active. Until then record payments that you received outside.

## 7. After the order
The seller accepts, records the payment, writes the bill, sends. The buyer confirms the arrival, can return goods or ask for a decision;
you decide. Your figures are under **Money**.

## Switched off on purpose (your decision)
Auctions, selling customers' leads, automatic statutory tax.

## Practise without Development
The journeys are in `tests/manual/engine-*-browser.mjs`. They need the separate local test service, not localhost:5200.
