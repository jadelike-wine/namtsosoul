# Kailash Origin PayPal Checkout

## Production review

Start on a product page, choose its options and quantity, and add it to your cart.
Open **Checkout** in the cart. The guest checkout shows contact and shipping
fields, available delivery, the USD order total, and the PayPal status.
A destination change updates shipping from the store's current rate schedule.

Production shows review preview while PayPal is disabled in the shop settings or required credentials are absent. The payment section shows a
PayPal wordmark and an explicit availability notice. No PayPal SDK session,
local payment attempt, or PayPal API order is created in this mode.

## Developer Dashboard and Cloudflare setup

1. In the [PayPal Developer Dashboard](https://developer.paypal.com/dashboard/),
   choose Sandbox and create an app tied to a Sandbox business account. Use a
   separate personal Sandbox account as the test buyer.
2. From the business account, record the merchant ID. From the app, record its
   Client ID and Secret. In the same app, add an HTTPS webhook at
   `https://<sandbox-host>/api/paypal/webhook`. Subscribe to
   `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.PENDING`,
   `PAYMENT.CAPTURE.DENIED`, `PAYMENT.CAPTURE.REFUNDED`, and
   `PAYMENT.CAPTURE.REVERSED`. Include `PAYMENT.CAPTURE.DECLINED` if the app's event
   picker offers it. Record the webhook ID from that app.
3. Use a separate Cloudflare Worker, D1 database and R2 buckets for Sandbox.
   Use test catalog and buyer data. Bind `DB`, `BUCKET` and `FILES` to those
   resources in a named Wrangler environment. Give the environment its own
   HTTPS origin and restrict customer-facing routes to testers. PayPal must
   be able to POST to the webhook without Cloudflare Access; the Worker
   verifies the PayPal signature over that route. Avoid connecting live
   email or shipping-label accounts to the test Worker.
4. With the Sandbox Worker selected, save `PAYPAL_CLIENT_SECRET` as a
   Workers Secret. Use the dashboard's **Variables and Secrets** section or
   `npx wrangler secret put PAYPAL_CLIENT_SECRET --env sandbox`. Enter the
   value at the prompt. Set `PAYPAL_SANDBOX_ISOLATED=true` on this isolated
   Worker only.
5. Open the sandbox store's **Settings → Payments → PayPal**. Select Sandbox,
   fill in its Client ID, Merchant ID, and Webhook ID, then enable PayPal and
   save. The settings form verifies the app credentials, callback URL, and
   event subscriptions before saving an enabled configuration.

Apply the migrations to the Sandbox D1 first. For a named Wrangler environment,
apply with `npx wrangler d1 migrations apply DB --remote --env sandbox`. Build
with `CLOUDFLARE_ENV=sandbox npm run build` and deploy the generated config for
that build. For local work use an ignored `.dev.vars` file and disposable D1/R2
state. Keep real credential values out of issue text, Git and screenshots.

Sources: [PayPal Checkout](https://developer.paypal.com/checkout/integrate/),
[JavaScript SDK v6](https://developer.paypal.com/sdk/js/set-up/),
[Orders v2](https://developer.paypal.com/api/orders/v2/),
[Webhooks](https://developer.paypal.com/api/webhooks/overview),
[Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/),
[Wrangler environments](https://developers.cloudflare.com/workers/wrangler/environments/).

## Sandbox acceptance

1. As a signed-out guest, add a physical test product. Check item options,
   quantity, notes, USD subtotal, and shipping with two different destinations.
2. Select the official PayPal button and sign in with the Sandbox personal
   account. Capture a screenshot of the official authorization screen with
   account identifiers obscured before sharing it.
3. Approve payment. Confirm the order reference, PayPal payment confirmation,
   contact and shipping address on the store's result page. The admin payment
   block should show Sandbox, the PayPal Order ID, and the Capture ID. Sandbox
   settlements skip order emails and cannot be fulfilled from the store.
4. Repeat with cancellation, an eligible decline scenario, and a connection
   interruption after approval. Check payment status before starting another
   payment. A confirmed cancellation or denial leaves the cart available.
   Repeated capture requests reuse the same PayPal request ID.
5. Confirm webhook delivery in Developer Dashboard. Resend a genuine signed
   event and check that it does not create an extra order. Refund part, then
   all, of a captured Sandbox payment from the PayPal dashboard and verify
   the cumulative refund in admin. Webhook simulator events do not establish
   that real app signatures or the end-to-end payment flow work.

## Live activation

1. After merchant approval and release authorization, create or select the Live
   REST app. Register `https://kailashorigin.com/api/paypal/webhook` in that
   app using the capture events above.
2. In Cloudflare **Workers & Pages → kailashorigin → Settings → Variables and
   Secrets**, add the Live app's client secret as `PAYPAL_CLIENT_SECRET`.
3. In the store's **Settings → Payments → PayPal**, select Live and fill in
   the Client ID, Merchant ID, and Webhook ID for that application. Turn on
   **Enable PayPal** and save. The store reads these settings from D1 without
   a code deployment. A Worker without all required settings stays in review
   preview.
4. Verify merchant identity, USD currency, webhook delivery and reconciliation
   before announcing availability. PayPal decides guest card eligibility.
   Refund PayPal payments in the PayPal dashboard, where the signed webhook
   syncs the total back to the store.

Disabling PayPal blocks new checkouts and new capture requests. With the
credentials retained, existing captures can still be reconciled and verified
webhook deliveries are processed. Keep the same merchant account when
updating an app or rotating credentials for unsettled orders.

The PayPal flow uses the current D1 catalog and shipping rates. Stripe promo
codes stay with Stripe. If Stripe automatic tax is enabled in settings, PayPal
checkout fails closed pending a tax integration for this rail. The published
standard-shipping estimate is 2–5 business days for processing and 10–20
business days in transit, with longer estimates for South America and Russia.

## Database and recovery

Migration `0012_paypal_checkout.sql` adds PayPal checkout and processed event
tables. The checkout row records the environment, expected merchant, expected
amount, provider IDs, and payment timestamps. Pending payments live outside
`orders`. A verified capture consumes the existing inventory reservation and
inserts the paid order using the existing settlement batch. Sandbox and Live
have separate payment identities and should run against separate resources.

The scheduled sweep releases expired, uncaptured holds and checks unresolved
captures. An uncertain capture stays in processing until the provider result
can be verified. Check the PayPal dashboard and correlate its Order ID before
handling a persistent processing state or reversing a charge. Do not recreate
the transaction while its outcome is unknown.
