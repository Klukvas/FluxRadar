import { seoTech016RenderResources } from './seo-tech-016.js';
import { seoOnpage007Viewport } from './seo-onpage-007.js';
import { seoTech015SearchRobots } from './seo-tech-015.js';
// SEO-модуль rules-mvp-0.1 (T-08): технические, on-page, structured data и
// social preview правила. Порядок — по реестру contracts.
// Порядок — по ruleId реестра; движок сохраняет его в результатах.

import type { Rule } from '../engine/types.js';
import { seoAdv001LocalContacts } from './local-contacts.js';
import { seoStruct003LocalBusiness, seoStruct004LocalReviews } from './local-schema.js';
import { seoOnpage001Title } from './seo-onpage-001.js';
import { seoOnpage002MetaDescription } from './seo-onpage-002.js';
import { seoOnpage003Headings } from './seo-onpage-003.js';
import { seoOnpage004DuplicateTitle } from './seo-onpage-004.js';
import { seoOnpage005ImageAlt } from './seo-onpage-005.js';
import { seoOnpage006DuplicateMetaDescription } from './seo-onpage-006.js';
import { seoTech001RobotsTxt } from './seo-tech-001.js';
import { seoTech002Sitemap } from './seo-tech-002.js';
import { seoTech003HttpStatus } from './seo-tech-003.js';
import { seoTech004Canonical } from './seo-tech-004.js';
import { seoTech005RedirectChains } from './seo-tech-005.js';
import { seoTech006BrokenLinks } from './seo-tech-006.js';
import { seoTech007DuplicateUrls } from './seo-tech-007.js';
import { seoTech008Noindex } from './seo-tech-008.js';
import { seoTech009OrphanPages } from './seo-tech-009.js';
import { seoTech010DeepPages } from './seo-tech-010.js';
import { seoTech011WeaklyLinkedPages } from './seo-tech-011.js';
import { seoTech013MixedContent } from './seo-tech-013.js';
import { seoSocial002PlaceholderProfile } from './social-002.js';
import { seoSocial001Preview } from './social-preview.js';
import { seoStruct001JsonLdSyntax, seoStruct002JsonLdCompleteness } from './structured-data.js';

export const SEO_RULES: readonly Rule[] = [
  seoTech016RenderResources,
  seoOnpage007Viewport,
  seoTech015SearchRobots,
  seoTech001RobotsTxt,
  seoTech002Sitemap,
  seoTech003HttpStatus,
  seoTech004Canonical,
  seoTech005RedirectChains,
  seoTech006BrokenLinks,
  seoTech007DuplicateUrls,
  seoTech008Noindex,
  seoTech009OrphanPages,
  seoTech010DeepPages,
  seoTech011WeaklyLinkedPages,
  seoTech013MixedContent,
  seoOnpage001Title,
  seoOnpage002MetaDescription,
  seoOnpage003Headings,
  seoOnpage004DuplicateTitle,
  seoOnpage005ImageAlt,
  seoOnpage006DuplicateMetaDescription,
  seoStruct001JsonLdSyntax,
  seoStruct002JsonLdCompleteness,
  seoSocial001Preview,
  seoSocial002PlaceholderProfile,
  seoAdv001LocalContacts,
  seoStruct003LocalBusiness,
  seoStruct004LocalReviews,
];
