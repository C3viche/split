import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { GripVertical, Plus, SlidersHorizontal, X } from 'lucide-react'
import { useArranged } from './arrangement'
import { CardRoom } from './cardRoom'
import {
    acrossAt,
    arranged,
    change,
    highest,
    lowest,
    move,
    pixels,
    shownOf,
    spots,
    step,
    steps,
    widthName,
    widthsOf,
    type Across,
    type Board,
    type Layout,
    type StoredCard,
} from './layout'

type Rect = { x: number; y: number; w: number; h: number }
type Held = {
    id: string
    stretch: boolean
    pointer: number
    /** The layout to return to, where the card was, and how many sixths wide. */
    before: Layout
    from: Rect
    wide: number
    /** From the pointer to the corner that follows it. */
    dx: number
    dy: number
    /** Where the pointer went down. Until it has moved a little, nothing does. */
    start: { x: number; y: number }
    moved: boolean
    /** The size the pointer asks for, and what is drawn on the way to the size that will stay. */
    size: { w: number; h: number }
    drawn: Rect
    time: number
}
/** The grid as it was last measured: its width, and the height each card needs at the widths it has had. */
type Measured = { width: number; across: Across; needs: Record<string, number> }

const glide = { duration: 460, easing: 'cubic-bezier(.22,1.12,.36,1)' }
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
/** The list shows fewer rows in a lower card, so its content does not set its height. */
const shortest = 7
/** The cards below the races. Measured before they are first shown, each is put right under the one above it. */
export function CardGrid({
    contents,
    board,
    waiting,
}: {
    /** The cards that have something to show in this view. */
    contents: Partial<Record<string, ReactNode>>
    board: Board
    /** Cards that belong to this view and have nothing to show yet. They can be hidden and brought back as well. */
    waiting?: string[]
}) {
    const arrangement = useArranged()
    const { cards, order, editing } = arrangement
    const here = (id: string) => contents[id] !== undefined,
        gap = board.gap.x,
        nameOf = (id: string) => board.names[id] ?? id
    const shown = shownOf(cards, board, here)
    const hidden = shownOf(
        cards.map(card => ({ ...card, off: card.off ? undefined : true })),
        board,
        id => here(id) || !!waiting?.includes(id),
    )
    // What is hidden from the start is nothing to remind of.
    const missed = hidden.filter(({ id }) => !board.off?.includes(id)).length
    const [measured, setMeasured] = useState<Measured>()
    const across = measured?.across ?? 3
    const placed = spots(shown, board, across, (id, w) => measured?.needs[id + w]),
        spotOf = new Map(placed.map(spot => [spot.id, spot]))
    const [menu, setMenu] = useState<string>()
    const [said, setSaid] = useState('')
    const grid = useRef<HTMLDivElement>(null),
        tag = useRef<HTMLDivElement>(null),
        finish = useRef<HTMLButtonElement>(null)
    const faces = useRef(new Map<string, HTMLElement>())
    const running = useRef(new Map<string, Animation>())
    const held = useRef<Held>(null),
        at = useRef({ x: 0, y: 0 }),
        frame = useRef(0)
    const left = useRef<Map<string, Rect>>(null)
    // What the pointer and the scrolling frames work with, which outlive one drawing of the page.
    /** Measures again once nothing moves, because nothing is measured while something does. */
    const calm = useRef(() => {})
    const latest = useRef({ cards, shown, board, arrangement, measured, spotOf })

    const rectOf = useCallback((face: Element): Rect => {
        const box = face.getBoundingClientRect(),
            base = grid.current!.getBoundingClientRect()
        return { x: box.left - base.left, y: box.top - base.top, w: box.width, h: box.height }
    }, [])
    const rects = useCallback(() => new Map([...faces.current].map(([id, face]) => [id, rectOf(face)])), [rectOf])
    /** Ends a card's movement where the layout has it. */
    const rest = useCallback((id: string) => {
        const animation = running.current.get(id),
            cell = faces.current.get(id)?.parentElement
        running.current.delete(id)
        animation?.cancel()
        if (cell) cell.style.zIndex = ''
    }, [])
    /** Moves each card from where it was to where it is now. */
    const travel = useCallback(
        (from: Map<string, Rect>, top?: string) => {
            const moving = [...faces.current].filter(([id]) => id !== held.current?.id)
            for (const [id] of moving) rest(id)
            if (still()) return
            const to = new Map(moving.map(([id, face]) => [id, rectOf(face)]))
            for (const [id, face] of moving) {
                const a = from.get(id),
                    b = to.get(id)!
                if (a && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 1) continue
                const sized = !!a && Math.abs(a.w - b.w) + Math.abs(a.h - b.h) > 1
                if (id === top) face.parentElement!.style.zIndex = '4'
                const animation = face.animate(
                    a
                        ? [
                              {
                                  transform: `translate(${a.x - b.x}px,${a.y - b.y}px)`,
                                  ...(sized && { width: a.w + 'px', height: a.h + 'px' }),
                              },
                              { transform: 'none', ...(sized && { width: b.w + 'px', height: b.h + 'px' }) },
                          ]
                        : [
                              { opacity: 0, transform: 'translateY(24px)' },
                              { opacity: 1, transform: 'none' },
                          ],
                    glide,
                )
                running.current.set(id, animation)
                animation.onfinish = () => {
                    if (running.current.get(id) !== animation) return
                    rest(id)
                    calm.current()
                }
            }
        },
        [rectOf, rest],
    )

    /** Measures what each card needs at its width. Returns whether something changed, and the page is to be drawn again. */
    const measure = useCallback(() => {
        const { shown, board, measured, spotOf } = latest.current,
            gap = board.gap.x,
            width = grid.current!.clientWidth,
            across = acrossAt(width)
        // Off the page, as while Settings is opening.
        if (!width) return false
        const old = measured?.width === width ? measured.needs : {},
            column = (width + gap) / 6
        const now = measured?.across === across ? [...spotOf.values()] : spots(shown, board, across, (id, w) => old[id + w])
        const list = now.flatMap(({ id, w }) => {
            const face = faces.current.get(id)
            return face ? [{ id, w, face, was: face.style.cssText }] : []
        })
        // All are changed before any is read, so the browser lays the page out once.
        // Safari and Firefox take a min-height of min-content as none, and a card of no height would hide under the next.
        for (const { w, face } of list) face.style.cssText += `;width:${w * column - gap}px;height:min-content;min-height:0`
        const fresh = list.map(({ id, w, face }) => {
            const card = shown.find(card => card.id === id),
                picked = across === 1 ? card?.tall : card?.h
            // The list shows as many rows as fit the height that was picked, down to two, until more are asked for.
            const fits = id === board.list && picked && !face.querySelector('[data-more]') && face.querySelectorAll('tbody tr').length > 2
            return [id + w, fits ? pixels(shortest) : face.offsetHeight] as const
        })
        for (const { face, was } of list) face.style.cssText = was
        if (measured?.width === width && fresh.every(([key, height]) => Math.abs((old[key] ?? 0) - height) < 1)) return false
        setMeasured({ width, across, needs: { ...old, ...Object.fromEntries(fresh) } })
        return true
    }, [])
    const commit = useCallback(
        (next: Layout) => {
            if (latest.current.arrangement.editing === 'saving') return
            left.current = rects()
            latest.current.arrangement.change(next)
        },
        [rects],
    )

    /** The least height a member can give a card at its width. */
    const floorOf = (id: string) => {
        const { board, measured, spotOf } = latest.current
        return id === board.list ? pixels(shortest) : Math.max(pixels(lowest), measured?.needs[id + spotOf.get(id)?.w] ?? 0)
    }

    /** Draws the held card for this moment, whatever its cell does. The cell is where it will be once it is let go. */
    const follow = useCallback(() => {
        const hold = held.current,
            face = hold && faces.current.get(hold.id)
        if (!hold || !face) return
        const cell = face.parentElement!
        if (!hold.stretch) {
            const base = grid.current!.getBoundingClientRect(),
                x = at.current.x - base.left - hold.dx,
                y = at.current.y - base.top - hold.dy
            face.style.width = hold.from.w + 'px'
            face.style.height = hold.from.h + 'px'
            face.style.transform = `translate(${x - cell.offsetLeft}px,${y - cell.offsetTop}px) scale(1.015)`
            return
        }
        const { drawn } = hold,
            spot = latest.current.spotOf.get(hold.id)
        face.style.width = drawn.w + 'px'
        face.style.height = drawn.h + 'px'
        face.style.transform = `translate(${drawn.x - cell.offsetLeft}px,${drawn.y - cell.offsetTop}px)`
        const label = tag.current!,
            tall = Math.round(steps(cell.offsetHeight))
        label.textContent =
            (latest.current.measured?.across === 1 ? '' : widthName(spot?.w ?? 6) + ', ') +
            tall +
            ' tall' +
            (tall >= highest ? ', the most' : '')
        label.style.transform = `translate(${drawn.x + drawn.w - label.offsetWidth - 14}px,${drawn.y + drawn.h - label.offsetHeight - 44}px)`
    }, [])

    /** Brings a stretched card to the size it will keep, with a little give toward the pointer. */
    const settle = useCallback(
        (time: number) => {
            const hold = held.current
            const cell = hold && faces.current.get(hold.id)?.parentElement
            if (!hold?.stretch || !cell) return
            const to = { x: cell.offsetLeft, y: cell.offsetTop, w: cell.offsetWidth, h: cell.offsetHeight },
                instant = still(),
                { drawn } = hold
            const give = (wanted: number, kept: number) => (instant ? 0 : Math.max(-36, Math.min(36, (wanted - kept) * 0.22)))
            const part = instant || !hold.time ? 1 : 1 - Math.exp(-(time - hold.time) / 75)
            hold.time = time
            const goal = {
                x: to.x,
                y: to.y,
                w: to.w + (latest.current.measured?.across === 1 ? 0 : give(hold.size.w, to.w)),
                h: to.h + give(hold.size.h, to.h),
            }
            // Not past the edge of the page, where it would add a scroll bar.
            goal.w = Math.min(goal.w, grid.current!.clientWidth - goal.x + 10)
            if (Math.abs(goal.x - drawn.x) + Math.abs(goal.y - drawn.y) + Math.abs(goal.w - drawn.w) + Math.abs(goal.h - drawn.h) < 0.5)
                return
            for (const side of ['x', 'y', 'w', 'h'] as const) drawn[side] += (goal[side] - drawn[side]) * part
            follow()
        },
        [follow],
    )

    /** Where the held card would go, or which size it would settle on. */
    const aim = useCallback(() => {
        const hold = held.current
        if (!hold?.moved) return
        const { cards, shown, board, measured } = latest.current,
            gap = board.gap.x,
            base = grid.current!.getBoundingClientRect(),
            width = base.width
        const across = acrossAt(width),
            column = (width + gap) / 6,
            card = shown.find(card => card.id === hold.id)
        if (!card) return
        const px = at.current.x - base.left,
            py = at.current.y - base.top
        if (hold.stretch) {
            hold.size = { w: px + hold.dx - hold.from.x, h: py + hold.dy - hold.from.y }
            const start = hold.before.find(card => card.id === hold.id)!,
                room = width - hold.from.x
            const near = (list: number[]) =>
                list.reduce((a, b) => (Math.abs(b * column - gap - hold.size.w) < Math.abs(a * column - gap - hold.size.w) ? b : a))
            const widths = widthsOf(hold.id, board, across),
                fits = widths.filter(w => w * column - gap <= room + 1)
            const wider = widths.filter(w => !fits.includes(w)),
                over = hold.size.w - room
            // Pulled past the edge of the page, a card grows on its other side.
            const w =
                across === 1
                    ? 6
                    : wider.length && (over > 12 || !fits.length)
                      ? wider[Math.min(wider.length - 1, Math.max(0, Math.floor((over - 12) / 18)))]
                      : near(fits)
            const least = Math.ceil(steps(floorOf(hold.id)) - 0.02),
                h = Math.max(least, Math.min(highest, Math.round(steps(hold.size.h))))
            const tallKey = across === 1 ? 'tall' : 'h'
            // Pulled back to where it started, it is as it was, and not a size that was picked.
            const same = Math.abs(hold.size.h - hold.from.h) < step / 2 || h > highest || (h === highest && hold.from.h > pixels(highest))
            const next = { w: w === hold.wide ? start.w : (w as StoredCard['w']), [tallKey]: same ? start[tallKey] : h }
            if (next.w !== card.w || next[tallKey] !== card[tallKey]) commit(change(cards, hold.id, next))
            return
        }
        follow()
        const others = shown.filter(other => other.id !== hold.id),
            current = shown.indexOf(card)
        const x = px - hold.dx + hold.from.w / 2,
            y = py - hold.dy + hold.from.h / 2
        const away = (i: number) => {
            const list = [...others.slice(0, i), card, ...others.slice(i)]
            const spot = spots(list, board, across, (id, w) => measured?.needs[id + w])[i]
            if (!spot) return Infinity
            return Math.hypot((spot.x + spot.w / 2) * column - x, spot.top + spot.height / 2 - y) + Math.abs(i - current) * 0.5
        }
        // A new place has to be clearly nearer, or two cards would keep swapping.
        let best = current,
            least = away(current) - 24
        for (let i = 0; i <= others.length; i++) {
            const distance = i === current ? Infinity : away(i)
            if (distance < least) [best, least] = [i, distance]
        }
        if (best !== current) {
            commit(move(cards, shown, hold.id, best))
            setSaid(`${board.names[hold.id]}, ${best + 1} of ${shown.length}`)
        }
    }, [commit, follow])

    /** Lets go of the held card, wherever it is. */
    const release = useCallback(() => {
        const hold = held.current,
            face = hold && faces.current.get(hold.id)
        cancelAnimationFrame(frame.current)
        held.current = null
        grid.current?.removeAttribute('data-held')
        if (!face) return
        face.style.cssText = ''
        for (const element of [face, face.parentElement!]) element.removeAttribute('data-held')
        rest(hold.id)
    }, [rest])
    const drop = useCallback(
        (back: boolean) => {
            const hold = held.current
            if (!hold) return
            const from = rects()
            // The lift is only a look, and must not count as a change of size.
            if (!hold.stretch && from.has(hold.id)) from.set(hold.id, { ...from.get(hold.id)!, w: hold.from.w, h: hold.from.h })
            release()
            if (back && latest.current.cards !== hold.before) {
                left.current = from
                latest.current.arrangement.change(hold.before)
            } else {
                travel(from, hold.id)
                calm.current()
            }
        },
        [rects, release, travel],
    )

    const passes = useRef(0)
    useLayoutEffect(() => {
        latest.current = { cards, shown, board, arrangement, measured, spotOf }
        const from = left.current
        if (from) for (const id of faces.current.keys()) if (id !== held.current?.id) rest(id)
        // A new width can need a new height, which can need a new place. All of it happens before anything is painted.
        if ((from || !running.current.size) && passes.current < 6 && measure()) {
            passes.current++
            return
        }
        passes.current = 0
        left.current = null
        if (from) travel(from)
        follow()
    })
    // What a card holds can change by itself: data arrives, a list opens, the window is resized.
    const present = shown.map(card => card.id).join()
    useEffect(() => {
        const look = () => {
            if (!running.current.size && !held.current)
                flushSync(() => {
                    measure()
                })
        }
        calm.current = look
        const watch = new ResizeObserver(look),
            element = grid.current!
        watch.observe(element)
        for (const face of faces.current.values()) {
            watch.observe(face)
            for (const content of face.querySelector('.tile-body')!.children) watch.observe(content)
        }
        // A chart card fills its place, so opening or closing what it holds may not change its size.
        const toggled = () => requestAnimationFrame(look)
        element.addEventListener('toggle', toggled, true)
        return () => {
            watch.disconnect()
            element.removeEventListener('toggle', toggled, true)
        }
    }, [measure, present])
    const active = !!editing
    useEffect(() => {
        if (!active) return
        const escape = (event: globalThis.KeyboardEvent) => {
            if (event.key !== 'Escape') return
            if (held.current) drop(true)
            else {
                grid.current?.querySelector<HTMLElement>('[aria-expanded=true]')?.focus()
                setMenu(undefined)
            }
        }
        const outside = (event: globalThis.PointerEvent) => {
            if (!(event.target as Element).closest('.tile-menu, .tile-tools')) setMenu(undefined)
        }
        let width = innerWidth
        // A phone also reports a resize when its address bar slides away, which must not end a drag.
        const resized = () => {
            if (innerWidth === width) return
            width = innerWidth
            drop(true)
            setMenu(undefined)
        }
        document.addEventListener('keydown', escape)
        document.addEventListener('pointerdown', outside)
        window.addEventListener('resize', resized)
        finish.current?.focus({ preventScroll: true })
        return () => {
            document.removeEventListener('keydown', escape)
            document.removeEventListener('pointerdown', outside)
            window.removeEventListener('resize', resized)
            release()
        }
    }, [active, drop, release])

    /** Runs while a card is held. Scrolls when it is near the top or the bottom of the window. */
    const each = useCallback(
        function again(time: number, last = time) {
            const hold = held.current
            if (!hold) return
            const y = at.current.y,
                edge = 90,
                bottom = innerHeight - edge - 60
            // The same speed on every screen, however often it draws.
            const by = (y < edge ? y - edge : y > bottom ? y - bottom : 0) * 9 * Math.min(0.05, (time - last) / 1000)
            if (by && hold.moved) {
                scrollBy({ top: by, behavior: 'instant' })
                aim()
                follow()
            }
            settle(time)
            frame.current = requestAnimationFrame(next => again(next, time))
        },
        [aim, follow, settle],
    )

    function pick(event: PointerEvent<HTMLDivElement>) {
        const target = event.target as Element,
            cell = target.closest<HTMLElement>('.cell'),
            id = cell?.dataset.card as string
        if (!editing || editing === 'saving' || held.current || event.button || !cell || target.closest('.tile-tools, .tile-menu')) return
        const stretch = !!target.closest('.tile-corner')
        // A finger scrolls the page everywhere but on the title and the corner.
        if (!stretch && event.pointerType !== 'mouse' && !target.closest('.tile-bar')) return
        setMenu(undefined)
        const face = faces.current.get(id)!,
            from = rectOf(face),
            base = grid.current!.getBoundingClientRect()
        // Caught where it is seen, even halfway through a movement.
        rest(id)
        const x = event.clientX - base.left,
            y = event.clientY - base.top
        at.current = { x: event.clientX, y: event.clientY }
        held.current = {
            id,
            stretch,
            pointer: event.pointerId,
            before: cards,
            from,
            wide: spotOf.get(id)!.w,
            start: at.current,
            moved: false,
            size: from,
            drawn: { ...from },
            time: 0,
            dx: stretch ? from.x + from.w - x : x - from.x,
            dy: stretch ? from.y + from.h - y : y - from.y,
        }
        for (const element of [grid.current!, cell, face]) element.dataset.held = stretch ? 'stretch' : 'move'
        grid.current!.setPointerCapture(event.pointerId)
        follow()
        frame.current = requestAnimationFrame(each)
    }

    function shift(id: string, by: number) {
        const from = shown.findIndex(card => card.id === id),
            to = Math.max(0, Math.min(shown.length - 1, from + by))
        if (to !== from) {
            commit(move(cards, shown, id, to))
            requestAnimationFrame(() =>
                faces.current.get(id)?.scrollIntoView({ block: 'nearest', behavior: still() ? 'instant' : 'smooth' }),
            )
        }
        setSaid(`${nameOf(id)}, ${to + 1} of ${shown.length}`)
    }
    function resize(id: string, to: { w?: number; by?: number; taller?: number }) {
        const wide = spotOf.get(id)!.w,
            card = shown.find(card => card.id === id)!,
            widths = widthsOf(id, board, across)
        if (to.taller) {
            // From the height it is drawn at, so that one press always shows.
            const now = Math.round(steps(spotOf.get(id)!.height)),
                least = Math.ceil(steps(floorOf(id)) - 0.02)
            const h = Math.max(least, Math.min(highest, now + to.taller))
            // A long list can be past the limit by itself. Taller must not make it lower.
            if (h > highest || (to.taller > 0 ? h <= now : h >= now))
                return setSaid(`${nameOf(id)} cannot be ${to.taller > 0 ? 'taller' : 'shorter'}`)
            commit(change(cards, id, across === 1 ? { tall: h } : { h }))
            return setSaid(`${h} tall`)
        }
        const w = to.w ?? widths[Math.max(0, Math.min(widths.length - 1, widths.indexOf(wide) + (to.by ?? 0)))] ?? wide
        // Chosen here, it is the member's own width, even when the card happened to have it.
        if (w !== card.w) commit(change(cards, id, { w: w as StoredCard['w'] }))
        setSaid(widthName(w) + (w === 6 ? ' width' : ''))
    }
    function keys(event: KeyboardEvent) {
        const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1] }
        const by = arrows[event.key]
        const target = event.target as Element,
            id = target.closest<HTMLElement>('.cell')?.dataset.card as string
        if (!by || held.current || editing === 'saving') return
        if (target.closest('.tile-grip')) shift(id, by[0] + by[1])
        else if (target.closest('.tile-corner')) resize(id, by[0] ? { by: by[0] } : { taller: by[1] })
        else return
        event.preventDefault()
    }
    function hide(id: string) {
        setMenu(undefined)
        commit(change(cards, id, { off: true }))
        setSaid(nameOf(id) + ' hidden')
        finish.current?.focus({ preventScroll: true })
    }
    function show(id: string) {
        commit(change(cards, id, { off: undefined }))
        setSaid(nameOf(id) + ' is back')
        requestAnimationFrame(() => {
            const face = faces.current.get(id)
            face?.scrollIntoView({ block: 'center', behavior: still() ? 'instant' : 'smooth' })
            face?.querySelector<HTMLElement>('.tile-grip')?.focus({ preventScroll: true })
        })
    }

    // While editing, the elements keep their order and CSS shows the new one.
    const drawn = [...shown].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
    const busy = editing === 'saving',
        bottom = Math.max(0, ...placed.map(({ top, height }) => top + height))
    return (
        <>
            <div className="overview">
                <div
                    ref={grid}
                    className="tiles"
                    data-editing={active || undefined}
                    style={measured && { height: bottom }}
                    onPointerDown={pick}
                    onKeyDown={active ? keys : undefined}
                    onPointerMove={event => {
                        if (held.current?.pointer !== event.pointerId) return
                        const hold = held.current
                        at.current = { x: event.clientX, y: event.clientY }
                        hold.moved ||= Math.hypot(event.clientX - hold.start.x, event.clientY - hold.start.y) > 4
                        aim()
                    }}
                    onPointerUp={event => {
                        if (held.current?.pointer === event.pointerId) drop(false)
                    }}
                    onPointerCancel={event => {
                        if (held.current?.pointer === event.pointerId) drop(true)
                    }}
                >
                    {drawn.map(card => {
                        const { id } = card,
                            spot = spotOf.get(id)!,
                            title = nameOf(id)
                        return (
                            <div
                                key={id}
                                className="cell"
                                data-card={id}
                                role={active ? 'group' : undefined}
                                aria-label={active ? title : undefined}
                                data-menu={menu === id || undefined}
                                style={
                                    measured && {
                                        top: spot.top,
                                        height: spot.height,
                                        left: `calc((100% + ${gap}px) * ${spot.x / 6})`,
                                        width: `calc((100% + ${gap}px) * ${spot.w / 6} - ${gap}px)`,
                                    }
                                }
                            >
                                <div
                                    className={'tile tile-' + id}
                                    ref={face => {
                                        if (face) faces.current.set(id, face)
                                        return () => {
                                            faces.current.delete(id)
                                        }
                                    }}
                                >
                                    <div className="tile-body" inert={active}>
                                        <CardRoom value={card}>{contents[id]}</CardRoom>
                                    </div>
                                    {active && (
                                        <>
                                            <div className="tile-bar">
                                                <button
                                                    type="button"
                                                    className="tile-grip"
                                                    aria-label={`Move ${title}. Use the arrow keys.`}
                                                >
                                                    <GripVertical size={18} aria-hidden="true" />
                                                </button>
                                                <b aria-hidden="true">{title}</b>
                                                <span className="tile-tools">
                                                    <button
                                                        type="button"
                                                        className="icon"
                                                        aria-label={`Size and position of ${title}`}
                                                        aria-expanded={menu === id}
                                                        disabled={busy}
                                                        onClick={() => setMenu(menu === id ? undefined : id)}
                                                    >
                                                        <SlidersHorizontal size={17} aria-hidden="true" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="icon"
                                                        aria-label={`Hide ${title}`}
                                                        disabled={busy}
                                                        onClick={() => hide(id)}
                                                    >
                                                        <X size={18} aria-hidden="true" />
                                                    </button>
                                                </span>
                                            </div>
                                            {menu === id && !busy && (
                                                <div className="tile-menu" role="group" aria-label={`Size and position of ${title}`}>
                                                    <small>Position</small>
                                                    <div className="segments">
                                                        <button type="button" autoFocus onClick={() => shift(id, -1)}>
                                                            Earlier
                                                        </button>
                                                        <button type="button" onClick={() => shift(id, 1)}>
                                                            Later
                                                        </button>
                                                    </div>
                                                    {across > 1 && (
                                                        <>
                                                            <small>Width</small>
                                                            <div className="segments">
                                                                {widthsOf(id, board, across).map(w => (
                                                                    <button
                                                                        type="button"
                                                                        key={w}
                                                                        aria-pressed={spot.w === w}
                                                                        aria-label={widthName(w)}
                                                                        onClick={() => resize(id, { w })}
                                                                    >
                                                                        {{ 2: '⅓', 3: '½', 4: '⅔' }[w] ?? 'Full'}
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        </>
                                                    )}
                                                    <small>Height</small>
                                                    <div className="segments">
                                                        <button type="button" onClick={() => resize(id, { taller: -1 })}>
                                                            Shorter
                                                        </button>
                                                        <button type="button" onClick={() => resize(id, { taller: 1 })}>
                                                            Taller
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                            <button
                                                type="button"
                                                className="tile-corner"
                                                aria-label={`Resize ${title}. Use the arrow keys.`}
                                            >
                                                <svg viewBox="0 0 16 16" aria-hidden="true">
                                                    <path d="M14 4v4a6 6 0 0 1-6 6H4" />
                                                </svg>
                                            </button>
                                        </>
                                    )}
                                </div>
                            </div>
                        )
                    })}
                    {active && <div ref={tag} className="size-tag" aria-hidden="true" />}
                </div>
                {!active && missed > 0 && <p className="subnote">{missed === 1 ? '1 card' : missed + ' cards'} hidden</p>}
            </div>
            <div className="sr-only" role="status">
                {said}
            </div>
            {active && (
                <section className="edit-bar" aria-label="Edit layout">
                    {editing === 'failed' && <p role="alert">Could not save the layout. Try again.</p>}
                    {editing !== 'failed' && board.warning && hidden.some(card => card.id === board.warning!.id) && (
                        <p>{board.warning.text}</p>
                    )}
                    <div className="edit-row">
                        <div className="edit-hidden">
                            {hidden.length ? (
                                hidden.map(({ id }) => (
                                    <button
                                        type="button"
                                        key={id}
                                        className="edit-chip"
                                        aria-label={`Show ${nameOf(id)}`}
                                        disabled={busy}
                                        onClick={() => show(id)}
                                    >
                                        <Plus size={15} aria-hidden="true" />
                                        {nameOf(id)}
                                    </button>
                                ))
                            ) : (
                                <small>Drag a card to move it, or its corner to stretch it</small>
                            )}
                        </div>
                        <button
                            type="button"
                            className="text-btn"
                            disabled={busy}
                            onClick={() => {
                                setMenu(undefined)
                                commit(arranged(null, board))
                                setSaid('Standard layout')
                            }}
                        >
                            Reset
                        </button>
                        <button
                            type="button"
                            className="text-btn"
                            disabled={busy}
                            onClick={() => {
                                drop(false)
                                left.current = rects()
                                arrangement.cancel()
                            }}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            ref={finish}
                            className="primary"
                            aria-disabled={busy}
                            onClick={() => {
                                if (busy) return
                                drop(false)
                                setMenu(undefined)
                                void arrangement.done()
                            }}
                        >
                            {busy ? 'Saving…' : 'Done'}
                        </button>
                    </div>
                </section>
            )}
        </>
    )
}
