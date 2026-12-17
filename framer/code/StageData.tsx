// ============================================================================
// StageData.tsx: the only code on the stage. Everything you SEE is built in
// Framer (components, variants, interactions); these overrides just fetch
// words and pictures from the backend and hand them to those components.
//
// THE SHOW: two puppets. The visitor types in the Control Panel; their
// puppet (left) says it, restyled to suit the scene. Claude plays the other
// puppet (right) and answers, improv-style.
//
// WHO USES WHAT (Framer → right-hand panel → Code Overrides):
//   Control Panel › Line field        withLine          remembers what's typed
//   Control Panel › Curtain Up         withCurtainUp     stages a new scene
//   Control Panel › Say                withSay           the puppet speaks
//   Control Panel › Change Costume     withCostume       both puppets change, as described
//   Control Panel › Change Scene       withChangeScene   new scene, same puppets
//   Control Panel › Curtain Down       withCurtainDown   ends the scene
//   Stage › Set                        withStaging       shows it all
//   Stage › Curtain Shade              withCurtainShade    dims the curtain while Claude stages
//   Stage › Backstage Button           withBackstageNudge  lights up if the backstage is empty
//
// The curtain itself still moves with Framer's own interactions: Curtain Up
// and Curtain Down fire the Control Panel's events, and the Stage switches
// variant. withCurtainUp only decides WHEN: it holds the raise until Claude's
// scene has arrived, and with no backdrop yet it nudges the Backstage button
// instead of raising at all.
//
// FACES: each puppet's head is an Emoji Head (EmojiHead.tsx), worn like a
// mask. Claude picks faces along with costumes; withStaging hands them to
// the Set's Puppet Face and Partner Face. When the visitor clicks a head and
// picks a face, we tell the backend (/face) and Claude's puppet reacts.
// ============================================================================

import type { ComponentType } from "react"
import { useEffect, useState } from "react"
// Shared with the other code files: the backend's address and the dimmed
// look of a switched-off button.
import { BACKEND, off } from "./Theme.tsx"

// ---------------------------------------------------------------------------
// THE SHARED NOTEBOOK
// One object every override reads from. When it changes, `update` tells all
// the overrides on the page to redraw.
// ---------------------------------------------------------------------------
type Outfit = { shirt: string; pants: string; face: string } // face: an emoji, e.g. "🤠"
type Show = {
    ready: boolean | null // does the backstage have a backdrop? (null = not checked yet)
    text: string // what's in the Line field right now
    curtainUp: boolean
    busy: boolean // waiting for Claude
    dimmed: boolean // lights down while a new scene is staged
    nudge: boolean // Backstage button is waving ("go back here first")
    staging: boolean // curtain dimmed while Claude sets the stage behind it
    sceneId: string | null
    backdrop: string // picture address
    puppet: Outfit // the visitor's puppet
    partner: Outfit // Claude's puppet
    puppetLine: string
    partnerLine: string
    puppetTyped: string // what the visitor typed, shown in italics until Claude's version arrives
    puppetBubble: "Typed" | "Line" // which of the puppet Bubble's variants shows
    subtitle: string // e.g. Changing costume: “a tuxedo”, shown at the puppets' feet
}

let show: Show = {
    ready: null,
    text: "",
    curtainUp: false,
    busy: false,
    dimmed: false,
    nudge: false,
    staging: false,
    sceneId: null,
    backdrop: "",
    puppet: { shirt: "", pants: "", face: "🙂" },
    partner: { shirt: "", pants: "", face: "🙂" },
    puppetLine: "",
    partnerLine: "",
    puppetTyped: "",
    puppetBubble: "Line",
    subtitle: "",
}

const listeners = new Set<() => void>()
function update(patch: Partial<Show>) {
    show = { ...show, ...patch }
    listeners.forEach((listener) => listener())
}

// A "hook": lets an override read the notebook and redraw when it changes.
function useShow(): Show {
    const [current, setCurrent] = useState(show)
    useEffect(() => {
        const listener = () => setCurrent(show)
        listeners.add(listener)
        return () => {
            listeners.delete(listener)
        }
    }, [])
    return current
}

// The Line field itself, so we can empty it after the puppet speaks.
let lineField: HTMLInputElement | HTMLTextAreaElement | null = null
// Framer's field keeps its own copy of the text, so setting .value isn't
// enough: we set it the way a browser would and announce an "input" event,
// which tells the field (and withLine) it's now empty.
function clearLine() {
    if (lineField) {
        const setValue = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(lineField), "value")?.set
        setValue?.call(lineField, "")
        lineField.dispatchEvent(new Event("input", { bubbles: true }))
    }
    update({ text: "" })
}

// Sends JSON to one of the backend's doors and returns its JSON answer.
async function post(path: string, body: object) {
    const res = await fetch(BACKEND + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error ?? res.statusText)
    return data
}

// ---------------------------------------------------------------------------
// WHAT THE BUTTONS DO
// ---------------------------------------------------------------------------

// The faces in the Emoji Heads' pickers (EmojiHead.tsx shares them on the
// page), both puppets' together. That list is the only one: the backend gets
// it with each new scene, so Claude picks only faces the picker has.
function pickerFaces(): string[] {
    const shared = (typeof window !== "undefined" && (window as any).emojiHeadFaces) || {}
    return [...new Set<string>(Object.values(shared).flat() as string[])]
}

// Curtain Up and Change Scene: Claude stages the scene described in the
// Line field. Change Scene sends the current sceneId so the puppets keep
// their costumes.
async function stageScene(keepPuppets: boolean) {
    const text = show.text.trim()
    if (!text || show.busy) return
    clearLine()
    update({
        busy: true,
        dimmed: true,
        puppetLine: "",
        partnerLine: "",
        // Change Scene happens with the curtain up: say what's going on.
        subtitle: keepPuppets ? `Changing scene: “${text}”` : "",
    })
    try {
        const scene = await post("/pick", {
            text,
            sceneId: keepPuppets ? show.sceneId : undefined,
            faces: pickerFaces(), // the faces Claude may choose from
        })
        update({
            sceneId: scene.sceneId,
            backdrop: scene.backdrop.imageUrl,
            puppet: scene.puppet,
            partner: scene.partner,
            partnerLine: scene.partnerLine,
        })
    } catch (err) {
        update({ partnerLine: messageOf(err) })
    } finally {
        update({ busy: false, dimmed: false, subtitle: "" })
    }
}

// Say: the visitor's puppet speaks; Claude restyles it and answers.
async function say() {
    const text = show.text.trim()
    if (!text || show.busy || !show.sceneId) return
    // What was typed goes straight into the puppet's bubble, in italics (the
    // Bubble's "Typed" variant). puppetLine holds it too, invisibly, so the
    // bubble is already the right size.
    clearLine()
    update({ busy: true, puppetTyped: text, puppetLine: text, puppetBubble: "Typed", partnerLine: "…" })
    try {
        const reply = await post("/say", { sceneId: show.sceneId, text })
        // Claude's version arrives: the Bubble fades to its "Line" variant.
        update({ puppetLine: reply.puppetLine, puppetBubble: "Line", partnerLine: reply.partnerLine })
        if (reply.puppet) update({ puppet: reply.puppet }) // the visitor's puppet changed face
        if (reply.partner) update({ partner: reply.partner }) // Claude changed clothes or face
    } catch (err) {
        update({ puppetLine: "", puppetBubble: "Line", partnerLine: messageOf(err) })
    } finally {
        update({ busy: false })
    }
}

// Change Costume: the Line field describes the costumes ("pirates", "a fancy
// disguise"). Claude dresses BOTH puppets from the fabric rack, maybe with
// new faces, and both comment on their new outfits.
async function changeCostume() {
    const text = show.text.trim()
    if (!text || !show.sceneId || show.busy) return
    clearLine()
    update({ busy: true, puppetLine: "", partnerLine: "", subtitle: `Changing costumes: “${text}”` })
    try {
        const reply = await post("/costume", { sceneId: show.sceneId, text })
        update({
            puppet: reply.puppet,
            partner: reply.partner,
            puppetLine: reply.puppetLine,
            partnerLine: reply.partnerLine,
        })
    } catch (err) {
        update({ partnerLine: messageOf(err) })
    } finally {
        update({ busy: false, subtitle: "" })
    }
}

// Someone clicked a puppet's head and picked a face (EmojiHead.tsx announces
// it). The head changes right away. Once the clicking stops for a moment,
// the new faces go to the backend together and Claude's puppet reacts, so
// trying on five faces in a row gets one reaction, not five.
const FACE_PAUSE = 1200 // milliseconds of no picking before Claude reacts
let pendingFaces: { puppet?: string; partner?: string } = {}
let faceTimer: ReturnType<typeof setTimeout> | undefined

function pickFace(event: Event) {
    const detail = (event as CustomEvent).detail ?? {}
    const who: "puppet" | "partner" | null = detail.who === "puppet" || detail.who === "partner" ? detail.who : null
    const face: string = detail.face
    if (!who || !face) return
    update({ [who]: { ...show[who], face } } as Partial<Show>)
    pendingFaces[who] = face
    clearTimeout(faceTimer)
    faceTimer = setTimeout(reactToFaces, FACE_PAUSE)
}

async function reactToFaces() {
    // No scene (curtain down): the face just changes, nobody reacts.
    if (!show.sceneId) return void (pendingFaces = {})
    // Claude is busy with a line: react once it's done.
    if (show.busy) return void (faceTimer = setTimeout(reactToFaces, 500))
    const faces = pendingFaces
    pendingFaces = {}
    const sceneId = show.sceneId
    update({ busy: true, puppetLine: "", partnerLine: "…" })
    try {
        const reply = await post("/face", { sceneId, ...faces })
        if (show.sceneId === sceneId) update({ partnerLine: reply.partnerLine })
    } catch (err) {
        if (show.sceneId === sceneId) update({ partnerLine: messageOf(err) })
    } finally {
        update({ busy: false })
    }
}

// (Framer may load this file more than once; keep just one listener.)
if (typeof window !== "undefined") {
    window.removeEventListener("emoji-head-pick", (window as any).__stagePickFace)
    ;(window as any).__stagePickFace = pickFace
    window.addEventListener("emoji-head-pick", pickFace)
}

// The backstage is empty: make the Backstage button glow for a few seconds.
let nudgeTimer: ReturnType<typeof setTimeout> | undefined
function nudgeBackstage() {
    update({ nudge: true })
    clearTimeout(nudgeTimer)
    nudgeTimer = setTimeout(() => update({ nudge: false }), 4000)
}

function messageOf(err: unknown) {
    return err instanceof Error ? err.message : String(err)
}

// Asks the backend whether there's a backdrop yet, now and every 5 seconds
// until there is (someone may be uploading one right now).
let checking = false
function checkBackstage() {
    if (checking) return
    checking = true
    const check = async () => {
        try {
            const res = await fetch(BACKEND + "/status")
            const status = await res.json()
            update({ ready: status.ready })
            if (status.ready) return
        } catch {
            // The backend didn't answer; try again shortly.
        }
        setTimeout(check, 5000)
    }
    check()
}

// ---------------------------------------------------------------------------
// THE OVERRIDES
// Each one wraps a layer and adds a little behavior; the layer itself stays
// exactly as designed in Framer.
// ---------------------------------------------------------------------------

// The Line field: remembers what's typed, and is locked (dimmed, read-only)
// while Claude is working. Pressing Enter while the curtain is
// up makes the puppet speak (the same as clicking Say). Pressing Enter while
// it's down with an empty backstage nudges the Backstage button.
// (Enter can't raise the curtain itself: only Framer's interactions move it.)
export function withLine(Component: ComponentType<any>): ComponentType<any> {
    return (props: any) => {
        const current = useShow()
        return (
            <Component
                {...props}
                readOnly={current.busy}
                style={current.busy ? off(props.style) : props.style}
                onChange={(event: any) => {
                    lineField = event.target
                    update({ text: event.target.value })
                    props.onChange?.(event)
                }}
                onKeyDown={(event: any) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault()
                        if (show.curtainUp) say()
                        else if (show.ready === false) nudgeBackstage()
                    }
                    props.onKeyDown?.(event)
                }}
            />
        )
    }
}

// Curtain Up: dimmed until a scene is typed, and while Claude is staging.
// Clicking it HOLDS Framer's own Click interaction (props.onTap, which raises
// the curtain) until Claude's scene has arrived, so the curtain opens on a
// finished set. If the backstage has no backdrop yet, the curtain stays down
// and the Backstage button glows instead.
//
// WHY A FRAME AROUND THE BUTTON: this override sits on the "Curtain Up"
// frame, which holds the Click → On Curtain Up interaction; the Button
// inside is only the look. A component instance passes its Click event to
// overrides under a hidden internal name, so an override on the Button
// itself couldn't hold the raise back. A plain frame's Click is props.onTap.
export function withCurtainUp(Component: ComponentType<any>): ComponentType<any> {
    return (props: any) => {
        const current = useShow()
        useEffect(checkBackstage, [])
        const shut = current.busy || (current.ready !== false && !current.text.trim())
        return (
            <Component
                {...props}
                style={shut ? off(props.style) : props.style}
                onTap={async (...args: any[]) => {
                    if (!show.ready) return nudgeBackstage()
                    // 1. The curtain dims (Curtain Shade) while Claude sets the stage.
                    update({ curtainUp: true, staging: true })
                    // 2. Wait for the scene (15 seconds at most).
                    const timeout = new Promise((resolve) => setTimeout(resolve, 15000))
                    await Promise.race([stageScene(false), timeout])
                    // 3. The curtain brightens again, then a beat later rises.
                    update({ staging: false })
                    await new Promise((resolve) => setTimeout(resolve, 900))
                    props.onTap?.(...args)
                }}
            />
        )
    }
}

// Curtain Shade: a dark veil over the closed curtain. Its "On" variant
// fades in while Claude is setting the stage (between clicking Raise and
// the curtain rising); "Off" the rest of the time.
export function withCurtainShade(Component: ComponentType<any>): ComponentType<any> {
    return (props: any) => {
        const current = useShow()
        return <Component {...props} variant={current.staging ? "On" : "Off"} />
    }
}

// The Backstage button: switches to its "Nudge" variant (glowing gold)
// for a few seconds when someone tries to raise the curtain on an empty
// backstage.
export function withBackstageNudge(Component: ComponentType<any>): ComponentType<any> {
    return (props: any) => {
        const current = useShow()
        useEffect(checkBackstage, [])
        return <Component {...props} variant={current.nudge ? "Nudge" : "Default"} />
    }
}

// Say: shut while Claude is thinking or nothing is typed.
export function withSay(Component: ComponentType<any>): ComponentType<any> {
    return (props: any) => {
        const current = useShow()
        const shut = current.busy || !current.text.trim() || !current.sceneId
        return (
            <Component
                {...props}
                style={shut ? off(props.style) : props.style}
                onClick={(event: any) => {
                    say()
                    props.onClick?.(event)
                }}
            />
        )
    }
}

// Change Costume: shut until the costumes are described, and while Claude is busy.
export function withCostume(Component: ComponentType<any>): ComponentType<any> {
    return (props: any) => {
        const current = useShow()
        return (
            <Component
                {...props}
                style={!current.sceneId || current.busy || !current.text.trim() ? off(props.style) : props.style}
                onClick={(event: any) => {
                    changeCostume()
                    props.onClick?.(event)
                }}
            />
        )
    }
}

// Change Scene: the Line field becomes the new scene description.
export function withChangeScene(Component: ComponentType<any>): ComponentType<any> {
    return (props: any) => {
        const current = useShow()
        const shut = current.busy || !current.text.trim()
        return (
            <Component
                {...props}
                style={shut ? off(props.style) : props.style}
                onClick={(event: any) => {
                    stageScene(true)
                    props.onClick?.(event)
                }}
            />
        )
    }
}

// Curtain Down: the scene ends; the stage empties once the curtain is down.
export function withCurtainDown(Component: ComponentType<any>): ComponentType<any> {
    return (props: any) => (
        <Component
            {...props}
            onClick={(event: any) => {
                update({ curtainUp: false })
                props.onClick?.(event) // Framer's own interaction: lower the curtain
                // Empty the stage only once the curtain has finished closing
                // (its Closed variant takes 0.8s), so the scene stays visible
                // as the curtain comes down.
                setTimeout(() => {
                    if (!show.curtainUp) update({ sceneId: null, backdrop: "", puppetLine: "", partnerLine: "" })
                }, 900)
            }}
        />
    )
}

// The Set: fills in the backdrop, both costumes and faces, both speech bubbles, and
// brings the lights up once Claude's scene has arrived (Lights dim while
// Claude stages a new one).
export function withStaging(Component: ComponentType<any>): ComponentType<any> {
    return (props: any) => {
        const current = useShow()
        const image = (url: string) => (url ? { src: url, alt: "" } : undefined)
        const lit = !!current.backdrop && !current.dimmed
        return (
            <Component
                {...props}
                variant={lit ? "Lit" : "Dark"}
                prosceniumImage={image(current.backdrop)}
                puppetShirt={image(current.puppet.shirt)}
                puppetPants={image(current.puppet.pants)}
                partnerShirt={image(current.partner.shirt)}
                partnerPants={image(current.partner.pants)}
                puppetFace={current.puppet.face || "🙂"}
                partnerFace={current.partner.face || "🙂"}
                puppetLine={current.puppetLine}
                puppetTyped={current.puppetTyped}
                puppetBubble={current.puppetBubble}
                subtitle={current.subtitle}
                subtitleShowing={!!current.subtitle}
                partnerLine={current.partnerLine}
                puppetSpeaking={!!current.puppetLine}
                partnerSpeaking={!!current.partnerLine}
            />
        )
    }
}
