---
title: Shopify Analytics
description: "shopify() sends a headless storefront's page views and shopping events to Shopify Analytics, after analytics consent."
---

:::note[Prerelease]
`shopify()` ships in ConsentLayer 1.6.0, which is in prerelease. Install it
with `npm install consentlayer@next`; `consentlayer@latest` (1.5.1) does not
include it.
:::

`shopify()` from `consentlayer/providers/shopify` sends the page views and
shopping events of a headless storefront to Shopify Analytics, so they appear
in the Shopify admin's reports next to the orders placed in Shopify's checkout.
It is built on Shopify's Hydrogen React SDK, `@shopify/hydrogen-react`, an
optional peer dependency. The SDK lists React, React DOM and Vite as peer
dependencies, so install them too if your storefront does not use them.
ConsentLayer imports only the SDK's analytics modules, which do not load React
in the browser:

```bash
pnpm add @shopify/hydrogen-react
```

```ts
import { shopify } from 'consentlayer/providers/shopify'

shopify({
  shopId: process.env.NEXT_PUBLIC_SHOPIFY_STORE_ID,
  currency: 'EUR',
  shopDomain: 'checkout.example.com',
})
```

The provider requires analytics consent. The SDK is imported with a dynamic
`import()` once analytics consent is granted, and nothing is sent before then.

`shopify()` is not part of the [script tag](/start/script-tag/) build; it is
available only from npm.

## Options

| Option                   | Type                                         | Default                 | Description                                                                                                                                                                                     |
| ------------------------ | -------------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shopId`                 | `string \| undefined`                        | Required                | The shop ID, as `gid://shopify/Shop/<id>` or the numeric `<id>`. The Storefront API returns it as `shop { id }`. `undefined` or `''` turns the provider off.                                    |
| `currency`               | `string`                                     | Required                | The store's ISO 4217 currency code, such as `'EUR'`.                                                                                                                                            |
| `shopDomain`             | `string`                                     | Shopify's Monorail host | The domain events are posted to, at `/.well-known/shopify/monorail/unstable/produce_batch`, such as your checkout domain. Unset, events go to `monorail-edge.shopifysvc.com`, as Hydrogen does. |
| `storefrontId`           | `string`                                     | `'0'`                   | The storefront ID of your Hydrogen or Headless sales channel, which attributes the events to that channel.                                                                                      |
| `language`               | `string`                                     | `'en'`                  | The language shown to the visitor, such as `'EN'`.                                                                                                                                              |
| `salesChannel`           | `'headless' \| 'hydrogen'`                   | `'headless'`            | The sales channel the events are reported under.                                                                                                                                                |
| `tokens`                 | `() => { uniqueToken?, visitToken? }`        | None                    | Returns the visitor and session tokens your site read itself. A field left unset or empty is read by the SDK. See [Session tokens](#session-tokens).                                            |
| `customerPrivacyTimeout` | `number`                                     | `3000`                  | How long, in milliseconds, the first send waits for Shopify's Customer Privacy API to hold the visitor's consent and tokens. `0` sends without waiting. See [Session tokens](#session-tokens).  |
| `defer`                  | `false \| 'idle' \| 'interaction' \| number` | `false`                 | See [Loading SDKs later](/guides/providers/#loading-sdks-later).                                                                                                                                |
| `events`                 | `string[] \| false`                          | All events              | The event names `track()` sends to it; `false` sends none. See [Routing events](/guides/events/#routing-events).                                                                                |

## Events

Page views and four [standard events](/guides/events/) are sent with
`sendShopifyAnalytics()`. Every other event is ignored.

| ConsentLayer     | Shopify event     | Payload                                                                                                   |
| ---------------- | ----------------- | --------------------------------------------------------------------------------------------------------- |
| Page view        | `PAGE_VIEW_2`     | The page's URL, path, query and title, and the redacted referrer.                                         |
| `view_item`      | `PRODUCT_VIEW`    | `items` as products, `value` as the total value, and the first item's ID as the resource.                 |
| `view_item_list` | `COLLECTION_VIEW` | `item_list_id` as the collection ID and `item_list_name` as the collection handle.                        |
| `search`         | `SEARCH_VIEW`     | `search_term` as the search string.                                                                       |
| `add_to_cart`    | `ADD_TO_CART`     | `items` as products, `value` as the total value, and the cart ID from `options.providers.shopify.cartId`. |

Shopify identifies products, variants, collections and carts by their global
IDs, such as `gid://shopify/Product/123`. Pass those as `item_id`,
`item_variant` and `item_list_id`; the
[ecommerce helpers](/guides/events/#ecommerce-helpers) do this when given
Storefront API products, whose `id` and variant `id` are global IDs. Each item's `item_name`, `item_brand`, `item_category`, `price`
and `quantity` become the product's name, brand, category, price and quantity.

`options.providers.shopify` accepts `cartId`, `customerId`, `collectionId`,
`collectionHandle` and `canonicalUrl`, which are added to that event's payload:

```ts
analytics.track('add_to_cart', productParams({ ...product, quantity: 1 }), {
  providers: { shopify: { cartId: cart.id } },
})
```

## Consent

Each event carries the visitor's choice: `analytics` as the analytics flag,
`marketing` as the marketing flag, and the sale of data as allowed only when
marketing is granted and `sale_of_data` is not `false`. When analytics consent
is withdrawn, nothing more is sent. To share the visitor's choice with
Shopify's checkout, add the
[Shopify Customer Privacy adapter](/guides/adapters/shopify/).

ConsentLayer has not been legally reviewed; see the
[legal notice](/guides/legal/).

## Session tokens

Shopify joins storefront visits and checkout sessions through a visitor token
and a session token. By default the SDK reads them from Shopify's Customer
Privacy API (`window.Shopify.customerPrivacy`), which the
[Shopify Customer Privacy adapter](/guides/adapters/shopify/) loads, and
otherwise from the deprecated `_shopify_y` and `_shopify_s` cookies, which
Shopify no longer sets. Version 0.1 of the Customer Privacy API does not expose
the tokens; the adapter loads version 0.2, which does.

Version 0.2 has the tokens only once Shopify has stored the visitor's consent,
which takes a request to Shopify. So the first page view or event is held until
Shopify's script reports `Shopify.customerPrivacy.consentStatus` as `'loaded'`
and allows analytics processing: `currentVisitorConsent().analytics` is not
`'no'` and `analyticsProcessingAllowed()` returns `true`. ConsentLayer checks
this when the wait starts and again on each `consentTrackingApiLoaded` and
`visitorConsentCollected` event on the document, then sends with the tokens.
This includes the page view ConsentLayer replays when analytics consent is
granted. If it does not happen within `customerPrivacyTimeout` milliseconds,
the held sends are made anyway, with whatever tokens the SDK can read.

<details>
<summary>Why `'loaded'` alone is not enough</summary>

A returning visitor's stored consent makes the script report `'loaded'` as soon
as it initialises. If that stored choice declined analytics, no tokens are
readable until `setTrackingConsent` has recorded the new choice, so ConsentLayer
keeps holding until Shopify allows analytics processing.

</details>

- The wait happens once. After it ends, sends are not delayed.
- Holding a send does not delay other providers.
- The tokens are read when the send is made, after the wait.
- If analytics consent is withdrawn during the wait, the held sends are
  dropped.
- A store that does not use the Customer Privacy API and passes its tokens
  with `tokens` has nothing to wait for. Set `customerPrivacyTimeout: 0` there;
  otherwise the first send waits for the full timeout.

If your server reads the tokens itself, for example from the
`X-Shopify-UniqueToken` and `X-Shopify-VisitToken` headers of a Storefront API
response, pass them to the page and return them from `tokens`. It is called
for every event:

```ts
shopify({
  shopId,
  currency: 'EUR',
  tokens: () => ({ uniqueToken: session.uniqueToken, visitToken: session.visitToken }),
})
```

ConsentLayer does not ship a proxy for these headers. Shopify describes custom
token setups on headless storefronts as not officially supported.

## Limitations

- Shopify labels the Monorail endpoint the SDK posts to `unstable`. Its
  payloads can change with any SDK release.
- Joining a storefront session with Shopify's checkout has not been verified
  on a live store.
- The currency is fixed for each `shopify()` instance.
- When a send fails, the SDK logs to `console.error` itself, and ConsentLayer
  reports the failure to [`onError`](/guides/providers/#errors) with the scope
  `provider-page` or `provider-track`. A failed send never rejects `track()`
  or `page()`.

<details>
<summary>Content Security Policy</summary>

Allow the domain events are posted to in `connect-src`: your `shopDomain`, or
`https://monorail-edge.shopifysvc.com` when it is unset. See
[Content Security Policy](/start/installation/#content-security-policy).

</details>

<details>
<summary>Why it is not in the script tag</summary>

The script-tag build loads vendor SDKs from their CDN. Hydrogen React's only
browser script is the whole SDK, which expects React on the page, so the
script tag would have to bundle Shopify's analytics modules for every site
instead. Replacing the SDK with ConsentLayer's own sender would avoid that, at
the cost of following Monorail's unstable protocol by hand; it is listed on the
[roadmap](/guides/roadmap/#under-consideration).

</details>
