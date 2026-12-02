// Feature 2: shopping detection. Amazon is the only supported store.
//
// NOTE: selectors are best-effort starting points. Amazon changes its markup
// often; verify each one against the live page and adjust.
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
      placeOrder: 'input[name="placeYourOrder1"], #submitOrderButtonId, #bottomSubmitOrderButtonId, #placeOrder',
      breadcrumb: '#wayfinding-breadcrumbs_feature_div',
    },
  },
];
