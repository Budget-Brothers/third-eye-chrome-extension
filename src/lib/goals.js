// Takes the "What should Finance Bro know?" text from the Budget tab and works
// out which products it covers. It's just keywords, no AI.
//
// Each group has two patterns. `mentions` is checked against what the user
// wrote. `products` is checked against the product title and breadcrumb.
const GROUPS = [
  {
    id: 'electronics',
    mentions: /\b(gadgets?|electronics?|tech|headphones?|earbuds?|phones?|laptops?|tablets?|computers?|keyboards?|monitors?|cameras?|speakers?|smart ?watch(?:es)?|tvs?|chargers?)\b/i,
    products: /electronics|headphone|earbud|earphone|cell phones?|smartphone|laptop|tablet|computer|keyboard|monitor|camera|speaker|smart ?watch|television|\btvs?\b|charger|usb|bluetooth|gadget/i,
  },
  {
    id: 'clothing',
    mentions: /\b(cloth(?:es|ing)|apparel|fashion|outfits?|shoes?|sneakers?|shirts?|dress(?:es)?|jackets?|hoodies?|jeans|jewelry)\b/i,
    products: /clothing|apparel|fashion|shoes?\b|sneaker|shirt|\btees?\b|dress|jacket|hoodie|jeans|pants|sweater|jewelry/i,
  },
  {
    id: 'novelty',
    mentions: /\b(novelt(?:y|ies)|gag gifts?|gimmicks?|knick-?knacks?|trinkets?|collectibles?|junk)\b/i,
    products: /novelty|gag gift|prank|collectible|figurine|funko|fidget|finger (?:puppet|caps?)|squishy/i,
  },
  {
    id: 'games',
    mentions: /\b(games?|gaming|consoles?|playstation|xbox|nintendo)\b/i,
    products: /video games?|board games?|gaming|playstation|\bps[45]\b|xbox|nintendo|controller/i,
  },
  {
    id: 'toys',
    mentions: /\b(toys?|lego|plushies?|action figures?)\b/i,
    products: /toys? & games|\btoys?\b|lego|plush|action figure|playset/i,
  },
  {
    id: 'home',
    mentions: /\b(home ?decor|decor|furniture|kitchen (?:stuff|gadgets?|tools?)|candles?|organizers?)\b/i,
    products: /home & kitchen|furniture|decor|candle|organizer|cookware|bedding/i,
  },
  {
    id: 'beauty',
    mentions: /\b(beauty|makeup|skin ?care|cosmetics?|perfumes?|fragrances?)\b/i,
    products: /beauty|makeup|skin ?care|cosmetic|perfume|fragrance|serum|moisturizer/i,
  },
  {
    id: 'books',
    mentions: /\b(books?|novels?|manga|comics?)\b/i,
    products: /\bbooks?\b|paperback|hardcover|kindle edition|manga|comic/i,
  },
  {
    id: 'snacks',
    mentions: /\b(snacks?|candy|sweets|junk food|chips|soda|energy drinks?)\b/i,
    products: /snack|candy|chocolate|cookies?|chips|soda|energy drink/i,
  },
  {
    id: 'fitness',
    mentions: /\b(fitness|gym|workout|supplements?|protein)\b/i,
    products: /sports & outdoors|fitness|workout|dumbbell|yoga|supplement|protein powder/i,
  },
];

// Filler words from the goal text that we shouldn't match on.
const STOP = new Set(`about after again also always around because been before being best both buying cant cost dont
  each even ever every from have having into just keep keeps kind less like lots many maybe money month more most much
  myself need needs never only online other over overall really save saving should some spend spending stop stuff than
  that their them then there these they thing things this those though through time total trip trying under until very
  want wants week weekly what when where which while will with without would year your amazon budget goal goals item
  items order orders purchase purchases shopping impulse cheap expensive random useless daily monthly`.split(/\s+/));

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Categories found in the goal text, as [{ id, term }]. `term` is the word the user wrote.
export function parseGoals(goalText = '') {
  const found = [];
  for (const group of GROUPS) {
    const m = goalText.match(group.mentions);
    if (m) found.push({ id: group.id, term: m[0].toLowerCase() });
  }
  return found;
}

// Is this product something the user wants to cut back on?
// productText is the title plus breadcrumb. Returns { matched, category, term }.
export function matchProduct(goalText = '', productText = '') {
  if (!goalText.trim() || !productText.trim()) return { matched: false };

  const goals = parseGoals(goalText);
  for (const { id, term } of goals) {
    if (GROUPS.find((g) => g.id === id).products.test(productText)) return { matched: true, category: id, term };
  }

  // No category matched, so look for the user's own words, like "mugs".
  const covered = new Set(goals.map((g) => g.term));
  for (const word of goalText.toLowerCase().match(/[a-z]{4,}/g) ?? []) {
    if (STOP.has(word) || covered.has(word)) continue;
    // Drop the plural ending and match whole words only.
    const stems = [word.replace(/s$/, '')];
    if (/es$/.test(word) && word.length >= 6) stems.push(word.slice(0, -2));
    for (const stem of stems) {
      if (new RegExp(`\\b${escapeRe(stem)}(?:e?s)?\\b`, 'i').test(productText)) {
        return { matched: true, category: null, term: word };
      }
    }
  }
  return { matched: false };
}
