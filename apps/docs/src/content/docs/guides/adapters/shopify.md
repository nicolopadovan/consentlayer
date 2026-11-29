---
title: Shopify Customer Privacy
description: "shopifyCustomerPrivacy() keeps ConsentLayer and Shopify’s Customer Privacy API in agreement."
---

:::note[Prerelease]
The `version`, `asyncConsent` and `asyncVisitorState` options, and the handling
of Shopify's echo described under [Storing the choice](#storing-the-choice), ship in
ConsentLayer 1.6.0, which is in prerelease. Install it with
`npm install consentlayer@next`.
:::

`shopifyCustomerPrivacy()` keeps the instance and Shopify's
Customer Privacy API in agreement. When no choice is stored locally, it reads
the visitor's existing choice from `Shopify.customerPrivacy.currentVisitorConsent()`
at bootstrap. Every choice made through ConsentLayer is written to Shopify with
`setTrackingConsent()`, and Shopify's `visitorConsentCollected` DOM event is
applied back to the instance. The optional `sale_of_data` flag is passed
through in both directions. Turning marketing off does not set it; see
[Known gaps](/guides/roadmap/#known-gaps).

```ts
import { shopifyCustomerPrivacy } from 'consentlayer/adapters/shopify'

createAnalytics({
  providers,
  consent: {
    adapters: [
      shopifyCustomerPrivacy({
        headlessStorefront: { storefrontAccessToken: process.env.NEXT_PUBLIC_SHOPIFY_PUBLIC_ACCESS_TOKEN },
      }),
    ],
  },
})
```

On a Shopify-hosted theme the token is unset and `headlessStorefront` is
ignored; on a headless storefront it is set and the headless options apply.

## Options

| Option               | Type                                                                     | Default               | Description                                                                                                                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `loadFeature`        | `boolean`                                                                | `true`                | Before reading or writing consent, loads Shopify's Customer Privacy script on a headless storefront (when `storefrontAccessToken` is set and `Shopify.customerPrivacy` is missing), then calls `Shopify.loadFeatures([{ name: 'consent-tracking-api', version }])` when available. `false` skips both. |
| `version`            | `string`                                                                 | `'0.2'`               | The version of Shopify's Customer Privacy script, used for the script URL and for `loadFeatures`. Version 0.1 does not expose the visitor tokens that the [`shopify()` provider](/guides/providers/shopify/) sends.                                                                                    |
| `asyncConsent`       | `boolean`                                                                | None                  | Sets `asyncConsent` in `Shopify.customerPrivacy.config` before the script loads. The script then reports `consentStatus` as `'loading'` and then `'loaded'` once it holds the visitor's consent. Hydrogen sets it on headless storefronts.                                                             |
| `asyncVisitorState`  | `boolean`                                                                | None                  | Sets `asyncVisitorState` in `Shopify.customerPrivacy.config` before the script loads. Hydrogen sets it, with `asyncConsent`, on headless storefronts.                                                                                                                                                  |
| `headlessStorefront` | `{ checkoutRootDomain?, storefrontRootDomain?, storefrontAccessToken? }` | None                  | Required off Shopify-hosted themes. Applies only once `storefrontAccessToken` is set, so you can pass the environment variable directly; then passed to `setTrackingConsent` with `headlessStorefront: true`.                                                                                          |
| `canBootstrap`       | `() => boolean`                                                          | None                  | Returning `false` skips reading Shopify's existing choice at bootstrap.                                                                                                                                                                                                                                |
| `document`           | `Document`                                                               | The global `document` | The document to listen on.                                                                                                                                                                                                                                                                             |
| `window`             | `Window`                                                                 | The global `window`   | The window that holds `Shopify`.                                                                                                                                                                                                                                                                       |

Shopify reports consent as strings. `granted`, `allow`, `accepted`, `yes` and
`true` (case-insensitive) map to `true`; any other value maps to `false`. If
Shopify reports no value for any category, the visitor is treated as not
having chosen yet.

On a headless storefront the adapter loads Shopify's script from
`cdn.shopify.com` itself. Its URL is also returned by
`getShopifyCustomerPrivacyScriptUrl(version)`, exported from the same entry
point, for a Content Security Policy or a preload hint. `version` defaults to
`'0.2'`. Shopify's documentation for Liquid themes loads the
API with version `'1.0'`; on a Liquid theme, follow
[Shopify's Customer Privacy API documentation](https://shopify.dev/docs/api/customer-privacy)
for the version to pass.

## Configuration

Shopify's script reads `Shopify.customerPrivacy.config` while it loads. Before
it loads, the adapter writes the options you set into that object:
`asyncConsent` and `asyncVisitorState` as given, and `isHeadless: true` when
`headlessStorefront.storefrontAccessToken` is set. A key that is already in
`config`, such as one your storefront wrote, is kept and not overwritten. The
adapter writes the configuration even when `loadFeature` is `false`.

For a headless storefront that follows Hydrogen's setup:

```ts
shopifyCustomerPrivacy({
  headlessStorefront: { storefrontAccessToken: process.env.NEXT_PUBLIC_SHOPIFY_PUBLIC_ACCESS_TOKEN },
  asyncConsent: true,
  asyncVisitorState: true,
})
```

## Storing the choice

A choice is written with `setTrackingConsent()`, which makes a request to
Shopify. The adapter waits for the request to finish. If Shopify answers with
an error, it is reported to [`onError`](/guides/providers/#errors) with the
scope `consent-adapter`; the choice itself stays stored in ConsentLayer. When
the request completes, Shopify sets `consentStatus` to `'loaded'` and dispatches
`visitorConsentCollected`, which the
[`shopify()` provider](/guides/providers/shopify/#session-tokens) waits for
before its first send.

The `visitorConsentCollected` event that Shopify dispatches while ConsentLayer's
own update is in flight is ignored, because it only echoes the choice that was
just sent. The same event at any other time, such as from Shopify's own banner,
is taken as a new choice.

To send a headless storefront's page views and shopping events to Shopify
Analytics, use the [`shopify()` provider](/guides/providers/shopify/). It reads
the session tokens from the Customer Privacy API this adapter loads.
