---
'consentlayer': patch
---

Send Shopify's visitor tokens with the first `shopify()` page view. `shopifyCustomerPrivacy()` now loads version 0.2 of Shopify's Customer Privacy API by default, the first version that exposes the tokens, and takes new `version`, `asyncConsent` and `asyncVisitorState` options. It writes them, and `isHeadless` for headless storefronts, into `Shopify.customerPrivacy.config` before the script loads, and its `apply` now resolves only after `setTrackingConsent` completes, reporting an error to `onError`. `shopify()` holds its first send until Shopify's script has loaded the visitor's consent and allows analytics processing, or for at most the new `customerPrivacyTimeout` option (3000 ms by default, `0` to send without waiting). Set it to `0` if your storefront does not use the Customer Privacy API.
