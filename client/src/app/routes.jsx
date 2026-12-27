import { ROLES } from '@annmitra/shared';
import { AppShell } from '../components/layout/AppShell.jsx';
import { AuthLayout } from '../components/layout/AuthLayout.jsx';
import { LoginPage } from '../features/auth/LoginPage.jsx';
import { RegisterPage } from '../features/auth/RegisterPage.jsx';
import {
  CheckEmailPage,
  ForgotPasswordPage,
  ResendVerificationPage,
  ResetPasswordPage,
  VerifyEmailPage,
} from '../features/auth/EmailPages.jsx';
import { ChangePasswordPage, SessionsPage } from '../features/auth/AccountPages.jsx';
import { DashboardPage } from '../dashboards/DashboardPage.jsx';
import { PublicOnly, RequireAuth, RequireRole } from './guards.jsx';
import { ErrorPage, NotFoundPage } from './pages.jsx';

const auth = (element) => <AuthLayout>{element}</AuthLayout>;

/** Load a page on first visit, so the sign-in screens stay small (and the map loads late). */
const lazyPage = (load, name) => async () => ({ Component: (await load())[name] });
const pages = {
  profile: lazyPage(() => import('../features/profile/ProfilePage.jsx'), 'ProfilePage'),
  postFood: lazyPage(() => import('../features/donations/PostFoodPage.jsx'), 'PostFoodPage'),
  organization: lazyPage(
    () => import('../features/organizations/OrganizationPage.jsx'),
    'OrganizationPage',
  ),
  verification: lazyPage(
    () => import('../features/verification/VolunteerVerificationPage.jsx'),
    'VolunteerVerificationPage',
  ),
  queue: lazyPage(
    () => import('../features/admin/VerificationQueuePage.jsx'),
    'VerificationQueuePage',
  ),
  orgReview: lazyPage(() => import('../features/admin/ReviewPages.jsx'), 'OrganizationReviewPage'),
  volunteerReview: lazyPage(
    () => import('../features/admin/ReviewPages.jsx'),
    'VolunteerReviewPage',
  ),
  settings: lazyPage(() => import('../features/admin/SettingsPage.jsx'), 'SettingsPage'),
  myDonations: lazyPage(
    () => import('../features/donations/MyDonationsPage.jsx'),
    'MyDonationsPage',
  ),
  offers: lazyPage(() => import('../features/offers/OffersPage.jsx'), 'OffersPage'),
  allocation: lazyPage(() => import('../features/offers/AllocationPage.jsx'), 'AllocationPage'),
  foodSafetyRules: lazyPage(
    () => import('../features/donations/FoodSafetyRulesPage.jsx'),
    'FoodSafetyRulesPage',
  ),
};

/** All routes (PHASE-2 §5, PHASE-3 §5). Role gates are navigation only. */
export const routes = [
  {
    errorElement: <ErrorPage />,
    children: [
      {
        element: <PublicOnly />,
        children: [
          { path: '/login', element: auth(<LoginPage />) },
          { path: '/register', element: auth(<RegisterPage />) },
          { path: '/forgot-password', element: auth(<ForgotPasswordPage />) },
        ],
      },
      // Email links work whether or not this browser is signed in.
      { path: '/check-email', element: auth(<CheckEmailPage />) },
      { path: '/verify-email', element: auth(<VerifyEmailPage />) },
      { path: '/resend-verification', element: auth(<ResendVerificationPage />) },
      { path: '/reset-password', element: auth(<ResetPasswordPage />) },
      {
        element: <RequireAuth />,
        children: [
          {
            element: <AppShell />,
            children: [
              { path: '/', element: <DashboardPage /> },
              { path: '/profile', lazy: pages.profile },
              { path: '/sessions', element: <SessionsPage /> },
              { path: '/security', element: <ChangePasswordPage /> },
              {
                // Fail-closed (owner-approved 2026-12-22): renders the form, never sends it.
                element: <RequireRole roles={[ROLES.DONOR]} />,
                children: [{ path: '/donations/new', lazy: pages.postFood }],
              },
              {
                element: <RequireRole roles={[ROLES.NGO, ROLES.PARTNER, ROLES.DONOR]} />,
                children: [{ path: '/organization', lazy: pages.organization }],
              },
              {
                element: <RequireRole roles={[ROLES.DONOR]} />,
                children: [{ path: '/donations/mine', lazy: pages.myDonations }],
              },
              {
                element: <RequireRole roles={[ROLES.NGO]} />,
                children: [{ path: '/offers', lazy: pages.offers }],
              },
              {
                element: <RequireRole roles={[ROLES.VOLUNTEER]} />,
                children: [{ path: '/verification', lazy: pages.verification }],
              },
              {
                element: <RequireRole roles={[ROLES.ADMIN]} />,
                children: [
                  { path: '/admin/verifications', lazy: pages.queue },
                  { path: '/admin/organizations/:id', lazy: pages.orgReview },
                  { path: '/admin/volunteers/:id', lazy: pages.volunteerReview },
                  { path: '/admin/settings', lazy: pages.settings },
                  { path: '/admin/food-safety-rules', lazy: pages.foodSafetyRules },
                  { path: '/admin/allocation', lazy: pages.allocation },
                ],
              },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
];
