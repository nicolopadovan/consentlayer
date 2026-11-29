import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAnalyticsManager } from '../src/core/analytics-manager'
import { definePlugin } from '../src/core/plugin'
import type { AnalyticsError, AnalyticsPlugin, ConsentState } from '../src/core/types'
import { productParams } from '../src/ecommerce'
import { shopify, type ShopifyOptions } from '../src/providers/shopify'
import { checkPlugin } from '../src/testing'

const imported = vi.hoisted(() => vi.fn())
vi.mock('@shopify/hydrogen-react/analytics', async (importOriginal) => {
  imported()
  return importOriginal()
})

type Sent = { schema_id: string; payload: Record<string, unknown> }

const denied: ConsentState = { preferences: false, analytics: false, marketing: false }
const analyticsOnly: ConsentState = { preferences: false, analytics: true, marketing: false }
const endpoint = 'https://checkout.example.com/.well-known/shopify/monorail/unstable/produce_batch'
const store: ShopifyOptions = { shopId: '55', currency: 'EUR', shopDomain: 'checkout.example.com' }
const options: ShopifyOptions = { ...store, customerPrivacyTimeout: 0 }

const fetchMock = vi.fn<typeof fetch>()
const requests = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    url: url as string,
    events: (JSON.parse(init?.body as string) as { events: Sent[] }).events,
  }))
const lastEvents = () => requests().at(-1)?.events ?? []
const custom = (events: Sent[]) => {
  const payload = events.find((event) => event.schema_id.startsWith('custom_storefront'))?.payload
  const products = payload?.products
  return Array.isArray(products)
    ? { ...payload, products: products.map((line): unknown => JSON.parse(line as string)) }
    : payload
}

const managers: Array<{ destroy: () => void }> = []
const boot = async (providers: AnalyticsPlugin[], consent: ConsentState, onError?: (error: AnalyticsError) => void) => {
  const manager = createAnalyticsManager({ providers, consent, onError })
  managers.push(manager)
  await manager.boot()
  return manager
}
const start = (plugin = shopify(options), consent = analyticsOnly, onError?: (error: AnalyticsError) => void) =>
  boot([plugin], consent, onError)

beforeEach(() => {
  vi.clearAllMocks()
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  for (const manager of managers.splice(0)) manager.destroy()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  Reflect.deleteProperty(window, 'Shopify')
})

describe('shopify', () => {
  it('passes the plugin contract', async () => {
    expect(await checkPlugin(shopify(options))).toEqual([])
  })

  it('imports the SDK and sends only while analytics is granted', async () => {
    const manager = await start(shopify(options), denied)
    await manager.page()
    await manager.track('view_item', productParams({ id: 'gid://shopify/Product/1' }))
    expect(imported).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()

    await manager.updateConsent(analyticsOnly)
    await manager.page({ url: 'https://shop.example.com/about?ref=a', title: 'About' })
    expect(requests().map((request) => request.url)).toEqual([endpoint])
    const events = lastEvents()
    expect(events.map((event) => event.schema_id)).toEqual([
      'trekkie_storefront_page_view/1.4',
      'custom_storefront_customer_tracking/1.2',
    ])
    expect(events[0]?.payload).toMatchObject({ path: '/about', search: '?ref=a', title: 'About', shopId: 55 })
    expect(custom(events)).toMatchObject({
      event_name: 'page_rendered',
      event_source_url: 'https://shop.example.com/about?ref=a',
      source: 'headless',
      shop_id: 55,
      currency: 'EUR',
      is_persistent_cookie: true,
      analytics_allowed: true,
      marketing_allowed: false,
      sale_of_data_allowed: false,
    })

    await manager.updateConsent(denied)
    await manager.page()
    await manager.track('search', { search_term: 'boots' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('maps product, collection and search views and add to cart to their Shopify events', async () => {
    const manager = await start()
    const product = { id: 'gid://shopify/Product/7', variantId: 'gid://shopify/ProductVariant/8', title: 'Boot' }
    const params = productParams({ ...product, vendor: 'Acme', price: { amount: '20.0', currencyCode: 'EUR' } })
    const line = {
      variant_gid: 'gid://shopify/ProductVariant/8',
      product_id: 7,
      variant_id: 8,
      product_gid: 'gid://shopify/Product/7',
      name: 'Boot',
      variant: '',
      brand: 'Acme',
      price: 20,
      quantity: 1,
    }

    await manager.track('view_item', params)
    expect(custom(lastEvents())).toMatchObject({
      event_name: 'product_page_rendered',
      products: [line],
      total_value: 20,
    })

    await manager.track('view_item_list', {
      item_list_id: 'gid://shopify/Collection/3',
      item_list_name: 'winter',
      items: params.items,
    })
    expect(custom(lastEvents())).toMatchObject({
      event_name: 'collection_page_rendered',
      collection_id: 3,
      collection_name: 'winter',
    })

    await manager.track('search', { search_term: 'boots' })
    expect(custom(lastEvents())).toMatchObject({ event_name: 'search_submitted', search_string: 'boots' })

    await manager.track('add_to_cart', params, {
      providers: { shopify: { cartId: 'gid://shopify/Cart/c1', customerId: 'gid://shopify/Customer/9' } },
    })
    expect(custom(lastEvents())).toMatchObject({
      event_name: 'product_added_to_cart',
      cart_token: 'c1',
      customer_id: 9,
      products: [line],
      total_value: 20,
    })

    await manager.track('sign_up', { method: 'email' })
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('sends the tokens the site passes and the sale of data only with marketing', async () => {
    const tokens = vi.fn(() => ({ uniqueToken: 'unique-1', visitToken: 'visit-1' }))
    const manager = await start(shopify({ ...options, shopId: 'gid://shopify/Shop/55', tokens }), {
      ...analyticsOnly,
      marketing: true,
    })
    await manager.page()
    expect(custom(lastEvents())).toMatchObject({
      unique_token: 'unique-1',
      deprecated_visit_token: 'visit-1',
      shop_id: 55,
      marketing_allowed: true,
      sale_of_data_allowed: true,
    })
    expect(lastEvents()[0]?.payload).toMatchObject({ uniqToken: 'unique-1', visitToken: 'visit-1' })

    await manager.updateConsent({ ...analyticsOnly, marketing: true, sale_of_data: false })
    await manager.page()
    expect(custom(lastEvents())).toMatchObject({ marketing_allowed: true, sale_of_data_allowed: false })
  })

  it('reports a failed send to onError instead of rejecting', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    fetchMock.mockRejectedValue(new TypeError('offline'))
    const errors: AnalyticsError[] = []
    const manager = await start(shopify(options), analyticsOnly, (error) => errors.push(error))

    await expect(manager.track('search', { search_term: 'boots' })).resolves.toBeUndefined()
    await vi.waitFor(() =>
      expect(errors).toEqual([expect.objectContaining({ scope: 'provider-track', providerId: 'shopify' })]),
    )
    consoleError.mockRestore()
  })
})

describe('shopify waiting for the Customer Privacy API', () => {
  const customerPrivacy = (consentStatus?: string, analytics = 'yes') => {
    const hasTokens = () => privacy.consentStatus === 'loaded' && privacy.analytics !== 'no'
    const privacy = {
      consentStatus,
      analytics,
      currentVisitorConsent: () => ({ analytics: privacy.analytics }),
      analyticsProcessingAllowed: () => privacy.analytics !== 'no',
      __internal: {
        uniqueToken: () => (hasTokens() ? 'unique-1' : ''),
        visitToken: () => (hasTokens() ? 'visit-1' : ''),
      },
    }
    Reflect.set(window, 'Shopify', { customerPrivacy: privacy })
    return privacy
  }
  const consentCollected = () => document.dispatchEvent(new CustomEvent('visitorConsentCollected'))
  const sentCount = (count: number) => vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(count))
  const eventNames = () => requests().map((request) => custom(request.events)?.event_name)

  beforeEach(() => vi.useFakeTimers())

  it('holds the first page view until Shopify has stored the consent, then sends the visitor tokens', async () => {
    const privacy = customerPrivacy('loading')
    const manager = await start(shopify(store))
    const idle = vi.getTimerCount()

    await manager.page()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(idle + 1)

    privacy.consentStatus = 'loaded'
    consentCollected()
    await sentCount(1)
    expect(lastEvents()[0]?.payload).toMatchObject({ uniqToken: 'unique-1', visitToken: 'visit-1' })
    expect(custom(lastEvents())).toMatchObject({ unique_token: 'unique-1', deprecated_visit_token: 'visit-1' })
    expect(vi.getTimerCount()).toBe(idle)
  })

  it('releases the held page view when the API reports it has loaded with the consent stored', async () => {
    const privacy = customerPrivacy('loading')
    const manager = await start(shopify(store))
    await manager.page()

    document.dispatchEvent(new Event('consentTrackingApiLoaded'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).not.toHaveBeenCalled()

    privacy.consentStatus = 'loaded'
    document.dispatchEvent(new Event('consentTrackingApiLoaded'))
    await sentCount(1)
    expect(custom(lastEvents())).toMatchObject({ unique_token: 'unique-1' })
  })

  it('sends at once when Shopify already holds the consent', async () => {
    customerPrivacy('loaded')
    const manager = await start(shopify(store))
    const idle = vi.getTimerCount()

    await manager.page()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(custom(lastEvents())).toMatchObject({ unique_token: 'unique-1', deprecated_visit_token: 'visit-1' })
    expect(vi.getTimerCount()).toBe(idle)
  })

  it('keeps holding a returning visitor until Shopify records the new analytics choice', async () => {
    const privacy = customerPrivacy('loaded', 'no')
    const manager = await start(shopify(store))
    const idle = vi.getTimerCount()

    await manager.page()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(idle + 1)

    document.dispatchEvent(new Event('consentTrackingApiLoaded'))
    consentCollected()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).not.toHaveBeenCalled()

    privacy.analytics = 'yes'
    consentCollected()
    await sentCount(1)
    expect(custom(lastEvents())).toMatchObject({ unique_token: 'unique-1', deprecated_visit_token: 'visit-1' })
    expect(vi.getTimerCount()).toBe(idle)
  })

  it('sends without tokens after the deadline when Shopify keeps analytics declined', async () => {
    customerPrivacy('loaded', 'no')
    const manager = await start(shopify(store))
    await manager.page()
    await vi.advanceTimersByTimeAsync(2999)
    expect(fetchMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await sentCount(1)
    expect(custom(lastEvents())).toMatchObject({ unique_token: '', deprecated_visit_token: '' })
  })

  it('sends after 3 seconds when Shopify never loads', async () => {
    const manager = await start(shopify(store))
    const idle = vi.getTimerCount()

    await manager.page()
    await vi.advanceTimersByTimeAsync(2999)
    expect(fetchMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await sentCount(1)
    expect(vi.getTimerCount()).toBe(idle)
  })

  it('takes the deadline from customerPrivacyTimeout', async () => {
    const manager = await start(shopify({ ...store, customerPrivacyTimeout: 500 }))
    await manager.page()
    await vi.advanceTimersByTimeAsync(499)
    expect(fetchMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await sentCount(1)
  })

  it('sends without waiting when customerPrivacyTimeout is 0', async () => {
    const manager = await start(shopify(options))
    const idle = vi.getTimerCount()
    await manager.page()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(idle)
  })

  it('waits once: held calls go out in order and later ones go out at once', async () => {
    const privacy = customerPrivacy('loading')
    const manager = await start(shopify(store))
    await manager.page()
    await manager.track('search', { search_term: 'boots' })
    expect(fetchMock).not.toHaveBeenCalled()

    privacy.consentStatus = 'loaded'
    consentCollected()
    await sentCount(2)
    expect(eventNames()).toEqual(['page_rendered', 'search_submitted'])

    await manager.page()
    await manager.track('search', { search_term: 'socks' })
    expect(eventNames()).toEqual(['page_rendered', 'search_submitted', 'page_rendered', 'search_submitted'])
  })

  it('does not hold up the other providers', async () => {
    customerPrivacy('loading')
    const pages: string[] = []
    const other = definePlugin({
      id: 'other',
      requiredConsent: 'analytics',
      page: () => void pages.push('other'),
    })
    const manager = await boot([shopify(store), other], analyticsOnly)

    await manager.page()
    expect(pages).toEqual(['other'])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('starts no wait and sends nothing before analytics consent', async () => {
    customerPrivacy('loaded')
    const manager = await start(shopify(store), denied)
    const idle = vi.getTimerCount()

    await manager.page()
    await manager.track('search', { search_term: 'boots' })
    consentCollected()
    await vi.advanceTimersByTimeAsync(3000)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(idle)

    Reflect.set(window, 'Shopify', undefined)
    await manager.updateConsent(analyticsOnly)
    await manager.page()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(idle + 1)

    customerPrivacy('loaded')
    consentCollected()
    await sentCount(1)
  })

  it('drops the held calls when analytics consent is withdrawn during the wait', async () => {
    const privacy = customerPrivacy('loading')
    const manager = await start(shopify(store))
    const idle = vi.getTimerCount()
    await manager.page()

    await manager.updateConsent(denied)
    expect(vi.getTimerCount()).toBe(idle)

    privacy.consentStatus = 'loaded'
    consentCollected()
    await vi.advanceTimersByTimeAsync(3000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends a held call with the consent the visitor has now', async () => {
    const privacy = customerPrivacy('loading')
    const manager = await start(shopify(store), { ...analyticsOnly, marketing: true })
    await manager.page()

    await manager.updateConsent(analyticsOnly)
    privacy.consentStatus = 'loaded'
    consentCollected()
    await sentCount(1)
    expect(custom(lastEvents())).toMatchObject({ marketing_allowed: false, sale_of_data_allowed: false })
  })

  it('reports a held call that fails to onError', async () => {
    const errors: AnalyticsError[] = []
    const tokens = () => {
      throw new Error('tokens failed')
    }
    const manager = await start(shopify({ ...store, tokens }), analyticsOnly, (error) => errors.push(error))
    await manager.page()
    await vi.advanceTimersByTimeAsync(3000)
    expect(errors).toEqual([expect.objectContaining({ scope: 'provider-page', cause: new Error('tokens failed') })])
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
