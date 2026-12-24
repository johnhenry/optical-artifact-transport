---
"@johnhenry/oat-protocol": patch
---

Deprecate the `CapabilityGrant` type: it is reserved and not enforced, and will be removed in the next major version. The README now says what is enforced (requested, policy and approved capability names, intersected). No runtime change.
