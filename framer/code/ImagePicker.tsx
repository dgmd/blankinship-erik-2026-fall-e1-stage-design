// ============================================================================
// ImagePicker.tsx: the "choose a picture" field on the Backstage page.
//
// WHY THIS IS CODE: Framer's built-in forms have text boxes, dropdowns and
// checkboxes, but no way to pick a file. This component is the one missing
// field. Everything else on the Backstage page is a normal Framer form.
//
// WHAT IT DOES:
// 1. Shows a box that says "Choose an image". Clicking it opens your
//    computer's file picker.
// 2. When you pick a picture, it uploads it straight to our backend
//    (Convex) and shows a small preview.
// 3. The backend answers with an id for the stored file. The component puts
//    that id in a hidden form field named "Image", so when you press Upload,
//    Framer's form sends it to the backend.
// It doesn't change the picture at all; the backend resizes it.
// Pictures over 2 MB are turned away before uploading (the backend refuses
// them too).
//
// Drop it into a Framer form like any other field.
//
// After the form is sent, the box empties again (no preview, no "Ready"
// message), ready for the next picture.
//
// This file also has one override, withUploadReady, for the form's Upload
// button: it keeps the button dimmed and unclickable until a picture has
// finished uploading. See the bottom of the file.
// ============================================================================

// Borrow ready-made tools.
// - useState: lets the component remember things (the preview, the status).
// - addPropertyControls / ControlType: add settings to Framer's right-hand
//   panel, so the text can be changed without touching code.
// - useEffect: lets a component react to changes (used by the override).
// - ComponentType: a label meaning "this is a component" (see StageData.tsx).
import type { ComponentType } from "react"
// - useRef: lets the component keep hold of one of its own page elements.
import { useEffect, useRef, useState } from "react"
import { addPropertyControls, ControlType } from "framer"
// Shared with the other code files (see Theme.tsx).
import { BACKEND, GOLD_LINE, LINEN, faded, off } from "./Theme.tsx"

// The backend door that hands out one-time upload addresses
// (see http.ts in the stage-design-convex project).
const UPLOAD_URL_DOOR = BACKEND + "/backstage/upload-url"

// The largest picture we accept: 2 MB (2 × 1024 × 1024 bytes).
// Keep this the same as MAX_UPLOAD_BYTES in the backend's backstage.ts.
const MAX_BYTES = 2 * 1024 * 1024

// Where the upload is at: nothing picked yet, uploading, done, failed, or
// refused because the picture is too big.
type Status = "empty" | "uploading" | "ready" | "failed" | "tooBig"

// ---------------------------------------------------------------------------
// SHARED MEMORY between the picker and the Upload button's override.
// They're separate layers, so they share these variables, like the
// whiteboard in StageData.tsx.
// ---------------------------------------------------------------------------

// Where the picture is at, as far as the Upload button cares:
// - "none":  no picture ready yet (button dimmed, can't be clicked)
// - "ready": a picture is uploaded and waiting to be sent (button normal)
// - "sent":  the form was just sent (button looks normal, so its "Added!"
//            message is easy to read, but can't be clicked again)
type Gate = "none" | "ready" | "sent"
let gate: Gate = "none"

// Functions to call whenever gate changes. The Upload button's override
// adds itself here so it knows when to redraw.
const listeners = new Set<() => void>()

// Changes gate and tells everyone who's listening.
function setGate(next: Gate) {
    gate = next
    listeners.forEach((listener) => listener())
}

// The lines starting with "@framer" tell Framer this component can be
// resized freely on the canvas.
/**
 * @framerSupportedLayoutWidth any
 * @framerSupportedLayoutHeight any
 */
export default function ImagePicker(props: { label: string }) {
    const [status, setStatus] = useState<Status>("empty")
    // A temporary address for showing the picked picture as a preview.
    const [preview, setPreview] = useState("")
    // The stored file's id, which goes in the hidden "Image" field.
    const [storageId, setStorageId] = useState("")
    // A handle on the box itself, so we can find the form around it.
    const box = useRef<HTMLLabelElement>(null)

    // When the form around this picker is sent, empty the box for the next
    // picture. useEffect runs once when the picker appears; it starts
    // listening for the form's "submit" event, and stops when the picker
    // leaves the page.
    useEffect(() => {
        // .closest("form") walks up the page to the nearest form.
        const form = box.current?.closest("form")
        if (!form) return
        let timer: ReturnType<typeof setTimeout>
        const onSubmit = () => {
            // Stop a second click from sending the same picture twice.
            setGate("sent")
            // Wait a second before emptying the box, so Framer has
            // certainly read the hidden "Image" field first.
            timer = setTimeout(() => {
                setStatus("empty")
                setPreview("")
                setStorageId("")
            }, 1000)
            // A few seconds later, once "Added!" has been read, dim the
            // button again until the next picture is ready (unless a new
            // picture has been picked in the meantime).
            setTimeout(() => {
                if (gate === "sent") setGate("none")
            }, 4000)
        }
        form.addEventListener("submit", onSubmit)
        return () => {
            form.removeEventListener("submit", onSubmit)
            clearTimeout(timer)
        }
    }, [])

    // Runs when a file is picked. "async" because uploading takes a moment.
    async function upload(file: File) {
        setStorageId("")
        setGate("none")
        // Too big? Say so and stop; nothing is uploaded.
        // (file.size is the picture's size in bytes.)
        if (file.size > MAX_BYTES) {
            setPreview("")
            setStatus("tooBig")
            return
        }
        setPreview(URL.createObjectURL(file))
        setStatus("uploading")
        try {
            // Ask the backend for a one-time upload address...
            const door = await fetch(UPLOAD_URL_DOOR, { method: "POST" })
            const { uploadUrl } = await door.json()
            // ...send the file there...
            const res = await fetch(uploadUrl, {
                method: "POST",
                headers: { "Content-Type": file.type },
                body: file,
            })
            if (!res.ok) throw new Error(res.statusText)
            // ...and keep the id Convex gives back.
            const { storageId } = await res.json()
            setStorageId(storageId)
            setStatus("ready")
            setGate("ready")
        } catch (err) {
            console.error("[Stage Design] image upload failed:", err)
            setStatus("failed")
        }
    }

    // The words under the box for each status.
    const message = {
        empty: props.label,
        uploading: "Uploading…",
        ready: "Ready. Press Upload to add it backstage.",
        failed: "That didn't upload. Try another picture.",
        tooBig: "That picture is over 2 MB. Try a smaller one.",
    }[status]

    // What to draw. <label> makes the whole box clickable for the hidden
    // file input inside it.
    return (
        <label ref={box} style={styles.box}>
            {/* The real file picker, hidden; the box around it is what you see.
                accept="..." only allows PNG and JPEG pictures. */}
            <input
                type="file"
                accept="image/png, image/jpeg"
                style={{ display: "none" }}
                onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (file) upload(file)
                }}
            />
            {/* The hidden field Framer's form sends: the stored file's id. */}
            <input type="hidden" name="Image" value={storageId} />
            {preview && <img src={preview} alt="" style={styles.preview} />}
            <span style={styles.message}>{message}</span>
        </label>
    )
}

// Default text, shown when the component is first added.
ImagePicker.defaultProps = { label: "Choose an image (PNG or JPEG)" }

// Settings in Framer's right-hand panel.
addPropertyControls(ImagePicker, {
    label: { type: ControlType.String, title: "Label" },
})

// The look of each part, written as CSS styles in JavaScript form.
const styles: Record<string, React.CSSProperties> = {
    box: {
        width: "100%",
        height: "100%",
        minHeight: 140,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        padding: 16,
        boxSizing: "border-box",
        border: `2px dashed ${GOLD_LINE}`,
        borderRadius: 12,
        background: faded(LINEN, 0.06),
        cursor: "pointer",
    },
    preview: { maxWidth: "100%", maxHeight: 160 },
    message: { color: faded(LINEN, 0.8), fontFamily: "Georgia, serif", fontSize: 14, textAlign: "center" },
}

// ---------------------------------------------------------------------------
// OVERRIDE: withUploadReady
// ATTACHED TO: the Upload button inside the Backstage form.
// Until a picture is ready, it dims the button and makes it ignore clicks.
// Once a picture is ready, it steps aside and the button behaves exactly as
// designed, including the Loading / Success / Error variants the form
// switches between.
// (Why not a "Disabled" variant? Framer's form decides which variant its
// button shows, and it overrules one set here.)
// ---------------------------------------------------------------------------
export function withUploadReady(Component: ComponentType<any>): ComponentType<any> {
    return (props: any) => {
        // This button's own copy of gate; changing it redraws the button.
        const [current, setCurrent] = useState(gate)

        // Listen for changes while the button is on the page (see
        // withStaging in StageData.tsx for the same pattern, explained).
        useEffect(() => {
            const listener = () => setCurrent(gate)
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        }, [])

        // Ready: draw the button unchanged.
        if (current === "ready") return <Component {...props} />

        // Just sent: looks unchanged (so "Added!" reads clearly), but
        // "pointerEvents: none" makes the browser ignore clicks on it.
        if (current === "sent") return <Component {...props} style={{ ...props.style, pointerEvents: "none" }} />

        // Not ready: dimmed, and the browser ignores clicks on it (the same
        // switched-off look as the stage's buttons, from Theme.tsx).
        return <Component {...props} style={off(props.style)} />
    }
}
