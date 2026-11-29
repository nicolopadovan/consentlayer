import type { ShopifyAnalytics, ShopifyAnalyticsProduct, ShopifyPageViewPayload } from '@shopify/hydrogen-react'
import { definePlugin, skippedPlugin } from '../core/plugin'
import { SHOPIFY_API_LOADED, SHOPIFY_CONSENT_COLLECTED } from '../core/shopify-customer-privacy'
import type {
  AnalyticsErrorScope,
  AnalyticsEventPayload,
  EcommerceItem,
  EventName,
  LoadTiming,
  PluginContext,
  StandardEvents,
} from '../core/types'

type Sdk = typeof import('@shopify/hydrogen-react/analytics') &
  typeof import('@shopify/hydrogen-react/analytics-constants')

/** Shopify's visitor and session tokens, as the `X-Shopify-UniqueToken` and `X-Shopify-VisitToken` headers return them. */
export type ShopifyTokens = {
  uniqueToken?: string
  visitToken?: string
}

/** Fields `track` reads from `options.providers.shopify`; other keys are ignored. */
export type ShopifyEventOverrides = {
  /** `gid://shopify/Cart/<id>`, for `add_to_cart`. */
  cartId?: string
  /** `gid://shopify/Customer/<id>`. */
  customerId?: string
  /** `gid://shopify/Collection/<id>`, for `view_item_list`; defaults to `item_list_id`. */
  collectionId?: string
  /** The collection handle, for `view_item_list`; defaults to `item_list_name`. */
  collectionHandle?: string
  canonicalUrl?: string
}

const OVERRIDE_KEYS = ['cartId', 'customerId', 'collectionId', 'collectionHandle', 'canonicalUrl'] as const

/** Options for `shopify`. */
export type ShopifyOptions = {
  /** `gid://shopify/Shop/<id>` or the numeric ID. `undefined` or `''` turns the provider off. */
  shopId: string | undefined
  /** The store's currency, such as `'EUR'`. */
  currency: ShopifyPageViewPayload['currency']
  /**
   * The domain events are posted to, at `/.well-known/shopify/monorail/unstable/produce_batch`, such as your checkout
   * domain. Unset, Shopify's own Monorail host.
   */
  shopDomain?: string
  /** The storefront ID of your Hydrogen or Headless sales channel. */
  storefrontId?: string
  /** The language shown to the visitor, such as `'EN'`. */
  language?: ShopifyPageViewPayload['acceptedLanguage']
  /** Defaults to `'headless'`. */
  salesChannel?: ShopifyPageViewPayload['shopifySalesChannel']
  /** Tokens your site read from its Storefront API responses. Unset or empty, the SDK reads them itself. */
  tokens?: () => ShopifyTokens | undefined
  /**
   * How long, in ms, the first page view or event waits for Shopify's Customer Privacy API to hold the visitor's
   * consent and tokens, before it is sent without them. `0` sends without waiting. Defaults to `3000`.
   */
  customerPrivacyTimeout?: number
  defer?: LoadTiming
  /** Event names `track` sends to it: all by default, none with `false`. */
  events?: readonly EventName[] | false
}

type Params = Partial<StandardEvents['view_item_list'] & StandardEvents['search']>

const toProduct = (item: EcommerceItem): ShopifyAnalyticsProduct => ({
  productGid: item.item_id,
  variantGid: item.item_variant,
  name: item.item_name ?? '',
  brand: item.item_brand ?? '',
  category: item.item_category,
  price: item.price === undefined ? '' : String(item.price),
  quantity: item.quantity ?? 1,
})

const DEFAULT_CUSTOMER_PRIVACY_TIMEOUT = 3000

const customerPrivacyReady = () => {
  const privacy = typeof window === 'undefined' ? undefined : window.Shopify?.customerPrivacy
  return (
    privacy?.consentStatus === 'loaded' &&
    privacy.currentVisitorConsent?.().analytics !== 'no' &&
    privacy.analyticsProcessingAllowed?.() === true
  )
}

type Gate = { controller: AbortController; open: boolean; opened: Promise<void> }

const createGate = (timeout: number): Gate => {
  const controller = new AbortController()
  const gate: Gate = {
    controller,
    open: typeof document === 'undefined' || customerPrivacyReady(),
    opened: Promise.resolve(),
  }
  if (gate.open) return gate
  gate.opened = new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      document.removeEventListener(SHOPIFY_API_LOADED, check)
      document.removeEventListener(SHOPIFY_CONSENT_COLLECTED, check)
      controller.signal.removeEventListener('abort', finish)
      gate.open = true
      resolve()
    }
    const check = () => customerPrivacyReady() && finish()
    const timer = setTimeout(finish, timeout)
    document.addEventListener(SHOPIFY_API_LOADED, check)
    document.addEventListener(SHOPIFY_CONSENT_COLLECTED, check)
    controller.signal.addEventListener('abort', finish)
  })
  return gate
}

const overridesOf = (event: AnalyticsEventPayload): ShopifyEventOverrides => {
  const source = event.options.providers?.shopify ?? {}
  const overrides: ShopifyEventOverrides = {}
  for (const key of OVERRIDE_KEYS) {
    const value = source[key]
    if (typeof value === 'string') overrides[key] = value
  }
  return overrides
}

/** Shopify Analytics for headless storefronts, through `@shopify/hydrogen-react`. Needs analytics consent. */
export function shopify(options: ShopifyOptions) {
  const id = options.shopId?.trim()
  if (!id) return skippedPlugin('shopify', 'shopId')
  const shopId = id.startsWith('gid://') ? id : `gid://shopify/Shop/${id}`
  const timeout = options.customerPrivacyTimeout ?? DEFAULT_CUSTOMER_PRIVACY_TIMEOUT
  let ready: Promise<Sdk> | undefined
  let latest: PluginContext | undefined
  let gate: Gate | undefined

  const hold = () => {
    if (timeout <= 0) return undefined
    gate ??= createGate(timeout)
    return gate.open ? undefined : gate
  }

  const afterCustomerPrivacy = (ctx: PluginContext, scope: AnalyticsErrorScope, run: (ctx: PluginContext) => void) => {
    latest = ctx
    const held = hold()
    if (!held) return run(ctx)
    const { signal } = held.controller
    void held.opened.then(() => {
      if (signal.aborted) return
      const current = latest ?? ctx
      try {
        run(current)
      } catch (cause) {
        current.emitError({ scope, message: 'Sending to Shopify failed', cause })
      }
    })
  }

  const base = (sdk: Sdk, ctx: PluginContext, page: { url?: string; title?: string } = {}): ShopifyPageViewPayload => {
    const browser = sdk.getClientBrowserParameters()
    const url = new URL(page.url ?? ctx.redact(browser.url), browser.url)
    const tokens = options.tokens?.()
    const consent = ctx.consent
    return {
      ...browser,
      url: url.href,
      path: url.pathname,
      search: url.search,
      referrer: ctx.redact(browser.referrer),
      title: page.title ?? browser.title,
      uniqueToken: tokens?.uniqueToken || browser.uniqueToken,
      visitToken: tokens?.visitToken || browser.visitToken,
      hasUserConsent: Boolean(consent?.analytics),
      analyticsAllowed: Boolean(consent?.analytics),
      marketingAllowed: Boolean(consent?.marketing),
      saleOfDataAllowed: Boolean(consent?.marketing) && consent?.sale_of_data !== false,
      shopId,
      currency: options.currency,
      acceptedLanguage: options.language,
      storefrontId: options.storefrontId,
      shopifySalesChannel: options.salesChannel ?? sdk.ShopifySalesChannel.headless,
    }
  }

  const send = (sdk: Sdk, event: ShopifyAnalytics, ctx: PluginContext, scope: AnalyticsErrorScope) => {
    sdk
      .sendShopifyAnalytics(event, options.shopDomain)
      .catch((cause: unknown) =>
        ctx.emitError({ scope, message: `Sending ${event.eventName} to Shopify failed`, cause }),
      )
  }

  const toShopifyEvent = (sdk: Sdk, event: AnalyticsEventPayload, ctx: PluginContext): ShopifyAnalytics | undefined => {
    const { AnalyticsEventName, AnalyticsPageType } = sdk
    const params = event.params as Params
    const { cartId, collectionId, collectionHandle, ...overrides } = overridesOf(event)
    const payload = { ...base(sdk, ctx), ...overrides }
    const products = Array.isArray(params.items) ? params.items.map(toProduct) : []
    switch (event.name) {
      case 'view_item':
        return {
          eventName: AnalyticsEventName.PRODUCT_VIEW,
          payload: {
            ...payload,
            pageType: AnalyticsPageType.product,
            resourceId: products[0]?.productGid,
            products,
            totalValue: params.value,
          },
        }
      case 'view_item_list': {
        const collection = collectionId ?? params.item_list_id
        return {
          eventName: AnalyticsEventName.COLLECTION_VIEW,
          payload: {
            ...payload,
            pageType: AnalyticsPageType.collection,
            resourceId: collection,
            collectionId: collection,
            collectionHandle: collectionHandle ?? params.item_list_name,
          },
        }
      }
      case 'search':
        return {
          eventName: AnalyticsEventName.SEARCH_VIEW,
          payload: { ...payload, pageType: AnalyticsPageType.search, searchString: params.search_term },
        }
      case 'add_to_cart':
        return {
          eventName: AnalyticsEventName.ADD_TO_CART,
          payload: { ...payload, cartId: cartId ?? '', products, totalValue: params.value },
        }
      default:
        return undefined
    }
  }

  return definePlugin({
    id: 'shopify',
    events: options.events,
    requiredConsent: 'analytics',
    defer: options.defer,
    async load() {
      ready = Promise.all([
        import('@shopify/hydrogen-react/analytics'),
        import('@shopify/hydrogen-react/analytics-constants'),
      ]).then(([analytics, constants]) => ({ ...analytics, ...constants }))
      await ready
    },
    consent(ctx) {
      latest = ctx
    },
    async page(page, ctx) {
      const sdk = await ready
      if (!sdk) return
      afterCustomerPrivacy(ctx, 'provider-page', (current) =>
        send(
          sdk,
          { eventName: sdk.AnalyticsEventName.PAGE_VIEW_2, payload: base(sdk, current, page) },
          current,
          'provider-page',
        ),
      )
    },
    async track(event, ctx) {
      const sdk = await ready
      if (!sdk) return
      afterCustomerPrivacy(ctx, 'provider-track', (current) => {
        const shopifyEvent = toShopifyEvent(sdk, event, current)
        if (shopifyEvent) send(sdk, shopifyEvent, current, 'provider-track')
      })
    },
    teardown() {
      if (!gate || gate.open) return
      gate.controller.abort()
      gate = undefined
    },
  })
}
