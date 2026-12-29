---
name: privacy-check
description: Review a Hemi change for consent, recording, voiceprint, retention and data-sharing problems. Use before merging any change that captures, stores, sends, logs or deletes speech or memories, or that adds a vendor.
---

# Privacy check

Trace the data in the diff from the moment it enters to every place it can end up. Then answer each question with the file and line that proves it.

1. **Storage.** Does every path to disk go through `ConsentLedger.storable`? Look for caches, temporary files, crash reports, search indexes and queues.
2. **Unknown voices.** What happens to words and embeddings from someone Hemi does not recognise?
3. **Voiceprints.** Is one created, copied or sent anywhere without active `Scope.VOICEPRINT` consent?
4. **Leaving the device.** What is sent, to whom, and what do they retain? Is that in `companion/docs/architecture.md`?
5. **Logs.** Could transcript text, names or audio appear in logs, error messages or analytics?
6. **Deletion.** When someone withdraws consent, does this data go too, including summaries, embeddings and search entries made from it?
7. **Awareness.** Can people nearby tell that Hemi is listening, and does the mute still stop capture?
8. **Tests.** Is there a test for the person who said no?

Report the problems, most harmful first, each with the scenario in which it hurts someone. Say which questions do not apply. If all is well, say so in one line.

## Legal background

This is context for engineering, not legal advice. A lawyer has to review Hemi before anyone other than Hans uses it.

- California Penal Code 632 makes it a crime to record a confidential communication without the consent of all parties. Other states have similar laws.
- Illinois' biometric privacy law, 740 ILCS 14, names voiceprints. It requires written notice, a written release and a published retention policy. Damages are $1,000 for a negligent violation and $5,000 for an intentional or reckless one.
