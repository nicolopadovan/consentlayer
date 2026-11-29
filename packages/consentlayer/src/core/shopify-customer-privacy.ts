declare global {
  interface Window {
    Shopify?: {
      customerPrivacy?: ShopifyCustomerPrivacy
      loadFeatures?: (features: Array<{ name: string; version: string }>, callback: (error?: unknown) => void) => void
    }
  }
}

/** The keys of `Shopify.customerPrivacy.config` that ConsentLayer writes; the script reads them while it loads and on each call. */
export type ShopifyCustomerPrivacyConfig = {
  asyncConsent?: boolean
  asyncVisitorState?: boolean
  isHeadless?: boolean
}

type ShopifyCustomerPrivacy = {
  config?: ShopifyCustomerPrivacyConfig
  /**
   * `'loaded'` once the script holds the visitor's consent. A returning visitor's stored consent makes it `'loaded'`
   * when the script initialises, before `setTrackingConsent` has stored a new choice.
   */
  consentStatus?: string
  /** `false` while the stored consent declines analytics; the visitor tokens are readable only when it is `true`. */
  analyticsProcessingAllowed?: () => boolean
  setTrackingConsent?: (
    args:
      | boolean
      | {
          marketing?: boolean
          analytics?: boolean
          preferences?: boolean
          sale_of_data?: boolean
          headlessStorefront?: boolean
          checkoutRootDomain?: string
          storefrontRootDomain?: string
          storefrontAccessToken?: string
        },
    callback?: (error?: unknown) => void,
  ) => void
  currentVisitorConsent?: () => {
    marketing?: string
    analytics?: string
    preferences?: string
    sale_of_data?: string
  }
}

/** Dispatched on `document` once `setTrackingConsent` has stored the visitor's choice. */
export const SHOPIFY_CONSENT_COLLECTED = 'visitorConsentCollected'
/** Dispatched on `document` once the script has initialised. */
export const SHOPIFY_API_LOADED = 'consentTrackingApiLoaded'
