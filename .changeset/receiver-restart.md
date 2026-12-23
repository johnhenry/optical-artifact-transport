---
"@johnhenry/oat-receiver": patch
---

`start()` works again after `stop()` (a scanning session returns to `idle`), and calling it from `rejected` no longer adds a second scan loop.
