---
'consentlayer': patch
---

Fix consent choices being recorded twice when `shopifyCustomerPrivacy()` is used. Shopify echoes the choice ConsentLayer sends it back as a `visitorConsentCollected` event, with `sale_of_data` added, and that echo was stored and recorded as a second change less than a second later. The adapter now ignores events that arrive while its own `setTrackingConsent` call is in flight; a change made through Shopify at any other time is still taken.
