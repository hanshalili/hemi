---
name: hemi-accessory
description: Design Hemi's body, face and electronics, including the accessory's shell, logo proportions, eye expressions, mute switch, microphones, Bluetooth, battery, firmware and prototype boards. Use for any physical, character or on-device interface work.
---

# The Hemi accessory

## Character

Hemi is one black circle with two white eyes. Do not add colours, limbs, a mouth or robot parts. The face is `companion/docs/hemi.svg`.

Proportions from the logo, as a share of the body's diameter:

| Part | Share | On a 45 mm body |
| --- | --- | --- |
| Eye width | 10% | 4.5 mm |
| Eye height | 23.3% | 10.5 mm |
| Distance between eye centres | 20% | 9 mm |

The eyes have fully rounded ends and sit level, centred on the body.

## The eyes tell the truth

The eyes are the only way people nearby learn what Hemi is doing, so they must follow the hardware state and not a software guess.

| State | Eyes |
| --- | --- |
| Listening | Open and lit |
| Thinking | Narrowed, looking to one side |
| Needs the owner | Two slow blinks |
| Muted | Closed to a thin line, unlit |

- Mute is a physical switch that cuts power to the microphones. Software cannot override it.
- Never add a mode that listens with the eyes dark.

## Electronics

Prove each step before you pay for the next one.

1. **Mac microphone.** No hardware. Proves the pipeline.
2. **Prototype board.** The Seeed XIAO nRF52840 Sense measures 21 x 17.8 mm and has a microphone, motion sensor, Bluetooth LE and battery charging. Omi's open-source hardware began on this board, so read its firmware and Bluetooth protocol before writing your own.
3. **Custom board.** Two microphones and flash storage for when the phone is out of reach. Omi's current pendant uses an nRF5340 with two microphones in a 25.5 mm body, which shows that the size is possible.

The accessory captures and sends audio. Transcription, identity and memory run on the phone or Mac, because the accessory lacks the battery and processor for them.

## Measure, do not guess

- **Battery life:** measure the average current with audio streaming and the eyes lit. Hours = capacity in mAh × 0.8 ÷ average mA.
- **Microphones:** test inside the closed shell, in a pocket, on a table and in a noisy café. Cloth and small sound holes change the result, and speaker identity must be tuned again for each shell.
- **Safety:** use a protected lithium cell with a certified charger, and leave room for the cell to swell. A product that looks like a toy may be regulated as a children's product, so check the rules before giving one to anyone, even for free.
