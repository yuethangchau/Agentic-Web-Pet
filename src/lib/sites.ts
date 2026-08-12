import type { PetAccessory, PetTrait, SiteCategory } from './types';

/**
 * What kind of place the pet thinks you are in. Categories drive flavour only —
 * costume, dialogue and which trait grows — while `focusSites`/`distractSites`
 * in settings remain what actually moves the vitals.
 */
const CATEGORY_SITES: Record<Exclude<SiteCategory, 'social' | 'neutral'>, string[]> = {
  academic: [
    'arxiv.org', 'scholar.google.com', 'jstor.org', 'nature.com', 'science.org',
    'sciencedirect.com', 'pubmed.ncbi.nlm.nih.gov', 'ncbi.nlm.nih.gov', 'acm.org',
    'ieee.org', 'springer.com', 'researchgate.net', 'biorxiv.org', 'ssrn.com'
  ],
  learning: [
    'coursera.org', 'khanacademy.org', 'udemy.com', 'edx.org', 'duolingo.com',
    'brilliant.org', 'w3schools.com', 'freecodecamp.org', 'codecademy.com',
    'pluralsight.com', 'exercism.org'
  ],
  cyber: [
    'github.com', 'gitlab.com', 'stackoverflow.com', 'developer.mozilla.org',
    'npmjs.com', 'pypi.org', 'crates.io', 'news.ycombinator.com', 'leetcode.com',
    'codepen.io', 'replit.com', 'vercel.com', 'docs.rs', 'godbolt.org'
  ],
  chef: [
    'allrecipes.com', 'seriouseats.com', 'bonappetit.com', 'food.com', 'foodnetwork.com',
    'epicurious.com', 'budgetbytes.com', 'tasty.co', 'delish.com', 'kingarthurbaking.com',
    'smittenkitchen.com', 'cooking.nytimes.com'
  ],
  news: [
    'bbc.com', 'bbc.co.uk', 'reuters.com', 'apnews.com', 'nytimes.com', 'theguardian.com',
    'washingtonpost.com', 'economist.com', 'ft.com', 'bloomberg.com', 'npr.org',
    'aljazeera.com', 'wikipedia.org'
  ],
  shopping: [
    'amazon.com', 'ebay.com', 'etsy.com', 'aliexpress.com', 'temu.com', 'walmart.com',
    'target.com', 'bestbuy.com', 'ikea.com', 'asos.com', 'zalando.com', 'shein.com',
    'wayfair.com', 'newegg.com'
  ]
};

/** Longest-suffix wins, so `cooking.nytimes.com` beats plain `nytimes.com`. */
export function categorize(host: string, socialSites: string[]): SiteCategory {
  if (!host) return 'neutral';

  let best: SiteCategory = 'neutral';
  let bestLength = 0;
  const consider = (site: string, category: SiteCategory): void => {
    if (!site || site.length <= bestLength) return;
    if (host === site || host.endsWith(`.${site}`)) {
      best = category;
      bestLength = site.length;
    }
  };

  for (const [category, sites] of Object.entries(CATEGORY_SITES)) {
    for (const site of sites) consider(site, category as SiteCategory);
  }
  for (const site of socialSites) consider(site, 'social');
  return best;
}

export const CATEGORY_ACCESSORY: Record<SiteCategory, PetAccessory> = {
  cyber: 'visor',
  chef: 'chef',
  news: 'glasses',
  academic: 'glasses',
  learning: 'grad',
  shopping: 'pirate',
  social: 'none',
  neutral: 'none'
};

export const CATEGORY_TRAIT: Partial<Record<SiteCategory, PetTrait>> = {
  cyber: 'cyber',
  chef: 'chef',
  news: 'wisdom',
  academic: 'wisdom',
  learning: 'wisdom'
};

export const CATEGORY_LINES: Partial<Record<SiteCategory, string[]>> = {
  cyber: ['Ooh, code. My favourite.', 'Compiling something good?', 'Ship it.'],
  chef: ['Are we cooking? Can I help?', 'I will supervise the tasting.', 'Smells great from here.'],
  news: ['Reading the news. Deep breaths.', 'Just the headlines, maybe.', 'Wise of you to check the source.'],
  academic: ['This paper is… very… long… zzz', 'Wake me at the conclusion.', 'Peer reviewed and nap approved.'],
  learning: ['Class is in session!', 'Learning something new. Love that.', 'Top of the class.'],
  shopping: ['Arrr, spending doubloons?', 'Do we need it, though?', 'Add to cart… or walk away?']
};

/** Which trait leads, and what to call the pet when it does. */
export const TRAIT_TITLE: Record<PetTrait, string> = {
  cyber: 'Circuit Sprite',
  chef: 'Kitchen Gremlin',
  wisdom: 'Reading Owl',
  zen: 'Calm Keeper'
};
