# Make Goudhan yourself, from an empty workspace

The steps below are the ones that were rehearsed with two other names, "Utkal Loom Test" and "Surabhi Test Market". Goudhan itself has not been made anywhere. You make it in front of the customer.

**Measured with a script that works at a person's pace** (40 words a minute, a look before every click): the marketplace is open after about 1 minute, and a paid and delivered order is there after about 3 and a half minutes. It took 43 clicks, about 340 letters, 5 choices and no reloading. No person has been timed yet, so try it once beforehand. Ten minutes leave room to talk.

## Where you do it

| | On this computer | On the internet, after Antigravity has put the package in place |
| --- | --- | --- |
| Start | Double-click `Start VoiceUp Engine.cmd`, wait for the browser | Open `https://<engine site>/engine` and sign in |
| The people | On the first page choose each one. Each opens in a tab of its own | One browser window for each person: your window, a private window, and the customer's phone |
| Address of the marketplace | `http://127.0.0.1:4350/engine/goudhan`, this computer only | `https://<engine site>/engine/goudhan`, from any device |
| Online payment | Pretend | Pretend, the same |

On the internet the accounts have to exist before you begin: yours (VoiceUp owner, and administrator of an **empty workspace**, so that you can create the business), one for the seller and one for the buyer. New accounts need a confirmation email, and the free plan sends only a few of those an hour.

## The steps

**1. VoiceUp offers its Engine** (person **VoiceUp**; on the internet `/engine/admin`). *Once only. You may do it before the customer arrives.*

1. Press **Offer all**.
2. Plan name `Growth`, price `24999`, marketplaces allowed `25`. Press **Publish plan**.

**2. Goudhan is made** (person **SaaS owner**; on the internet `/engine/apps/saas`)

1. At **Describe your business** write:
   > Goudhan is a marketplace for ghee, panchagavya, pooja goods and compost from gaushalas in Odisha. 5% commission, 999 rupees a month, 14 days free.
2. Press **Fill in the form**. The name, address, categories, commission, price and design appear. Show the customer *What was understood*, and change anything you like.
3. Leave *Make the first marketplace too, and I run it* ticked. Press **Make it all now**.
4. After a few seconds it says **Goudhan is open**, with its address. Press **Run it**.

**3. A gaushala joins** (person **Seller**)

1. Open the marketplace, choose **Seller**. Public name `Shree Gopal Gaushala`. Press **Apply**.
2. In your own tab press **Approve: Shree Gopal Gaushala**. The seller's page opens by itself.

**4. Goods** (Seller, then you)

1. At **Add a listing**: title `Bilona cow ghee`, a description, a category, price `1450`, stock `24`. Choose a picture at **Add pictures** (eight ready ones are in `app\site\engine-samples\goudhan`; better, use a photograph of the real product).
2. Press **Send for approval**. In your tab press **Approve: Bilona cow ghee**.
3. Add a second product the same way if there is time.

**5. Payment for practice** (you): tab **Money**, payment company **Pretend**, **Save**.

**6. The customer buys** (person **Buyer**, or the customer on their own phone)

1. Open the ghee. **Add to basket**, then **Basket**. Name, phone, address. **Place order**.
2. **My account**, **Open: Bilona cow ghee**, **Pay ₹1,450 online**, then **Pay (pretend)**. It says *Nothing left to pay*.
3. If they like, they write to the seller on the product's page under **Write to the seller**.

**7. It is delivered** (Seller, then Buyer): **Accept order**, open it, **Pack a parcel**, **Out for delivery**, **Delivered**. The buyer presses **Confirm received**.

**8. Show that it is real**

- Change the language to Hindi or Odia on the phone.
- Your tab **Figures** shows the sale. **Growth** has points, gifts and referral. **Pages** changes colours, letters and the front page.
- Close everything and open the address again. All of it is still there.
- Make a second business with another name: neither sees anything of the other.

## Say this openly

- **Pretend:** payment. No card is asked for and no money moves.
- **Not connected:** email, SMS and WhatsApp, delivery companies, writing help by a language model. Notices appear inside the marketplace. Filling in the form from your description uses fixed rules, not AI.
- **Not offered:** multi-level commission. It waits for legal advice. Referral in one step works.
- **The wording you type stays as you typed it.** The screens are in three languages; your category names, titles and descriptions are translated by you in the boxes for Hindi and Odia. The ready categories already have all three.
- **Health:** the Engine does not write medicinal claims, certificates or reviews. A seller uploads papers and you check them.
- **Places:** Odisha's districts and blocks can be chosen for areas, taxes and local prices. Other states only as a whole country so far.

## If something is not as described

| | |
| --- | --- |
| "No industry blueprints are on offer yet" | Step 1 was not done |
| "You need to administer a VoiceUp workspace" (internet) | The account you signed in with is not a workspace administrator |
| The address is taken | Change the word after `/engine/` in the form |
| It stops half way | Press **Go on from here**. What is done is not made twice |
| After signing in you land on your account page (internet, without the sign-in patch) | Open the marketplace's address again; you are signed in |

## On this computer: keep, begin again, go back

- Close the black window to stop. Start again and everything is there, in the folder `data`.
- **Begin empty:** stop, rename `data` to `data-old`, start.
- **Go back to the last copy:** stop, open a command window in `app`, run `node server.mjs --data ..\data --put-back latest`. What was there is put aside, not deleted.
