---
name: speaker-identity
description: Work on how Hemi knows who is talking, including voice enrollment, voiceprints, speaker embeddings, matching thresholds, unknown voices and naming a speaker. Use when changing anything that sets or reads person_id.
---

# Speaker identity

Two separate jobs are easy to confuse:

- **Diarization** splits one conversation into "speaker 1" and "speaker 2". The speech provider does it.
- **Identification** says speaker 1 is Maya. Hemi does it on the owner's device, by comparing a voice embedding with enrolled people.

## Rules

- A voiceprint is biometric data. Create one only for a person with active `Scope.VOICEPRINT` consent, and delete it when that consent ends. This is separate from `Scope.TRANSCRIPT`.
- An unknown voice stays unknown. Do not save its embedding to recognise it next time. That is an unconsented voiceprint.
- Voiceprints stay on the owner's device, encrypted. They are never sent to a provider or to Claude.
- A wrong name is worse than no name. It stores words under someone else's consent and could let a stranger instruct Hemi. When unsure, leave `person_id` as `None`.

## Matching

1. Pool speech per diarization label before matching. One short turn is too little audio.
2. Compare the pooled embedding with every enrolled person. Accept the best match only if it clears a minimum score **and** beats the second best by a margin.
3. Match again as more speech arrives. If the result changes, correct the utterances still in memory before anything is stored.
4. Treat owner verification as stricter than naming a guest, because the owner's voice carries authority. Voices can be cloned, so outward actions still need a tap in the app.

## Setting thresholds

Do not copy a threshold from a paper or model card. Scores depend on the microphone, the room and the model. Measure on recordings from the real device, with these reported separately:

- false accepts: a stranger or another enrolled person was given this name
- false rejects: the right person was left unknown

Choose the threshold for false accepts first. Evaluation recordings need the same consent as any other, and they stay in `companion/data/`.

Changing the embedding model invalidates every stored voiceprint. Store the model name and version beside each one, and plan for people to enroll again.
