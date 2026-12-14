import { AuthenticatedPageRoute, PageWrap } from '@edx/frontend-platform/react';
import { QueryClient } from '@tanstack/react-query';
import { Suspense } from 'react';
import { RouteObject, useParams } from 'react-router';
import { Navigate, useLocation } from 'react-router-dom';

import Layout from '@/components/app/Layout';
import Root from '@/components/app/Root';
import AppShell from '@/components/app/routes/AppShell';
import { makeCheckoutStepperLoader, makeRootLoader } from '@/components/app/routes/loaders';
import RouterFallback from '@/components/app/routes/RouterFallback';
import CheckoutPage from '@/components/checkout-page/CheckoutPage';
import AcademicSelection from '@/components/essentials-page/AcademicSelection';
import { authenticatedSteps, CheckoutStepKey, EssentialsStepKey } from '@/constants/checkout';

import { ErrorPage, RouteErrorPage } from './components/ErrorPage';

/**
 * Returns the route loader function if a queryClient is available; otherwise, returns null.
 */
export function getRouteLoader(makeRouteLoaderFn: MakeRouteLoaderFunction, queryClient?: QueryClient) {
  if (!queryClient) {
    return undefined;
  }
  return makeRouteLoaderFn(queryClient);
}

const StepWrapper = () => {
  const { step } = useParams<{ step: AuthStep }>();

  return authenticatedSteps.includes(step as AuthStep)
    ? (
      <AuthenticatedPageRoute>
        <CheckoutPage />
      </AuthenticatedPageRoute>
    )
    : <CheckoutPage />;
};

const EssentialsIndexRedirect = () => {
  const { search } = useLocation();
  return <Navigate to={{ pathname: EssentialsStepKey.PlanDetails, search }} replace />;
};

// @ts-ignore
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function getCheckoutRoutes(queryClient: QueryClient) {
  const checkoutChildRoutes: RouteObject[] = [
    {
      path: '/:step?',
      loader: getRouteLoader(makeCheckoutStepperLoader, queryClient),
      element: (
        <PageWrap>
          <StepWrapper />
        </PageWrap>
      ),
    },
    {
      path: '/:step/:substep',
      loader: getRouteLoader(makeCheckoutStepperLoader, queryClient),
      element: (
        <PageWrap>
          <StepWrapper />
        </PageWrap>
      ),
    },
    {
      index: true,
      element: <Navigate to={CheckoutStepKey.PlanDetails} replace />,
    },
  ];
  const checkoutRoutes: RouteObject[] = [
    {
      path: '/',
      loader: getRouteLoader(makeRootLoader, queryClient),
      element: <Layout />,
      children: checkoutChildRoutes,
      shouldRevalidate: ({ currentUrl, nextUrl, defaultShouldRevalidate }) => {
        // If the pathname changed, we should revalidate
        if (currentUrl.pathname !== nextUrl.pathname) {
          return true;
        }

        // If the pathname didn't change, fallback to the default behavior
        return defaultShouldRevalidate;
      },
    },
  ];
  return checkoutRoutes;
}

/**
 * Returns the routes for the application.
 */
export function getRoutes(queryClient: QueryClient) {
  const checkoutRoutes = getCheckoutRoutes(queryClient);
  const routes: RouteObject[] = [
    {
      element: (
        <PageWrap>
          <AppShell />
        </PageWrap>
      ),
      loader: getRouteLoader(makeRootLoader, queryClient),
      shouldRevalidate: ({ currentUrl, nextUrl, defaultShouldRevalidate }) => {
        if (currentUrl.pathname !== nextUrl.pathname) {
          return true;
        }

        return defaultShouldRevalidate;
      },
      errorElement: <RouteErrorPage message="errorBoundary" />,
      children: [
        {
          path: 'essentials',
          element: (
            <PageWrap>
              <Suspense fallback={<RouterFallback />}>
                <Layout />
              </Suspense>
            </PageWrap>
          ),
          children: [
            {
              index: true,
              element: <EssentialsIndexRedirect />,
            },
            {
              path: EssentialsStepKey.AcademicSelection,
              element: (
                <PageWrap>
                  <AcademicSelection />
                </PageWrap>
              ),
            },
            {
              path: ':step',
              loader: getRouteLoader(makeCheckoutStepperLoader, queryClient),
              element: (
                <PageWrap>
                  <StepWrapper />  {/* renders CheckoutPage + Auth wrapper same as checkout */}
                </PageWrap>
              ),
            },
            {
              path: ':step/:substep',
              loader: getRouteLoader(makeCheckoutStepperLoader, queryClient),
              element: (
                <PageWrap>
                  <StepWrapper />
                </PageWrap>
              ),
            },

          ],
        },
        {
          path: 'essentials/*',
          element: <ErrorPage message="notFound" />,
        },
        {
          path: '/',
          loader: getRouteLoader(makeRootLoader, queryClient),
          element: (
            <PageWrap>
              <Suspense fallback={<RouterFallback />}>
                <Root />
              </Suspense>
            </PageWrap>
          ),
          children: checkoutRoutes,
          errorElement: (<RouteErrorPage message="errorBoundary" />),
        },
        {
          path: '*',
          element: (<ErrorPage message="notFound" />),
        }],
    },
  ];

  return { routes };
}
