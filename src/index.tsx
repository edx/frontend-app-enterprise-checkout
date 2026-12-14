import { APP_INIT_ERROR, APP_READY, initialize, mergeConfig, subscribe } from '@edx/frontend-platform';
import { IntlProvider } from '@edx/frontend-platform/i18n';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import App from '@/components/app/App';
import { CheckoutSegmentAnalyticsService } from '@/utils/checkoutAnalyticsService';

import { ErrorPage } from './components/ErrorPage';
import './index.scss';
import messages from './i18n';

const container = document.getElementById('root');
// @ts-ignore
const root = createRoot(container);

subscribe(APP_READY, () => {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});

subscribe(APP_INIT_ERROR, (error) => {
  root.render(
    <StrictMode>
      <IntlProvider>
        <BrowserRouter>
          <ErrorPage message={error.message} />
        </BrowserRouter>
      </IntlProvider>
    </StrictMode>,
  );
});

initialize({
  handlers: {
    config: () => {
      mergeConfig({
        ENTERPRISE_ACCESS_BASE_URL: process.env.ENTERPRISE_ACCESS_BASE_URL || null,
        ENTERPRISE_ADMIN_PORTAL_URL: process.env.ENTERPRISE_ADMIN_PORTAL_URL || null,
        ENTERPRISE_LEARNER_PORTAL_URL: process.env.ENTERPRISE_LEARNER_PORTAL_URL || null,
        PUBLISHABLE_STRIPE_API_KEY: process.env.PUBLISHABLE_STRIPE_API_KEY || null,
        TERMS_OF_SERVICE_URL: process.env.TERMS_OF_SERVICE_URL || null,
        PRIVACY_POLICY_URL: process.env.PRIVACY_POLICY_URL || null,
        ENTERPRISE_PRODUCT_DESCRIPTIONS_AND_TERMS_URL:
          process.env.ENTERPRISE_PRODUCT_DESCRIPTIONS_AND_TERMS_URL || null,
        ENTERPRISE_SALES_TERMS_AND_CONDITIONS_URL: process.env.ENTERPRISE_SALES_TERMS_AND_CONDITIONS_URL || null,
        COMPARE_ENTERPRISE_PLANS_URL:
          process.env.COMPARE_ENTERPRISE_PLANS_URL || 'https://business.edx.org/course-library-compare-plans/',
        CONTACT_SUPPORT_URL: process.env.CONTACT_SUPPORT_URL || null,
        RECAPTCHA_SITE_KEY_WEB: process.env.RECAPTCHA_SITE_KEY_WEB || null,
        // Maintenance flags
        IS_MAINTENANCE_ALERT_ENABLED: process.env.IS_MAINTENANCE_ALERT_ENABLED || null,
        MAINTENANCE_ALERT_MESSAGE: process.env.MAINTENANCE_ALERT_MESSAGE || null,
        MAINTENANCE_ALERT_START_TIMESTAMP: process.env.MAINTENANCE_ALERT_START_TIMESTAMP || null,
        MAINTENANCE_ALERT_END_TIMESTAMP: process.env.MAINTENANCE_ALERT_END_TIMESTAMP || null,

        // Feature flags
        FEATURE_SELF_SERVICE_PURCHASING: process.env.FEATURE_SELF_SERVICE_PURCHASING || null,
        FEATURE_SELF_SERVICE_PURCHASING_KEY: process.env.FEATURE_SELF_SERVICE_PURCHASING_KEY || null,

        FEATURE_SELF_SERVICE_ESSENTIALS: process.env.FEATURE_SELF_SERVICE_ESSENTIALS || null,
        FEATURE_SELF_SERVICE_ESSENTIALS_KEY: process.env.FEATURE_SELF_SERVICE_ESSENTIALS_KEY || null,

        FEATURE_SELF_SERVICE_SITE_KEY: process.env.FEATURE_SELF_SERVICE_SITE_KEY || null,
        FEATURE_SSP_CHECKOUT_SEGMENT_EVENTS_V2: process.env.FEATURE_SSP_CHECKOUT_SEGMENT_EVENTS_V2 || null,

        ESSENTIALS_PRODUCT_URL: process.env.ESSENTIALS_PRODUCT_URL || null,
        TEAMS_PRODUCT_URL: process.env.TEAMS_PRODUCT_URL || null,
      });
    },
  },
  messages,
  // Keeps Segment on for anonymous users; see CheckoutSegmentAnalyticsService.
  analyticsService: CheckoutSegmentAnalyticsService,
  // We don't require authenticated users so that we can perform our own auth redirect to a proxy login that depends on
  // the route, rather than the LMS like frontend-platform does.
  requireAuthenticatedUser: false,
  // Hydrate extra user info from edxapp accounts API for keys not in the JWT. This is
  // especially useful for the "country" key which helps us populate checkout state.
  hydrateAuthenticatedUser: true,
});
export { SubmitCallbacks } from '@/constants/checkout';
export { DataStoreKey } from '@/constants/checkout';
export { authenticatedSteps } from '@/constants/checkout';
