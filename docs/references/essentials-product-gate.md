# Essentials product gate

Essentials checkout needs a valid SSP (subscription) product. When there isn't one, the stepper is
replaced by the "Select a Subscription Product" page (`src/components/essentials-page/SelectSubscriptionProduct.tsx`),
which links to the plans page. Added for ENT-12285.

## Where it lives

- `rootLoader` (`src/components/app/routes/loaders/rootLoader.ts`) decides and stores the result in
  `checkoutFormStore.isEssentialsProductInvalid`. It runs on every route, so the flag is reset to
  `false` on non-Essentials routes.
- `CheckoutStepperContainer` renders `SelectSubscriptionProduct` instead of the `<Stepper>` when the
  flag is set, and skips the "leave this page?" `beforeunload` prompt so the CTA can navigate.

## Rules

On any `/essentials/*` route except Academic Selection and Billing Details Success:

1. **`product_key` in the URL (even empty):** it must exactly equal an SSP product's `lookupKey` or
   `slug` (`resolveEssentialsProduct`). An empty `product_key=` never matches.
2. **No `product_key`:** the product is taken from the checkout intent's `sspProduct` (a slug), or
   from a product already put in the store earlier in the same page session
   (`formData.AcademySelection.selectedProduct`).
3. **Fail open:** if the SSP products request fails, or returns an empty list, the check is skipped
   and checkout continues. This keeps a misconfigured environment from blocking every purchase.

If the product is invalid, Plan Details shows the error page in place, and every other Essentials step
redirects to Plan Details, keeping the query string.

## Gotchas

- **SSP products API filter.** `GET {ENTERPRISE_ACCESS_BASE_URL}/api/v1/ssp-products/` only returns
  products that are active **and** have an `academy_uuid`. A key that isn't in that list (an
  inactive product, a Teams product, a typo) shows the error page. Check this response first when a
  "valid" key shows the error page.
- **In-app navigation drops `product_key`.** `buildCheckoutPath` and the step loaders navigate
  without the query string, so later steps rely on rule 2. The store is not persisted, so a
  signed-out user who refreshes on a Plan Details subroute (register, login) sees the error page.
  Signed-in users fall back to the checkout intent.
- **Redirects keep the query string.** The signed-out redirect from a protected Essentials step and
  the expired-intent redirect pass `url.search` through `redirectOrNull`, so the key the user sent is
  the one that gets checked.
- **The error page has no route of its own.** The URL stays at `/essentials/plan-details?...`.
- **CTA URL** comes from the `COMPARE_ENTERPRISE_PLANS_URL` config, falling back to
  `DEFAULT_COMPARE_ENTERPRISE_PLANS_URL` in `src/constants/checkout.ts`. The sidebar's "Compare plans"
  link (`ComparePlansBox`) resolves it the same way.
