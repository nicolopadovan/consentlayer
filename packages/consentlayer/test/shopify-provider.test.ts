import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAnalyticsManager } from '../src/core/analytics-manager'
import type { AnalyticsError, ConsentState } from '../src/core/types'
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
const options: ShopifyOptions = { shopId: '55', currency: 'EUR', shopDomain: 'checkout.example.com' }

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

const start = async (plugin = shopify(options), consent = analyticsOnly, onError?: (error: AnalyticsError) => void) => {
  const manager = createAnalyticsManager({ providers: [plugin], consent, onError })
  await manager.boot()
  return manager
}

beforeEach(() => {
  vi.clearAllMocks()
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => vi.unstubAllGlobals())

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
