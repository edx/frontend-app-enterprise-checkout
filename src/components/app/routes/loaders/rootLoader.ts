import {
  fetchAuthenticatedUser,
  getAuthenticatedUser,
  hydrateAuthenticatedUser,
} from '@edx/frontend-platform/auth';
import { getConfig } from '@edx/frontend-platform/config';
import { logError, logInfo } from '@edx/frontend-platform/logging';
import { QueryClient } from '@tanstack/react-query';
import { LoaderFunction, redirect } from 'react-router-dom';

import { queryBffContext, querySspProducts } from '@/components/app/data/queries/queries';
import { determineExistingCheckoutIntentState,
  hydrateEssentialsProduct,
  populateInitialApplicationState } from '@/components/app/routes/loaders/utils';
import { CheckoutPageRoute, DataStoreKey, EssentialsPageRoute } from '@/constants/checkout';
import { checkoutFormStore } from '@/hooks/useCheckoutFormStore';
import { extractPriceId, extractPriceObject, validateProductKey } from '@/utils/checkout';
import { captureCheckoutAttribution } from '@/utils/checkoutEvents';

import type { SspProduct } from '@/components/app/data/services/ssp-products';

/**
 * Factory that creates the root route loader for the Enterprise Checkout MFE.
 *
 * Behavior overview:
 * - Hydrates the authenticated user (JWT + LMS profile) to get user details.
 * - Fetches the BFF checkout context and inspects checkoutIntent.
 * - Updates local form store with values inferred from the authenticated user and checkout intent.
 * - Redirects based on user/auth state and checkout intent:
 *   - Unauthenticated:
 *     - If on a protected path (Account Details, Billing Details, Billing Details Success) → redirect to Plan Details
 *     - Otherwise (e.g., already on Plan Details or its subroutes) → no redirect (stay on current route)
 *   - Successful intent (paid/fulfilled) → Billing Details Success
 *   - Expired intent → Plan Details
 *   - Otherwise (active/in-progress) → No redirect (stay on current route)
 * - Essentials routes without a valid SSP product → "Select a Subscription Product" page on Plan Details
 *
 * @param {QueryClient} queryClient - TanStack Query client used to prefetch/ensure the BFF context.
 * @returns {LoaderFunction} A React Router loader that performs the redirect logic described above.
 */

type FeatureRoute = {
  routes: readonly string[];
  enabled: boolean;
  featureKey: string | null;
};

const isPathMatch = (pathname: string, route: string) => pathname === route || pathname.startsWith(`${route}/`);

export function getFeatureForPath(pathname: string) {
  const {
    FEATURE_SELF_SERVICE_PURCHASING,
    FEATURE_SELF_SERVICE_PURCHASING_KEY,
    FEATURE_SELF_SERVICE_ESSENTIALS,
    FEATURE_SELF_SERVICE_ESSENTIALS_KEY,
  } = getConfig();

  const featureRoutes: FeatureRoute[] = [
    {
      routes: Object.values(CheckoutPageRoute),
      enabled: FEATURE_SELF_SERVICE_PURCHASING,
      featureKey: FEATURE_SELF_SERVICE_PURCHASING_KEY,
    },
    {
      routes: Object.values(EssentialsPageRoute),
      enabled: FEATURE_SELF_SERVICE_ESSENTIALS,
      featureKey: FEATURE_SELF_SERVICE_ESSENTIALS_KEY,
    },
  ];

  const match = featureRoutes.find(
    ({ routes, enabled }) => !enabled && routes.some(route => isPathMatch(pathname, route)),
  );

  return match?.featureKey ?? null;
}

const makeRootLoader = (
  queryClient: QueryClient,
): LoaderFunction => async function rootLoader({ request }) {
  const SSP_SESSION_KEY = 'edx.checkout.self-service-purchasing';

  const {
    FEATURE_SELF_SERVICE_SITE_KEY,
  } = getConfig();

  const currentPath = new URL(request.url).pathname;

  // Persist UTM parameters and referrer from the landing that begins checkout for Segment attribution.
  captureCheckoutAttribution(request.url);

  // Route-aware feature key
  const routeFeatureKey = getFeatureForPath(currentPath);

  // Feature flag check
  if (routeFeatureKey) {
    const sessionKey = sessionStorage.getItem(SSP_SESSION_KEY);

    const isUnlockedBySiteKey = !!FEATURE_SELF_SERVICE_SITE_KEY
        && sessionKey === FEATURE_SELF_SERVICE_SITE_KEY;

    const isUnlockedByRouteKey = sessionKey === routeFeatureKey;

    if (!isUnlockedBySiteKey && !isUnlockedByRouteKey) {
      const featureParam = new URL(request.url).searchParams.get('feature');

      const paramIsSiteKey = !!FEATURE_SELF_SERVICE_SITE_KEY
          && featureParam === FEATURE_SELF_SERVICE_SITE_KEY;

      const paramIsRouteKey = featureParam === routeFeatureKey;

      if (!paramIsSiteKey && !paramIsRouteKey) {
        logError('Self-service purchasing is not enabled');
        throw new Error('Self-service purchasing is not enabled');
      }
      const keyToStore = paramIsRouteKey
        ? routeFeatureKey
        : FEATURE_SELF_SERVICE_SITE_KEY;

      logInfo(`Self-service purchasing is enabled. Setting feature flag in session storage. Key: ${keyToStore}`);

      sessionStorage.setItem(SSP_SESSION_KEY, keyToStore);
    }
  }

  /**
   * IMPORTANT:
   * Essentials routes do not participate in checkout intent logic.
   * This check happens AFTER feature flag validation.
   */
  const isCheckoutRoute = !Object.values(EssentialsPageRoute).some(route => isPathMatch(currentPath, route));
  if (!isCheckoutRoute) {
    // return null; Allowing essential routes to participate checkout intent logic
  }

  // Fetch basic info about authenticated user from JWT token, and also hydrate it with additional
  // information from the `<LMS>/api/user/v1/accounts/<username>` endpoint. We need access to the
  // logged-in user's country if they are pre-registered.
  await fetchAuthenticatedUser();
  await hydrateAuthenticatedUser();
  const authenticatedUser: AuthenticatedUser = getAuthenticatedUser();

  const contextMetadata: CheckoutContextResponse = await queryClient.ensureQueryData(
    queryBffContext(authenticatedUser?.userId || null),
  );

  // Helper to avoid self-redirect loops
  /**
     * Return a redirect Response to `to` unless it matches currentPath, in which case return null.
     *
     * @param {string} to - Target path to potentially redirect to.
     * @param {string} search - Optional query string (e.g. `?product_key=...`) to keep on the redirect.
     * @returns {Response | null} A redirect response if different from current path; otherwise null.
     */
  const redirectOrNull = (to: string, search = '') => (to !== currentPath ? redirect(`${to}${search}`) : null);

  const protectedPaths = new Set<string>([
    CheckoutPageRoute.BillingDetails,
    CheckoutPageRoute.AccountDetails,
    CheckoutPageRoute.BillingDetailsSuccess,
    EssentialsPageRoute.BillingDetails,
    EssentialsPageRoute.AccountDetails,
    EssentialsPageRoute.BillingDetailsSuccess,
  ]);

  // Parse query params & check essentials keys
  const url = new URL(request.url);
  const { searchParams } = url;
  const isEssentialsRoute = isPathMatch(currentPath, EssentialsPageRoute.Base);

  // list of accepted essentials product_keys
  const essentialsLookupKeys = new Set<string>([
    'essentials_artificial_intelligence_subscription_license_yearly',
    'essentials_sustainability_subscription_license_yearly',
    'essentials',
    'essentials_tech_and_digital_transformation',
    'essentials_data_subscription_license_yearly',
    'essentials_management_subscription_license_yearly',
    'essentials_leadership_subscription_license_yearly',
    'essentials_supply_chain_subscription_license_yearly',
    'essentials_communication_subscription_license_yearly',
  ]);

  // Read product_key from query params only; do not persist to sessionStorage.
  const queryProductKey = searchParams.get('product_key');
  const productKey = queryProductKey;

  // Keep essentials flow true across all /essentials/* steps, even when product_key is not present.
  const isEssentialsProduct = !!productKey && essentialsLookupKeys.has(productKey);
  const isEssentialsPath = isEssentialsRoute || isEssentialsProduct;

  // TODO: Remove this sessionStorage-based `isEssentials` flow tracking once the
  // SubscriptionProduct model is available and serialized into CheckoutIntent.
  // At that point, the selected plan type (Essentials vs Teams) should be derived
  // directly from CheckoutIntent instead of inferring it from the route/product_key
  // and managing it via sessionStorage.

  if (isEssentialsPath) {
    sessionStorage.setItem('isEssentials', 'true');
  } else {
    sessionStorage.removeItem('isEssentials');
  }
  // Unauthenticated user on protected paths → redirect to Plan Details
  if (!authenticatedUser && protectedPaths.has(currentPath)) {
    // If essentials, send to Essentials plan details (keeping product_key); else default to Teams plan details
    if (isEssentialsPath) {
      return redirectOrNull(EssentialsPageRoute.PlanDetails, url.search);
    }
    return redirectOrNull(CheckoutPageRoute.PlanDetails);
  }

  const { checkoutIntent, pricing } = contextMetadata;
  // Only fetch SSP products and hydrate for academy data.
  const selectedProduct = productKey ?? checkoutIntent?.sspProduct ?? null;
  let resolvedSspProduct: SspProduct | undefined;
  let sspProductsUnavailable = false;
  if (selectedProduct) {
    try {
      const response = await queryClient.ensureQueryData(
        querySspProducts(),
      );
      const allSspProducts = response?.data || [];
      resolvedSspProduct = hydrateEssentialsProduct(allSspProducts, selectedProduct);
      // Treat an empty catalog like a failed fetch, so a misconfigured environment doesn't block every checkout.
      if (!allSspProducts.length) {
        sspProductsUnavailable = true;
        if (isEssentialsRoute) {
          logError('SSP products response was empty in root loader');
        }
      }
    } catch (err) {
      sspProductsUnavailable = true;
      logError('Failed to fetch SSP products in root loader', err);
    }
  }

  // Essentials needs a valid SSP product: a URL product_key (even empty) must resolve; without one, use the
  // intent's or previously selected product. Fails open if SSP products can't be fetched or the list is empty.
  const isEssentialsProductGated = isEssentialsRoute
    && !isPathMatch(currentPath, EssentialsPageRoute.AcademicSelection)
    && currentPath !== EssentialsPageRoute.BillingDetailsSuccess;
  const hasPreviouslySelectedProduct = productKey === null
    && !!checkoutFormStore.getState().formData[DataStoreKey.AcademySelection]?.selectedProduct;
  const isEssentialsProductInvalid = isEssentialsProductGated
    && !sspProductsUnavailable
    && !resolvedSspProduct
    && !hasPreviouslySelectedProduct;
  checkoutFormStore.getState().setIsEssentialsProductInvalid(isEssentialsProductInvalid);
  // Send other Essentials steps to Plan Details, which shows the error page.
  const essentialsProductRedirect = isEssentialsProductInvalid && currentPath !== EssentialsPageRoute.PlanDetails
    ? redirect(`${EssentialsPageRoute.PlanDetails}${url.search}`)
    : null;

  const {
    existingSuccessfulCheckoutIntent,
    expiredCheckoutIntent,
  } = determineExistingCheckoutIntentState(checkoutIntent);
  const { productLookupKey: storedLookupKey } = checkoutFormStore.getState();

  // Validate whether the provided productKey corresponds to a pricing.lookupKey.

  const validatedLookupKey = validateProductKey(pricing, productKey);
  const lookupKey = storedLookupKey || validatedLookupKey || pricing?.defaultByLookupKey;

  if (lookupKey) {
    checkoutFormStore.getState().setProductLookupKey(lookupKey);
  }
  const priceObject = extractPriceObject(pricing, lookupKey);
  const stripePriceId = extractPriceId(pricing, lookupKey);
  const sspProductSlug = priceObject?.sspProductSlug ?? '';

  populateInitialApplicationState({
    checkoutIntent,
    stripePriceId,
    sspProductSlug,
    authenticatedUser,
  });

  if (!authenticatedUser) {
    return essentialsProductRedirect;
  }

  // Successful intent → Success page
  if (existingSuccessfulCheckoutIntent) {
    if (isEssentialsPath) {
      return redirectOrNull(EssentialsPageRoute.BillingDetailsSuccess);
    }
    return redirectOrNull(CheckoutPageRoute.BillingDetailsSuccess);
  }

  // Expired intent → Plan Details
  if (expiredCheckoutIntent) {
    if (isEssentialsPath) {
      return redirectOrNull(EssentialsPageRoute.PlanDetails, url.search);
    }
    return redirectOrNull(CheckoutPageRoute.PlanDetails);
  }
  return essentialsProductRedirect;
};

export default makeRootLoader;
