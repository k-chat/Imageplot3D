import { gsap } from 'gsap'
import { SplitText } from 'gsap/SplitText'

gsap.registerPlugin(SplitText)

function readNumber(element, attribute, fallback) {
  const value = Number.parseFloat(element.getAttribute(attribute))
  return Number.isFinite(value) ? value : fallback
}

function clampPage(page, count) {
  return Math.max(0, Math.min(page, Math.max(0, count - 1)))
}

/**
 * Small wrapper around GSAP SplitText for the journey narrative.
 *
 * Elements marked with `data-text-animation` fade in and out. Elements that
 * also carry `data-text-animation-split` are broken into masked lines and
 * revealed with a staggered yPercent tween.
 *
 * A split element can add `data-text-animation-lines="4"` to become a fixed
 * multi-line window: every line is positioned in one of N slots and the story
 * pages through the paragraph while the chapter heading stays put.
 */
export default class TextAnimation {
  constructor() {
    this.root = null
    this.animations = []
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  }

  init(root = document) {
    this.destroy()
    this.root = root

    const elements = root.querySelectorAll('[data-text-animation]')
    for (const element of elements) {
      const base = {
        element,
        inDuration: readNumber(element, 'data-text-animation-in-duration', 0.6),
        outDuration: readNumber(element, 'data-text-animation-out-duration', 0.3),
        inDelay: readNumber(element, 'data-text-animation-in-delay', 0),
      }

      if (!this.reducedMotion && element.hasAttribute('data-text-animation-split')) {
        const linesPerPage = Number.parseInt(
          element.getAttribute('data-text-animation-lines') || '0',
          10
        ) || 0
        const windowed = linesPerPage > 0

        const split = SplitText.create(element, {
          type: 'lines',
          mask: 'lines',
          // A fixed-height window changes the element's height, so re-splitting
          // is handled by the story's debounced resize handler instead.
          autoSplit: !windowed,
        })

        const animation = {
          ...base,
          kind: 'split',
          split,
          windowed,
          linesPerPage,
          pages: [],
          page: 0,
          pageTimeline: null,
          hasRevealed: false,
          lineHeight: 0,
          inStagger: readNumber(element, 'data-text-animation-in-stagger', 0.06),
          outStagger: readNumber(element, 'data-text-animation-out-stagger', 0.04),
        }
        this.animations.push(animation)

        if (windowed) this.layoutPages(animation)
        else gsap.set(split.lines, { yPercent: 100 })
      } else {
        this.animations.push({ ...base, kind: 'fade' })
        gsap.set(element, { autoAlpha: 0 })
      }
    }

    return this
  }

  /** Build line pages and turn the paragraph into a fixed-height window. */
  layoutPages(animation) {
    const { element, split, linesPerPage } = animation
    if (animation.pageTimeline) {
      animation.pageTimeline.kill()
      animation.pageTimeline = null
    }

    const lines = split.lines
    const masks = split.masks
    const firstLine = lines[0]
    const measured = firstLine
      ? firstLine.getBoundingClientRect().height
      : Number.parseFloat(getComputedStyle(element).lineHeight)
    animation.lineHeight = measured || Number.parseFloat(getComputedStyle(element).lineHeight) || 0

    animation.pages = []
    for (let start = 0; start < lines.length; start += linesPerPage) {
      const entries = []
      for (let i = start; i < Math.min(start + linesPerPage, lines.length); i++) {
        entries.push({ line: lines[i], mask: masks[i] })
      }
      animation.pages.push(entries)
    }

    animation.page = clampPage(animation.page, animation.pages.length)
    element.style.position = 'relative'
    element.style.height = `${animation.lineHeight * linesPerPage}px`
    element.style.overflow = 'hidden'

    for (const mask of masks) {
      if (!mask) continue
      mask.style.position = 'absolute'
      mask.style.top = '0'
      mask.style.left = '0'
      mask.style.right = '0'
      mask.style.width = '100%'
      mask.style.visibility = 'hidden'
    }

    gsap.killTweensOf(lines)
    gsap.set(lines, { yPercent: 100 })

    if (animation.hasRevealed) this.showPage(animation, animation.page)
  }

  showPage(animation, page) {
    const entries = animation.pages[page] || []
    entries.forEach(({ line, mask }, slot) => {
      if (mask) {
        mask.style.top = `${slot * animation.lineHeight}px`
        mask.style.visibility = 'visible'
      }
      gsap.set(line, { yPercent: 0 })
    })
  }

  scoped(scope) {
    if (!scope) return this.animations
    return this.animations.filter(({ element }) => element === scope || scope.contains(element))
  }

  windowedFor(scope) {
    return this.scoped(scope).find(animation => animation.kind === 'split' && animation.windowed) || null
  }

  /** Number of line pages in a chapter's paragraph. */
  pageCount(scope) {
    return this.windowedFor(scope)?.pages.length || 1
  }

  /** Move a paragraph from one line page to another. */
  setPage(scope, page, { direction = 1 } = {}) {
    const animation = this.windowedFor(scope)
    if (!animation || !animation.pages.length) return null

    page = clampPage(page, animation.pages.length)

    // The scroll can reverse before a page tween has committed. If this page is
    // still the registered one, cancel the outgoing tween and bring its lines
    // back instead of letting the old tween finish on the wrong page.
    if (page === animation.page) {
      if (!animation.pageTimeline) return null

      animation.pageTimeline.kill()
      const entries = animation.pages[page] || []
      entries.forEach(({ mask }, slot) => {
        if (mask) {
          mask.style.top = `${slot * animation.lineHeight}px`
          mask.style.visibility = 'visible'
        }
      })

      const restore = gsap.timeline()
      restore.to(entries.map(entry => entry.line), {
        yPercent: 0,
        duration: animation.inDuration * 0.6,
        stagger: animation.inStagger,
        ease: 'power2.out',
        overwrite: true,
      })
      animation.pageTimeline = restore
      restore.eventCallback('onComplete', () => {
        if (animation.pageTimeline === restore) animation.pageTimeline = null
      })
      return restore
    }

    if (animation.pageTimeline) animation.pageTimeline.kill()
    animation.hasRevealed = true

    const previous = animation.pages[animation.page] || []
    const next = animation.pages[page] || []
    const outOffset = direction >= 0 ? -100 : 100
    const inOffset = direction >= 0 ? 100 : -100

    const timeline = gsap.timeline()
    timeline.to(previous.map(entry => entry.line), {
      yPercent: outOffset,
      duration: animation.outDuration,
      stagger: animation.outStagger,
      ease: 'power2.in',
    }, 0)
    timeline.call(() => {
      for (const { mask } of previous) {
        if (mask) mask.style.visibility = 'hidden'
      }
      animation.page = page
      next.forEach(({ line, mask }, slot) => {
        if (mask) {
          mask.style.top = `${slot * animation.lineHeight}px`
          mask.style.visibility = 'visible'
        }
        gsap.set(line, { yPercent: inOffset })
      })
    })
    timeline.to(next.map(entry => entry.line), {
      yPercent: 0,
      duration: animation.inDuration,
      stagger: animation.inStagger,
      ease: 'expo.out',
    })

    animation.pageTimeline = timeline
    timeline.eventCallback('onComplete', () => {
      if (animation.pageTimeline === timeline) animation.pageTimeline = null
    })
    return timeline
  }

  /** Put a chapter's text back into its hidden "waiting" state. */
  reset(scope, direction = 1) {
    const offset = direction >= 0 ? 100 : -100
    for (const animation of this.scoped(scope)) {
      if (animation.kind === 'split') {
        if (animation.pageTimeline) {
          animation.pageTimeline.kill()
          animation.pageTimeline = null
        }
        animation.hasRevealed = false
        gsap.killTweensOf(animation.split.lines)

        if (animation.windowed) {
          animation.page = 0
          for (const mask of animation.split.masks) {
            if (mask) mask.style.visibility = 'hidden'
          }
        }

        gsap.set(animation.split.lines, { yPercent: offset })
      } else {
        gsap.killTweensOf(animation.element)
        gsap.set(animation.element, {
          autoAlpha: 0,
          y: direction >= 0 ? 12 : -12,
        })
      }
    }
  }

  animateIn(scope, { delay = 0, page = null, direction = 1 } = {}) {
    const timeline = gsap.timeline({ delay })
    const inOffset = direction >= 0 ? 100 : -100

    for (const animation of this.scoped(scope)) {
      const { element, kind, inDuration, inDelay } = animation

      if (kind === 'split') {
        if (animation.pageTimeline) {
          animation.pageTimeline.kill()
          animation.pageTimeline = null
        }
        animation.hasRevealed = true
        gsap.killTweensOf(animation.split.lines)

        if (animation.windowed) {
          if (Number.isInteger(page)) {
            animation.page = clampPage(page, animation.pages.length)
          }
          const entries = animation.pages[animation.page] || []
          entries.forEach(({ line, mask }, slot) => {
            if (mask) {
              mask.style.top = `${slot * animation.lineHeight}px`
              mask.style.visibility = 'visible'
            }
            gsap.set(line, { yPercent: inOffset })
          })
          timeline.to(entries.map(entry => entry.line), {
            yPercent: 0,
            duration: inDuration,
            stagger: animation.inStagger,
            ease: 'expo.out',
          }, inDelay)
        } else {
          timeline.to(animation.split.lines, {
            yPercent: 0,
            duration: inDuration,
            stagger: animation.inStagger,
            ease: 'expo.out',
          }, inDelay)
        }
      } else {
        gsap.killTweensOf(element)
        timeline.to(element, {
          autoAlpha: 1,
          y: 0,
          duration: inDuration,
          ease: 'power2.out',
        }, inDelay)
      }
    }

    return timeline
  }

  animateOut(scope, { direction = 1 } = {}) {
    const offset = direction >= 0 ? -100 : 100
    const timeline = gsap.timeline()

    for (const animation of this.scoped(scope)) {
      const { element, kind, outDuration, outStagger = 0 } = animation

      if (kind === 'split') {
        if (animation.pageTimeline) {
          animation.pageTimeline.kill()
          animation.pageTimeline = null
        }
        animation.hasRevealed = false
        gsap.killTweensOf(animation.split.lines)

        const lines = animation.windowed
          ? (animation.pages[animation.page] || []).map(entry => entry.line)
          : animation.split.lines

        timeline.to(lines, {
          yPercent: offset,
          duration: outDuration,
          stagger: outStagger,
          ease: 'power2.in',
        }, 0)
      } else {
        gsap.killTweensOf(element)
        timeline.to(element, {
          autoAlpha: 0,
          y: direction >= 0 ? -10 : 10,
          duration: outDuration,
          ease: 'power2.in',
        }, 0)
      }
    }

    return timeline
  }

  destroy() {
    for (const animation of this.animations) {
      const { element, kind, split, windowed } = animation
      if (animation.pageTimeline) {
        animation.pageTimeline.kill()
        animation.pageTimeline = null
      }
      gsap.killTweensOf(element)

      if (kind === 'split') {
        gsap.killTweensOf(split.lines)
        split.revert()
        if (windowed) {
          element.style.removeProperty('height')
          element.style.removeProperty('overflow')
          element.style.removeProperty('position')
        }
      }

      gsap.set(element, { clearProps: 'opacity,visibility,transform' })
    }

    this.animations = []
    this.root = null
  }
}
