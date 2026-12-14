import { getConfig } from '@edx/frontend-platform/config';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
// eslint-disable-next-line import/order
import { sendPageEvent } from '@edx/frontend-platform/analytics';

import { useFormValidationConstraints } from '@/components/app/data';
import useBFFContext from '@/components/app/data/hooks/useBFFContext';
import { queryBffContext } from '@/components/app/data/queries/queries';
import { camelCasedCheckoutContextResponseFactory } from '@/components/app/data/services/__factories__';
import { validateFieldDetailed } from '@/components/app/data/services/validation';
import { CheckoutPageRoute, CheckoutStepKey, CheckoutSubstepKey, DataStoreKey } from '@/constants/checkout';
import EVENT_NAMES, { PLAN_TYPE } from '@/constants/events';
import { checkoutFormStore } from '@/hooks/useCheckoutFormStore';
import { renderStepperRoute } from '@/utils/tests';

jest.mock('@/components/app/data', () => ({
  ...jest.requireActual('@/components/app/data'),
  useFormValidationConstraints: jest.fn(),
  useRecaptchaToken: jest.fn(() => ({ getToken: jest.fn().mockResolvedValue('test-token'), isLoading: false, isReady: true })),
  useCheckoutIntent: jest.fn(() => ({ data: {} })),
}));

jest.mock('@/components/app/data/services/validation', () => ({
  validateFieldDetailed: jest.fn(),
}));

// Ensure no network calls are attempted during registration schema validation
jest.mock('@/components/app/data/services/registration', () => ({
  ...jest.requireActual('@/components/app/data/services/registration'),
  validateRegistrationFieldsDebounced: jest.fn().mockResolvedValue({ isValid: true, errors: {} }),
}));

// Mock useRegisterMutation to capture mutate calls
let registerMutateSpy: jest.Mock;
jest.mock('@/components/app/data/hooks/useRegisterMutation', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    get mutate() { return registerMutateSpy; },
    isPending: false,
    isSuccess: false,
    isError: false,
  })),
}));

// Mock useLoginMutation for testing
let loginMutateSpy: jest.Mock = jest.fn();
jest.mock('@/components/app/data/hooks/useLoginMutation', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    get mutate() { return loginMutateSpy; },
    isPending: false,
    isSuccess: false,
    isError: false,
  })),
}));

let createCheckoutIntentMutateSpy: jest.Mock = jest.fn();
jest.mock('@/components/app/data/hooks/useCreateCheckoutIntentMutation', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    get mutate() { return createCheckoutIntentMutateSpy; },
    isPending: false,
    isSuccess: false,
    isError: false,
  })),
}));

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

jest.mock('@edx/frontend-platform/config', () => ({
  getConfig: jest.fn(() => ({
    TERMS_OF_SERVICE_URL: 'https://example.com/terms',
    PRIVACY_POLICY_URL: 'https://example.com/privacy',
    RECAPTCHA_SITE_KEY_WEB: 'test-recaptcha-key',
    FEATURE_SELF_SERVICE_PURCHASING: true,
    FEATURE_SELF_SERVICE_PURCHASING_KEY: 'test-key',
    FEATURE_SELF_SERVICE_ESSENTIALS: true,
    FEATURE_SELF_SERVICE_ESSENTIALS_KEY: 'test_essentials_key',
    FEATURE_SELF_SERVICE_SITE_KEY: 'test_site_key',
  })),
}));

jest.mock('@edx/frontend-platform/logging', () => ({
  logError: jest.fn(),
  logInfo: jest.fn(),
}));

jest.mock('@edx/frontend-platform/analytics', () => ({
  identifyAuthenticatedUser: jest.fn(),
  sendTrackEvent: jest.fn(),
  sendPageEvent: jest.fn(),
}));

jest.mock('@/components/app/data/hooks/useBFFContext');

jest.mock('@edx/frontend-platform/auth', () => ({
  fetchAuthenticatedUser: jest.fn().mockResolvedValue(undefined),
  hydrateAuthenticatedUser: jest.fn().mockResolvedValue(undefined),
  getAuthenticatedUser: jest.fn(() => ({
    userId: 123,
    email: 'test@example.com',
    username: 'testuser',
    country: 'US',
  })),

  getAuthenticatedHttpClient: jest.fn(() => ({
    post: jest.fn().mockResolvedValue({ data: {} }),
  })),

}));

const mockedUseBFFContext = useBFFContext as unknown as jest.Mock;

// Turns on the checkout events v2 flag on top of the current config.
const enableCheckoutEventsV2 = () => {
  (getConfig as jest.Mock).mockReturnValue({ ...getConfig(), FEATURE_SSP_CHECKOUT_SEGMENT_EVENTS_V2: 'true' });
};

// Restore the default config so the v2 flag doesn't leak into later tests.
const defaultGetConfig = (getConfig as jest.Mock).getMockImplementation();
afterEach(() => {
  (getConfig as jest.Mock).mockImplementation(defaultGetConfig);
});

const countTrackEvents = async (eventName: string) => {
  const { sendTrackEvent } = await import('@edx/frontend-platform/analytics');
  return (sendTrackEvent as jest.Mock).mock.calls.filter(([name]) => name === eventName).length;
};

// Asserts a v2 logistration event: product properties only, no step or personal data.
const expectLogistrationEvent = async (eventName: string, personalValues: string[]) => {
  const { sendTrackEvent } = await import('@edx/frontend-platform/analytics');
  await waitFor(() => expect(sendTrackEvent).toHaveBeenCalledWith(eventName, expect.anything()));
  const [, payload] = (sendTrackEvent as jest.Mock).mock.calls.find(([name]) => name === eventName);
  expect(payload).toEqual(expect.objectContaining({ category: 'subscription', name: 'teams', brand: 'enterprise' }));
  expect(payload).not.toHaveProperty('step_name');
  personalValues.forEach((value) => expect(JSON.stringify(payload)).not.toContain(value));
};

/** The user is identified in Segment before the logistration event, so it carries their userId. */
const expectIdentifiedBefore = async (eventName: string) => {
  const { identifyAuthenticatedUser, sendTrackEvent } = await import('@edx/frontend-platform/analytics');
  expect(identifyAuthenticatedUser).toHaveBeenCalledWith(123);
  const eventCallIndex = (sendTrackEvent as jest.Mock).mock.calls.findIndex(([name]) => name === eventName);
  expect((identifyAuthenticatedUser as jest.Mock).mock.invocationCallOrder[0])
    .toBeLessThan((sendTrackEvent as jest.Mock).mock.invocationCallOrder[eventCallIndex]);
};

// Mock BFF context response data for testing
const mockBFFContextData = camelCasedCheckoutContextResponseFactory({
  pricing: {
    default_by_lookup_key: 'test-subscription',
    prices: [
      {
        id: 'price_test123',
        product: 'prod_test123',
        lookup_key: 'test-subscription',
        recurring: {
          interval: 'year',
        },
        currency: 'usd',
        unit_amount: 99900,
        unit_amount_decimal: '999.00',
      },
    ],
  },
});

/**
 * Helper function to setup useBFFContext mock with test data
 * This mock simulates the BFF API response and tests the select function transformation
 */
const setupBFFContextMock = () => {
  mockedUseBFFContext.mockImplementation((_userId, options) => {
    const transformedData = options?.select ? options.select(mockBFFContextData) : mockBFFContextData;
    return { data: transformedData };
  });
};

describe('PlanDetailsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: {
        quantity: {
          min: 5,
          max: 30,
        },
      },
    });
    (validateFieldDetailed as jest.Mock).mockReturnValue({
      isValid: true,
      validationDecisions: {},
    });
    // Mock useBFFContext to call the select function with raw BFF data
    setupBFFContextMock();
  });

  it('renders the price alert', () => {
    (getConfig as jest.Mock).mockReturnValue({
      FEATURE_SELF_SERVICE_PURCHASING: 'true',
      FEATURE_SELF_SERVICE_PURCHASING_KEY: 'test_purchasing_key',
      FEATURE_SELF_SERVICE_SITE_KEY: 'test_site_key',
    });

    renderStepperRoute(CheckoutPageRoute.PlanDetails);

    expect(screen.getByTestId('price-alert')).toBeInTheDocument();

    expect(screen.getByTestId('price-alert')).toHaveTextContent('Teams subscription');
    expect(screen.getByTestId('price-alert')).toHaveTextContent('999/yr');
  });

  it('renders the title correctly', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetails);
    expect(screen.getByTestId('stepper-title')).toHaveTextContent('Plan Details');
  });

  it('fires page view tracking event for PlanDetails step', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetails);

    expect(sendPageEvent).toHaveBeenCalledWith(
      'enterprise_checkout',
      EVENT_NAMES.SUBSCRIPTION_CHECKOUT.CHECKOUT_PAGE_VIEWED,
      expect.objectContaining({
        step: CheckoutStepKey.PlanDetails,
        plan_type: PLAN_TYPE.TEAMS,
      }),
    );
  });

  it('fires page view tracking event for Registration step (Register)', () => {
    // Navigate to Register substep
    renderStepperRoute(`${CheckoutPageRoute.PlanDetails}/register`);

    expect(sendPageEvent).toHaveBeenCalledWith(
      'enterprise_checkout',
      EVENT_NAMES.SUBSCRIPTION_CHECKOUT.CHECKOUT_PAGE_VIEWED,
      expect.objectContaining({
        step: CheckoutStepKey.PlanDetails,
        substep: CheckoutSubstepKey.Register,
        plan_type: PLAN_TYPE.TEAMS,
      }),
    );
  });

  it('renders the continue button correctly', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetails);
    expect(screen.getByTestId('stepper-submit-button')).toHaveTextContent('Continue');
  });

  it('renders the PriceAlert component', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetails);
    validateText('Teams subscription');
  });

  it('does NOT render PriceAlert for Essentials PlanDetails', () => {
    (getConfig as jest.Mock).mockReturnValue({
      TERMS_OF_SERVICE_URL: 'https://example.com/terms',
      PRIVACY_POLICY_URL: 'https://example.com/privacy',
      FEATURE_SELF_SERVICE_PURCHASING: 'true',
      FEATURE_SELF_SERVICE_PURCHASING_KEY: 'test_purchasing_key',
      FEATURE_SELF_SERVICE_SITE_KEY: 'test_site_key',
      FEATURE_SELF_SERVICE_ESSENTIALS: true,
      FEATURE_SELF_SERVICE_ESSENTIALS_KEY: 'test_essentials_key',
    });

    // Set sessionStorage flag to indicate essentials flow
    sessionStorage.setItem('isEssentials', 'true');

    renderStepperRoute('/essentials/plan-details');

    expect(
      screen.queryByTestId('price-alert'),
    ).not.toBeInTheDocument();
  });

  it('hides PriceAlert for Essentials even when purchasing feature is enabled', () => {
    (getConfig as jest.Mock).mockReturnValue({
      TERMS_OF_SERVICE_URL: 'https://example.com/terms',
      PRIVACY_POLICY_URL: 'https://example.com/privacy',
      FEATURE_SELF_SERVICE_PURCHASING: true,
      FEATURE_SELF_SERVICE_PURCHASING_KEY: 'test_purchasing_key',
      FEATURE_SELF_SERVICE_SITE_KEY: null,
      FEATURE_SELF_SERVICE_ESSENTIALS: true,
      FEATURE_SELF_SERVICE_ESSENTIALS_KEY: 'test_essentials_key',
    });

    // Set sessionStorage flag to indicate essentials flow
    sessionStorage.setItem('isEssentials', 'true');

    renderStepperRoute('/essentials/plan-details');

    expect(
      screen.queryByTestId('price-alert'),
    ).not.toBeInTheDocument();
  });

  afterEach(() => {
    sessionStorage.removeItem('isEssentials');
  });
});

describe('PlanDetailsLoginPage', () => {
  it('renders the title correctly', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetailsLogin);
    expect(screen.getByTestId('stepper-title')).toHaveTextContent('Log in to your account');
  });

  it('renders a button', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetailsLogin);
    expect(screen.getByTestId('stepper-submit-button')).toHaveTextContent('Sign in');
  });
});

describe('PlanDetailsLoginPage – login_started event', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setupBFFContextMock();
    enableCheckoutEventsV2();
  });

  it('fires login_started once per visit with product properties only, and not again on re-render', async () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetailsLogin);
    await expectLogistrationEvent(EVENT_NAMES.CHECKOUT.LOGIN_STARTED, []);

    // Typing re-renders the page; the same visit must not emit again.
    await userEvent.type(screen.getByLabelText(/password/i), 'Password123!');
    expect(await countTrackEvents(EVENT_NAMES.CHECKOUT.LOGIN_STARTED)).toBe(1);
  });

  it('does not fire login_started on the main plan details page', async () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetails);
    await screen.findByTestId('stepper-submit-button');
    expect(await countTrackEvents(EVENT_NAMES.CHECKOUT.LOGIN_STARTED)).toBe(0);
  });
});

describe('PlanDetailsRegistrationPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: {
        quantity: {
          min: 5,
          max: 30,
        },
      },
    });
    // Ensure BFF context-dependent components (e.g., PurchaseSummary) have data
    setupBFFContextMock();
  });

  it('renders the title correctly', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);
    expect(screen.getByTestId('stepper-title')).toHaveTextContent('Create your Account');
  });

  it('renders a button', async () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);
    expect(screen.getByTestId('stepper-submit-button')).toHaveTextContent('Register');
  });

  it('renders registration form fields correctly', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);

    // Check that registration form title and description are present
    validateText('Register your edX account', { exact: false });
    validateText('administrator access', { exact: false });

    // Check that all required form fields are present
    expect(screen.getByLabelText(/work email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/public username/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/confirm password/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/country\/region/i)).toBeInTheDocument();
  });

  it('renders registration disclaimer component', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);

    // Check that disclaimer text is present - use more flexible matching
    expect(screen.getByText(/creating an account/i)).toBeInTheDocument();
    expect(screen.getByText(/terms of service/i)).toBeInTheDocument();
    expect(screen.getByText(/honor code/i)).toBeInTheDocument();
    expect(screen.getByText(/privacy policy/i)).toBeInTheDocument();
  });

  it('renders disclaimer links with correct destinations', () => {
    // getConfig is mocked at module level to provide test URLs

    (getConfig as jest.Mock).mockReturnValue({
      FEATURE_SELF_SERVICE_PURCHASING: 'true',
      FEATURE_SELF_SERVICE_PURCHASING_KEY: 'test_purchasing_key',
      FEATURE_SELF_SERVICE_SITE_KEY: 'test_site_key',
      TERMS_OF_SERVICE_URL: 'https://example.com/terms',
      PRIVACY_POLICY_URL: 'https://example.com/privacy',
    });

    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);

    // Check that links exist and have correct attributes
    const links = screen.getAllByRole('link');
    expect(links.length).toBeGreaterThan(0);

    // At least one link should point to terms URL
    const termsLinks = links.filter(link => link.getAttribute('href') === 'https://example.com/terms');
    expect(termsLinks.length).toBeGreaterThan(0);

    // At least one link should point to privacy URL
    const privacyLinks = links.filter(link => link.getAttribute('href') === 'https://example.com/privacy');
    expect(privacyLinks.length).toBeGreaterThan(0);
  });

  it('displays registration form with all required fields', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);

    // Check that form fields are present and accessible
    expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/username/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/confirm password/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/confirm/i)).toBeInTheDocument();

    // Check that submit button is present
    expect(screen.getByTestId('stepper-submit-button')).toBeInTheDocument();
  });
});

describe('PlanDetailsPage - authenticated user', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: {
        quantity: {
          min: 5,
          max: 30,
        },
      },
    });
    (validateFieldDetailed as jest.Mock).mockReturnValue({
      isValid: true,
      validationDecisions: {},
    });
    // Mock useBFFContext
    setupBFFContextMock();
  });

  it('renders authenticated user info when authenticatedUser exists', () => {
    const mockUser = {
      email: 'user@example.com',
      name: 'Test User',
      username: 'testuser',
      country: 'US',
    } as AuthenticatedUser;

    renderStepperRoute(
      CheckoutPageRoute.PlanDetails,
      { config: {}, authenticatedUser: mockUser },
    );

    validateText(/Signed in as:/i);
    validateText(/Test User.*\(user@example.com\)/i);
  });
});

describe('PlanDetailsPage - Admin Email Validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNavigate.mockClear();

    // Reset any form state that might persist between tests
    localStorage.clear();
    sessionStorage.clear();

    // Reset validateFieldDetailed mock completely
    (validateFieldDetailed as jest.Mock).mockReset();

    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: {
        quantity: {
          min: 5,
          max: 30,
        },
      },
    });

    // Default mock for validateFieldDetailed - always return valid structure as Promise
    (validateFieldDetailed as jest.Mock).mockResolvedValue({
      isValid: true,
      validationDecisions: {},
    });

    // Mock useBFFContext to call the select function with raw BFF data
    setupBFFContextMock();
  });

  it('navigates to registration page for unregistered user', async () => {
    const user = userEvent.setup();

    // Mock validation to return 'not_registered' error for form submission call
    (validateFieldDetailed as jest.Mock).mockImplementation((field, value, _extras, overridePrevious) => {
      // Form submission call has overridePrevious=true and specific email
      if (field === 'adminEmail' && value === 'unregistered@example.com' && overridePrevious === true) {
        return Promise.resolve({
          isValid: false,
          validationDecisions: {
            adminEmail: {
              errorCode: 'not_registered',
            },
          },
        });
      }
      // Default response for schema validation calls
      return Promise.resolve({
        isValid: true,
        validationDecisions: {},
      });
    });

    renderStepperRoute(CheckoutPageRoute.PlanDetails);

    // Fill in required form fields using proper user interaction
    // Use findBy to wait for elements to be rendered
    const fullNameInput = await screen.findByLabelText(/full name/i);
    const adminEmailInput = await screen.findByLabelText(/work email/i);
    const quantityInput = await screen.findByLabelText(/number of licenses/i);
    const countrySelect = await screen.findByLabelText(/country of residence/i);

    await user.type(fullNameInput, 'John Doe');
    await user.type(adminEmailInput, 'unregistered@example.com');
    await user.clear(quantityInput);
    await user.type(quantityInput, '10');
    await user.selectOptions(countrySelect, 'US');

    // Submit form
    const submitButton = screen.getByTestId('stepper-submit-button');
    await user.click(submitButton);

    // Wait for validation and navigation
    await waitFor(() => {
      expect(validateFieldDetailed).toHaveBeenCalledWith('adminEmail', 'unregistered@example.com', {}, true);
    });

    // Check that navigation to registration page was called
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(CheckoutPageRoute.PlanDetailsRegister);
    });
  });

  it('navigates to login page for registered user', async () => {
    const user = userEvent.setup();

    // Mock validation to return 'invalid_format' error for form submission call
    (validateFieldDetailed as jest.Mock).mockImplementation((field, value, _extras, overridePrevious) => {
      // Form submission call has overridePrevious=true and specific email
      if (field === 'adminEmail' && value === 'registered@example.com' && overridePrevious === true) {
        return Promise.resolve({
          isValid: false,
          validationDecisions: {
            adminEmail: {
              errorCode: 'invalid_format',
            },
          },
        });
      }
      // Default response for schema validation calls
      return Promise.resolve({
        isValid: true,
        validationDecisions: {},
      });
    });

    renderStepperRoute(CheckoutPageRoute.PlanDetails);

    // Fill in required form fields using proper user interaction
    // Use findBy to wait for elements to be rendered
    const fullNameInput = await screen.findByLabelText(/full name/i);
    const adminEmailInput = await screen.findByLabelText(/work email/i);
    const quantityInput = await screen.findByLabelText(/number of licenses/i);
    const countrySelect = await screen.findByLabelText(/country of residence/i);

    await user.type(fullNameInput, 'John Doe');
    await user.clear(adminEmailInput);
    await user.type(adminEmailInput, 'registered@example.com');
    await user.clear(quantityInput);
    await user.type(quantityInput, '10');
    await user.selectOptions(countrySelect, 'US');

    // Submit form
    const submitButton = screen.getByTestId('stepper-submit-button');
    await user.click(submitButton);

    // Wait for validation and navigation
    await waitFor(() => {
      expect(validateFieldDetailed).toHaveBeenCalledWith('adminEmail', 'registered@example.com', {}, true);
    });

    // Check that navigation to login page was called
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(CheckoutPageRoute.PlanDetailsLogin);
    });
  });

  it('navigates to login page for valid registered user', async () => {
    const user = userEvent.setup();

    // Mock validation to return valid response for form submission call
    (validateFieldDetailed as jest.Mock).mockImplementation((field, value, _extras, overridePrevious) => {
      // Form submission call has overridePrevious=true and specific email
      if (field === 'adminEmail' && value === 'valid@example.com' && overridePrevious === true) {
        return Promise.resolve({
          isValid: true,
          validationDecisions: {},
        });
      }
      // Default response for schema validation calls
      return Promise.resolve({
        isValid: true,
        validationDecisions: {},
      });
    });

    renderStepperRoute(CheckoutPageRoute.PlanDetails);

    // Fill in required form fields using proper user interaction
    // Use findBy to wait for elements to be rendered
    const fullNameInput = await screen.findByLabelText(/full name/i);
    const adminEmailInput = await screen.findByLabelText(/work email/i);
    const quantityInput = await screen.findByLabelText(/number of licenses/i);
    const countrySelect = await screen.findByLabelText(/country of residence/i);

    await user.type(fullNameInput, 'John Doe');
    await user.clear(adminEmailInput);
    await user.type(adminEmailInput, 'valid@example.com');
    await user.clear(quantityInput);
    await user.type(quantityInput, '10');
    await user.selectOptions(countrySelect, 'US');

    // Submit form
    const submitButton = screen.getByTestId('stepper-submit-button');
    await user.click(submitButton);

    // Wait for validation and navigation
    await waitFor(() => {
      expect(validateFieldDetailed).toHaveBeenCalledWith('adminEmail', 'valid@example.com', {}, true);
    });

    // Check that navigation to login page was called (valid user still goes to login for non-authenticated case)
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(CheckoutPageRoute.PlanDetailsLogin);
    });
  });
});

describe('PlanDetailsRegistrationPage - reCAPTCHA null token behavior', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    // Provide safe constraints
    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: {
        quantity: {
          min: 5,
          max: 30,
        },
      },
    });

    // Ensure BFF context-dependent components (e.g., PurchaseSummary) have data
    setupBFFContextMock();

    // Pre-populate the plan details form data so read-only fields are satisfied
    checkoutFormStore.setState((state: any) => ({
      ...state,
      sspProductSlug: 'teams_yearly',
      formData: {
        ...state.formData,
        [DataStoreKey.PlanDetails]: {
          adminEmail: 'admin@example.com',
          fullName: 'Admin User',
          country: 'US',
        },
      },
    }));

    // Make reCAPTCHA return null token for this test
    const { useRecaptchaToken } = jest.requireMock('@/components/app/data');
    (useRecaptchaToken as jest.Mock).mockReturnValue(
      { getToken: jest.fn().mockResolvedValue(null), isLoading: false, isReady: true },
    );
  });

  it('calls register mutation without captchaToken when reCAPTCHA token is null', async () => {
    registerMutateSpy = jest.fn();
    const user = userEvent.setup();

    // Set up register mutation mock to capture calls
    const useRegisterMutation = (await import('@/components/app/data/hooks/useRegisterMutation')).default as unknown as jest.Mock;
    const mutateSpy = jest.fn();
    useRegisterMutation.mockReturnValue({ mutate: mutateSpy, isPending: false, isSuccess: false, isError: false });

    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);

    // Fill in the required editable fields
    await user.type(screen.getByLabelText(/public username/i), 'myuser');
    await user.type(screen.getByLabelText(/^password$/i), 'password-1234');
    await user.type(screen.getByLabelText(/confirm password/i), 'password-1234');

    // Submit the form
    await user.click(screen.getByTestId('stepper-submit-button'));

    // Assert the register mutation was called with payload lacking captchaToken
    await waitFor(() => expect(mutateSpy).toHaveBeenCalled());
    const payload = (mutateSpy as jest.Mock).mock.calls[0][0];

    expect(payload).toMatchObject({
      name: 'Admin User',
      email: 'admin@example.com',
      username: 'myuser',
      password: 'password-1234',
      country: 'US',
    });
    expect(payload).not.toHaveProperty('captchaToken');
  });
});

describe('PlanDetailsRegistrationPage - Email Validation Error Handling', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: {
        quantity: {
          min: 5,
          max: 30,
        },
      },
    });

    setupBFFContextMock();

    // Pre-populate the plan details form data
    checkoutFormStore.setState((state: any) => ({
      ...state,
      formData: {
        ...state.formData,
        [DataStoreKey.PlanDetails]: {
          adminEmail: 'invalid@unauthorized-domain.com',
          fullName: 'Test User',
          country: 'US',
        },
      },
    }));
  });

  it('displays email validation error from 400 response on registration form', async () => {
    const user = userEvent.setup();

    // Mock useRegisterMutation to simulate error response
    const useRegisterMutation = (await import('@/components/app/data/hooks/useRegisterMutation')).default as unknown as jest.Mock;

    let onErrorCallback: (errorMessage: string, errorData?: any) => void;

    useRegisterMutation.mockImplementation(({ onError }: any) => {
      onErrorCallback = onError;
      return {
        mutate: jest.fn(() => {
          // Simulate 400 error response with email validation error
          onErrorCallback('Registration failed', {
            errorCode: 'validation-error',
            email: [{ userMessage: 'Email domain is not authorized for this purchase.' }],
          });
        }),
        isPending: false,
        isSuccess: false,
        isError: false,
      };
    });

    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);

    // Fill in registration form fields
    await user.type(screen.getByLabelText(/public username/i), 'testuser');
    await user.type(screen.getByLabelText(/^password$/i), 'SecurePass123!');
    await user.type(screen.getByLabelText(/confirm password/i), 'SecurePass123!');

    // Submit the form
    const submitButton = screen.getByTestId('stepper-submit-button');
    await user.click(submitButton);

    // Wait for and verify the email error is displayed in the form
    await waitFor(() => {
      const emailErrorElement = screen.getByText('Email domain is not authorized for this purchase.');
      expect(emailErrorElement).toBeInTheDocument();
    });
  });
});

describe('PlanDetailsPage - Button Pending State', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: {
        quantity: {
          min: 5,
          max: 30,
        },
      },
    });

    // Default mock for validateFieldDetailed
    (validateFieldDetailed as jest.Mock).mockResolvedValue({
      isValid: true,
      validationDecisions: {},
    });

    setupBFFContextMock();

    // Reset mutation spies
    createCheckoutIntentMutateSpy = jest.fn();
    loginMutateSpy = jest.fn();

    checkoutFormStore.setState((state: any) => ({
      ...state,
      formData: {
        ...state.formData,
        [DataStoreKey.PlanDetails]: {
          adminEmail: 'admin@example.com',
          fullName: 'Admin User',
          country: 'US',
          quantity: 10,
        },
      },
    }));
  });

  it('button enters pending state immediately when clicked and remains disabled until API completes', async () => {
    const user = userEvent.setup();

    const mockUser = {
      email: 'user@example.com',
      name: 'Test User',
      username: 'testuser',
      userId: 123,
      country: 'US',
    } as AuthenticatedUser;

    renderStepperRoute(CheckoutPageRoute.PlanDetails, {
      config: {},
      authenticatedUser: mockUser,
    });

    const quantityInput = await screen.findByLabelText(/number of licenses/i);
    await user.clear(quantityInput);
    await user.type(quantityInput, '10');

    const submitButton = screen.getByTestId('stepper-submit-button');

    expect(submitButton).not.toHaveAttribute('aria-disabled', 'true');
    expect(submitButton).toHaveTextContent('Continue');

    await user.click(submitButton);

    await waitFor(() => {
      expect(submitButton).toHaveTextContent('Submitting...');
    }, { timeout: 100 }); // Short timeout because it should be immediate

    expect(submitButton).toHaveAttribute('aria-disabled', 'true');

    expect(submitButton.querySelector('.icon-spin')).toBeInTheDocument();

    await waitFor(() => {
      expect(createCheckoutIntentMutateSpy).toHaveBeenCalled();
    });

    expect(createCheckoutIntentMutateSpy).toHaveBeenCalledWith(expect.objectContaining({
      sspProduct: 'teams_yearly',
    }));

    // Try clicking again while pending - should not trigger another mutation call
    await user.click(submitButton);
    expect(createCheckoutIntentMutateSpy).toHaveBeenCalledTimes(1);
  });

  it('button shows pending state for login mutation', async () => {
    const user = userEvent.setup();

    checkoutFormStore.setState((state: any) => ({
      ...state,
      formData: {
        ...state.formData,
        [DataStoreKey.PlanDetails]: {
          adminEmail: 'user@example.com',
          password: 'password123',
          fullName: 'Admin User',
          country: 'US',
          quantity: 10,
        },
      },
    }));

    renderStepperRoute(CheckoutPageRoute.PlanDetailsLogin, {
      config: {},
      authenticatedUser: null,
    });

    const submitButton = await screen.findByTestId('stepper-submit-button');

    expect(submitButton).toHaveTextContent('Sign in');

    await user.click(submitButton);

    await waitFor(() => {
      expect(submitButton).toHaveTextContent('Submitting...');
    }, { timeout: 100 });

    expect(submitButton).toHaveAttribute('aria-disabled', 'true');

    await waitFor(() => {
      expect(loginMutateSpy).toHaveBeenCalled();
    });
  });

  it('button is non-interactable when disabled during pending state', async () => {
    const user = userEvent.setup();

    const mockUser = {
      email: 'user@example.com',
      name: 'Test User',
      username: 'testuser',
      userId: 123,
      country: 'US',
    } as AuthenticatedUser;

    renderStepperRoute(CheckoutPageRoute.PlanDetails, {
      config: {},
      authenticatedUser: mockUser,
    });

    const quantityInput = await screen.findByLabelText(/number of licenses/i);
    await user.clear(quantityInput);
    await user.type(quantityInput, '10');

    const submitButton = screen.getByTestId('stepper-submit-button');

    await user.click(submitButton);

    await waitFor(() => {
      expect(submitButton).toHaveTextContent('Submitting...');
    });

    expect(submitButton).toHaveAttribute('aria-disabled', 'true');

    // Attempt multiple rapid clicks - should not trigger additional mutations
    await user.click(submitButton);
    await user.click(submitButton);
    await user.click(submitButton);

    // Mutation should only be called once
    expect(createCheckoutIntentMutateSpy).toHaveBeenCalledTimes(1);
  });
});

// Essentials navigation tests for Plan Details pages

describe('PlanDetailsPage – Essentials navigation', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    // Safe defaults for constraints used by the form schema
    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: { quantity: { min: 5, max: 30 } },
    });

    // Unless a test overrides it, admin email validation is ok
    (validateFieldDetailed as jest.Mock).mockResolvedValue({
      isValid: true,
      validationDecisions: {},
    });

    // Ensure BFF-context dependent UI (e.g., PurchaseSummary) has data
    setupBFFContextMock();

    // Pre-populate minimal plan details for register/login pages
    checkoutFormStore.setState((state: any) => ({
      ...state,
      formData: {
        ...state.formData,
        [DataStoreKey.PlanDetails]: {
          adminEmail: 'admin@example.com',
          fullName: 'Admin User',
          country: 'US',
          quantity: 10,
        },
      },
    }));
  });

  it('PlanDetails (essentials): unregistered admin email → navigates to /essentials/plan-details/register', async () => {
    const user = userEvent.setup();

    // Simulate "not_registered" decision when submitting the form
    (validateFieldDetailed as jest.Mock).mockImplementation(
      (field, value, _extras, overridePrevious) => {
        if (field === 'adminEmail' && value === 'new@company.com' && overridePrevious === true) {
          return Promise.resolve({
            isValid: false,
            validationDecisions: { adminEmail: { errorCode: 'not_registered' } },
          });
        }
        return Promise.resolve({ isValid: true, validationDecisions: {} });
      },
    );

    renderStepperRoute('/essentials/plan-details');

    // Fill required fields
    await user.type(await screen.findByLabelText(/full name/i), 'John Doe');
    await user.clear(screen.getByLabelText(/work email/i));
    await user.type(screen.getByLabelText(/work email/i), 'new@company.com');
    await user.clear(screen.getByLabelText(/number of licenses/i));
    await user.type(screen.getByLabelText(/number of licenses/i), '10');
    await user.selectOptions(screen.getByLabelText(/country/i), 'US');

    // Submit
    await user.click(screen.getByTestId('stepper-submit-button'));

    await waitFor(() => {
      expect(validateFieldDetailed).toHaveBeenCalledWith(
        'adminEmail',
        'new@company.com',
        {},
        true,
      );
    });

    //  Essentials-prefixed target
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/essentials/plan-details/register');
    });
  });

  it('PlanDetails (essentials): registered/valid admin email → navigates to /essentials/plan-details/login', async () => {
    const user = userEvent.setup();

    // Any non "not_registered" outcome should send to login when unauthenticated
    (validateFieldDetailed as jest.Mock).mockImplementation(
      (field, value, _extras, overridePrevious) => {
        if (field === 'adminEmail' && value === 'existing@company.com' && overridePrevious === true) {
          return Promise.resolve({
            isValid: true,
            validationDecisions: {},
          });
        }
        return Promise.resolve({ isValid: true, validationDecisions: {} });
      },
    );

    renderStepperRoute('/essentials/plan-details');

    // Fill required fields
    await user.type(await screen.findByLabelText(/full name/i), 'Jane Doe');
    await user.clear(screen.getByLabelText(/work email/i));
    await user.type(screen.getByLabelText(/work email/i), 'existing@company.com');
    await user.clear(screen.getByLabelText(/number of licenses/i));
    await user.type(screen.getByLabelText(/number of licenses/i), '10');
    await user.selectOptions(screen.getByLabelText(/country/i), 'US');

    // Submit
    await user.click(screen.getByTestId('stepper-submit-button'));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/essentials/plan-details/login');
    });
  });

  it('PlanDetails (essentials, authenticated): successful checkout intent → navigates to /essentials/account-details', async () => {
    const user = userEvent.setup();

    // Authenticated user
    const mockUser = {
      userId: 123,
      email: 'auth@company.com',
      name: 'Auth User',
      username: 'authuser',
      country: 'US',
    } as AuthenticatedUser;

    // Make the createCheckoutIntent mutation invoke onSuccess immediately
    const useCreateCheckoutIntentMutation = (await import('@/components/app/data/hooks/useCreateCheckoutIntentMutation')).default as unknown as jest.Mock;

    useCreateCheckoutIntentMutation.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute('/essentials/plan-details', { config: {}, authenticatedUser: mockUser });

    // Ensure quantity is present/valid and submit
    await user.clear(await screen.findByLabelText(/number of licenses/i));
    await user.type(screen.getByLabelText(/number of licenses/i), '10');
    await user.click(screen.getByTestId('stepper-submit-button'));

    // Essentials account-details
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/essentials/account-details');
    });
  });

  it('PlanDetailsLogin (essentials): successful login → navigates to /essentials/account-details', async () => {
    // Provide safe constraints so form schema resolves
    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: { quantity: { min: 5, max: 30 } },
    });

    // Ensure BFF-context dependent UI has data (same helper you use elsewhere)
    setupBFFContextMock();

    // Pre-populate login page fields in the store so the form is valid on submit
    //    (This mirrors your existing "button shows pending state for login mutation" test.)
    checkoutFormStore.setState((state: any) => ({
      ...state,
      formData: {
        ...state.formData,
        [DataStoreKey.PlanDetails]: {
          adminEmail: 'user@example.com',
          password: 'password123',
          fullName: 'Admin User',
          country: 'US',
          quantity: 10,
        },
      },
    }));

    // mock login success
    const useLoginMutation = (await import('@/components/app/data/hooks/useLoginMutation')).default as jest.Mock;

    useLoginMutation.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    // ✅ mock checkout intent success (THIS WAS MISSING)
    const useCreateCheckoutIntentMutation = (await import('@/components/app/data/hooks/useCreateCheckoutIntentMutation'))
      .default as jest.Mock;

    useCreateCheckoutIntentMutation.mockImplementation(({ onSuccess }) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute('/essentials/plan-details/login', {
      config: {},
      authenticatedUser: null,
    });

    // Click submit to trigger mutate -> onSuccess -> navigate()
    const submitButton = await screen.findByTestId('stepper-submit-button');
    await userEvent.click(submitButton);
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/essentials/account-details');
    });
  });

  it('PlanDetailsRegister (essentials): successful registration → navigates to /essentials/account-details', async () => {
    const user = userEvent.setup();

    // Registration success should navigate back to PlanDetails (essentials)
    const useRegisterMutation = (await import('@/components/app/data/hooks/useRegisterMutation')).default as unknown as jest.Mock;

    useRegisterMutation.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute('/essentials/plan-details/register');

    // Fill minimal editable fields for registration page
    await user.type(screen.getByLabelText(/public username/i), 'newuser');
    await user.type(screen.getByLabelText(/^password$/i), 'P@ssword1234');
    await user.type(screen.getByLabelText(/confirm password/i), 'P@ssword1234');

    // Submit
    await user.click(screen.getByTestId('stepper-submit-button'));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/essentials/account-details');
    });
  });
});

describe('PlanDetailsPage – Essentials invalid product', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: { quantity: { min: 5, max: 30 } },
    });
    (validateFieldDetailed as jest.Mock).mockReturnValue({ isValid: true, validationDecisions: {} });
    setupBFFContextMock();
    sessionStorage.setItem('isEssentials', 'true');
    checkoutFormStore.setState({ isEssentialsProductInvalid: true });
  });

  afterEach(() => {
    sessionStorage.removeItem('isEssentials');
    checkoutFormStore.setState({ isEssentialsProductInvalid: false });
  });

  it('renders the Select a Subscription Product page', () => {
    renderStepperRoute('/essentials/plan-details');

    expect(screen.getByRole('heading', { name: 'Select a Subscription Product' })).toBeInTheDocument();
    expect(screen.getByText(
      'A subscription product must be selected before you can proceed to checkout. Please choose a plan to continue.',
    )).toBeInTheDocument();
  });

  it('links the CTA to COMPARE_ENTERPRISE_PLANS_URL', () => {
    (getConfig as jest.Mock).mockReturnValue({
      ...getConfig(),
      COMPARE_ENTERPRISE_PLANS_URL: 'https://compare.example.com',
    });

    renderStepperRoute('/essentials/plan-details');

    expect(screen.getByRole('link', { name: 'View Subscription Plans' })).toHaveAttribute(
      'href',
      'https://compare.example.com',
    );
  });

  it('does not render the stepper, form elements, purchase summary or sidebar', () => {
    renderStepperRoute('/essentials/plan-details');

    expect(screen.queryByTestId('stepper-title')).not.toBeInTheDocument();
    expect(screen.queryByTestId('stepper-submit-button')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByTestId('essentials-alert')).not.toBeInTheDocument();
    expect(screen.queryByTestId('testimonial-card')).not.toBeInTheDocument();
    expect(screen.queryByText(/purchase summary/i)).not.toBeInTheDocument();
  });

  it('does not block leaving the page with a beforeunload prompt', () => {
    renderStepperRoute('/essentials/plan-details');

    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('renders the regular Plan Details form when the product is valid', () => {
    checkoutFormStore.setState({ isEssentialsProductInvalid: false });

    renderStepperRoute('/essentials/plan-details');

    expect(screen.queryByTestId('select-subscription-product')).not.toBeInTheDocument();
    expect(screen.getByTestId('stepper-submit-button')).toBeInTheDocument();

    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('PlanDetailsPage – Back button visibility', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: { quantity: { min: 5, max: 30 } },
    });

    setupBFFContextMock();
  });

  it('does NOT show Back button on Teams PlanDetails page', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetails);

    expect(
      screen.queryByRole('button', { name: /back/i }),
    ).not.toBeInTheDocument();
  });

  it('does NOT show Back button on Essentials PlanDetails page', () => {
    renderStepperRoute('/essentials/plan-details');

    expect(
      screen.queryByRole('button', { name: /back/i }),
    ).not.toBeInTheDocument();
  });

  it('keeps the query string when going Back from an Essentials Plan Details substep', async () => {
    const user = userEvent.setup();
    renderStepperRoute('/essentials/plan-details/login?product_key=essentials_x' as any);

    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(mockNavigate).toHaveBeenCalledWith('/essentials/plan-details?product_key=essentials_x');
  });

  it('shows Back button on non PlanDetails pages', () => {
    renderStepperRoute(CheckoutPageRoute.PlanDetailsLogin);

    expect(
      screen.getByRole('button', { name: /back/i }),
    ).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// loginMutation & registerMutation – success and error paths
// ---------------------------------------------------------------------------

describe('PlanDetailsPage – loginMutation success/error paths', () => {
  let invalidateQueriesSpy: jest.SpyInstance;
  let fetchQuerySpy: jest.SpyInstance;
  let removeQueriesSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    invalidateQueriesSpy = jest.spyOn(QueryClient.prototype, 'invalidateQueries').mockResolvedValue(undefined as any);
    fetchQuerySpy = jest.spyOn(QueryClient.prototype, 'fetchQuery').mockResolvedValue(undefined as any);
    removeQueriesSpy = jest.spyOn(QueryClient.prototype, 'removeQueries').mockImplementation(() => undefined);

    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: { quantity: { min: 5, max: 30 } },
    });

    setupBFFContextMock();

    checkoutFormStore.setState((state: any) => ({
      ...state,
      formData: {
        ...state.formData,
        [DataStoreKey.PlanDetails]: {
          adminEmail: 'user@example.com',
          password: 'Password123!',
          fullName: 'Test User',
          country: 'US',
          quantity: 10,
        },
      },
    }));
  });

  it('calls invalidateQueries and fetchQuery after successful login and checkout intent creation', async () => {
    enableCheckoutEventsV2();
    const useLoginMutationMock = (await import('@/components/app/data/hooks/useLoginMutation')).default as jest.Mock;
    const useCreateCheckoutIntentMutationMock = (await import('@/components/app/data/hooks/useCreateCheckoutIntentMutation')).default as jest.Mock;

    // login success → immediately fires checkout intent
    useLoginMutationMock.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    // checkout intent success → triggers navigation and cache invalidation
    useCreateCheckoutIntentMutationMock.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute(CheckoutPageRoute.PlanDetailsLogin, { config: {}, authenticatedUser: null });

    await userEvent.click(await screen.findByTestId('stepper-submit-button'));

    // Auth helpers called
    const { fetchAuthenticatedUser, hydrateAuthenticatedUser, getAuthenticatedUser } = await import('@edx/frontend-platform/auth');
    await waitFor(() => expect(fetchAuthenticatedUser).toHaveBeenCalled());
    await waitFor(() => expect(hydrateAuthenticatedUser).toHaveBeenCalled());

    // Cache should be invalidated with the logged-in user's id
    await waitFor(() => expect(invalidateQueriesSpy).toHaveBeenCalled());
    await waitFor(() => expect(removeQueriesSpy).toHaveBeenCalled());

    // BFF context should be eagerly refetched by userId returned from getAuthenticatedUser
    await waitFor(() => {
      expect(getAuthenticatedUser).toHaveBeenCalled();
      expect(fetchQuerySpy).toHaveBeenCalledWith(expect.objectContaining({
        queryKey: queryBffContext(123).queryKey,
        staleTime: 0,
      }));
    });

    // Navigation to Account Details
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(CheckoutPageRoute.AccountDetails);
    });

    await expectLogistrationEvent(EVENT_NAMES.CHECKOUT.SIGNED_IN, ['user@example.com']);
    await expectIdentifiedBefore(EVENT_NAMES.CHECKOUT.SIGNED_IN);
    const { sendTrackEvent } = await import('@edx/frontend-platform/analytics');
    expect(sendTrackEvent).toHaveBeenCalledWith(
      EVENT_NAMES.CHECKOUT.STEP_COMPLETED_PLAN_DETAILS,
      expect.objectContaining({ step_name: 'Plan Details', step_number: 1, category: 'subscription' }),
    );
  });

  it('still sends signed_in when fetching the signed-in user fails', async () => {
    enableCheckoutEventsV2();
    const { fetchAuthenticatedUser, hydrateAuthenticatedUser } = await import('@edx/frontend-platform/auth');
    const useLoginMutationMock = (await import('@/components/app/data/hooks/useLoginMutation')).default as jest.Mock;
    // Settles to the error onSuccess rejected with (caught here so it isn't an unhandled rejection).
    let onSuccessError: Promise<Error | null> | undefined;
    useLoginMutationMock.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => { onSuccessError = onSuccess?.().then(() => null, (error: Error) => error); }),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute(CheckoutPageRoute.PlanDetailsLogin, { config: {}, authenticatedUser: null });
    const submitButton = await screen.findByTestId('stepper-submit-button');
    (fetchAuthenticatedUser as jest.Mock).mockRejectedValueOnce(new Error('network error'));
    await userEvent.click(submitButton);

    // The fetch error still propagates and stops the rest of onSuccess, as before.
    await waitFor(() => expect(onSuccessError).toBeDefined());
    expect((await onSuccessError)?.message).toBe('network error');
    const { identifyAuthenticatedUser, sendTrackEvent } = await import('@edx/frontend-platform/analytics');
    expect(sendTrackEvent).toHaveBeenCalledWith(EVENT_NAMES.CHECKOUT.SIGNED_IN, expect.anything());
    expect(identifyAuthenticatedUser).not.toHaveBeenCalled();
    expect(hydrateAuthenticatedUser).not.toHaveBeenCalled();
  });

  it('sets password field error on login failure', async () => {
    const useLoginMutationMock = (await import('@/components/app/data/hooks/useLoginMutation')).default as jest.Mock;

    useLoginMutationMock.mockImplementation(({ onError }: any) => ({
      mutate: jest.fn(() => onError?.('Invalid email or password')),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute(CheckoutPageRoute.PlanDetailsLogin, { config: {}, authenticatedUser: null });

    await userEvent.click(await screen.findByTestId('stepper-submit-button'));

    await waitFor(() => {
      expect(screen.getByText('Invalid email or password')).toBeInTheDocument();
    });
  });
});

describe('PlanDetailsPage – registerMutation success/error paths', () => {
  let invalidateQueriesSpy: jest.SpyInstance;
  let fetchQuerySpy: jest.SpyInstance;
  let removeQueriesSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    invalidateQueriesSpy = jest.spyOn(QueryClient.prototype, 'invalidateQueries').mockResolvedValue(undefined as any);
    fetchQuerySpy = jest.spyOn(QueryClient.prototype, 'fetchQuery').mockResolvedValue(undefined as any);
    removeQueriesSpy = jest.spyOn(QueryClient.prototype, 'removeQueries').mockImplementation(() => undefined);

    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: { quantity: { min: 5, max: 30 } },
    });

    const { useRecaptchaToken } = jest.requireMock('@/components/app/data');
    (useRecaptchaToken as jest.Mock).mockReturnValue(
      { getToken: jest.fn().mockResolvedValue('test-token'), isLoading: false, isReady: true },
    );

    setupBFFContextMock();

    checkoutFormStore.setState((state: any) => ({
      ...state,
      formData: {
        ...state.formData,
        [DataStoreKey.PlanDetails]: {
          adminEmail: 'newuser@example.com',
          fullName: 'New User',
          country: 'US',
          quantity: 10,
        },
      },
    }));
  });

  it('calls invalidateQueries and fetchQuery after successful registration and checkout intent creation', async () => {
    const useRegisterMutationMock = (await import('@/components/app/data/hooks/useRegisterMutation')).default as jest.Mock;
    const useCreateCheckoutIntentMutationMock = (await import('@/components/app/data/hooks/useCreateCheckoutIntentMutation')).default as jest.Mock;

    useRegisterMutationMock.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    useCreateCheckoutIntentMutationMock.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);

    await userEvent.type(screen.getByLabelText(/public username/i), 'newuser');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'Password123!');
    await userEvent.type(screen.getByLabelText(/confirm password/i), 'Password123!');
    await userEvent.click(screen.getByTestId('stepper-submit-button'));

    const { fetchAuthenticatedUser, hydrateAuthenticatedUser, getAuthenticatedUser } = await import('@edx/frontend-platform/auth');
    await waitFor(() => expect(fetchAuthenticatedUser).toHaveBeenCalled());
    await waitFor(() => expect(hydrateAuthenticatedUser).toHaveBeenCalled());

    await waitFor(() => expect(invalidateQueriesSpy).toHaveBeenCalled());
    await waitFor(() => expect(removeQueriesSpy).toHaveBeenCalled());

    await waitFor(() => {
      expect(getAuthenticatedUser).toHaveBeenCalled();
      expect(fetchQuerySpy).toHaveBeenCalledWith(expect.objectContaining({
        queryKey: queryBffContext(123).queryKey,
        staleTime: 0,
      }));
    });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(CheckoutPageRoute.AccountDetails);
    });
  });

  it('sets adminEmail field error when server returns a validation-error for email', async () => {
    const useRegisterMutationMock = (await import('@/components/app/data/hooks/useRegisterMutation')).default as jest.Mock;

    useRegisterMutationMock.mockImplementation(({ onError }: any) => ({
      mutate: jest.fn(() => onError?.('Registration failed', {
        errorCode: 'validation-error',
        email: [{ userMessage: 'Enter a valid email address.' }],
      })),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);

    await userEvent.type(screen.getByLabelText(/public username/i), 'newuser');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'Password123!');
    await userEvent.type(screen.getByLabelText(/confirm password/i), 'Password123!');
    await userEvent.click(screen.getByTestId('stepper-submit-button'));

    await waitFor(() => {
      expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument();
    });
  });

  it('handles registration failure without email-specific validation error', async () => {
    const useRegisterMutationMock = (await import('@/components/app/data/hooks/useRegisterMutation')).default as jest.Mock;
    const mutateSpy = jest.fn();

    useRegisterMutationMock.mockImplementation(({ onError }: any) => ({
      mutate: mutateSpy.mockImplementation(() => onError?.('Registration failed')),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);

    await userEvent.type(screen.getByLabelText(/public username/i), 'newuser');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'Password123!');
    await userEvent.type(screen.getByLabelText(/confirm password/i), 'Password123!');
    await userEvent.click(screen.getByTestId('stepper-submit-button'));

    await waitFor(() => {
      expect(mutateSpy).toHaveBeenCalled();
    });

    expect(screen.queryByText('Enter a valid email address.')).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith(CheckoutPageRoute.AccountDetails);
  });
});

// ---------------------------------------------------------------------------
// registerMutation.onSuccess – registration tracking event
// ---------------------------------------------------------------------------

describe('PlanDetailsPage – registerMutation tracking event', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(QueryClient.prototype, 'invalidateQueries').mockResolvedValue(undefined as any);
    jest.spyOn(QueryClient.prototype, 'fetchQuery').mockResolvedValue(undefined as any);
    jest.spyOn(QueryClient.prototype, 'removeQueries').mockImplementation(() => undefined);

    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: { quantity: { min: 5, max: 30 } },
    });

    const { useRecaptchaToken } = jest.requireMock('@/components/app/data');
    (useRecaptchaToken as jest.Mock).mockReturnValue(
      { getToken: jest.fn().mockResolvedValue('test-token'), isLoading: false, isReady: true },
    );

    setupBFFContextMock();

    checkoutFormStore.setState((state: any) => ({
      ...state,
      formData: {
        ...state.formData,
        [DataStoreKey.PlanDetails]: {
          adminEmail: 'newuser@example.com',
          fullName: 'New User',
          country: 'US',
          quantity: 10,
        },
      },
    }));
  });

  it('sends CHECKOUT_REGISTRATION_SUCCESS tracking event after successful registration', async () => {
    enableCheckoutEventsV2();
    const { sendTrackEvent } = await import('@edx/frontend-platform/analytics');

    const useRegisterMutationMock = (await import('@/components/app/data/hooks/useRegisterMutation')).default as jest.Mock;
    const useCreateCheckoutIntentMutationMock = (await import('@/components/app/data/hooks/useCreateCheckoutIntentMutation')).default as jest.Mock;

    useRegisterMutationMock.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    useCreateCheckoutIntentMutationMock.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);

    await userEvent.type(screen.getByLabelText(/public username/i), 'newuser');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'Password123!');
    await userEvent.type(screen.getByLabelText(/confirm password/i), 'Password123!');
    await userEvent.click(screen.getByTestId('stepper-submit-button'));

    await waitFor(() => {
      expect(sendTrackEvent).toHaveBeenCalledWith(
        EVENT_NAMES.SUBSCRIPTION_CHECKOUT.CHECKOUT_REGISTRATION_SUCCESS,
        expect.objectContaining({
          plan_type: PLAN_TYPE.TEAMS,
        }),
      );
    });

    await expectLogistrationEvent(EVENT_NAMES.CHECKOUT.ACCOUNT_CREATED, ['newuser@example.com', 'New User', 'newuser']);
    await expectIdentifiedBefore(EVENT_NAMES.CHECKOUT.ACCOUNT_CREATED);
  });

  it('catches and logs tracking event error without breaking navigation', async () => {
    const { logError } = await import('@edx/frontend-platform/logging');
    const { sendTrackEvent } = await import('@edx/frontend-platform/analytics');
    // Only throw for the registration success event; let field-blur tracking pass through
    (sendTrackEvent as jest.Mock).mockImplementation((eventName: string) => {
      if (eventName === EVENT_NAMES.SUBSCRIPTION_CHECKOUT.CHECKOUT_REGISTRATION_SUCCESS) {
        throw new Error('tracking boom');
      }
    });

    const useRegisterMutationMock = (await import('@/components/app/data/hooks/useRegisterMutation')).default as jest.Mock;
    const useCreateCheckoutIntentMutationMock = (await import('@/components/app/data/hooks/useCreateCheckoutIntentMutation')).default as jest.Mock;

    useRegisterMutationMock.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    useCreateCheckoutIntentMutationMock.mockImplementation(({ onSuccess }: any) => ({
      mutate: jest.fn(() => onSuccess?.()),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute(CheckoutPageRoute.PlanDetailsRegister);

    await userEvent.type(screen.getByLabelText(/public username/i), 'newuser');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'Password123!');
    await userEvent.type(screen.getByLabelText(/confirm password/i), 'Password123!');
    await userEvent.click(screen.getByTestId('stepper-submit-button'));

    await waitFor(() => {
      expect(logError).toHaveBeenCalledWith(
        'Failed to send registration success tracking event',
        expect.any(Error),
      );
    });

    // Navigation still proceeds despite tracking failure
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(CheckoutPageRoute.AccountDetails);
    });
  });
});

// ---------------------------------------------------------------------------
// createCheckoutIntentMutation – onError paths
// ---------------------------------------------------------------------------

describe('PlanDetailsPage – createCheckoutIntentMutation error paths', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    (useFormValidationConstraints as jest.Mock).mockReturnValue({
      data: { quantity: { min: 5, max: 30 } },
    });

    setupBFFContextMock();

    checkoutFormStore.setState((state: any) => ({
      ...state,
      formData: {
        ...state.formData,
        [DataStoreKey.PlanDetails]: {
          adminEmail: 'admin@example.com',
          fullName: 'Admin User',
          country: 'US',
          quantity: 10,
        },
      },
    }));
  });

  it('sets quantity field error when server returns quantity errorCode', async () => {
    enableCheckoutEventsV2();
    const useCreateCheckoutIntentMutationMock = (await import('@/components/app/data/hooks/useCreateCheckoutIntentMutation')).default as jest.Mock;

    useCreateCheckoutIntentMutationMock.mockImplementation(({ onError }: any) => ({
      mutate: jest.fn(() => onError?.({ quantity: { errorCode: 'quantity_exceeds_limit' } })),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute(CheckoutPageRoute.PlanDetails, { config: {}, authenticatedUser: { userId: 1 } });

    await userEvent.click(screen.getByTestId('stepper-submit-button'));

    await waitFor(() => {
      expect(screen.getByText('quantity_exceeds_limit')).toBeInTheDocument();
    });
    // A failed submission must not count as completing the step.
    expect(await countTrackEvents(EVENT_NAMES.CHECKOUT.STEP_COMPLETED_PLAN_DETAILS)).toBe(0);
  });

  it('sets root server error when checkout intent fails with a non-object error', async () => {
    const useCreateCheckoutIntentMutationMock = (await import('@/components/app/data/hooks/useCreateCheckoutIntentMutation')).default as jest.Mock;
    const mutateSpy = jest.fn();

    useCreateCheckoutIntentMutationMock.mockImplementation(({ onError }: any) => ({
      mutate: mutateSpy.mockImplementation(() => onError?.(null)),
      isPending: false,
      isSuccess: false,
      isError: false,
    }));

    renderStepperRoute(CheckoutPageRoute.PlanDetails, { config: {}, authenticatedUser: { userId: 1 } });

    await userEvent.click(screen.getByTestId('stepper-submit-button'));

    await waitFor(() => expect(mutateSpy).toHaveBeenCalled());
    // Navigation must not have occurred
    expect(mockNavigate).not.toHaveBeenCalledWith(CheckoutPageRoute.AccountDetails);
  });
});
