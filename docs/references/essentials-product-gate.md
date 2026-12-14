# Essentials product gate (ENT-12285)

`rootLoader` sets `checkoutFormStore.isEssentialsProductInvalid` on `/essentials/*` routes (except
Academic Selection and Billing Details Success). When it is set, `CheckoutStepperContainer` shows
`SelectSubscriptionProduct` instead of the stepper; other steps redirect to Plan Details.

- **Product source:** `product_key` from the URL (must match an SSP product's `lookupKey` or `slug`;
  empty never matches), else `checkoutIntent.sspProduct`, else `AcademySelection.selectedProduct`.
- **Fails open** if the SSP products request fails or returns an empty list.
- **Gotcha:** `GET /api/v1/ssp-products/` only returns active products with an `academy_uuid`, so
  inactive or Teams products show the error page.
