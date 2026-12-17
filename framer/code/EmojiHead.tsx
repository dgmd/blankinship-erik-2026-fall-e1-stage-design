// ============================================================================
// EmojiHead.tsx: a puppet's head, drawn as one giant emoji.
//
// Click the head and a bubble of faces pops up beside it; pick one and the
// head becomes that emoji. (Click anywhere else to close the bubble.)
//
// WHY THIS IS CODE: the list of faces should be as long as you like. In
// Framer's right-hand panel you'll find:
//   Emoji       the face it starts with
//   More Faces  faces to add to the picker, typed one after another, e.g.
//               👨‍🚀🧛🧙 (empty at first: the picker has the built-in faces)
//   Size        how big the face is drawn
//   Who         which puppet wears it: "puppet" (the visitor's) or "partner"
//               (Claude's). The Character passes this down from the Set.
// No variants needed.
//
// THE ONE LIST OF FACES: the built-in faces below plus More Faces. It's the
// only list there is: the head shares it with the page (window.emojiHeadFaces)
// and StageData.tsx sends it to the backend with each new scene, so Claude
// chooses from exactly the faces in the picker. To remove a built-in face,
// delete it from ALL_FACES here.
//
// THE PUPPETS KNOW THEIR FACES: when someone picks a face, the head
// announces it to the page (an "emoji-head-pick" event with who and face).
// StageData.tsx hears it and tells the backend, so Claude knows what face
// each puppet has on, and Claude's puppet reacts to the new look. Claude
// changes faces too: it sends a new Emoji down through the Set and the
// Character, and the head shows it.
// ============================================================================

import { useEffect, useRef, useState } from "react"
import { addPropertyControls, ControlType } from "framer"
// The project's Color Styles (see Theme.tsx).
import { INK, PAPER } from "./Theme.tsx"

// The built-in faces: every face from Unicode's official emoji list
// (emoji-test.txt) up to emoji version 15.1 (newer ones show as empty boxes
// on many computers): the "Smileys & Emotion" face groups, honorary faces
// whose Unicode name says "face", and the moai 🗿 and jack-o'-lantern 🎃.
const ALL_FACES =
    "😀😃😄😁😆😅🤣😂🙂🙃🫠😉😊😇🥰😍🤩😘😗☺️😚😙🥲😋😛😜🤪😝🤑🤗🤭🫢🫣🤫🤔🫡🤐🤨😐😑😶🫥😶‍🌫️😏😒🙄😬😮‍💨🤥🫨🙂‍↔️🙂‍↕️😌😔😪🤤😴😷🤒🤕🤢🤮🤧🥵🥶🥴😵😵‍💫🤯🤠🥳🥸😎🤓🧐😕🫤😟🙁☹️😮😯😲😳🥺🥹😦😧😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈👿💀☠️💩🤡👹👺👻👽👾🤖😺😸😹😻😼😽🙀😿😾🙈🙉🙊🐵🐶🐱🐯🐴🐮🐷🐭🐰🐲🌚🌛🌜🌝🌞🌬️🎃🗿"


// Splits a string like "🙂😀👍🏽" into separate emojis. (Some emojis are
// made of several characters, so a plain split would break them apart.)
function splitEmojis(text: string): string[] {
    const segmenter = new (Intl as any).Segmenter(undefined, { granularity: "grapheme" })
    return [...segmenter.segment(text)].map((s: any) => s.segment as string).filter((s) => s.trim())
}

/**
 * @framerSupportedLayoutWidth fixed
 * @framerSupportedLayoutHeight fixed
 */
export default function EmojiHead(props: { emoji: string; more: string; size: number; who: string }) {
    const { emoji, more, size, who } = props
    // The picker's faces: the built-in ones, then More Faces (no repeats).
    const faces = [...new Set(splitEmojis(ALL_FACES + (more ?? "")))]
    const [face, setFace] = useState(emoji)
    const [open, setOpen] = useState(false)
    const box = useRef<HTMLDivElement>(null)

    // If the starting emoji is changed in Framer's panel, show it.
    useEffect(() => setFace(emoji), [emoji])

    // Share the picker's faces with the page, for StageData.tsx to send.
    useEffect(() => {
        const w = window as any
        w.emojiHeadFaces = { ...w.emojiHeadFaces, [who]: faces }
    }, [who, more])

    // Close the picker when clicking anywhere outside the head.
    useEffect(() => {
        if (!open) return
        const close = (event: PointerEvent) => {
            if (!box.current?.contains(event.target as Node)) setOpen(false)
        }
        document.addEventListener("pointerdown", close)
        return () => document.removeEventListener("pointerdown", close)
    }, [open])

    return (
        <div ref={box} style={{ position: "relative", width: "100%", height: "100%" }}>
            <div
                onClick={() => setOpen(!open)}
                style={{
                    width: "100%",
                    height: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: size,
                    lineHeight: 1,
                    cursor: "pointer",
                    userSelect: "none",
                }}
            >
                {face}
            </div>
            {open && (
                <div
                    style={{
                        position: "absolute",
                        left: "calc(100% + 10px)",
                        top: "50%",
                        transform: "translateY(-50%)",
                        display: "grid",
                        gridTemplateColumns: "repeat(8, 38px)",
                        maxHeight: 250,
                        overflowY: "auto",
                        gap: 2,
                        padding: "8px 10px",
                        background: PAPER,
                        border: `2px solid ${INK}`,
                        borderRadius: 16,
                        zIndex: 10,
                    }}
                >
                    {faces.map((choice, i) => (
                        <div
                            key={i}
                            onClick={() => {
                                setFace(choice)
                                setOpen(false)
                                // Tell the page (StageData.tsx listens).
                                window.dispatchEvent(
                                    new CustomEvent("emoji-head-pick", { detail: { who, face: choice } })
                                )
                            }}
                            style={{
                                width: 38,
                                height: 38,
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                fontSize: 27,
                                cursor: "pointer",
                                borderRadius: 10,
                                userSelect: "none",
                            }}
                        >
                            {choice}
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}

addPropertyControls(EmojiHead, {
    emoji: { type: ControlType.String, title: "Emoji", defaultValue: "🙂" },
    more: {
        type: ControlType.String,
        title: "More Faces",
        defaultValue: "",
        placeholder: "👨‍🚀🧛🧙",
        displayTextArea: true,
    },
    size: { type: ControlType.Number, title: "Size", defaultValue: 112, min: 24, max: 300, step: 1 },
    who: { type: ControlType.String, title: "Who", defaultValue: "puppet" },
})
