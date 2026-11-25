# Notes

## Diacritics

For certain languages, Wiktionary only accepts lookups without diacritics. So far, we've found that Latin and Old English fall into this category. We've made a special rule for lookups when one of these languages is selected, but when language "Any | ?" is selected, a word with a diacritic from one of these languages will not be found.

## Eviction

Check that we warn the user if their data will be lost due to new data being added and causing total data to exceed size limits. Also on import.

## Style

Decide if I actually want that parchment effect.

## Errors

Make sure we have appropriate console and user-facing error messages for cases where a resource is not (immediately) available. Make sure we have an appropriate re-try policy for each resource.

## Firewall

Hobby allows one firewall rate-limit rule, set in the project’s Firewall page rather than in the repo. Add New → Rule. The rows under the description box are what is saved: name `lookups`, Request Path equals `/api/define` or Request Path equals `/api/languages`, then Rate Limit, 60 requests per 60 seconds per IP address, follow-up Too Many Requests (429). Save Rule, then Review Changes and Publish. A second rule for `/api/sync` would not leave Log, so sync stays on the in-app limit.
