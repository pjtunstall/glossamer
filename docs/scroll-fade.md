# The scroll fade

- [What it does](#what-it-does)
- [How the bands are drawn](#how-the-bands-are-drawn)
- [Why a mask](#why-a-mask)
- [A duration of zero snaps](#a-duration-of-zero-snaps)
- [A timed duration leaves the top band on](#a-timed-duration-leaves-the-top-band-on)
- [The 1px range](#the-1px-range)
- [When there is nothing to scroll](#when-there-is-nothing-to-scroll)
- [The sticky History bar](#the-sticky-history-bar)

This note is about the fade at the top and bottom of the two scrolling panels. The rules live in `src/app/globals.css`, on `.panel__body`. The sticky History and Back bar sets one of those values from `StickyDefinitionToolbar` in `src/components/DefinitionPanel.tsx`.

## What it does

The definitions column and the reader each fade across a short band at the top of the scrolling area, and across another at the bottom. The band is `--fade-size`, which is `0.75rem` (12px at the usual root font size). A band is present only when more content lies past that edge. When the text fits in the panel, both bands are absent. When you are already at the top, the top band is absent. When you are already at the bottom, the bottom band is absent.

The reader toolbar, the button that hides definitions, and the Wiktionary attribution sit outside `.panel__body`. They do not fade.

## How the bands are drawn

The fade is a CSS mask on the scrolling area. There is no extra element painted over the text.

Two custom properties hold the band heights. `--fade-start` is the top band. `--fade-end` is the bottom band. `@property` registers each one as a length, with an initial value of `0px`, and with `inherits: false`. Registration is what allows the animation to interpolate them. An unregistered custom property is a string, and a string jumps from one value to the next instead of growing.

`reveal-fade-start` runs `--fade-start` up to `--fade-size`. `hide-fade-end` starts `--fade-end` at `--fade-size` and lets it return to `0px`. Both use `animation-timeline: scroll(self block)`, so that element’s own scroll position drives both animations. The top band grows over the first part of the scroll. The bottom band shrinks over the last part. The compiler may rewrite `scroll(self block)` to `scroll(self)`. Block is the default axis, so the meaning stays the same.

The mask has three layers, and the later layers use `subtract`:

1. A solid black layer leaves the whole area visible. In a mask, black means “show this pixel.”
2. The top layer is a gradient from black to transparent. It is placed at `--fade-top` and its height is `--fade-start`. Subtracting black hides pixels, so the outer edge of the band disappears and the inner edge stays solid.
3. The bottom layer is a gradient from transparent to black, placed along the bottom edge, with height `--fade-end`.

`--fade-top` is `0px` unless the sticky History or Back bar is showing. That case is [below](#the-sticky-history-bar).

`scroll-padding-block` is also `--fade-size`, so a focused control is scrolled clear of the band.

## Why a mask

The panels are translucent. They sit on a wash of colour that is fixed to the page. A strip painted over the text would have to match that wash, and the wash is not the same colour everywhere behind the panel. A mask fades the text itself, so the page behind the panel shows through.

## A duration of zero snaps

The shorthand `animation: reveal-fade-start linear both` sets the duration to `0s`. The CSS compiler wrote that same `0s` when it expanded the shorthand. At a duration of `0s` the band does not grow as you scroll. It is either fully off or fully on. Measured while scrolled to the top, the top animation was already at the end of its progress, so the top band was the full 12px. The bottom band only appeared in a jump at the very end.

`animation-duration: auto` is set on the line after the shorthand, so it replaces that `0s`. With `auto`, each animation lasts for the scroll range named in `animation-range`. The longhand has to follow the shorthand. Written first, the shorthand would set the duration back to `0s`.

## A timed duration leaves the top band on

A duration such as `1s` does grow the band while you scroll. It fails when the text already fits. With nothing to scroll, the browser reports that scroll timeline as finished. Fill mode `both` then keeps the last keyframe. For the top band, the last keyframe is the full `0.75rem`. A panel whose text already fits still shows a fade at the top.

That showed up in measurement as `--fade-start: 12px` with no overflow, progress `1`, and a current time of about `1.9%`. The timeline had almost no length, and the animation was still treated as over.

`animation-duration: auto` leaves that timeline inactive. Both custom properties stay at the initial `0px`.

## The 1px range

`auto` was not enough on its own. The top range was originally `0` to `--fade-size`. A range that starts at `0` has already reached its start when the scroll position is `0`. When the text fits, that again counts as finished, and the top band is painted. This showed up on a short reader, about the height of a phone, whose passage already fit. On a taller desktop panel the same `0` start had looked fine, which is why the first check missed it.

The range now starts at `1px`:

```css
animation-range: 1px var(--fade-size), calc(100% - var(--fade-size)) 100%;
```

The first pair is the top band. The second pair is the bottom band. At a scroll position of `0`, the top animation has not started. Fill mode `both` uses the first keyframe before the range, and that keyframe leaves `--fade-start` at `0px`. If the text already fits, you cannot scroll `1px`, so the animation never starts and the band stays off.

Once there is something to scroll, the band still grows across the rest of `0.75rem`. At a scroll of 8px, with a 12px band, the height was about 7.6px. That is `(8 − 1) / (12 − 1)` of the full band. The one-pixel offset is too small to see.

## When there is nothing to scroll

Two separate mistakes painted a band when every line was already in view. They look the same on screen, and they needed different fixes.

A time duration, such as `1s`, marks a timeline with no overflow as finished. The top band then holds its full height. `animation-duration: auto` leaves that timeline inactive, and both bands stay at `0px`. On a desktop panel whose text fit, both measured `0px` after this change.

A range that starts at `0` is already at its start when the scroll position is `0`. On a short panel that also counted as finished, and the top band came back even with `auto`. Starting the range at `1px` keeps scroll position `0` before the animation. The check on the short reader then showed no top band, and scrolling a longer passage still grew the band and shrank it at the other end.

While you are part-way through a longer text, only the edge that still has hidden content fades. At the top, `--fade-start` is `0px` and `--fade-end` is `0.75rem`. At the bottom, those two swap. In the middle, both bands are present.

Browsers without scroll-driven animations omit the fade. The scrollbar is still drawn, and it remains the cue that the panel can move.

## The sticky History bar

The History and Back buttons stick to the top of the definitions column. They are inside `.panel__body`. A mask on a parent covers every descendant. A top band placed at `0` fades the button along with the text.

The first attempt turned the top animation off while that bar was present:

```css
.panel__body:has(.definition-stack > .definition-toolbar) {
  animation-name: none, hide-fade-end;
}
```

The button stayed solid. The text under the bar ended on a hard edge, with no fade.

The bar’s height is not a constant. Padding, the button, and a wrapped label all change it. `StickyDefinitionToolbar` attaches a `ResizeObserver` to the bar. On the first layout, and whenever the height changes, it reads `getBoundingClientRect().height` and writes that length onto the scrolling area:

```js
root.style.setProperty("--fade-top", `${height}px`);
```

An inline custom property overrides the `0px` from the stylesheet. Scroll does not run this observer. Scroll still changes the band height through the animation above. The top gradient is placed at `0 var(--fade-top)` and its height is still `--fade-start`, so the band begins at the bottom of the bar’s border box. The bar’s `margin-bottom` sits outside that box, and the fade begins in that gap. A measured bar was about 52px tall. With the 12px band, `scroll-padding-top` was about 64px.

When the bar unmounts, the effect removes the inline `--fade-top`. The history list and the other views then fade from the top again.

“← Previous” on the history list uses the class `definition-toolbar` as well, and it is not sticky. The selector is `.definition-stack > .definition-toolbar`. That button is not inside `.definition-stack`, so it does not set `--fade-top`.

While the sticky bar is showing, `scroll-padding-top` is `calc(var(--fade-top) + var(--fade-size))`. A focused control lands below the bar and below the band.
