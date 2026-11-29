import { loadScript } from '../core/plugin'
import { SHOPIFY_CONSENT_COLLECTED, type ShopifyCustomerPrivacyConfig } from '../core/shopify-customer-privacy'
import type { ConsentIntegrationAdapter, ConsentState } from '../core/types'

const DEFAULT_VERSION = '0.2'

/** Options for `shopifyCustomerPrivacy`. `headlessStorefront` is needed off Shopify-hosted themes, and applies only once `storefrontAccessToken` is set. */
export type ShopifyCustomerPrivacyOptions = {
  canBootstrap?: () => boolean
  headlessStorefront?: {
    checkoutRootDomain?: string
    storefrontRootDomain?: string
    storefrontAccessToken?: string
  }
  loadFeature?: boolean
  /** The version of Shopify's Customer Privacy script. Defaults to `'0.2'`, the first to expose the visitor tokens. */
  version?: string
  /** Sets `asyncConsent` in `Shopify.customerPrivacy.config` before the script loads, as Hydrogen does. */
  asyncConsent?: boolean
  /** Sets `asyncVisitorState` in `Shopify.customerPrivacy.config` before the script loads, as Hydrogen does. */
  asyncVisitorState?: boolean
  document?: Document
  window?: Window
}

function coerceShopifyConsent(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const normalized = value.toLowerCase()
    if (['granted', 'allow', 'accepted', 'yes', 'true'].includes(normalized)) {
      return true
    }
    if (['denied', 'reject', 'refused', 'no', 'false'].includes(normalized)) {
      return false
    }
  }
  return fallback
}

function writeConfig(win: Window, config: ShopifyCustomerPrivacyConfig): void {
  const entries = Object.entries(config)
  if (!entries.length) return
  const shopify = (win.Shopify ??= {})
  const customerPrivacy = (shopify.customerPrivacy ??= {})
  const target: Record<string, unknown> = (customerPrivacy.config ??= {})
  for (const [key, value] of entries) if (!(key in target)) target[key] = value
}

function rejection(error: unknown): Error {
  const reason = (error as { error?: unknown } | null)?.error
  return new Error(typeof reason === 'string' ? reason : 'Shopify did not store the consent', { cause: error })
}

/** Syncs consent with Shopify's Customer Privacy API, so Shopify and the store analytics agree. */
export function shopifyCustomerPrivacy(options: ShopifyCustomerPrivacyOptions = {}): ConsentIntegrationAdapter {
  const doc = options.document ?? (typeof document !== 'undefined' ? document : undefined)
  const win = options.window ?? (typeof window !== 'undefined' ? window : undefined)
  const headless = Boolean(options.headlessStorefront?.storefrontAccessToken)
  const version = options.version ?? DEFAULT_VERSION
  const config: ShopifyCustomerPrivacyConfig = {
    ...(headless ? { isHeadless: true } : {}),
    ...(options.asyncConsent === undefined ? {} : { asyncConsent: options.asyncConsent }),
    ...(options.asyncVisitorState === undefined ? {} : { asyncVisitorState: options.asyncVisitorState }),
  }

  const ensureFeature = async (target: Window) => {
    writeConfig(target, config)
    if (!(options.loadFeature ?? true)) return
    if (headless && !target.Shopify?.customerPrivacy?.setTrackingConsent) {
      await loadScript(getShopifyCustomerPrivacyScriptUrl(version))
    }
    if (!target.Shopify?.loadFeatures) return
    await new Promise<void>((resolve) => {
      target.Shopify?.loadFeatures?.([{ name: 'consent-tracking-api', version }], () => resolve())
    })
  }

  let applying = 0

  return {
    id: 'shopify-customer-privacy',
    async bootstrap() {
      if (!win || !doc) return null
      if (options.canBootstrap && !options.canBootstrap()) return null
      await ensureFeature(win)
      const explicit = win.Shopify?.customerPrivacy?.currentVisitorConsent?.()
      if (!explicit) return null
      const hasAnyExplicit = Object.values(explicit).some((value) => typeof value === 'string' && value.length > 0)
      if (!hasAnyExplicit) return null
      return {
        preferences: coerceShopifyConsent(explicit.preferences),
        analytics: coerceShopifyConsent(explicit.analytics),
        marketing: coerceShopifyConsent(explicit.marketing),
        ...(explicit.sale_of_data ? { sale_of_data: coerceShopifyConsent(explicit.sale_of_data) } : {}),
      }
    },
    async apply(consent) {
      if (!win) return
      await ensureFeature(win)
      const args = {
        preferences: consent.preferences,
        analytics: consent.analytics,
        marketing: consent.marketing,
        ...(typeof consent.sale_of_data === 'boolean' ? { sale_of_data: consent.sale_of_data } : {}),
        ...(headless
          ? {
              headlessStorefront: true,
              ...options.headlessStorefront,
            }
          : {}),
      }
      const customerPrivacy = win.Shopify?.customerPrivacy
      if (!customerPrivacy?.setTrackingConsent) return
      applying++
      try {
        await new Promise<void>((resolve, reject) => {
          customerPrivacy.setTrackingConsent?.(args, (error) => (error ? reject(rejection(error)) : resolve()))
        })
      } finally {
        applying--
      }
    },
    subscribe(onConsent) {
      if (!doc) return () => undefined
      const handler = (event: Event) => {
        if (applying) return
        const detail = (event as CustomEvent).detail as
          | {
              marketingAllowed?: boolean
              analyticsAllowed?: boolean
              preferencesAllowed?: boolean
              saleOfDataAllowed?: boolean
            }
          | undefined
        const next: ConsentState = {
          marketing: Boolean(detail?.marketingAllowed),
          analytics: Boolean(detail?.analyticsAllowed),
          preferences: Boolean(detail?.preferencesAllowed),
          ...(typeof detail?.saleOfDataAllowed === 'boolean' ? { sale_of_data: detail.saleOfDataAllowed } : {}),
        }
        onConsent(next)
      }
      doc.addEventListener(SHOPIFY_CONSENT_COLLECTED, handler)
      return () => doc.removeEventListener(SHOPIFY_CONSENT_COLLECTED, handler)
    },
  }
}

/** URL of Shopify's Customer Privacy script, for headless storefronts that load it themselves. `version` defaults to `'0.2'`. */
export function getShopifyCustomerPrivacyScriptUrl(version = DEFAULT_VERSION): string {
  return `https://cdn.shopify.com/shopifycloud/consent-tracking-api/v${version}/consent-tracking-api.js`
}
