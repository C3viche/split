import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent,
    type ReactNode } from 'react'
import { GripVertical, Plus, SlidersHorizontal, X } from 'lucide-react'
import type { Arrangement } from './arrangement'
import { CardRoom } from './cardRoom'
import { acrossAt, arranged, boxOf, cardNames, cells, change, gap, highest, lowest, move, pixels, place, shownOf, sizeOf, step, steps, widthName,
    widthsOf, type Across, type CardId, type Layout, type Scene, type Shown } from './layout'

type Rect = {x: number, y: number, w: number, h: number}
type Held = {
    id: CardId, stretch: boolean, pointer: number
    /** The layout to return to, and where the card was. */
    before: Layout, from: Rect
    /** From the pointer to the corner that follows it. */
    dx: number, dy: number
    /** Heights of all cards when it was picked up, to judge where it would land. */
    heights: Map<CardId, number>
    size: {w: number, h: number}
    /** The least height for the width it has, in pixels. */
    floor: number
}

const glide = {duration: 460, easing: 'cubic-bezier(.22,1.12,.36,1)'}
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
/** The list shows fewer rows in a lower card, so its content does not set its height. */
const shortest = 6
const area = (cell?: {x: number, y: number, w: number, h: number}) => cell && `${cell.y + 1} / ${cell.x + 1} / span ${cell.h} / span ${cell.w}`

/** The cards below the races. The browser lays them out, and this decides their places and moves them. */
export function CardGrid({contents, scene, arrangement}: {
    /** The cards that have something to show in this view. */
    contents: Partial<Record<CardId, ReactNode>>
    scene: Scene
    arrangement: Arrangement
}) {
    const {cards, order, editing} = arrangement
    const here = (id: CardId) => contents[id] !== undefined
    const shown = shownOf(cards, here), hidden = shownOf(cards.map(card => ({...card, off: card.off ? undefined : true})), here)
    const two = new Map(cells(shown, scene, 2).map(cell => [cell.id, cell]))
    const three = new Map(cells(shown, scene, 3).map(cell => [cell.id, cell]))
    const [menu, setMenu] = useState<{id: CardId, across: Across}>()
    const [said, setSaid] = useState('')
    const grid = useRef<HTMLDivElement>(null), tag = useRef<HTMLDivElement>(null), finish = useRef<HTMLButtonElement>(null)
    const faces = useRef(new Map<CardId, HTMLElement>())
    const running = useRef(new Map<CardId, Animation>())
    const held = useRef<Held>(null), at = useRef({x: 0, y: 0}), frame = useRef(0)
    const left = useRef<Map<CardId, Rect>>(null)
    // What the pointer and the scrolling frames work with, which outlive one drawing of the page.
    const latest = useRef({cards, shown, scene, arrangement})

    const rectOf = useCallback((face: Element): Rect => {
        const box = face.getBoundingClientRect(), base = grid.current!.getBoundingClientRect()
        return {x: box.left - base.left, y: box.top - base.top, w: box.width, h: box.height}
    }, [])
    const rects = useCallback(() => new Map([...faces.current].map(([id, face]) => [id, rectOf(face)])), [rectOf])
    /** Ends a card's movement where the layout has it. */
    const rest = useCallback((id: CardId) => {
        const animation = running.current.get(id), face = faces.current.get(id)
        running.current.delete(id)
        animation?.cancel()
        if (!face || held.current?.id === id) return
        face.removeAttribute('data-loose')
        face.parentElement!.style.minHeight = ''
        face.parentElement!.style.zIndex = ''
    }, [])
    /** Moves each card from where it was to where it is now. */
    const travel = useCallback((from: Map<CardId, Rect>, top?: CardId) => {
        const moving = [...faces.current].filter(([id]) => id !== held.current?.id)
        for (const [id] of moving) rest(id)
        if (still()) return
        const to = new Map(moving.map(([id, face]) => [id, rectOf(face)]))
        for (const [id, face] of moving) {
            const a = from.get(id), b = to.get(id)!
            if (a && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 1) continue
            const sized = !!a && Math.abs(a.w - b.w) + Math.abs(a.h - b.h) > 1
            if (sized) {
                // Out of the layout while its size changes, so that the rows around it do not follow.
                face.parentElement!.style.minHeight = b.h + 'px'
                face.setAttribute('data-loose', '')
            }
            if (id === top) face.parentElement!.style.zIndex = '4'
            const animation = face.animate(a ? [
                {transform: `translate(${a.x - b.x}px,${a.y - b.y}px)`, ...sized && {width: a.w + 'px', height: a.h + 'px'}},
                {transform: 'none', ...sized && {width: b.w + 'px', height: b.h + 'px'}},
            ] : [{opacity: 0, transform: 'translateY(24px)'}, {opacity: 1, transform: 'none'}], glide)
            running.current.set(id, animation)
            animation.onfinish = () => { if (running.current.get(id) === animation) rest(id) }
        }
    }, [rectOf, rest])
    const commit = useCallback((next: Layout) => {
        left.current = rects()
        latest.current.arrangement.change(next)
    }, [rects])

    /** The least height a card can have, for the width it is drawn at. */
    const floorOf = useCallback((id: CardId) => {
        const face = faces.current.get(id)!
        if (id === 'activities') return pixels(shortest)
        const height = face.style.height
        face.style.height = '0px'
        const least = face.offsetHeight
        face.style.height = height
        return Math.max(least, pixels(lowest))
    }, [])

    /** Keeps the held card under the pointer, whatever its cell does. */
    const follow = useCallback(() => {
        const hold = held.current, face = hold && faces.current.get(hold.id)
        if (!hold || !face) return
        const cell = face.parentElement!, base = grid.current!.getBoundingClientRect()
        const x = at.current.x - base.left, y = at.current.y - base.top
        if (!hold.stretch) {
            face.style.transform = `translate(${x - hold.dx - cell.offsetLeft}px,${y - hold.dy - cell.offsetTop}px) scale(1.015)`
            return
        }
        const across = acrossAt(base.width), column = (base.width + gap) / 6
        const least = widthsOf(hold.id, across)[0] * column - gap
        const w = across === 1 ? hold.from.w : Math.max(least, Math.min(base.width - hold.from.x, x + hold.dx - hold.from.x))
        const h = Math.max(hold.floor, Math.min(pixels(highest), y + hold.dy - hold.from.y))
        face.style.width = w + 'px'
        face.style.height = h + 'px'
        face.style.transform = `translate(${hold.from.x - cell.offsetLeft}px,${hold.from.y - cell.offsetTop}px)`
        hold.size = {w, h}
        const label = tag.current!
        label.textContent = (across === 1 ? '' : widthName(widthsOf(hold.id, across).reduce((a, b) =>
            Math.abs(b * column - gap - w) < Math.abs(a * column - gap - w) ? b : a)) + ', ') + Math.round(steps(h)) + ' tall'
        label.style.transform = `translate(${hold.from.x + w - label.offsetWidth - 14}px,${hold.from.y + h - label.offsetHeight - 44}px)`
    }, [])

    /** Where the held card would go, or which size it would settle on. */
    const aim = useCallback(() => {
        const hold = held.current
        if (!hold) return
        follow()
        const {cards, shown, scene} = latest.current, width = grid.current!.clientWidth
        const across = acrossAt(width), column = (width + gap) / 6, card = shown.find(card => card.id === hold.id)
        if (!card) return
        if (hold.stretch) {
            const start = hold.before.find(card => card.id === hold.id)!, was = sizeOf(start as Shown, scene, across)
            const w = across === 1 ? 6 : widthsOf(hold.id, across).reduce((a, b) =>
                Math.abs(b * column - gap - hold.size.w) < Math.abs(a * column - gap - hold.size.w) ? b : a)
            const h = Math.max(Math.ceil(steps(hold.floor) - .02), Math.min(highest, Math.round(steps(hold.size.h))))
            const tallKey = across === 1 ? 'tall' : 'h'
            // Pulled back to where it started, it is as it was, and not a size that was picked.
            const next = {w: w === was.w ? start.w : w as Shown['w'],
                [tallKey]: h === Math.round(steps(hold.from.h)) ? start[tallKey] : Math.min(highest, h)}
            if (next.w === card.w && next[tallKey] === card[tallKey]) return
            const before = card.w
            commit(change(cards, hold.id, next))
            // Narrower text needs more height, which is known once the new width is drawn.
            if (before !== next.w) requestAnimationFrame(() => {
                if (held.current !== hold) return
                hold.floor = floorOf(hold.id)
                faces.current.get(hold.id)!.parentElement!.style.minHeight = hold.floor + 'px'
            })
            return
        }
        const others = shown.filter(other => other.id !== hold.id), current = shown.indexOf(card)
        const x = at.current.x - grid.current!.getBoundingClientRect().left - hold.dx + hold.from.w / 2
        const y = at.current.y - grid.current!.getBoundingClientRect().top - hold.dy + hold.from.h / 2
        const away = (i: number) => {
            const list = [...others.slice(0, i), card, ...others.slice(i)]
            const box = place(list.map(other => ({...boxOf(other, scene, across), h: (hold.heights.get(other.id) ?? step) + gap})))[i]
            return Math.hypot((box.x + box.w / 2) * column - x, box.y + box.h / 2 - y) + Math.abs(i - current) * .5
        }
        // A new place has to be clearly nearer, or two cards would keep swapping.
        let best = current, least = away(current) - 24
        for (let i = 0; i <= others.length; i++) {
            const distance = i === current ? Infinity : away(i)
            if (distance < least) [best, least] = [i, distance]
        }
        if (best !== current) {
            commit(move(cards, shown, hold.id, best))
            setSaid(`${cardNames[hold.id]}, ${best + 1} of ${shown.length}`)
        }
    }, [commit, floorOf, follow])

    const drop = useCallback((back: boolean) => {
        const hold = held.current, face = hold && faces.current.get(hold.id)
        if (!hold) return
        cancelAnimationFrame(frame.current)
        const from = rects()
        // The lift is only a look, and must not count as a change of size.
        if (!hold.stretch) from.set(hold.id, {...from.get(hold.id)!, w: hold.from.w, h: hold.from.h})
        held.current = null
        grid.current!.removeAttribute('data-held')
        if (face) {
            face.style.cssText = ''
            for (const element of [face, face.parentElement!]) element.removeAttribute('data-held')
        }
        if (back && latest.current.cards !== hold.before) {
            left.current = from
            latest.current.arrangement.change(hold.before)
        } else travel(from, hold.id)
    }, [rects, travel])

    useLayoutEffect(() => {
        latest.current = {cards, shown, scene, arrangement}
        const from = left.current
        left.current = null
        if (from) travel(from)
        follow()
    })
    const active = !!editing
    useEffect(() => {
        if (!active) return
        const escape = (event: globalThis.KeyboardEvent) => {
            if (event.key !== 'Escape') return
            if (held.current) drop(true)
            else {
                grid.current?.querySelector<HTMLElement>('[data-menu] .tile-tools button')?.focus()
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
        finish.current?.focus({preventScroll: true})
        return () => {
            document.removeEventListener('keydown', escape)
            document.removeEventListener('pointerdown', outside)
            window.removeEventListener('resize', resized)
            cancelAnimationFrame(frame.current)
            held.current = null
        }
    }, [active, drop])

    /** Scrolls while a card is held near the top or the bottom of the window. */
    const scroll = useCallback(function again() {
        if (!held.current) return
        const y = at.current.y, edge = 90, bottom = innerHeight - edge - 60
        const by = y < edge ? (y - edge) / 7 : y > bottom ? (y - bottom) / 7 : 0
        if (by) {
            scrollBy({top: by, behavior: 'instant'})
            aim()
        }
        frame.current = requestAnimationFrame(again)
    }, [aim])

    function pick(event: PointerEvent<HTMLDivElement>) {
        const target = event.target as Element, cell = target.closest<HTMLElement>('.cell'), id = cell?.dataset.card as CardId
        if (!editing || editing === 'saving' || held.current || event.button || !cell || target.closest('.tile-tools, .tile-menu')) return
        const stretch = !!target.closest('.tile-corner')
        // A finger scrolls the page everywhere but on the title and the corner.
        if (!stretch && event.pointerType !== 'mouse' && !target.closest('.tile-bar')) return
        setMenu(undefined)
        const face = faces.current.get(id)!, from = rectOf(face), base = grid.current!.getBoundingClientRect()
        // Caught where it is seen, even halfway through a movement.
        rest(id)
        const x = event.clientX - base.left, y = event.clientY - base.top
        const heights = new Map([...faces.current].map(([id, face]) => [id, face.parentElement!.offsetHeight]))
        at.current = {x: event.clientX, y: event.clientY}
        held.current = {id, stretch, pointer: event.pointerId, before: cards, from, heights, floor: floorOf(id), size: from,
            dx: stretch ? from.x + from.w - x : x - from.x, dy: stretch ? from.y + from.h - y : y - from.y}
        if (stretch) {
            cell.style.minHeight = Math.min(from.h, held.current.floor) + 'px'
            face.setAttribute('data-loose', '')
        }
        for (const element of [grid.current!, cell, face]) element.dataset.held = stretch ? 'stretch' : 'move'
        grid.current!.setPointerCapture(event.pointerId)
        follow()
        frame.current = requestAnimationFrame(scroll)
    }

    function shift(id: CardId, by: number) {
        const from = shown.findIndex(card => card.id === id), to = Math.max(0, Math.min(shown.length - 1, from + by))
        if (to !== from) {
            commit(move(cards, shown, id, to))
            requestAnimationFrame(() => faces.current.get(id)?.scrollIntoView({block: 'nearest', behavior: still() ? 'instant' : 'smooth'}))
        }
        setSaid(`${cardNames[id]}, ${to + 1} of ${shown.length}`)
    }
    function resize(id: CardId, to: {w?: number, by?: number, taller?: number}) {
        const across = acrossAt(grid.current!.clientWidth), card = shown.find(card => card.id === id)!
        const size = sizeOf(card, scene, across), widths = widthsOf(id, across)
        if (to.taller) {
            rest(id)
            const now = size.picked ? size.h : Math.round(steps(faces.current.get(id)!.offsetHeight))
            const least = Math.ceil(steps(floorOf(id)) - .02), h = Math.max(least, Math.min(highest, now + to.taller))
            if (h <= highest && h !== now) commit(change(cards, id, across === 1 ? {tall: h} : {h}))
            return setSaid(h === now || h > highest ? `${cardNames[id]} cannot be ${to.taller > 0 ? 'taller' : 'shorter'}` : `${h} tall`)
        }
        const w = to.w ?? widths[Math.max(0, Math.min(widths.length - 1, widths.indexOf(size.w) + (to.by ?? 0)))]
        if (w !== size.w) commit(change(cards, id, {w: w as Shown['w']}))
        setSaid(widthName(w) + (w === 6 ? ' width' : ''))
    }
    function keys(event: KeyboardEvent) {
        const by = {ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1]}[event.key]
        const target = event.target as Element, id = target.closest<HTMLElement>('.cell')?.dataset.card as CardId
        if (!by || held.current || editing === 'saving') return
        if (target.closest('.tile-grip')) shift(id, by[0] + by[1])
        else if (target.closest('.tile-corner')) resize(id, by[0] ? {by: by[0]} : {taller: by[1]})
        else return
        event.preventDefault()
    }
    function hide(id: CardId) {
        setMenu(undefined)
        commit(change(cards, id, {off: true}))
        setSaid(cardNames[id] + ' hidden')
        finish.current?.focus({preventScroll: true})
    }
    function show(id: CardId) {
        commit(change(cards, id, {off: undefined}))
        setSaid(cardNames[id] + ' is back')
        requestAnimationFrame(() => {
            const face = faces.current.get(id)
            face?.scrollIntoView({block: 'center', behavior: still() ? 'instant' : 'smooth'})
            face?.querySelector<HTMLElement>('.tile-grip')?.focus({preventScroll: true})
        })
    }

    // While editing, the elements keep their order and CSS shows the new one.
    const drawn = [...shown].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
    const chosen = menu && shown.find(card => card.id === menu.id), size = chosen && sizeOf(chosen, scene, menu.across)
    return <>
        <div className="overview">
            <div ref={grid} className="tiles" data-editing={active || undefined} onPointerDown={pick} onKeyDown={active ? keys : undefined}
                onPointerMove={event => {
                    if (held.current?.pointer !== event.pointerId) return
                    at.current = {x: event.clientX, y: event.clientY}
                    aim()
                }}
                onPointerUp={event => { if (held.current?.pointer === event.pointerId) drop(false) }}
                onPointerCancel={event => { if (held.current?.pointer === event.pointerId) drop(true) }}>
                {drawn.map(card => {
                    const {id} = card, a = two.get(id)!, b = three.get(id)!, title = cardNames[id]
                    return <div key={id} className="cell" data-card={id} role={active ? 'group' : undefined} aria-label={active ? title : undefined}
                        data-tall={card.tall ? '' : undefined} data-high={card.h ? '' : undefined}
                        data-end-two={a.last || undefined} data-end-three={b.last || undefined} data-menu={menu?.id === id || undefined}
                        style={{'--two': area(a), '--three': area(b), '--n': shown.indexOf(card),
                            ...card.tall && {'--tall': pixels(card.tall) + 'px'}, ...card.h && {'--high': pixels(card.h) + 'px'}} as CSSProperties}>
                        <div className={'tile tile-' + id} ref={face => {
                            if (face) faces.current.set(id, face)
                            return () => { faces.current.delete(id) }
                        }}>
                            <div className="tile-body" inert={active}>
                                <CardRoom value={card.tall || card.h ? {tall: card.tall && pixels(card.tall), high: card.h && pixels(card.h)} : null}>
                                    {contents[id]}
                                </CardRoom>
                            </div>
                            {active && <>
                                <div className="tile-bar">
                                    <button type="button" className="tile-grip" aria-label={`Move ${title}. Use the arrow keys.`}>
                                        <GripVertical size={18} aria-hidden="true"/></button>
                                    <b aria-hidden="true">{title}</b>
                                    <span className="tile-tools">
                                        <button type="button" className="icon" aria-label={`Size and position of ${title}`} aria-expanded={menu?.id === id}
                                            onClick={() => setMenu(menu?.id === id ? undefined : {id, across: acrossAt(grid.current!.clientWidth)})}>
                                            <SlidersHorizontal size={17} aria-hidden="true"/></button>
                                        <button type="button" className="icon" aria-label={`Hide ${title}`} onClick={() => hide(id)}>
                                            <X size={18} aria-hidden="true"/></button>
                                    </span>
                                </div>
                                {menu?.id === id && size && <div className="tile-menu" role="group" aria-label={`Size and position of ${title}`}>
                                    <small>Position</small>
                                    <div className="segments">
                                        <button type="button" autoFocus onClick={() => shift(id, -1)}>Earlier</button>
                                        <button type="button" onClick={() => shift(id, 1)}>Later</button>
                                    </div>
                                    {menu.across > 1 && <><small>Width</small>
                                        <div className="segments">{widthsOf(id, menu.across).map(w => <button type="button" key={w}
                                            aria-pressed={size.w === w} aria-label={widthName(w)} onClick={() => resize(id, {w})}>
                                            {({2: '⅓', 3: '½', 4: '⅔'})[w] ?? 'Full'}</button>)}</div></>}
                                    <small>Height</small>
                                    <div className="segments">
                                        <button type="button" onClick={() => resize(id, {taller: -1})}>Shorter</button>
                                        <button type="button" onClick={() => resize(id, {taller: 1})}>Taller</button>
                                    </div>
                                </div>}
                                <button type="button" className="tile-corner" aria-label={`Resize ${title}. Use the arrow keys.`}>
                                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M14 4v4a6 6 0 0 1-6 6H4"/></svg></button>
                            </>}
                        </div>
                    </div>
                })}
                {active && <div ref={tag} className="size-tag" aria-hidden="true"/>}
            </div>
            {!active && hidden.length > 0 && <p className="subnote">{hidden.length === 1 ? '1 card' : hidden.length + ' cards'} hidden</p>}
        </div>
        <div className="sr-only" role="status">{said}</div>
        {active && <section className="edit-bar" aria-label="Edit layout">
            {editing === 'failed' && <p role="alert">Could not save the layout. Try again.</p>}
            {editing !== 'failed' && hidden.some(card => card.id === 'group') &&
                <p>You are still in any goals you joined. To leave one, show Group goals again.</p>}
            <div className="edit-row">
                <div className="edit-hidden">{hidden.length ? hidden.map(({id}) => <button type="button" key={id} className="edit-chip"
                    aria-label={`Show ${cardNames[id]}`} onClick={() => show(id)}><Plus size={15} aria-hidden="true"/>{cardNames[id]}</button>)
                    : <small>Drag a card to move it, or its corner to stretch it</small>}</div>
                <button type="button" className="text-btn" disabled={editing === 'saving'}
                    onClick={() => { setMenu(undefined); commit(arranged(null)); setSaid('Standard layout') }}>Reset</button>
                <button type="button" className="text-btn" disabled={editing === 'saving'}
                    onClick={() => { left.current = rects(); arrangement.cancel() }}>Cancel</button>
                <button type="button" ref={finish} className="primary" disabled={editing === 'saving'}
                    onClick={() => { setMenu(undefined); void arrangement.done() }}>{editing === 'saving' ? 'Saving…' : 'Done'}</button>
            </div>
        </section>}
    </>
}
