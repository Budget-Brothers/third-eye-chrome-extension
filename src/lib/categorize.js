// Keyword-based categorizer. Swap for an AI call or merchant database later.

const RULES = [
  ['Groceries', /grocery|groceries|snack|coffee|cereal|pantry|beverage|instacart|whole foods|safeway|trader joe/i],
  ['Electronics', /laptop|phone|headphone|earbud|tv\b|television|monitor|tablet|camera|console|gpu|ssd|charger|electronics|best ?buy|computer/i],
  ['Clothing', /shirt|pants|jeans|dress|shoe|sneaker|jacket|hoodie|clothing|apparel|sock/i],
  ['Home', /furniture|kitchen|bedding|mattress|vacuum|lamp|decor|cookware|appliance|tool|garden/i],
  ['Entertainment', /game|toy|book|movie|music|puzzle|lego|netflix|spotify|steam/i],
];

export function categorize(text = '') {
  for (const [name, re] of RULES) if (re.test(text)) return name;
  return 'Other';
}
