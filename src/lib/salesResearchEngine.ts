import { sanitizeEmailAddress } from './salesEngine.ts';
import { isDeliverableSellerEmail } from './salesAutopilotEngine.ts';

export type EmailRoleCategory =
  | 'partnerships'
  | 'marketing'
  | 'executive'
  | 'sales'
  | 'general'
  | 'support';

export interface EmailRoleClassification {
  category: EmailRoleCategory;
  roleLabel: string;
  priorityRank: number; // 1 = highest priority to send, 6 = fallback
  recommendedToSend: boolean;
  reason: string;
}

export interface RankedTargetEmail {
  email: string;
  source: 'mailto' | 'webpage' | 'jsonld' | 'search';
  sourceUrl: string;
  domainMatch: boolean;
  category: EmailRoleCategory;
  roleLabel: string;
  priorityRank: number;
  recommendedToSend: boolean;
  reason: string;
}

export interface ProductCategoryOpportunity {
  id: string;
  categoryName: string;
  whyItSellsWell: string;
  typicalPriceRangeInr: string;
  dealConversionPotential: 'very_high' | 'high' | 'medium';
  idealSellerProfile: string;
  exampleProducts: string[];
  searchFocusQuery: string;
}

export type TargetFitTier = 'must_target' | 'strong_fit' | 'secondary';

export interface ResearchedTargetCompany {
  id: string;
  companyName: string;
  websiteUrl: string;
  domain: string;
  category: string;
  heroProducts: string[];
  marketplacePresence: string;
  whyTarget: string;
  idealContactRole: string;
  partnershipAngle: string;
  contactPageUrl?: string;
  crawledPagesCount: number;
  allEmails: RankedTargetEmail[];
  primaryEmail: string;
  primaryEmailRole: string;
  fitScore: number;
  fitTier: TargetFitTier;
  selectionReason: string;
  pitchSubject: string;
  pitchBody: string;
}

export interface CompleteMarketResearchReport {
  id: string;
  generatedAt: string;
  platformName: string;
  platformUrl: string;
  geography: string;
  nicheQuery: string;
  executiveSummary: string;
  productOpportunities: ProductCategoryOpportunity[];
  companies: ResearchedTargetCompany[];
  totalCompaniesFound: number;
  companiesWithVerifiedEmails: number;
  totalVerifiedEmailsFound: number;
  durationMs: number;
}

export interface SellerResearchPreset {
  id: string;
  label: string;
  nicheQuery: string;
  geography: string;
  targetCount: number;
  description: string;
}

export const UNIVERSAL_RESEARCH_PRESETS: SellerResearchPreset[] = [
  {
    id: 'uni_b2b_saas',
    label: 'B2B SaaS & Software Companies',
    nicheQuery:
      'Growing B2B SaaS startups and mid-market software companies (15-200 employees) hiring sales, marketing, or operations teams',
    geography: 'United States',
    targetCount: 8,
    description: 'Finds approachable B2B SaaS buyers with verified founder, growth, and sales contact emails.',
  },
  {
    id: 'uni_ecommerce_d2c',
    label: 'E-commerce & D2C Consumer Brands',
    nicheQuery:
      'Fast-growing direct-to-consumer (D2C) Shopify and online retail brands seeking higher conversion, retention, or distribution partners',
    geography: 'Global',
    targetCount: 8,
    description: 'Discovers active e-commerce brands with partnerships, marketing, and founder emails.',
  },
  {
    id: 'uni_agencies',
    label: 'Marketing, SEO & Digital Agencies',
    nicheQuery:
      'Independent performance marketing, SEO, web design, and creative agencies serving SMB and e-commerce clients',
    geography: 'United States & UK',
    targetCount: 8,
    description: 'Great for B2B tools, white-label services, AI automation, and agency referral partnerships.',
  },
  {
    id: 'uni_local_services',
    label: 'Clinics, Real Estate & Local Services',
    nicheQuery:
      'Multi-location dental clinics, wellness studios, home service businesses, and boutique real estate brokerages',
    geography: 'United States',
    targetCount: 8,
    description: 'Ideal for booking tools, CRM automation, local SEO, AI receptionists, and lead-gen offers.',
  },
  {
    id: 'uni_deals_affiliates',
    label: 'Consumer Product Brands (Affiliate & Deals)',
    nicheQuery:
      'Emerging consumer electronics, home, beauty, and lifestyle brands open to affiliate, coupon, and product feature partnerships',
    geography: 'Global',
    targetCount: 8,
    description: 'For review sites, deal portals, and newsletters pitching direct product features.',
  },
  {
    id: 'uni_creators_media',
    label: 'B2B Newsletters, Podcasts & Communities',
    nicheQuery:
      'Independent tech, finance, SaaS, and e-commerce newsletters and podcasts accepting sponsorships or cross-promotions',
    geography: 'Global',
    targetCount: 8,
    description: 'Finds niche media outlets and newsletter operators for sponsorship or distribution deals.',
  },
];

export const BHARATBAZARO_RESEARCH_PRESETS: SellerResearchPreset[] = [
  {
    id: 'bb_all_winners',
    label: 'BharatBazaro Top Winning Products (All Categories)',
    nicheQuery:
      'High-converting Indian D2C & Amazon India consumer brands (wireless earbuds, smartwatches, kitchen appliances, skincare, smart home gadgets) open to deals & affiliate partnerships',
    geography: 'India',
    targetCount: 8,
    description: 'Finds the highest-converting product categories + top Indian brands selling on Amazon.in & D2C stores.',
  },
  {
    id: 'bb_electronics_audio',
    label: 'Electronics, Audio & Mobile Accessories',
    nicheQuery:
      'Indian D2C audio, TWS earbuds, power banks, chargers, smartwatches & mobile gadget brands selling on Amazon India',
    geography: 'India',
    targetCount: 8,
    description: 'Fast-moving impulse deals with high click-through rates and strong affiliate commissions.',
  },
  {
    id: 'bb_home_kitchen',
    label: 'Home & Kitchen Appliances',
    nicheQuery:
      'Indian home & kitchen appliance, air fryer, mixer grinder, cookware & smart home brands selling on Amazon.in and Flipkart',
    geography: 'India',
    targetCount: 8,
    description: 'High average order value (₹1,500–₹8,000) with repeat festive and family shopping demand.',
  },
  {
    id: 'bb_beauty_grooming',
    label: 'Skincare, Grooming & Personal Care D2C',
    nicheQuery:
      'Indian D2C skincare, men grooming, trimmers, haircare & wellness brands selling on Amazon India and official stores',
    geography: 'India',
    targetCount: 8,
    description: 'Brands actively looking for creator/deal-platform distribution and promo code partnerships.',
  },
  {
    id: 'bb_fitness_nutrition',
    label: 'Fitness, Protein & Sports Accessories',
    nicheQuery:
      'Indian whey protein, health supplements, gym accessories & fitness gear D2C brands selling on Amazon.in',
    geography: 'India',
    targetCount: 8,
    description: 'High repeat purchase frequency with strong brand partnership and coupon programs.',
  },
  {
    id: 'bb_fashion_lifestyle',
    label: 'Bags, Footwear, Watches & Lifestyle',
    nicheQuery:
      'Indian D2C backpacks, travel luggage, sneakers, watches & sunglasses brands selling on Amazon India',
    geography: 'India',
    targetCount: 8,
    description: 'Visual deal-friendly products that perform strongly on product discovery pages.',
  },
];

const ROLE_PATTERNS: Array<{
  category: EmailRoleCategory;
  roleLabel: string;
  priorityRank: number;
  recommendedToSend: boolean;
  reason: string;
  pattern: RegExp;
}> = [
  {
    category: 'partnerships',
    roleLabel: 'Partnerships & Affiliates',
    priorityRank: 1,
    recommendedToSend: true,
    reason: 'Direct decision-maker inbox for affiliate, deal-site, and brand collaborations.',
    pattern:
      /^(partner|partners|partnership|partnerships|affiliate|affiliates|collab|collabs|collaboration|alliances|bd|bizdev|businessdev|associate|associations)([._-]|$)/i,
  },
  {
    category: 'marketing',
    roleLabel: 'Marketing & Brand Growth',
    priorityRank: 2,
    recommendedToSend: true,
    reason: 'Owns product promotion budgets, coupon codes, and external discovery listings.',
    pattern:
      /^(marketing|growth|brand|brands|pr|press|media|influencer|influencers|creator|creators|digital|social|campaigns|promo|promotions|ecom|ecommerce)([._-]|$)/i,
  },
  {
    category: 'executive',
    roleLabel: 'Founder / Leadership',
    priorityRank: 3,
    recommendedToSend: true,
    reason: 'Fastest approval path at agile D2C brands and growing Amazon sellers.',
    pattern: /^(founder|founders|ceo|coo|cmo|director|management|office|team)([._-]|$)/i,
  },
  {
    category: 'sales',
    roleLabel: 'B2B Sales & Wholesale',
    priorityRank: 4,
    recommendedToSend: true,
    reason: 'Handles bulk/channel partnerships and routes deal collaborations internally.',
    pattern:
      /^(sales|business|b2b|wholesale|bulk|corporate|trade|channel|distribution|dealers|enquiry|enquiries|inquiry|inquiries)([._-]|$)/i,
  },
  {
    category: 'general',
    roleLabel: 'General Business Contact',
    priorityRank: 5,
    recommendedToSend: true,
    reason: 'Official company inbox monitored for new business and brand inquiries.',
    pattern: /^(hello|contact|contactus|info|hi|connect|reachus|mail|desk|admin)([._-]|$)/i,
  },
  {
    category: 'support',
    roleLabel: 'Customer Care (Fallback)',
    priorityRank: 6,
    recommendedToSend: false,
    reason: 'Use only if no partnership/marketing email is listed; ask them to forward to Partnerships.',
    pattern: /^(support|care|customercare|help|helpdesk|service|customerservice|feedback|orders|cs)([._-]|$)/i,
  },
];

export function classifyBusinessEmailRole(rawEmail: string): EmailRoleClassification {
  const clean = sanitizeEmailAddress(rawEmail);
  const [local = ''] = clean.split('@');

  for (const rule of ROLE_PATTERNS) {
    if (rule.pattern.test(local)) {
      return {
        category: rule.category,
        roleLabel: rule.roleLabel,
        priorityRank: rule.priorityRank,
        recommendedToSend: rule.recommendedToSend,
        reason: rule.reason,
      };
    }
  }

  // Named person emails (e.g. rohit.sharma@brand.in) are high-signal decision makers
  if (/^[a-z]{2,}\.[a-z]{2,}$/i.test(local)) {
    return {
      category: 'executive',
      roleLabel: 'Named Team Contact',
      priorityRank: 3,
      recommendedToSend: true,
      reason: 'Named individual at the brand—strong direct reply potential.',
    };
  }

  return {
    category: 'general',
    roleLabel: 'Business Contact',
    priorityRank: 5,
    recommendedToSend: true,
    reason: 'Verified public business address on the brand domain.',
  };
}

export interface RawEmailCandidate {
  email: string;
  source: 'mailto' | 'webpage' | 'jsonld' | 'search';
  sourceUrl: string;
}

const SOURCE_WEIGHT: Record<RawEmailCandidate['source'], number> = {
  mailto: 14,
  jsonld: 12,
  webpage: 8,
  search: 5,
};

export function rankAllDiscoveredEmails(
  candidates: RawEmailCandidate[],
  targetDomain: string,
): RankedTargetEmail[] {
  const normDomain = targetDomain.trim().toLowerCase().replace(/^www\./, '');
  const deduped = new Map<string, RankedTargetEmail>();

  for (const cand of candidates) {
    const email = sanitizeEmailAddress(cand.email);
    if (!email || !isDeliverableSellerEmail(email)) continue;

    const [, emailDomain = ''] = email.split('@');
    const domainMatch = Boolean(
      normDomain && (emailDomain === normDomain || emailDomain.endsWith(`.${normDomain}`)),
    );
    const role = classifyBusinessEmailRole(email);

    const existing = deduped.get(email);
    if (!existing || SOURCE_WEIGHT[cand.source] > SOURCE_WEIGHT[existing.source]) {
      deduped.set(email, {
        email,
        source: cand.source,
        sourceUrl: cand.sourceUrl || `https://${normDomain}`,
        domainMatch,
        ...role,
      });
    }
  }

  const ranked = Array.from(deduped.values()).sort((a, b) => {
    // Prefer same-domain emails unless an external email is a direct partnership/marketing inbox
    if (a.domainMatch !== b.domainMatch) {
      return a.domainMatch ? -1 : 1;
    }
    if (a.priorityRank !== b.priorityRank) {
      return a.priorityRank - b.priorityRank;
    }
    return SOURCE_WEIGHT[b.source] - SOURCE_WEIGHT[a.source];
  });

  // If only support/care emails exist, mark the top one as sendable fallback so user isn't stuck
  if (ranked.length > 0 && !ranked.some((r) => r.recommendedToSend)) {
    ranked[0] = {
      ...ranked[0],
      recommendedToSend: true,
      reason: 'Primary verified contact found on site—ask to route to their Partnerships team.',
    };
  }

  return ranked.slice(0, 10);
}

export function scoreSellerTargetFit(params: {
  allEmails: RankedTargetEmail[];
  heroProducts: string[];
  marketplacePresence: string;
  hasContactPage: boolean;
}): { fitScore: number; fitTier: TargetFitTier; selectionReason: string } {
  let score = 45;
  const reasons: string[] = [];

  const bestEmail = params.allEmails[0];
  if (bestEmail) {
    if (bestEmail.priorityRank <= 2) {
      score += 30;
      reasons.push(`Direct ${bestEmail.roleLabel.toLowerCase()} email verified`);
    } else if (bestEmail.priorityRank <= 4) {
      score += 24;
      reasons.push(`${bestEmail.roleLabel} email verified`);
    } else if (bestEmail.priorityRank === 5) {
      score += 18;
      reasons.push('Official business contact verified');
    } else {
      score += 10;
      reasons.push('Support contact available (ask for Partnerships routing)');
    }
    if (bestEmail.domainMatch) {
      score += 5;
    }
  } else {
    score -= 15;
    reasons.push('No public email published yet');
  }

  if (/amazon|flipkart|myntra|nykaa|d2c/i.test(params.marketplacePresence)) {
    score += 12;
    reasons.push('Active marketplace/D2C seller ready for direct product links');
  }
  if (params.heroProducts.length >= 2) {
    score += 5;
  }
  if (params.hasContactPage) {
    score += 3;
  }

  const fitScore = Math.max(20, Math.min(99, Math.round(score)));
  const fitTier: TargetFitTier =
    fitScore >= 80 ? 'must_target' : fitScore >= 62 ? 'strong_fit' : 'secondary';

  return {
    fitScore,
    fitTier,
    selectionReason: reasons.slice(0, 2).join(' · '),
  };
}

function escapeCsvCell(value: string): string {
  const safe = String(value ?? '');
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCompleteResearchCsv(report: CompleteMarketResearchReport): string {
  const headers = [
    'Company Name',
    'Website',
    'Fit Score',
    'Priority Tier',
    'Category',
    'Hero Products to Feature',
    'Recommended Email',
    'Contact Role',
    'All Verified Emails',
    'Marketplace Signal',
    'Why Target',
    'Pitch Subject',
  ];

  const rows = report.companies.map((c) =>
    [
      c.companyName,
      c.websiteUrl,
      String(c.fitScore),
      c.fitTier,
      c.category,
      c.heroProducts.join('; '),
      c.primaryEmail,
      c.primaryEmailRole,
      c.allEmails.map((e) => `${e.email} (${e.roleLabel})`).join(' | '),
      c.marketplacePresence,
      c.whyTarget,
      c.pitchSubject,
    ]
      .map(escapeCsvCell)
      .join(','),
  );

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
}
