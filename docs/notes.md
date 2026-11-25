# Notes

## Diacritics

For certain languages, Wiktionary only accepts lookups without diacritics. So far, we've found that Latin and Old English fall into this category. We've made a special rule for lookups when one of these languages is selected, but when language "Any | ?" is selected, a word with a diacritic from one of these languages will not be found.

## Eviction

Check that we warn the user if their data will be lost due to new data being added and causing total data to exceed size limits. Also on import.

## Style

Decide if I actually want that parchment effect.

## Errors

Make sure we have appropriate console and user-facing error messages for cases where a resource is not (immediately) available. Make sure we have an appropriate re-try policy for each resource.
