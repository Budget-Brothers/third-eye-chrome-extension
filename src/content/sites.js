// Feature 2: shopping detection — one adapter per supported store.
// To add a store: add an adapter here and its URL to manifest.json
// (host_permissions + content_scripts.matches).
//
// NOTE: selectors are best-effort starting points. Retail sites change their
// markup often; verify each one against the live page and adjust.
globalThis.BC_SITES = [
  {
    id: 'amazon',
    name: 'Amazon',
    host: /(^|\.)amazon\.com$/,
    pageType({ pathname: p }) {
      if (/thankyou/i.test(p)) return 'confirmation';
      if (/\/(dp|gp\/product)\//.test(p)) return 'product';
      if (/\/cart/.test(p)) return 'cart';
      if (/\/checkout|\/gp\/buy\//.test(p)) return 'checkout';
      return 'browse';
    },
    productId: (u) => u.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/)?.[1],
    sel: {
      title: '#productTitle',
      price: '#corePrice_feature_div .a-offscreen, #corePriceDisplay_desktop_feature_div .a-offscreen, .a-price .a-offscreen',
      cartTotal: '#sc-subtotal-amount-activecart, #subtotals-marketplace-table .grand-total-price, .grand-total-price',
      addToCart: '#add-to-cart-button, #buy-now-button',
      breadcrumb: '#wayfinding-breadcrumbs_feature_div',
    },
  },
  {
    id: 'walmart',
    name: 'Walmart',
    host: /(^|\.)walmart\.com$/,
    pageType({ pathname: p }) {
      if (/thankyou|order-confirmation/i.test(p)) return 'confirmation';
      if (/^\/ip\//.test(p)) return 'product';
      if (/^\/cart/.test(p)) return 'cart';
      if (/^\/checkout/.test(p)) return 'checkout';
      return 'browse';
    },
    productId: (u) => u.pathname.match(/\/ip\/(?:.*\/)?(\d+)/)?.[1],
    sel: {
      title: 'h1#main-title, h1[itemprop="name"]',
      price: '[itemprop="price"], [data-testid="price-wrap"] span',
      cartTotal: '[data-testid="grand-total-value"], [data-automation-id="pos-grand-total"]',
      addToCart: '[data-automation-id="atc"], button[data-dca-name*="AddToCart" i]',
      breadcrumb: 'nav[aria-label="breadcrumb"]',
    },
  },
  {
    id: 'bestbuy',
    name: 'Best Buy',
    host: /(^|\.)bestbuy\.com$/,
    pageType({ pathname: p }) {
      if (/thank-you|order-confirmation/i.test(p)) return 'confirmation';
      if (/^\/site\/.*\.p$/.test(p) || /^\/product\//.test(p)) return 'product';
      if (/^\/cart/.test(p)) return 'cart';
      if (/^\/checkout/.test(p)) return 'checkout';
      return 'browse';
    },
    productId: (u) => u.searchParams.get('skuId') ?? u.pathname.match(/\/(\d{7,})\.p$/)?.[1],
    sel: {
      title: '.sku-title h1, h1',
      price: '.priceView-customer-price span, [data-testid="customer-price"] span',
      cartTotal: '.price-summary__total-value, .order-summary__total .cash-money',
      addToCart: '.add-to-cart-button, [data-button-state="ADD_TO_CART"]',
      breadcrumb: '[data-testid="breadcrumb"], .c-breadcrumbs',
    },
  },
];
