---
name: hemi-accessory
description: Design Hemi's body, face and electronics, including the accessory's shell, logo proportions, squeeze button, glowing eyes, microphones, Bluetooth, battery, firmware and prototype boards. Use for any physical, character or on-device interface work.
---

# The Hemi accessory

Hemi is a concept: a round disc for the back of a phone, 60 mm across and 3.5 mm thin, under 25 g. Nothing has been built or measured. In public, call every number a design goal and keep "Coming soon". Never say tested, waterproof, certified, safe or a release date.

## Character

Hemi is one black circle with two white eyes. Do not add colours, limbs, a mouth or robot parts. The face is `companion/docs/hemi.svg`. The logo and the app always show the eyes. The device shows them only while it is on.

The logo and the device share one face, as a share of the body's diameter:

| Part | Share | On the 60 mm body |
| --- | --- | --- |
| Eye width | 9.4% | 5.6 mm |
| Eye height | 25% | 15 mm |
| Distance between eye centres | 28.1% | 16.9 mm |

The eyes have fully rounded ends and sit level, centred on the body. When one changes, change the other: the logo is drawn in `companion/docs/hemi.svg`, in the pages and icons in `companion/src/hemi/site/`, and in the pictures there. The small tab and home-screen icons have slightly thicker, taller eyes so they can be made out.

Every picture shows the same Hemi. The front is matte black with one soft highlight, never grey. The lit eyes are flat neutral white like the logo's, with a soft edge, a faint neutral halo and no ring. Use renders of the 3D model, not flat drawings, and never show two sizes side by side.

## The front is the button, the eyes are the light

- Off, the front is a blank black disc. On, two eyes glow through it. Left and right mean nothing.
- The front is one button. A firm pinch of about half a second starts Hemi, and the next one stops it. Nothing moves, and the click you hear is a sound.
- One thin disc in the middle, glued to the steel plate under the front, feels the squeeze and makes the click. It feels best in the middle and barely in the outer centimetre, so write "squeeze the front", never "anywhere". The steel plate is meant to sense skin as well, so that keys and coins do not count. None of that is proven, so never say that it cannot turn on by accident.
- It only listens. It has no conversation mode, no voice and no speaker.
- There is no other button and no mute switch. A squeeze switches the power to the microphones, and the light comes from that same power, so software cannot override it.
- So a glow means the microphones are on, and a blank front means off. Never add a mode that listens with the front blank.
- The light is bright for a few seconds, then dim for as long as the microphones have power. Dim light is hard to see in daylight, so never promise that everyone nearby will notice it.

## Electronics

Prove each step before you pay for the next one.

1. **Mac microphone.** No hardware. Proves the pipeline.
2. **Prototype board.** The Seeed XIAO nRF52840 Sense measures 21 x 17.8 mm and has a microphone, motion sensor, Bluetooth LE and battery charging. Omi's open-source hardware began on this board, so read its firmware and Bluetooth protocol before writing your own.
3. **Custom board.** A ring around a round battery, with six microphones, one every 60 degrees, opening under the curved edge of the back. The rim is plastic painted satin black, because metal there would get in the way of the antennas. 8 GB of encrypted storage with "delete all" in the app, magnets for the phone, and four flat contacts for a magnetic cable, because a USB-C socket is about as tall as Hemi. The battery goal is a full day and night on one charge for one person. How groups are recorded is an open question for an engineer, so give no hours for groups.

From back to front: back sheet, guard, magnets, battery, foam, circuit board, steel plate, squeeze disc, rim, light sheet, front. Write "designed to lie flat on MagSafe iPhones", never "fits every iPhone" or "approved by Apple".

The accessory records, compresses, encrypts and stores audio by itself and hands it over later. Transcription, identity and memory run on the phone, on a computer or in the cloud, because the accessory lacks the battery and processor for them.

## Measure, do not guess

- **Battery life:** measure the average current while recording with the eyes lit. Hours = capacity in mAh × 0.8 ÷ average mA.
- **Microphones:** test inside the closed shell, in a pocket, on a table and in a noisy café. Cloth and small sound holes change the result, and speaker identity must be tuned again for each shell.
- **Safety:** use a protected lithium cell with a certified charger, and leave room for the cell to swell. No safe pressure is known for a cell this thin, so a battery engineer has to set it before anyone carries one. A product that looks like a toy may be regulated as a children's product, so check the rules before giving one to anyone, even for free.
