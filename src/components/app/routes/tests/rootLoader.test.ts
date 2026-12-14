import * as authMod from '@edx/frontend-platform/auth';
import { getConfig } from '@edx/frontend-platform/config';
import { logError, logInfo } from '@edx/frontend-platform/logging';
import { QueryClient } from '@tanstack/react-query';

import { makeRootLoader } from '@/components/app/routes/loaders';
import * as utilsMod from '@/components/app/routes/loaders/utils';
import { hydrateEssentialsProduct } from '@/components/app/routes/loaders/utils';
import { CheckoutPageRoute, EssentialsPageRoute } from '@/constants/checkout';
import { checkoutFormStore } from '@/hooks/useCheckoutFormStore';
import { extractPriceId } from '@/utils/checkout';
import { getCheckoutAttribution } from '@/utils/checkoutEvents';

import { getRoutes } from '../../../../routes';
import { getFeatureForPath } from '../loaders/rootLoader';

jest.mock('@/components/app/data/queries/queries', () => ({
  querySspProducts: jest.fn(() => ({
    queryKey: ['ssp-products'],
    queryFn: jest.fn(),
  })),
  queryBffContext: jest.fn((userId: string | null) => ({
    queryKey: ['bff-context', userId],
    queryFn: jest.fn(),
  })),
}));

// Mock redirect to avoid depending on global Response being present in Jest env
jest.mock('react-router-dom', () => ({
  redirect: (to: string) => ({
    status: 302,
    headers: { get: (name: string) => (name === 'Location' ? to : null) },
  }),
}));

// Mock logging to avoid relying on frontend-platform logging initialization
jest.mock('@edx/frontend-platform/logging', () => ({
  logError: jest.fn(),
  logInfo: jest.fn(),
}));

// Mock config to enable the self-service purchasing feature during tests
jest.mock('@edx/frontend-platform/config', () => ({
  getConfig: jest.fn(() => ({
    FEATURE_SELF_SERVICE_PURCHASING: true,
    FEATURE_SELF_SERVICE_PURCHASING_KEY: 'test-key',
  })),
}));

jest.mock('@edx/frontend-platform/auth', () => ({
  fetchAuthenticatedUser: jest.fn().mockResolvedValue(undefined),
  hydrateAuthenticatedUser: jest.fn().mockResolvedValue(undefined),
  getAuthenticatedUser: jest.fn(),
}));

// Mock the checkout form store used by the loader to persist lookup keys
const mockSetIsEssentialsProductInvalid = jest.fn();
jest.mock('@/hooks/useCheckoutFormStore', () => {
  const mockedCheckoutFormStore = {
    getState: jest.fn(() => ({
      productLookupKey: null,
      formData: {},
      setProductLookupKey: jest.fn(),
      setIsEssentialsProductInvalid: mockSetIsEssentialsProductInvalid,
    })),
    setState: jest.fn(),
    setProductLookupKey: jest.fn(),
    setFormData: jest.fn(),
  };

  const useCheckoutFormStore = jest.fn((selector: any) => {
    const state = { productLookupKey: null, formData: {} };
    return typeof selector === 'function' ? selector(state) : state;
  });

  return {
    checkoutFormStore: mockedCheckoutFormStore,
    useCheckoutFormStore,
  };
});

jest.mock('@/components/app/routes/loaders/utils', () => ({
  determineExistingCheckoutIntentState: jest.fn(),
  populateInitialApplicationState: jest.fn(),
  hydrateEssentialsProduct: jest.fn(),
}));

jest.mock('@/utils/checkout', () => ({
  extractPriceId: jest.fn().mockReturnValue(null),
  extractPriceObject: jest.fn().mockReturnValue({
    id: 'price_test_123',
    lookupKey: 'teams_yearly',
    sspProductSlug: 'teams_yearly',
  }),
  validateProductKey: jest.fn((pricing: any, key: string | null) => {
    if (!key || !pricing?.prices?.length) { return null; }
    return pricing.prices.some((p: any) => p.lookupKey === key) ? key : null;
  }),
}));

describe('makeRootLoader (rootLoader) tests', () => {
  const ESSENTIALS_LOOKUP_KEY = 'essentials_artificial_intelligence_subscription_license_yearly';
  const makeRequest = (path: string) => ({ url: `http://localhost${path}` } as any);

  let queryClient: QueryClient;
  let ensureSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    // Reset feature flag session value between tests
    sessionStorage.clear();

    // Provide a safe default for determineExistingCheckoutIntentState to avoid undefined destructuring
    (utilsMod.determineExistingCheckoutIntentState as jest.Mock).mockReturnValue({
      existingSuccessfulCheckoutIntent: false,
      expiredCheckoutIntent: false,
    });

    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    ensureSpy = jest
      .spyOn(queryClient, 'ensureQueryData')
      .mockResolvedValue({ checkoutIntent: null } as any);
  });

  it('redirects unauthenticated users to Plan Details (and calls ensureQueryData first)', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);

    const loader = makeRootLoader(queryClient);
    const result = await loader({ request: makeRequest('/account-details') } as any);

    expect(ensureSpy).toHaveBeenCalled();
    // Should be a redirect to Plan Details
    expect(result).not.toBeNull();
    const res = result as any;
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
  });

  it('captures UTM parameters from the landing URL before redirecting', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);

    const loader = makeRootLoader(queryClient);
    const result = await loader({
      request: makeRequest('/account-details?utm_source=google&utm_campaign=teams_q3'),
    } as any);

    expect((result as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
    expect(getCheckoutAttribution()).toEqual({ utm_source: 'google', utm_campaign: 'teams_q3' });
  });

  it('redirects unauthenticated user on protected Essentials path to Essentials PlanDetails when essentials product_key is present', async () => {
    // Arrange: unauthenticated user
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);

    // Ensure feature flags do not block Essentials route
    (getConfig as jest.Mock).mockReturnValue({
      FEATURE_SELF_SERVICE_PURCHASING: true,
      FEATURE_SELF_SERVICE_PURCHASING_KEY: null,
      FEATURE_SELF_SERVICE_ESSENTIALS: true,
      FEATURE_SELF_SERVICE_ESSENTIALS_KEY: null,
      FEATURE_SELF_SERVICE_SITE_KEY: null,
    });

    const loader = makeRootLoader(queryClient);

    // Act: hit a PROTECTED Essentials route (not PlanDetails itself)
    const result = await loader({
      request: makeRequest(`${EssentialsPageRoute.AccountDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`),
    } as any);

    // Assert: redirect to Essentials PlanDetails
    expect(result).not.toBeNull();
    const res = result as any;

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(
      `${EssentialsPageRoute.PlanDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`,
    );
  });

  it('does not self-redirect unauthenticated users already on Plan Details', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);

    const loader = makeRootLoader(queryClient);
    const result = await loader({ request: makeRequest(CheckoutPageRoute.PlanDetails) } as any);

    expect(result).toBeNull();
  });

  it('redirects to Billing Details Success when there is an existing successful checkout intent', async () => {
    const authenticatedUser = { email: 'a@b.com', name: 'Alice', username: 'alice', country: 'US' };
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(authenticatedUser);
    (utilsMod.determineExistingCheckoutIntentState as jest.Mock).mockReturnValue({
      existingSuccessfulCheckoutIntent: true,
      expiredCheckoutIntent: false,
    });
    ensureSpy.mockResolvedValue({ checkoutIntent: { state: 'paid' } } as any);

    const loader = makeRootLoader(queryClient);
    const result = await loader({ request: makeRequest(CheckoutPageRoute.PlanDetails) } as any);

    expect(utilsMod.populateInitialApplicationState).toHaveBeenCalledWith({
      checkoutIntent: { state: 'paid' },
      stripePriceId: null,
      sspProductSlug: 'teams_yearly',
      authenticatedUser,
    });

    expect(result).not.toBeNull();
    const res = result as any;
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(CheckoutPageRoute.BillingDetailsSuccess);
  });

  it('redirects to Essentials Billing Details Success for successful intent when essentials product_key is present', async () => {
    const authenticatedUser = { email: 'a@b.com', name: 'Alice', username: 'alice', country: 'US' };
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(authenticatedUser);
    (utilsMod.determineExistingCheckoutIntentState as jest.Mock).mockReturnValue({
      existingSuccessfulCheckoutIntent: true,
      expiredCheckoutIntent: false,
    });
    ensureSpy.mockResolvedValue({ checkoutIntent: { state: 'paid' } } as any);

    const loader = makeRootLoader(queryClient);
    const result = await loader({
      request: makeRequest(`${EssentialsPageRoute.PlanDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`),
    } as any);

    expect(result).not.toBeNull();
    const res = result as any;
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(EssentialsPageRoute.BillingDetailsSuccess);
  });

  it('does not self-redirect when already on Billing Details Success path', async () => {
    const authenticatedUser = { email: 'a@b.com', name: 'Alice', username: 'alice', country: 'US' };
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(authenticatedUser);
    (utilsMod.determineExistingCheckoutIntentState as jest.Mock).mockReturnValue({
      existingSuccessfulCheckoutIntent: true,
      expiredCheckoutIntent: false,
    });
    ensureSpy.mockResolvedValue({ checkoutIntent: { state: 'paid' } } as any);

    const loader = makeRootLoader(queryClient);
    const result = await loader({ request: makeRequest(CheckoutPageRoute.BillingDetailsSuccess) } as any);

    expect(result).toBeNull();
  });

  it('redirects to Plan Details when the checkout intent is expired', async () => {
    const authenticatedUser = { email: 'a@b.com', name: 'Alice', username: 'alice', country: 'US' };
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(authenticatedUser);
    (utilsMod.determineExistingCheckoutIntentState as jest.Mock).mockReturnValue({
      existingSuccessfulCheckoutIntent: false,
      expiredCheckoutIntent: true,
    });
    ensureSpy.mockResolvedValue({ checkoutIntent: { state: 'created' } } as any);

    const loader = makeRootLoader(queryClient);
    const result = await loader({ request: makeRequest(CheckoutPageRoute.BillingDetails) } as any);

    expect(utilsMod.populateInitialApplicationState).toHaveBeenCalledWith({
      checkoutIntent: { state: 'created' },
      stripePriceId: null,
      sspProductSlug: 'teams_yearly',
      authenticatedUser,
    });

    expect(result).not.toBeNull();
    const res = result as any;
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
  });

  it('redirects to Essentials Plan Details when checkout intent is expired and essentials product_key is present', async () => {
    const authenticatedUser = { email: 'a@b.com', name: 'Alice', username: 'alice', country: 'US' };
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(authenticatedUser);
    (utilsMod.determineExistingCheckoutIntentState as jest.Mock).mockReturnValue({
      existingSuccessfulCheckoutIntent: false,
      expiredCheckoutIntent: true,
    });
    ensureSpy.mockResolvedValue({ checkoutIntent: { state: 'created' } } as any);

    const loader = makeRootLoader(queryClient);
    const result = await loader({
      request: makeRequest(`${EssentialsPageRoute.BillingDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`),
    } as any);

    expect(result).not.toBeNull();
    const res = result as any;
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(
      `${EssentialsPageRoute.PlanDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`,
    );
  });

  it('returns null when authenticated and no successful/expired intent (in-progress), but still populates form fields', async () => {
    const authenticatedUser = { email: 'a@b.com', name: 'Alice', username: 'alice', country: 'US' };
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(authenticatedUser);
    (utilsMod.determineExistingCheckoutIntentState as jest.Mock).mockReturnValue({
      existingSuccessfulCheckoutIntent: false,
      expiredCheckoutIntent: false,
    });
    ensureSpy.mockResolvedValue({ checkoutIntent: { state: 'requires_payment' } } as any);

    const loader = makeRootLoader(queryClient);
    const result = await loader({ request: makeRequest(CheckoutPageRoute.BillingDetails) } as any);

    expect(utilsMod.populateInitialApplicationState).toHaveBeenCalledWith({
      checkoutIntent: { state: 'requires_payment' },
      stripePriceId: null,
      sspProductSlug: 'teams_yearly',
      authenticatedUser,
    });
    expect(result).toBeNull();
  });

  it('prefers stored productLookupKey over non-lookup product_key for essentials pricing resolution', async () => {
    const authenticatedUser = { email: 'a@b.com', name: 'Alice', username: 'alice', country: 'US' };
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(authenticatedUser);
    (utilsMod.determineExistingCheckoutIntentState as jest.Mock).mockReturnValue({
      existingSuccessfulCheckoutIntent: false,
      expiredCheckoutIntent: false,
    });
    ensureSpy.mockResolvedValue({
      checkoutIntent: { state: 'requires_payment' },
      pricing: {
        defaultByLookupKey: 'teams_yearly',
        prices: [
          { lookupKey: 'teams_yearly', id: 'price_teams', sspProductSlug: 'teams_yearly' },
          {
            lookupKey: 'essentials_artificial_intelligence_subscription_license_yearly',
            id: 'price_essentials_ai',
            sspProductSlug: 'ai-academy-yearly',
          },
        ],
      },
    } as any);
    (checkoutFormStore.getState as jest.Mock).mockReturnValue({
      productLookupKey: ESSENTIALS_LOOKUP_KEY,
      setProductLookupKey: jest.fn(),
      setIsEssentialsProductInvalid: mockSetIsEssentialsProductInvalid,
      formData: {},
    });

    const loader = makeRootLoader(queryClient);
    await loader({ request: makeRequest(`${EssentialsPageRoute.AccountDetails}?product_key=${encodeURIComponent('ai-academy-yearly')}`) } as any);

    expect(extractPriceId).toHaveBeenCalledWith(expect.anything(), ESSENTIALS_LOOKUP_KEY);
    expect(utilsMod.populateInitialApplicationState).toHaveBeenCalledWith(expect.objectContaining({
      stripePriceId: null,
      authenticatedUser,
    }));
  });

  it('feature flag: should return checkout feature key when feature is disabled and path matches', () => {
    (getConfig as jest.Mock).mockReturnValue({
      FEATURE_SELF_SERVICE_PURCHASING: false,
      FEATURE_SELF_SERVICE_PURCHASING_KEY: 'checkout-key',
      FEATURE_SELF_SERVICE_ESSENTIALS: true,
      FEATURE_SELF_SERVICE_ESSENTIALS_KEY: 'essentials-key',
    });

    const result = getFeatureForPath(CheckoutPageRoute.PlanDetails);
    expect(result).toBe('checkout-key');
  });

  it('feature flag:should return essentials feature key when feature is disabled and path matches', () => {
    (getConfig as jest.Mock).mockReturnValue({
      FEATURE_SELF_SERVICE_PURCHASING: true,
      FEATURE_SELF_SERVICE_PURCHASING_KEY: 'checkout-key',
      FEATURE_SELF_SERVICE_ESSENTIALS: false,
      FEATURE_SELF_SERVICE_ESSENTIALS_KEY: 'essentials-key',
    });

    const result = getFeatureForPath(EssentialsPageRoute.AcademicSelection);
    expect(result).toBe('essentials-key');
  });

  it('feature flag: allows access when disabled but correct route key is passed via URL and stores it in sessionStorage', async () => {
    (getConfig as jest.Mock).mockReturnValue({
      FEATURE_SELF_SERVICE_PURCHASING: false,
      FEATURE_SELF_SERVICE_PURCHASING_KEY: 'SSP_TEAMS_CHECKOUT',
      FEATURE_SELF_SERVICE_ESSENTIALS: true,
      FEATURE_SELF_SERVICE_ESSENTIALS_KEY: null,
      FEATURE_SELF_SERVICE_SITE_KEY: null,
    });
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);

    const loader = makeRootLoader(queryClient);
    const result = await loader({
      request: makeRequest(`${CheckoutPageRoute.PlanDetails}?feature=SSP_TEAMS_CHECKOUT`),
    } as any);

    expect(logInfo).toHaveBeenCalledWith(
      expect.stringContaining('Self-service purchasing is enabled'),
    );
    expect(sessionStorage.getItem('edx.checkout.self-service-purchasing'))
      .toBe('SSP_TEAMS_CHECKOUT');
    expect(result).toBeNull();
  });

  it('feature flag:allows access when correct route key is passed for gated route', async () => {
    (getConfig as jest.Mock).mockReturnValue({
      FEATURE_SELF_SERVICE_PURCHASING: true,
      FEATURE_SELF_SERVICE_PURCHASING_KEY: null,
      FEATURE_SELF_SERVICE_ESSENTIALS: false,
      FEATURE_SELF_SERVICE_ESSENTIALS_KEY: 'SSP_ESSENTIALS_CHECKOUT',
      FEATURE_SELF_SERVICE_SITE_KEY: null,
    });

    const loader = makeRootLoader(queryClient);

    const result = await loader({
      request: makeRequest(`${EssentialsPageRoute.AcademicSelection}?feature=SSP_ESSENTIALS_CHECKOUT`),
    } as any);

    expect(logInfo).toHaveBeenCalledWith(
      expect.stringContaining('Self-service purchasing is enabled'),
    );
    expect(sessionStorage.getItem('edx.checkout.self-service-purchasing'))
      .toBe('SSP_ESSENTIALS_CHECKOUT');
    expect(result).toBeNull();
  });

  it('blocks essentials route when essentials feature flag is not enabled', async () => {
    (getConfig as jest.Mock).mockReturnValue({
      FEATURE_SELF_SERVICE_PURCHASING: true,
      FEATURE_SELF_SERVICE_PURCHASING_KEY: null,
      FEATURE_SELF_SERVICE_ESSENTIALS: false,
      FEATURE_SELF_SERVICE_ESSENTIALS_KEY: 'SSP_ESSENTIALS_CHECKOUT',
      FEATURE_SELF_SERVICE_SITE_KEY: null,
    });

    const loader = makeRootLoader(queryClient);

    await expect(
      loader({ request: makeRequest(EssentialsPageRoute.AcademicSelection) } as any),
    ).rejects.toThrow('Self-service purchasing is not enabled');

    expect(logError).toHaveBeenCalledWith('Self-service purchasing is not enabled');
  });

  it('allows essentials route when SSP_ESSENTIALS_CHECKOUT is passed via URL', async () => {
    (getConfig as jest.Mock).mockReturnValue({
      FEATURE_SELF_SERVICE_PURCHASING: true,
      FEATURE_SELF_SERVICE_PURCHASING_KEY: null,
      FEATURE_SELF_SERVICE_ESSENTIALS: false,
      FEATURE_SELF_SERVICE_ESSENTIALS_KEY: 'SSP_ESSENTIALS_CHECKOUT',
      FEATURE_SELF_SERVICE_SITE_KEY: null,
    });

    const loader = makeRootLoader(queryClient);

    const result = await loader({
      request: makeRequest(`${EssentialsPageRoute.AcademicSelection}?feature=SSP_ESSENTIALS_CHECKOUT`),
    } as any);

    expect(logInfo).toHaveBeenCalledWith(
      expect.stringContaining('Self-service purchasing is enabled'),
    );
    expect(sessionStorage.getItem('edx.checkout.self-service-purchasing'))
      .toBe('SSP_ESSENTIALS_CHECKOUT');
    expect(result).toBeNull();
  });

  it('feature flag:unlocks gated route when site-wide key is passed via query param', async () => {
    (getConfig as jest.Mock).mockReturnValue({
      FEATURE_SELF_SERVICE_PURCHASING: true,
      FEATURE_SELF_SERVICE_PURCHASING_KEY: null,
      FEATURE_SELF_SERVICE_ESSENTIALS: false,
      FEATURE_SELF_SERVICE_ESSENTIALS_KEY: 'SSP_ESSENTIALS_CHECKOUT',
      FEATURE_SELF_SERVICE_SITE_KEY: 'SSP_SITE_CHECKOUT',
    });

    const loader = makeRootLoader(queryClient);

    const result = await loader({
      request: makeRequest(
        `${EssentialsPageRoute.AcademicSelection}?feature=SSP_SITE_CHECKOUT`,
      ),
    } as any);

    expect(logInfo).toHaveBeenCalledWith(
      expect.stringContaining('Self-service purchasing is enabled'),
    );
    expect(sessionStorage.getItem('edx.checkout.self-service-purchasing'))
      .toBe('SSP_SITE_CHECKOUT');
    expect(result).toBeNull();
  });
  describe('Essentials product hydration', () => {
    beforeEach(() => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);

      (getConfig as jest.Mock).mockReturnValue({
        FEATURE_SELF_SERVICE_PURCHASING: true,
        FEATURE_SELF_SERVICE_PURCHASING_KEY: null,
        FEATURE_SELF_SERVICE_ESSENTIALS: true,
        FEATURE_SELF_SERVICE_ESSENTIALS_KEY: null,
        FEATURE_SELF_SERVICE_SITE_KEY: null,
      });
    });

    it('removes sessionStorage isEssentials on non-essentials path', async () => {
      sessionStorage.setItem('isEssentials', 'true');

      const loader = makeRootLoader(queryClient);

      await loader({
        request: makeRequest(CheckoutPageRoute.PlanDetails),
      } as any);

      expect(sessionStorage.getItem('isEssentials')).toBeNull();
    });

    it('fetches SSP products and hydrates when product_key is present', async () => {
      const mockProducts = [
        { slug: 'ai-academy-yearly', name: 'AI', lookupKey: 'essentials_ai_yearly' },
        { slug: 'data-academy-yearly', name: 'Data', lookupKey: 'essentials_data_yearly' },
      ];

      ensureSpy.mockResolvedValue({ data: mockProducts });

      const loader = makeRootLoader(queryClient);

      await loader({
        request: makeRequest(
          `${EssentialsPageRoute.PlanDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`,
        ),
      } as any);

      const calledWithSsp = ensureSpy.mock.calls.some((call: any[]) => call[0]?.queryKey?.[0] === 'ssp-products');
      expect(calledWithSsp).toBe(true);
      expect(hydrateEssentialsProduct).toHaveBeenCalledWith(
        mockProducts,
        ESSENTIALS_LOOKUP_KEY,
      );
      expect(sessionStorage.getItem('isEssentials')).toBe('true');
    });

    it('does not fetch SSP products when product_key is absent', async () => {
      const loader = makeRootLoader(queryClient);

      await loader({
        request: makeRequest(EssentialsPageRoute.PlanDetails),
      } as any);

      const sspCalls = ensureSpy.mock.calls.filter(
        (call: any[]) => call[0]?.queryKey?.[0] === 'ssp-products',
      );
      expect(sspCalls).toHaveLength(0);
      expect(hydrateEssentialsProduct).not.toHaveBeenCalled();
    });

    it('handles empty SSP products response gracefully', async () => {
      ensureSpy.mockResolvedValue({ data: [] });

      const loader = makeRootLoader(queryClient);

      await loader({
        request: makeRequest(
          `${EssentialsPageRoute.PlanDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`,
        ),
      } as any);

      expect(hydrateEssentialsProduct).toHaveBeenCalledWith([], ESSENTIALS_LOOKUP_KEY);
    });

    it('handles null data in SSP products response', async () => {
      ensureSpy.mockResolvedValue({ data: null });

      const loader = makeRootLoader(queryClient);

      await loader({
        request: makeRequest(
          `${EssentialsPageRoute.PlanDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`,
        ),
      } as any);

      expect(hydrateEssentialsProduct).toHaveBeenCalledWith([], ESSENTIALS_LOOKUP_KEY);
    });

    it('catches and logs error when SSP products fetch fails', async () => {
      const fetchError = new Error('Network error');

      ensureSpy.mockImplementation((queryOptions: any) => {
        if (queryOptions?.queryKey?.[0] === 'ssp-products') {
          return Promise.reject(fetchError);
        }
        return Promise.resolve({ data: {} });
      });

      const loader = makeRootLoader(queryClient);

      await loader({
        request: makeRequest(
          `${EssentialsPageRoute.PlanDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`,
        ),
      } as any);

      expect(logError).toHaveBeenCalledWith(
        'Failed to fetch SSP products in root loader',
        fetchError,
      );
      expect(hydrateEssentialsProduct).not.toHaveBeenCalled();
    });

    it('still sets isEssentials in sessionStorage even when fetch fails', async () => {
      ensureSpy.mockImplementation((queryOptions: any) => {
        if (queryOptions?.queryKey?.[0] === 'ssp-products') {
          return Promise.reject(new Error('API down'));
        }
        return Promise.resolve({ data: {} });
      });

      const loader = makeRootLoader(queryClient);

      await loader({
        request: makeRequest(
          `${EssentialsPageRoute.PlanDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`,
        ),
      } as any);

      expect(sessionStorage.getItem('isEssentials')).toBe('true');
    });
  });

  describe('Essentials product validation', () => {
    const INVALID_PRODUCT_KEY = 'essentials_foo';
    const validProduct = { slug: 'ai-academy-yearly', name: 'AI', lookupKey: ESSENTIALS_LOOKUP_KEY };

    const mockStoreState = (formData = {}) => {
      (checkoutFormStore.getState as jest.Mock).mockReturnValue({
        productLookupKey: null,
        formData,
        setProductLookupKey: jest.fn(),
        setIsEssentialsProductInvalid: mockSetIsEssentialsProductInvalid,
      });
    };

    const runLoader = (path: string) => makeRootLoader(queryClient)({ request: makeRequest(path) } as any);

    beforeEach(() => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);
      (getConfig as jest.Mock).mockReturnValue({
        FEATURE_SELF_SERVICE_PURCHASING: true,
        FEATURE_SELF_SERVICE_PURCHASING_KEY: null,
        FEATURE_SELF_SERVICE_ESSENTIALS: true,
        FEATURE_SELF_SERVICE_ESSENTIALS_KEY: null,
        FEATURE_SELF_SERVICE_SITE_KEY: null,
      });
      (hydrateEssentialsProduct as jest.Mock).mockReturnValue(undefined);
      ensureSpy.mockImplementation((queryOptions: any) => Promise.resolve(
        queryOptions?.queryKey?.[0] === 'ssp-products' ? { data: [validProduct] } : { checkoutIntent: null },
      ));
      mockStoreState();
    });

    it('flags an invalid product_key on Essentials Plan Details without redirecting', async () => {
      const result = await runLoader(`${EssentialsPageRoute.PlanDetails}?product_key=${INVALID_PRODUCT_KEY}`);

      expect(hydrateEssentialsProduct).toHaveBeenCalledWith([validProduct], INVALID_PRODUCT_KEY);
      expect(mockSetIsEssentialsProductInvalid).toHaveBeenCalledWith(true);
      expect(result).toBeNull();
    });

    it('flags an empty product_key on Essentials Plan Details', async () => {
      await runLoader(`${EssentialsPageRoute.PlanDetails}?product_key=`);

      expect(hydrateEssentialsProduct).not.toHaveBeenCalled();
      expect(mockSetIsEssentialsProductInvalid).toHaveBeenCalledWith(true);
    });

    it('flags a missing product_key when there is no intent product or previously selected product', async () => {
      await runLoader(EssentialsPageRoute.PlanDetails);

      expect(mockSetIsEssentialsProductInvalid).toHaveBeenCalledWith(true);
    });

    it('does not flag a product_key that resolves to an SSP product', async () => {
      (hydrateEssentialsProduct as jest.Mock).mockReturnValue(validProduct);

      await runLoader(`${EssentialsPageRoute.PlanDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`);

      expect(mockSetIsEssentialsProductInvalid).toHaveBeenCalledWith(false);
    });

    it('does not flag a missing product_key when a product was selected earlier in the session', async () => {
      mockStoreState({ AcademySelection: { selectedProduct: validProduct } });

      const result = await runLoader(`${EssentialsPageRoute.PlanDetails}/login`);

      expect(mockSetIsEssentialsProductInvalid).toHaveBeenCalledWith(false);
      expect(result).toBeNull();
    });

    it('flags an invalid product_key even when a product was selected earlier in the session', async () => {
      mockStoreState({ AcademySelection: { selectedProduct: validProduct } });

      await runLoader(`${EssentialsPageRoute.PlanDetails}?product_key=${INVALID_PRODUCT_KEY}`);

      expect(mockSetIsEssentialsProductInvalid).toHaveBeenCalledWith(true);
    });

    it('falls back to the checkout intent product when product_key is absent', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1, username: 'alice' });
      ensureSpy.mockImplementation((queryOptions: any) => Promise.resolve(
        queryOptions?.queryKey?.[0] === 'ssp-products'
          ? { data: [validProduct] }
          : { checkoutIntent: { state: 'requires_payment', sspProduct: 'ai-academy-yearly' } },
      ));
      (hydrateEssentialsProduct as jest.Mock).mockReturnValue(validProduct);

      const result = await runLoader(EssentialsPageRoute.AccountDetails);

      expect(hydrateEssentialsProduct).toHaveBeenCalledWith([validProduct], 'ai-academy-yearly');
      expect(mockSetIsEssentialsProductInvalid).toHaveBeenCalledWith(false);
      expect(result).toBeNull();
    });

    it('redirects other Essentials steps to Plan Details, keeping the query string', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1, username: 'alice' });

      const result = await runLoader(`${EssentialsPageRoute.AccountDetails}?product_key=${INVALID_PRODUCT_KEY}`) as any;

      expect(result.status).toBe(302);
      expect(result.headers.get('Location')).toBe(
        `${EssentialsPageRoute.PlanDetails}?product_key=${INVALID_PRODUCT_KEY}`,
      );
    });

    it('redirects Plan Details subroutes with an invalid product_key to Plan Details, keeping the query string', async () => {
      const result = await runLoader(
        `${EssentialsPageRoute.PlanDetails}/register?product_key=${INVALID_PRODUCT_KEY}`,
      ) as any;

      expect(result.headers.get('Location')).toBe(
        `${EssentialsPageRoute.PlanDetails}?product_key=${INVALID_PRODUCT_KEY}`,
      );
    });

    it.each([
      ['valid', ESSENTIALS_LOOKUP_KEY],
      ['invalid', INVALID_PRODUCT_KEY],
    ])('keeps a %s product_key when redirecting unauthenticated users off a protected Essentials step', async (_label, key) => {
      const result = await runLoader(`${EssentialsPageRoute.BillingDetails}?product_key=${key}`) as any;

      expect(result.headers.get('Location')).toBe(`${EssentialsPageRoute.PlanDetails}?product_key=${key}`);
    });

    it('keeps an invalid product_key when redirecting an expired intent, so the error page is shown', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1, username: 'alice' });
      (utilsMod.determineExistingCheckoutIntentState as jest.Mock).mockReturnValue({
        existingSuccessfulCheckoutIntent: false,
        expiredCheckoutIntent: true,
      });

      const result = await runLoader(`${EssentialsPageRoute.AccountDetails}?product_key=${INVALID_PRODUCT_KEY}`) as any;

      expect(result.headers.get('Location')).toBe(
        `${EssentialsPageRoute.PlanDetails}?product_key=${INVALID_PRODUCT_KEY}`,
      );
    });

    it('redirects unauthenticated users on the Essentials base path to Plan Details', async () => {
      const result = await runLoader(`${EssentialsPageRoute.Base}?product_key=${INVALID_PRODUCT_KEY}`) as any;

      expect(result.headers.get('Location')).toBe(
        `${EssentialsPageRoute.PlanDetails}?product_key=${INVALID_PRODUCT_KEY}`,
      );
    });

    it('still redirects to Success for a successful intent even with an invalid product_key', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1, username: 'alice' });
      (utilsMod.determineExistingCheckoutIntentState as jest.Mock).mockReturnValue({
        existingSuccessfulCheckoutIntent: true,
        expiredCheckoutIntent: false,
      });

      const result = await runLoader(`${EssentialsPageRoute.PlanDetails}?product_key=${INVALID_PRODUCT_KEY}`) as any;

      expect(result.headers.get('Location')).toBe(EssentialsPageRoute.BillingDetailsSuccess);
    });

    it.each([
      ['Academic Selection', `${EssentialsPageRoute.AcademicSelection}?product_key=${INVALID_PRODUCT_KEY}`],
      ['Teams Plan Details', `${CheckoutPageRoute.PlanDetails}?product_key=${INVALID_PRODUCT_KEY}`],
    ])('does not flag or redirect on %s', async (_label, path) => {
      const result = await runLoader(path);

      expect(mockSetIsEssentialsProductInvalid).toHaveBeenCalledWith(false);
      expect(result).toBeNull();
    });

    it('does not flag or redirect on Essentials Billing Details Success', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1, username: 'alice' });

      const result = await runLoader(`${EssentialsPageRoute.BillingDetailsSuccess}?product_key=${INVALID_PRODUCT_KEY}`);

      expect(mockSetIsEssentialsProductInvalid).toHaveBeenCalledWith(false);
      expect(result).toBeNull();
    });

    it.each([
      ['a Teams route', CheckoutPageRoute.PlanDetails],
      ['a valid product_key', `${EssentialsPageRoute.PlanDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`],
    ])('resets the flag to false after an invalid product when the next load is %s', async (_label, nextPath) => {
      await runLoader(`${EssentialsPageRoute.PlanDetails}?product_key=${INVALID_PRODUCT_KEY}`);
      (hydrateEssentialsProduct as jest.Mock).mockReturnValue(validProduct);
      await runLoader(nextPath);

      expect(mockSetIsEssentialsProductInvalid.mock.calls).toEqual([[true], [false]]);
    });

    it('does not flag the product when SSP products cannot be fetched', async () => {
      ensureSpy.mockImplementation((queryOptions: any) => (
        queryOptions?.queryKey?.[0] === 'ssp-products'
          ? Promise.reject(new Error('API down'))
          : Promise.resolve({ checkoutIntent: null })
      ));

      await runLoader(`${EssentialsPageRoute.PlanDetails}?product_key=${INVALID_PRODUCT_KEY}`);

      expect(mockSetIsEssentialsProductInvalid).toHaveBeenCalledWith(false);
    });

    it('does not flag the product and logs an error when the SSP products list is empty', async () => {
      ensureSpy.mockImplementation((queryOptions: any) => Promise.resolve(
        queryOptions?.queryKey?.[0] === 'ssp-products' ? { data: [] } : { checkoutIntent: null },
      ));

      const result = await runLoader(`${EssentialsPageRoute.PlanDetails}?product_key=${ESSENTIALS_LOOKUP_KEY}`);

      expect(mockSetIsEssentialsProductInvalid).toHaveBeenCalledWith(false);
      expect(logError).toHaveBeenCalledWith('SSP products response was empty in root loader');
      expect(result).toBeNull();
    });
  });
});

describe('AppShell route shouldRevalidate', () => {
  const makeAppShellRoute = () => {
    const queryClient = new QueryClient();
    const { routes } = getRoutes(queryClient);
    return routes[0]; // route with shouldRevalidate in routes.tsx
  };

  it('returns true when pathname changes', () => {
    const route = makeAppShellRoute();

    const result = route.shouldRevalidate?.({
      currentUrl: new URL('http://example.com/essentials'),
      nextUrl: new URL('http://example.com/essentials/plan-details'),
      defaultShouldRevalidate: false,
    } as any);

    expect(result).toBe(true);
  });

  it('uses defaultShouldRevalidate when pathname does not change', () => {
    const route = makeAppShellRoute();

    const result = route.shouldRevalidate?.({
      currentUrl: new URL('http://example.com/essentials/plan-details'),
      nextUrl: new URL('http://example.com/essentials/plan-details'),
      defaultShouldRevalidate: true,
    } as any);

    expect(result).toBe(true);
  });
});
