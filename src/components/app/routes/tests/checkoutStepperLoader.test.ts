/* eslint-disable max-classes-per-file */
import * as authMod from '@edx/frontend-platform/auth';
import { QueryClient } from '@tanstack/react-query';

import { camelCasedCheckoutContextResponseFactory, checkoutContextCheckoutIntentFactory } from '@/components/app/data/services/__factories__';
import { makeCheckoutStepperLoader } from '@/components/app/routes/loaders';
import * as utils from '@/components/app/routes/loaders/utils';
import { CheckoutPageRoute, CheckoutStepKey, CheckoutSubstepKey, DataStoreKey, EssentialsPageRoute } from '@/constants/checkout';
import { checkoutFormStore } from '@/hooks/useCheckoutFormStore';
import { generateTestPermutations } from '@/utils/tests';
// Avoid relying on Response implementation in Jest env for non-Essentials tests
jest.mock('react-router-dom', () => ({
  redirect: jest.fn((to: string) => ({
    status: 302,
    headers: { get: (name: string) => (name === 'Location' ? to : null) },
  })),
}));
// Auth controls
jest.mock('@edx/frontend-platform/auth', () => ({
  getAuthenticatedUser: jest.fn(),
}));
// Prevent network during schema validation superRefine
jest.mock('@/components/app/data/services/validation', () => ({
  validateFieldDetailed: jest.fn().mockResolvedValue({ isValid: true, validationDecisions: [] }),
}));

jest.mock('@edx/frontend-platform/config', () => ({
  getConfig: jest.fn(() => ({
    FEATURE_SELF_SERVICE_PURCHASING: true,
    FEATURE_SELF_SERVICE_PURCHASING_KEY: 'test-key',
    FEATURE_SELF_SERVICE_ESSENTIALS: true,
    FEATURE_SELF_SERVICE_ESSENTIALS_KEY: 'test_essentials_key',
    FEATURE_SELF_SERVICE_SITE_KEY: 'test_site_key',
  })),
}));
// Helpers to build args the loader expects
const makeReq = (path: string) => ({ url: `http://localhost${path}` } as any);
const makeLoaderArgs = (
  step?: CheckoutStepKey,
  substep?: CheckoutSubstepKey,
  path: string = '/',
) => ({ params: { step, substep }, request: makeReq(path) });
// Reset the checkout form store between tests
const resetFormStore = () => {
  checkoutFormStore.setState({
    formData: {
      [DataStoreKey.PlanDetails]: {},
      [DataStoreKey.AccountDetails]: {},
      [DataStoreKey.BillingDetails]: {},
    },
    setFormData: checkoutFormStore.getState().setFormData,
    checkoutSessionClientSecret: undefined,
    checkoutSessionStatus: {
      type: null,
      paymentStatus: null,
    },
    setCheckoutSessionClientSecret: checkoutFormStore.getState().setCheckoutSessionClientSecret,
    setCheckoutSessionStatus: checkoutFormStore.getState().setCheckoutSessionStatus,
  }, false);
};
// Build a context object with optionally valid pricing (so extractPriceId returns something)
const buildContext = ({
  withPrice = true,
  includeCheckoutIntent = false,
  checkoutSessionClientSecret = 'cs_test_context_secret',
}: {
  withPrice?: boolean;
  includeCheckoutIntent?: boolean;
  checkoutSessionClientSecret?: string | null;
} = {}) => {
  const checkoutIntent = includeCheckoutIntent
    ? checkoutContextCheckoutIntentFactory({
      checkout_session_client_secret: checkoutSessionClientSecret ?? null,
    })
    : null;
  if (!withPrice) {
    return camelCasedCheckoutContextResponseFactory({
      pricing: { default_by_lookup_key: 'abc', prices: [] },
      checkout_intent: checkoutIntent,
    }) as any as CheckoutContextResponse;
  }
  const priceId = 'price_valid_123';
  const pricingOverride = {
    default_by_lookup_key: 'magic',
    prices: [
      { id: priceId, lookup_key: 'has-magic-inside' },
    ],
  };
  return camelCasedCheckoutContextResponseFactory({
    pricing: pricingOverride,
    checkout_intent: checkoutIntent,
  }) as any as CheckoutContextResponse;
};
// Populate store with valid data for AccountDetails/BillingDetails flows
const populateValidPlanDetails = (stripePriceId: string) => {
  checkoutFormStore.setState(s => ({
    ...s,
    formData: {
      ...s.formData,
      [DataStoreKey.PlanDetails]: {
        quantity: 10,
        fullName: 'Alice Example',
        adminEmail: 'alice@example.com',
        country: 'US',
        stripePriceId,
      },
    },
  }), false);
};
const populateValidAccountDetails = () => {
  checkoutFormStore.setState(s => ({
    ...s,
    formData: {
      ...s.formData,
      [DataStoreKey.AccountDetails]: {
        companyName: 'Good Co',
        enterpriseSlug: 'good-co',
      },
    },
  }), false);
};
describe('makeCheckoutStepperLoader (stepper loaders)', () => {
  let queryClient: QueryClient;
  let ensureSpy: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    resetFormStore();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    ensureSpy = jest.spyOn(queryClient, 'ensureQueryData');
  });
  it('PlanDetails loader returns null', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);
    const loader = makeCheckoutStepperLoader(queryClient);
    const result = await loader(
      makeLoaderArgs(CheckoutStepKey.PlanDetails, undefined, CheckoutPageRoute.PlanDetails),
    );
    expect(result).toBeNull();
  });
  it('PlanDetailsLogin redirects when authenticated, null otherwise', async () => {
    const loader = makeCheckoutStepperLoader(queryClient);
    populateValidPlanDetails('price_valid_123');
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);
    const r1 = await loader(
      makeLoaderArgs(CheckoutStepKey.PlanDetails, CheckoutSubstepKey.Login, CheckoutPageRoute.PlanDetailsLogin),
    );
    expect(r1).toBeNull();
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
    const r2 = await loader(
      makeLoaderArgs(CheckoutStepKey.PlanDetails, CheckoutSubstepKey.Login, CheckoutPageRoute.PlanDetailsLogin),
    );
    expect(r2).not.toBeNull();
    expect((r2 as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
  });
  it('PlanDetailsRegister redirects when authenticated, null otherwise', async () => {
    const loader = makeCheckoutStepperLoader(queryClient);
    populateValidPlanDetails('price_valid_123');
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);
    const r1 = await loader(
      makeLoaderArgs(CheckoutStepKey.PlanDetails, CheckoutSubstepKey.Register, CheckoutPageRoute.PlanDetailsRegister),
    );
    expect(r1).toBeNull();
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
    const r2 = await loader(
      makeLoaderArgs(CheckoutStepKey.PlanDetails, CheckoutSubstepKey.Register, CheckoutPageRoute.PlanDetailsRegister),
    );
    expect(r2).not.toBeNull();
    expect((r2 as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
  });
  it.each(generateTestPermutations({
    authenticatedUser: [{ userId: 1 }, null],
    loaderArguments: [{
      subStep: CheckoutSubstepKey.Register,
      route: CheckoutPageRoute.PlanDetailsRegister,
    }, {
      subStep: CheckoutSubstepKey.Login,
      route: CheckoutPageRoute.PlanDetailsLogin,
    }],
  }))('Plan details loader redirects to Plan Details when prerequisite form is invalid (%s)', async ({
    authenticatedUser,
    loaderArguments,
  }: { authenticatedUser: Partial<AuthenticatedUser> | null, loaderArguments: {
    subStep: CheckoutSubstepKey, route: string
  } }) => {
    const loader = makeCheckoutStepperLoader(queryClient);
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(authenticatedUser);
    const r1 = await loader(
      makeLoaderArgs(CheckoutStepKey.PlanDetails, loaderArguments.subStep, loaderArguments.route),
    );
    expect(r1).not.toBeNull();
    expect((r1 as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
  });
  describe('AccountDetails loader', () => {
    it('redirects unauthenticated users to Plan Details', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(CheckoutStepKey.AccountDetails, undefined, CheckoutPageRoute.AccountDetails),
      );
      expect(r).not.toBeNull();
      expect((r as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
      expect(ensureSpy).not.toHaveBeenCalled();
    });
    it('redirects to Plan Details when no Stripe price id can be derived', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
      ensureSpy.mockResolvedValue(buildContext({ withPrice: false }));
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(CheckoutStepKey.AccountDetails, undefined, CheckoutPageRoute.AccountDetails),
      );
      expect((r as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
    });
    it('redirects to Plan Details when prerequisite Plan Details form is invalid', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
      const ctx = buildContext({ withPrice: true });
      ensureSpy.mockResolvedValue(ctx);
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(CheckoutStepKey.AccountDetails, undefined, CheckoutPageRoute.AccountDetails),
      );
      expect((r as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
    });
    it('returns null when prerequisites pass', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
      const ctx = buildContext({ withPrice: true });
      ensureSpy.mockResolvedValue(ctx);
      const { pricing } = ctx;
      const stripePriceId = pricing.prices[0].id as string;
      populateValidPlanDetails(stripePriceId);
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(CheckoutStepKey.AccountDetails, undefined, CheckoutPageRoute.AccountDetails),
      );
      expect(r).toBeNull();
    });
  });
  describe('BillingDetails loader', () => {
    it('redirects unauthenticated users to Plan Details', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(CheckoutStepKey.BillingDetails, undefined, CheckoutPageRoute.BillingDetails),
      );
      expect((r as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
    });
    it('redirects to Plan Details when no Stripe price id found', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
      ensureSpy.mockResolvedValue(buildContext({ withPrice: false }));
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(CheckoutStepKey.BillingDetails, undefined, CheckoutPageRoute.BillingDetails),
      );
      expect((r as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
    });
    it('redirects to prerequisite page when form validation fails (Plan Details invalid)', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
      const ctx = buildContext({ withPrice: true });
      ensureSpy.mockResolvedValue(ctx);
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(CheckoutStepKey.BillingDetails, undefined, CheckoutPageRoute.BillingDetails),
      );
      expect((r as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
    });
    it('redirects to Account Details when Plan Details valid but Account Details invalid', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
      const ctx = buildContext({ withPrice: true });
      ensureSpy.mockResolvedValue(ctx);
      const { pricing } = ctx;
      populateValidPlanDetails(pricing.prices[0].id as string);
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(CheckoutStepKey.BillingDetails, undefined, CheckoutPageRoute.BillingDetails),
      );
      expect((r as any).headers.get('Location')).toBe(CheckoutPageRoute.AccountDetails);
    });
    it('redirects to Plan Details when checkout session is missing from state', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
      const ctx = buildContext({ withPrice: true });
      ensureSpy.mockResolvedValue(ctx);
      const { pricing } = ctx;
      const stripePriceId = pricing.prices[0].id as string;
      populateValidPlanDetails(stripePriceId);
      populateValidAccountDetails();
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(CheckoutStepKey.BillingDetails, undefined, CheckoutPageRoute.BillingDetails),
      );
      expect((r as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
    });
    it('returns null after ensuring checkout session when everything is valid', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
      const ctx = buildContext({ withPrice: true, includeCheckoutIntent: true });
      ensureSpy.mockResolvedValueOnce(ctx);
      const { pricing } = ctx;
      const stripePriceId = pricing.prices[0].id as string;
      populateValidPlanDetails(stripePriceId);
      populateValidAccountDetails();
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(CheckoutStepKey.BillingDetails, undefined, CheckoutPageRoute.BillingDetails),
      );
      expect(r).toBeNull();
      expect(ensureSpy).toHaveBeenCalledTimes(1);
    });
  });
  describe('BillingDetailsSuccess loader', () => {
    it('redirects unauthenticated users to Plan Details', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(
          CheckoutStepKey.BillingDetails,
          CheckoutSubstepKey.Success,
          CheckoutPageRoute.BillingDetailsSuccess,
        ),
      );
      expect((r as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
    });
    it('redirects to Plan Details when no Stripe price available', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
      ensureSpy.mockResolvedValue(buildContext({ withPrice: false }));
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(
          CheckoutStepKey.BillingDetails,
          CheckoutSubstepKey.Success,
          CheckoutPageRoute.BillingDetailsSuccess,
        ),
      );
      expect((r as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
    });
    it('redirects to prerequisite route when forms invalid', async () => {
      (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
      const ctx = buildContext({ withPrice: true });
      ensureSpy.mockResolvedValue(ctx);
      const loader = makeCheckoutStepperLoader(queryClient);
      const r = await loader(
        makeLoaderArgs(
          CheckoutStepKey.BillingDetails,
          CheckoutSubstepKey.Success,
          CheckoutPageRoute.BillingDetailsSuccess,
        ),
      );
      expect((r as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
    });
  });
  it('returns null for unknown/invalid route (factory guards)', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);
    const loader = makeCheckoutStepperLoader(queryClient);
    const r = await loader(
      { params: { step: 'not-a-real-step' } as any, request: makeReq('/not/a/real/path') },
    );
    expect(r).toBeNull();
  });
});
describe('Essentials flow redirects', () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  beforeEach(() => {
    jest.spyOn(utils, 'isEssentialsFlow').mockReturnValue(true);
    populateValidPlanDetails('price_valid_123');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('PlanDetailsLogin redirects to Essentials PlanDetails when authenticated', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });

    const loader = makeCheckoutStepperLoader(queryClient);
    const result = await loader(
      makeLoaderArgs(
        CheckoutStepKey.PlanDetails,
        CheckoutSubstepKey.Login,
        '/essentials/plan-details/login',
      ),
    );

    expect(result).not.toBeNull();
    expect((result as any).headers.get('Location')).toBe(
      EssentialsPageRoute.PlanDetails,
    );
  });

  it('PlanDetailsRegister redirects to Essentials PlanDetails when authenticated', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });

    const loader = makeCheckoutStepperLoader(queryClient);
    const result = await loader(
      makeLoaderArgs(
        CheckoutStepKey.PlanDetails,
        CheckoutSubstepKey.Register,
        '/essentials/plan-details/register',
      ),
    );

    expect(result).not.toBeNull();
    expect((result as any).headers.get('Location')).toBe(
      EssentialsPageRoute.PlanDetails,
    );
  });

  it('AccountDetails loader redirects unauthenticated users to Essentials PlanDetails', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);
    const loader = makeCheckoutStepperLoader(queryClient);
    const result = await loader(
      makeLoaderArgs(CheckoutStepKey.AccountDetails, undefined, EssentialsPageRoute.AccountDetails),
    );
    expect(result).not.toBeNull();
    expect((result as any).headers.get('Location')).toBe(EssentialsPageRoute.PlanDetails);
  });

  it('BillingDetails loader redirects unauthenticated users to Essentials PlanDetails', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(null);
    const loader = makeCheckoutStepperLoader(queryClient);
    const result = await loader(
      makeLoaderArgs(CheckoutStepKey.BillingDetails, undefined, EssentialsPageRoute.BillingDetails),
    );
    expect(result).not.toBeNull();
    expect((result as any).headers.get('Location')).toBe(EssentialsPageRoute.PlanDetails);
  });

  it('BillingDetails loader redirects to Plan Details when no Stripe price id found (loader does not check essentials for no-price path)', async () => {
    const essentialsQueryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
    jest.spyOn(essentialsQueryClient, 'ensureQueryData').mockResolvedValue(
      buildContext({ withPrice: false }),
    );
    const loader = makeCheckoutStepperLoader(essentialsQueryClient);
    const result = await loader(
      makeLoaderArgs(CheckoutStepKey.BillingDetails, undefined, EssentialsPageRoute.BillingDetails),
    );
    expect(result).not.toBeNull();
    // billingDetailsLoader does not guard the no-price branch with isEssentialsFlow
    expect((result as any).headers.get('Location')).toBe(CheckoutPageRoute.PlanDetails);
  });

  it('BillingDetails loader redirects to Essentials PlanDetails when checkout session is missing', async () => {
    const essentialsQueryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
    const ctx = buildContext({ withPrice: true });
    jest.spyOn(essentialsQueryClient, 'ensureQueryData').mockResolvedValue(ctx);
    const { pricing } = ctx;
    populateValidPlanDetails(pricing.prices[0].id as string);
    populateValidAccountDetails();
    const loader = makeCheckoutStepperLoader(essentialsQueryClient);
    const result = await loader(
      makeLoaderArgs(CheckoutStepKey.BillingDetails, undefined, EssentialsPageRoute.BillingDetails),
    );
    expect(result).not.toBeNull();
    expect((result as any).headers.get('Location')).toBe(EssentialsPageRoute.PlanDetails);
  });

  it.each([
    ['PlanDetailsLogin (authenticated)', { userId: 1 }, CheckoutStepKey.PlanDetails, CheckoutSubstepKey.Login, '/essentials/plan-details/login'],
    ['PlanDetailsRegister (authenticated)', { userId: 1 }, CheckoutStepKey.PlanDetails, CheckoutSubstepKey.Register, '/essentials/plan-details/register'],
    ['AccountDetails (unauthenticated)', null, CheckoutStepKey.AccountDetails, undefined, EssentialsPageRoute.AccountDetails],
    ['BillingDetails (unauthenticated)', null, CheckoutStepKey.BillingDetails, undefined, EssentialsPageRoute.BillingDetails],
  ])('%s keeps the query string on the redirect to Essentials PlanDetails', async (_label, user, step, substep, path) => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue(user);

    const loader = makeCheckoutStepperLoader(queryClient);
    const result = await loader(makeLoaderArgs(step, substep, `${path}?product_key=essentials_x`));

    expect((result as any).headers.get('Location')).toBe(`${EssentialsPageRoute.PlanDetails}?product_key=essentials_x`);
  });

  it('keeps the query string when form validation sends an Essentials step back to PlanDetails', async () => {
    const essentialsQueryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
    jest.spyOn(essentialsQueryClient, 'ensureQueryData').mockResolvedValue(buildContext({ withPrice: true }));
    jest.spyOn(utils, 'validateFormState').mockResolvedValue({
      valid: false,
      invalidRoute: EssentialsPageRoute.PlanDetails,
    });

    const loader = makeCheckoutStepperLoader(essentialsQueryClient);
    const result = await loader(
      makeLoaderArgs(CheckoutStepKey.BillingDetails, undefined, `${EssentialsPageRoute.BillingDetails}?product_key=essentials_x`),
    );

    expect((result as any).headers.get('Location')).toBe(`${EssentialsPageRoute.PlanDetails}?product_key=essentials_x`);
  });
});

// ---------------------------------------------------------------------------
// billingDetailsLoader – formStoreSecret fallback
// ---------------------------------------------------------------------------

describe('billingDetailsLoader – formStoreSecret fallback', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    jest.clearAllMocks();
    resetFormStore();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  it('returns null when checkout session secret comes from the Zustand form store (not context)', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
    // Context has NO inline secret
    const ctx = buildContext({ withPrice: true, includeCheckoutIntent: false });
    jest.spyOn(queryClient, 'ensureQueryData').mockResolvedValue(ctx);
    const { pricing } = ctx;
    const stripePriceId = pricing.prices[0].id as string;
    populateValidPlanDetails(stripePriceId);
    populateValidAccountDetails();
    // Inject secret only via the form store
    checkoutFormStore.setState(s => ({
      ...s,
      checkoutSessionClientSecret: 'cs_test_from_store',
    }), false);
    const loader = makeCheckoutStepperLoader(queryClient);
    const result = await loader(
      makeLoaderArgs(CheckoutStepKey.BillingDetails, undefined, CheckoutPageRoute.BillingDetails),
    );
    expect(result).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// billingDetailsSuccessLoader – success (null) paths
// ---------------------------------------------------------------------------

describe('billingDetailsSuccessLoader – null return paths', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    jest.clearAllMocks();
    resetFormStore();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  it('returns null when checkoutSessionStatus type is "complete"', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
    const ctx = buildContext({ withPrice: true, includeCheckoutIntent: false });
    jest.spyOn(queryClient, 'ensureQueryData').mockResolvedValue(ctx);
    checkoutFormStore.setState(s => ({
      ...s,
      checkoutSessionStatus: { type: 'complete', paymentStatus: 'paid' },
    }), false);
    const loader = makeCheckoutStepperLoader(queryClient);
    const result = await loader(
      makeLoaderArgs(
        CheckoutStepKey.BillingDetails,
        CheckoutSubstepKey.Success,
        CheckoutPageRoute.BillingDetailsSuccess,
      ),
    );
    expect(result).toBeNull();
  });

  it('returns null when context has existingSuccessfulCheckoutIntent', async () => {
    (authMod.getAuthenticatedUser as jest.Mock).mockReturnValue({ userId: 1 });
    const ctx = {
      ...buildContext({ withPrice: true, includeCheckoutIntent: true }),
      checkoutIntent: {
        ...buildContext({ withPrice: true, includeCheckoutIntent: true }).checkoutIntent,
        existingSuccessfulCheckoutIntent: true,
      },
    };
    jest.spyOn(queryClient, 'ensureQueryData').mockResolvedValue(ctx);
    const loader = makeCheckoutStepperLoader(queryClient);
    const result = await loader(
      makeLoaderArgs(
        CheckoutStepKey.BillingDetails,
        CheckoutSubstepKey.Success,
        CheckoutPageRoute.BillingDetailsSuccess,
      ),
    );
    expect(result).toBeNull();
  });
});
