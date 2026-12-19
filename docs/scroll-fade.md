# The scroll fade

- [What it does](#what-it-does)
- [What a CSS mask is](#what-a-css-mask-is)
- [How the bands are drawn](#how-the-bands-are-drawn)
- [Why a mask](#why-a-mask)
- [A duration of zero snaps](#a-duration-of-zero-snaps)
- [A timed duration leaves the top band on](#a-timed-duration-leaves-the-top-band-on)
- [The 1px range](#the-1px-range)
- [When there is nothing to scroll](#when-there-is-nothing-to-scroll)
- [The sticky History bar](#the-sticky-history-bar)

This note is about the fade at the top and bottom of the two scrolling panels. The rules live in `src/app/globals.css`, on `.panel__body`. The sticky History and Back bar sets one of those values from `StickyDefinitionToolbar` in `src/components/DefinitionPanel.tsx`.

## What it does

The definitions column and the reader each fade the text in two narrow bands, one at the top of the scrolling area, and another at the bottom.

Two different lengths describe a band. They are easy to mix up, because both are distances in pixels.

**Thickness** is the distance from the top edge of a band to its bottom edge. At full strength that distance is `--fade-band-max-thickness`: `0.75rem`, about 12px. The head band is the band at the top. The foot band is the band at the bottom. `--fade-band--head-thickness` is the current thickness of the head band. `--fade-band--foot-thickness` is the current thickness of the foot band. A thickness of `0px` means there is no band.

**Position** is where a band sits. `--fade-band--head-position` is the distance from the top of the scrolling area down to the top edge of the head band. It is `0px` unless the sticky History or Back bar is showing. Then the position equals that bar’s own height, measured from the top of the bar to the bottom of the bar, so the fade starts under the bar. That case is [below](#the-sticky-history-bar).

A band is present only when more content lies past that edge. When the text fits in the panel, both thicknesses are `0px`. When you are already at the top, the top thickness is `0px`. When you are already at the bottom, the bottom thickness is `0px`.

The reader toolbar, the button that hides definitions, and the Wiktionary attribution sit outside `.panel__body`. They do not fade.

## What a CSS mask is

A CSS mask is a stencil laid over an element. It does not paint a colour on top of the text. For each pixel, the stencil says how much of that pixel is visible.

- Where the mask is fully opaque, the text shows as usual.
- Where the mask is fully transparent, that pixel of the text is hidden. You see whatever is behind the panel.
- Where the mask is partly transparent, the text is partly see-through.

In this mask, black means opaque: show the text pixel in that same place. Transparent means hide that text pixel. The mask’s own pixels are not drawn.

The mask belongs to `.panel__body`, the scrolling area. The text in that area is what fades. The stencil also covers anything drawn inside that area, including a button that sticks to the top.

## How the bands are drawn

`--fade-band--head-thickness` and `--fade-band--foot-thickness` are CSS variables (custom properties). `@property` registers each one as a length, with an initial value of `0px`, and with `inherits: false`. After registration, the browser can change the length smoothly. Without registration, the variable is just a string, and a string jumps from one value to the next.

`fade-band--head-reveal` runs the top thickness up from `0px` to `--fade-band-max-thickness`. `fade-band--foot-hide` starts the bottom thickness at `--fade-band-max-thickness` and lets it return to `0px`. Both use `animation-timeline: scroll(self block)`. The clock for those animations is how far this element has scrolled, not a number of seconds. The top band’s thickness grows over the first part of the scroll. The bottom band’s thickness shrinks over the last part. The compiler may rewrite `scroll(self block)` to `scroll(self)`. Block is the default axis, so the meaning stays the same.

The mask has three layers. The later layers use `subtract`, which cuts them out of the first layer:

1. A solid black layer covers the whole scrolling area. The text stays visible.
2. The top layer is a gradient from black to transparent. Its top edge sits `--fade-band--head-position` below the top of the scrolling area. Its thickness is `--fade-band--head-thickness`. Subtracting black hides pixels, so the outer edge of the band disappears and the inner edge stays solid. In CSS that placement is `0 var(--fade-band--head-position)` and the size is `100% var(--fade-band--head-thickness)`: full width, thickness `--fade-band--head-thickness`.
3. The bottom layer is a gradient from transparent to black, sitting on the bottom edge of the scrolling area. Its thickness is `--fade-band--foot-thickness`.

`scroll-padding-block` is `--fade-band-max-thickness`, so a focused control is scrolled clear of a band at full thickness.

## Why a mask

The panels are translucent. They sit on a wash of colour that is fixed to the page. A strip painted over the text would have to match that wash, and the wash is not the same colour everywhere behind the panel. A mask hides the text itself, by the stencil above, so the page behind the panel shows through.

## A duration of zero snaps

The shorthand `animation: fade-band--head-reveal linear both` sets the duration to `0s`. The CSS compiler wrote that same `0s` when it expanded the shorthand. At a duration of `0s` the thickness does not grow as you scroll. The band is either absent or the full 12px. Measured while scrolled to the top, the top animation had already finished, so the top thickness was the full 12px. The bottom band only appeared in a jump at the very end.

`animation-duration: auto` is set on the line after the shorthand, so it replaces that `0s`. With `auto`, each animation lasts for the stretch of scrolling named in `animation-range`. The longhand has to follow the shorthand. If the longhand came first, the shorthand would set the duration back to `0s`.

## A timed duration leaves the top band on

A duration such as `1s` does grow the thickness while you scroll. It fails when the text already fits. With nothing to scroll, the browser treats that animation as finished. Fill mode `both` then keeps the last snapshot of the animation. For the top band, that snapshot is the full `0.75rem`. A panel whose text already fits still shows a fade at the top.

That showed up in measurement as `--fade-band--head-thickness: 12px` with no overflow (no text out of view), progress `1` (the animation had reached its end), and a current time of about `1.9%`. There was almost no scroll distance, and the animation was still over.

`animation-duration: auto` leaves that animation inactive when the text fits. Both thicknesses stay at the initial `0px`.

## The 1px range

`auto` was not enough on its own. The top range was originally `0` to `--fade-band-max-thickness`. A range that starts at `0` has already reached its start when the scroll position is `0`. When the text fits, that again counts as finished, and the top band is shown at full thickness. This showed up on a short reader, about the height of a phone, whose passage already fit. On a taller desktop panel the same `0` start had looked fine, which is why the first check missed it.

The range now starts at `1px`:

```css
animation-range:
  1px var(--fade-band-max-thickness),
  calc(100% - var(--fade-band-max-thickness)) 100%;
```

The first pair is the stretch of scrolling that thickens the top band: from `1px` scrolled to a thickness of `--fade-band-max-thickness`. The second pair is the stretch that thins the bottom band, over the last `--fade-band-max-thickness` of the scroll. At a scroll position of `0`, the top animation has not started. Fill mode `both` uses the first snapshot before the range, and that snapshot leaves `--fade-band--head-thickness` at `0px`. If the text already fits, you cannot scroll `1px`, so the animation never starts and the thickness stays `0px`.

Once there is something to scroll, the thickness still grows across the rest of `0.75rem`. At a scroll of 8px, with a full thickness of 12px, the top band was about 7.6px thick. That is `(8 − 1) / (12 − 1)` of the full thickness. Starting 1px later is too small a difference to see.

## When there is nothing to scroll

Two separate mistakes showed a band when every line was already in view. They look the same on screen, and they needed different fixes.

A time duration, such as `1s`, marks an animation with no overflow as finished. The top band then keeps its full thickness. `animation-duration: auto` leaves that animation inactive, and both thicknesses stay at `0px`. On a desktop panel whose text fit, both measured `0px` after this change.

A range that starts at `0` is already at its start when the scroll position is `0`. On a short panel that also counted as finished, and the top band came back even with `auto`. Starting the range at `1px` keeps scroll position `0` before the animation. The check on the short reader then showed no top band, and scrolling a longer passage still grew the top thickness and shrank the bottom thickness at the other end.

While you are part-way through a longer text, only the edge that still has hidden content fades. At the top, `--fade-band--head-thickness` is `0px` and `--fade-band--foot-thickness` is `0.75rem`. At the bottom, those two swap. In the middle, both bands are present.

Browsers without scroll-driven animations omit the fade. The scrollbar is still drawn, and it remains the cue that the panel can move.

## The sticky History bar

The History and Back buttons stick to the top of the definitions column. They are inside `.panel__body`. The mask covers them, because they are inside the element the stencil belongs to. A head band that starts at position `0` would fade the button along with the text.

The first attempt turned the top animation off while that bar was present:

```css
.panel__body:has(.definition-stack > .definition-toolbar) {
  animation-name: none, fade-band--foot-hide;
}
```

The button stayed solid. The text under the bar ended on a hard edge, with no fade.

The bar’s own height is not a constant. Padding, the button, and a wrapped label all change it. This height is the distance from the top of the bar to the bottom of the bar. It is not the thickness of the fade. `StickyDefinitionToolbar` attaches a `ResizeObserver` to the bar. On the first layout, and whenever that height changes, it reads `getBoundingClientRect().height` and writes the length onto the scrolling area as the position:

```js
root.style.setProperty("--fade-band--head-position", `${height}px`);
```

An inline custom property overrides the `0px` from the stylesheet. Scroll does not run this observer. Scroll still changes the band thicknesses through the animation above. The top gradient’s top edge is `--fade-band--head-position` below the top of the scrolling area, and the gradient’s thickness is still `--fade-band--head-thickness`. The band therefore begins at the bottom of the bar’s border box. That box includes the bar’s padding and border, and it stops before the bar’s margin. The bar’s `margin-bottom` is a gap under the button, and the fade begins in that gap. A measured bar was about 52px from top to bottom. With a 12px band, `scroll-padding-top` was about 64px.

When the bar unmounts, the effect removes the inline `--fade-band--head-position`. The position returns to `0px`. The history list and the other views then fade from the top of the scrolling area again.

“← Previous” on the history list uses the class `definition-toolbar` as well, and it is not sticky. The selector is `.definition-stack > .definition-toolbar`. That button is not inside `.definition-stack`, so it does not set `--fade-band--head-position`.

While the sticky bar is showing, `scroll-padding-top` is `calc(var(--fade-band--head-position) + var(--fade-band-max-thickness))`. A focused control lands below the bar and below a band at full thickness.
