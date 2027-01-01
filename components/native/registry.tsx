import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import PdfQuizGeneratorPage from "./PdfQuizGeneratorPage";
import VocabularyQuizGeneratorPage from "./VocabularyQuizGeneratorPage";
import FillInTheBlankQuizGeneratorPage from "./FillInTheBlankQuizGeneratorPage";
import TrueFalseQuizGeneratorPage from "./TrueFalseQuizGeneratorPage";
import MatchingQuizGeneratorPage from "./MatchingQuizGeneratorPage";
import AboutPage from "./AboutPage";
import ContactPage from "./ContactPage";
import { CookiesPage } from "./LegalPage";
import PricingPage from "./PricingPage";
import { PrivacyPage } from "./LegalPage";
import { RefundPage } from "./LegalPage";
import { RefundsPage } from "./LegalPage";
import { TermsPage } from "./LegalPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/pdf-quiz-generator/": PdfQuizGeneratorPage,
  "/vocabulary-quiz-generator/": VocabularyQuizGeneratorPage,
  "/fill-in-the-blank-quiz-generator/": FillInTheBlankQuizGeneratorPage,
  "/true-false-quiz-generator/": TrueFalseQuizGeneratorPage,
  "/new-page/": MatchingQuizGeneratorPage,
  "/about/": AboutPage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund/": RefundPage,
  "/refunds/": RefundsPage,
  "/terms/": TermsPage,
};

