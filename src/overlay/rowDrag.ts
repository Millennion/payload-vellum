import { pathOf, withPathPrefix } from './marks.js'

/** A box in the page, as `getBoundingClientRect` gives it. */
export type Box = { bottom: number; left: number; right: number; top: number }

export type Point = { x: number; y: number }

/** An element of the page whose inline styles the drag can set. */
type Styleable = Element & ElementCSSInlineStyle

/** Near this edge of the view a drag scrolls the page, in CSS pixels. */
const EDGE = 48
/** The most a drag scrolls the page per frame, in CSS pixels. */
const MAX_SCROLL = 24
/** A drag starts once the pointer moved this far, in CSS pixels. */
const THRESHOLD = 4
/** How long rows take to glide to their places, in milliseconds. */
const GLIDE = 200
/** The inline styles a drag sets on the page's rows, and puts back afterwards. */
const STYLED = ['background-color', 'position', 'transition', 'translate', 'z-index'] as const

/** Whether a computed colour shows nothing. */
const isClear = (color: string) =>
  color === 'transparent' || /^rgba\(.*,\s*0\)$|\/\s*0\)$/.test(color)

/** The colour behind an element: the first around it that shows, else the canvas's. */
const backdropOf = (element: Element) => {
  for (let around = element.parentElement; around; around = around.parentElement) {
    const color = getComputedStyle(around).backgroundColor
    if (!isClear(color)) {
      return color
    }
  }
  return 'Canvas'
}

const sideBySide = (a: Box, b: Box) => a.top < b.bottom && b.top < a.bottom

/** Whether a list shows rows side by side (a grid of cards), not only one below the other. */
const isAcross = (boxes: Box[]) =>
  boxes.some((box, place) => place > 0 && sideBySide(boxes[place - 1], box))

const middle = (box: Box): Point => ({
  x: (box.left + box.right) / 2,
  y: (box.top + box.bottom) / 2,
})

/**
 * The place a row would go to when dragged by `delta`, among the boxes of its
 * list in index order, `from` being its own. Down a list it passes a row once
 * its leading edge (its bottom going down, its top going up) passes the
 * row's middle. Across (a grid of cards), it takes the place whose middle is
 * nearest its own.
 */
export const placeFor = (boxes: Box[], from: number, delta: Point): number => {
  const box = boxes[from]
  if (isAcross(boxes)) {
    const { x, y } = middle(box)
    const distance = (place: number) => {
      const other = middle(boxes[place])
      return Math.hypot(other.x - x - delta.x, other.y - y - delta.y)
    }
    let nearest = from
    for (const place of boxes.keys()) {
      if (distance(place) < distance(nearest)) {
        nearest = place
      }
    }
    return nearest
  }
  let to = from
  if (delta.y > 0) {
    while (to + 1 < boxes.length && middle(boxes[to + 1]).y < box.bottom + delta.y) {
      to += 1
    }
  } else {
    while (to > 0 && middle(boxes[to - 1]).y > box.top + delta.y) {
      to -= 1
    }
  }
  return to
}

/**
 * How far each row of a list moves, by place, when the row at place `from`
 * goes to place `to`. Across, each row takes the box of the place it gets, as
 * cards of one size do. Down, the rows are stacked again from the top of the
 * first, each its own height, with the gaps the list has between its places.
 */
export const shiftsFor = (boxes: Box[], from: number, to: number): Point[] => {
  const order = [...boxes.keys()]
  order.splice(to, 0, ...order.splice(from, 1))
  const shifts: Point[] = []
  if (isAcross(boxes)) {
    for (const [place, row] of order.entries()) {
      shifts[row] = { x: boxes[place].left - boxes[row].left, y: boxes[place].top - boxes[row].top }
    }
    return shifts
  }
  let top = boxes[0]?.top ?? 0
  for (const [place, row] of order.entries()) {
    shifts[row] = { x: 0, y: top - boxes[row].top }
    const gap = place + 1 < boxes.length ? boxes[place + 1].top - boxes[place].bottom : 0
    top += boxes[row].bottom - boxes[row].top + gap
  }
  return shifts
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

/** `delta`, cut short where it would take `box` out of `bounds`, a box around it. */
export const within = (box: Box, delta: Point, bounds: Box): Point => ({
  x: clamp(delta.x, bounds.left - box.left, bounds.right - box.right),
  y: clamp(delta.y, bounds.top - box.top, bounds.bottom - box.bottom),
})

/**
 * The parts of a computed `translate`, x and y at least, so that a shift adds
 * to the site's own: `none` is `0px 0px`.
 */
export const translateParts = (value: string): string[] => {
  const parts: string[] = []
  let depth = 0
  let part = ''
  for (const char of value === 'none' ? '' : value) {
    if (char === ' ' && depth === 0) {
      parts.push(part)
      part = ''
      continue
    }
    depth += char === '(' ? 1 : char === ')' ? -1 : 0
    part += char
  }
  if (part) {
    parts.push(part)
  }
  return [parts[0] || '0px', parts[1] || '0px', ...parts.slice(2)]
}

/** The rows of a list the page shows, in index order: for each index the first element marked with its path, `layout.2` for the list `layout`. */
const rowsOf = (list: string): [number, Styleable][] => {
  const rows = new Map<number, Styleable>()
  const prefix = `${list}.`
  for (const element of document.querySelectorAll(withPathPrefix(prefix))) {
    const rest = pathOf(element)!.slice(prefix.length)
    if (/^\d+$/.test(rest) && !rows.has(Number(rest)) && 'style' in element) {
      rows.set(Number(rest), element as Styleable)
    }
  }
  return [...rows].sort(([a], [b]) => a - b)
}

/** An element's box in the page, as scrolled to the top left. */
const boxInPage = (element: Element): Box => {
  const { bottom, left, right, top } = element.getBoundingClientRect()
  return {
    bottom: bottom + window.scrollY,
    left: left + window.scrollX,
    right: right + window.scrollX,
    top: top + window.scrollY,
  }
}

const placeBox = (element: HTMLElement, box: Box | null) => {
  element.hidden = !box
  if (box) {
    element.style.left = `${box.left}px`
    element.style.top = `${box.top}px`
    element.style.width = `${box.right - box.left}px`
    element.style.height = `${box.bottom - box.top}px`
  }
}

/**
 * Dragging a row to another place in its list by the row toolbar's grip, as
 * Payload's form drags rows: within their list. The row follows the pointer,
 * kept within the list, and the other rows glide aside to show where it
 * goes; let go, it glides into that place, and the rows stay there until the
 * page shows them so (`release`). Near the top or bottom of the view the page
 * scrolls along. Escape cancels. The grip keeps the pointer until it's let
 * go, so the click that ends the drag stays with the grip.
 */
export const createRowDrag = ({
  dragged,
  offset,
  onDrop,
  onEnd,
  onStart,
}: {
  /** The box put around the dragged row. */
  dragged: HTMLElement
  /** How far the dragged row's box stands off it: a row's outline offset. */
  offset: () => number
  /** The row at `path` was dropped at another place: index `to` of its list. */
  onDrop: (path: string, to: number) => void
  /** The drag ended, dropped or not. */
  onEnd: () => void
  /** The pointer moved far enough: the row is being dragged. */
  onStart: () => void
}) => {
  let drag: {
    /** Around all of the list's rows: the dragged row stays inside. */
    bounds: Box
    /** The list's rows where the page laid them out before the drag, by place. */
    boxes: Box[]
    /** Escape was pressed: nothing moves, whatever the pointer does. */
    cancelled: boolean
    /** The dragged row's place. */
    from: number
    grip: Element
    moved: boolean
    path: string
    /** The place the row would go to now. */
    place: number
    /** The pointer, in the view. */
    point: Point
    pointerId: number
    /** The list's rows the page shows, in index order: their index and element. */
    rows: [number, Styleable][]
    /** Where the pointer went down, in the page. */
    start: Point
  } | null = null
  let scrollFrame = 0
  let releaseTimer = 0
  /** The rows the drag styled: their own inline styles, and the computed ones a shift adds to. */
  const styled = new Map<
    Styleable,
    { own: [string, string, string][]; transition: string; translate: string[] }
  >()
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

  const styleOf = (element: Styleable) => {
    let style = styled.get(element)
    if (!style) {
      const computed = getComputedStyle(element)
      style = {
        own: STYLED.map((property) => [
          property,
          element.style.getPropertyValue(property),
          element.style.getPropertyPriority(property),
        ]),
        transition: computed.transition,
        translate: translateParts(computed.translate),
      }
      styled.set(element, style)
    }
    return style
  }

  /** Moves a row by `by` from where the page lays it out, gliding there or at once. */
  const shift = (element: Styleable, by: Point, glide: boolean) => {
    const { transition, translate } = styleOf(element)
    const own = `translate ${glide && !reducedMotion.matches ? GLIDE : 0}ms ease`
    // After the site's own transitions: for `translate`, the last one counts.
    element.style.setProperty('transition', transition ? `${transition}, ${own}` : own, 'important')
    const [x, y, ...z] = translate
    element.style.setProperty(
      'translate',
      [`calc(${x} + ${by.x}px)`, `calc(${y} + ${by.y}px)`, ...z].join(' '),
      'important',
    )
  }

  /**
   * Lifts the dragged row above the rows it passes. A row without a
   * background of its own takes the colour behind it, so that they don't
   * show through.
   */
  const lift = (element: Styleable) => {
    styleOf(element)
    const { backgroundColor, backgroundImage, position } = getComputedStyle(element)
    if (position === 'static') {
      element.style.setProperty('position', 'relative')
    }
    element.style.setProperty('z-index', '2147483646', 'important')
    if (isClear(backgroundColor) && backgroundImage === 'none') {
      element.style.setProperty('background-color', backdropOf(element), 'important')
    }
  }

  /**
   * Puts the rows' own inline styles back, at once: the page shows them
   * where it lays them out. With `glide`, they first glide back there.
   */
  const release = (glide = false) => {
    clearTimeout(releaseTimer)
    if (glide && styled.size) {
      for (const element of styled.keys()) {
        shift(element, { x: 0, y: 0 }, true)
      }
      releaseTimer = window.setTimeout(() => release(), reducedMotion.matches ? 0 : GLIDE)
      return
    }
    for (const [element, { own }] of styled) {
      for (const [property, value, priority] of own) {
        if (value) {
          element.style.setProperty(property, value, priority)
        } else {
          element.style.removeProperty(property)
        }
      }
      if (!element.getAttribute('style')) {
        element.removeAttribute('style')
      }
    }
    styled.clear()
  }

  /** Moves the dragged row with the pointer, and the others aside, once the drag has started. */
  const update = () => {
    if (!drag?.moved || drag.cancelled) {
      return
    }
    const { boxes, from, rows } = drag
    const delta = {
      x: drag.point.x + window.scrollX - drag.start.x,
      y: drag.point.y + window.scrollY - drag.start.y,
    }
    const place = placeFor(boxes, from, delta)
    if (place !== drag.place) {
      drag.place = place
      const shifts = shiftsFor(boxes, from, place)
      for (const [position, [, element]] of rows.entries()) {
        if (position !== from) {
          shift(element, shifts[position], true)
        }
      }
    }
    const by = within(boxes[from], delta, drag.bounds)
    shift(rows[from][1], by, false)
    const box = boxes[from]
    const x = by.x - window.scrollX
    const y = by.y - window.scrollY
    const outset = offset()
    placeBox(dragged, {
      bottom: box.bottom + y + outset,
      left: box.left + x - outset,
      right: box.right + x + outset,
      top: box.top + y - outset,
    })
  }

  /** Near the top or bottom of the view, the page scrolls, faster closer to the edge. */
  const scrollNearEdge = () => {
    scrollFrame = 0
    if (!drag?.moved || drag.cancelled) {
      return
    }
    const { y } = drag.point
    const by =
      y < EDGE ? Math.max(y - EDGE, -MAX_SCROLL) : Math.min(y - (window.innerHeight - EDGE), MAX_SCROLL)
    if (y < EDGE || y > window.innerHeight - EDGE) {
      window.scrollBy({ behavior: 'instant', top: by / 2 })
      update()
      scrollFrame = requestAnimationFrame(scrollNearEdge)
    }
  }

  /** Ends the drag: the rows glide back unless the row was dropped elsewhere. */
  const end = (dropped = false) => {
    if (!drag) {
      return
    }
    const { grip, pointerId } = drag
    drag = null
    cancelAnimationFrame(scrollFrame)
    scrollFrame = 0
    grip.removeEventListener('pointermove', onPointerMove as EventListener)
    grip.removeEventListener('pointerup', onPointerUp as EventListener)
    grip.removeEventListener('pointercancel', onLost)
    grip.removeEventListener('lostpointercapture', onLost)
    window.removeEventListener('keydown', onKeyDown, true)
    if (grip.hasPointerCapture(pointerId)) {
      grip.releasePointerCapture(pointerId)
    }
    dragged.hidden = true
    if (!dropped) {
      release(true)
    }
    onEnd()
  }

  const onLost = () => end()

  const onPointerMove = (event: PointerEvent) => {
    if (!drag || drag.cancelled || event.pointerId !== drag.pointerId) {
      return
    }
    drag.point = { x: event.clientX, y: event.clientY }
    if (!drag.moved) {
      const moved = Math.hypot(
        drag.point.x + window.scrollX - drag.start.x,
        drag.point.y + window.scrollY - drag.start.y,
      )
      if (moved < THRESHOLD) {
        return
      }
      drag.moved = true
      lift(drag.rows[drag.from][1])
      onStart()
    }
    update()
    if (!scrollFrame) {
      scrollFrame = requestAnimationFrame(scrollNearEdge)
    }
  }

  const onPointerUp = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) {
      return
    }
    const { boxes, cancelled, from, moved, path, place, rows } = drag
    const to = moved && !cancelled && place !== from ? rows[place][0] : null
    if (to !== null) {
      // Into its place, where it stays until the page shows it there.
      shift(rows[from][1], shiftsFor(boxes, from, place)[from], true)
    }
    end(to !== null)
    if (to !== null) {
      onDrop(path, to)
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && drag) {
      event.preventDefault()
      event.stopPropagation()
      drag.cancelled = true
      cancelAnimationFrame(scrollFrame)
      scrollFrame = 0
      dragged.hidden = true
      release(true)
    }
  }

  /** Starts dragging the row at `path`, a block or array row, by its grip. */
  const start = (event: PointerEvent, grip: Element, path: string) => {
    const row = /^(.+)\.(\d+)$/.exec(path)
    if (drag || event.button !== 0 || !row) {
      return
    }
    // No text selection, no native drag.
    event.preventDefault()
    // Measured where the page lays the rows out, not where a drop left them.
    release()
    const rows = rowsOf(row[1]).filter(([, element]) => {
      const { height, width } = element.getBoundingClientRect()
      return width > 0 || height > 0
    })
    const from = rows.findIndex(([index]) => index === Number(row[2]))
    if (from < 0) {
      return
    }
    const boxes = rows.map(([, element]) => boxInPage(element))
    drag = {
      bounds: {
        bottom: Math.max(...boxes.map((box) => box.bottom)),
        left: Math.min(...boxes.map((box) => box.left)),
        right: Math.max(...boxes.map((box) => box.right)),
        top: Math.min(...boxes.map((box) => box.top)),
      },
      boxes,
      cancelled: false,
      from,
      grip,
      moved: false,
      path,
      place: from,
      point: { x: event.clientX, y: event.clientY },
      pointerId: event.pointerId,
      rows,
      start: { x: event.clientX + window.scrollX, y: event.clientY + window.scrollY },
    }
    grip.setPointerCapture(event.pointerId)
    grip.addEventListener('pointermove', onPointerMove as EventListener)
    grip.addEventListener('pointerup', onPointerUp as EventListener)
    grip.addEventListener('pointercancel', onLost)
    grip.addEventListener('lostpointercapture', onLost)
    window.addEventListener('keydown', onKeyDown, true)
  }

  return {
    destroy: () => {
      end()
      release()
    },
    isDragging: () => drag !== null,
    /** Whether rows of the page are shifted: dragged, gliding, or where a drop put them. */
    isShifting: () => styled.size > 0,
    release,
    start,
    update,
  }
}
