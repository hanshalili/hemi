# How well Hemi knows who is talking

Measured on 2026-12-29 with the code in `src/hemi/identity/` and the CAM++ voice model.

## What the numbers mean

Every hundredth of a second of speech is checked against who truly spoke.

- **Names that are right**: of all the speech Hemi put a name on, how much it got right. This counts every kind of wrong name: another person at the table, an unknown guest, a stranger nearby.
- **Named right / not sure / wrong name**: what happened to the speech of people Hemi knows. "Not sure" is by design. Hemi leaves a voice unnamed when it cannot tell, and unnamed words are never stored.
- **Unknown guest given a name**: how much of the speech of a person at the table whom Hemi does not know was put down to someone it does know.

## Results

### Sample groups, on voices never used for tuning

48 conversations, 24 with five people and 24 with seven, built from 100 speakers that no setting was tuned on. One person in each group is unknown to Hemi, two strangers talk further away, and Hemi also knows four people who are not there. This was run once.

| Conversations | Names that are right | Known people: named right | not sure | wrong name | Unknown guest given a name |
|---|---|---|---|---|---|
| All, while people talk | 92.9% | 38.3% | 60.1% | 1.6% | 3.7% |
| All, once the conversation ends | 93.0% | 51.2% | 46.9% | 1.9% | 6.0% |
| Groups of 5 | 91.4% | 57.7% | 40.2% | 2.1% | 9.5% |
| Groups of 7 | 94.3% | 46.7% | 51.4% | 1.8% | 2.4% |
| Quiet in the room | 95.3% | 58.2% | 40.2% | 1.6% | 1.6% |
| Chatter in the room | 92.5% | 54.2% | 43.9% | 1.9% | 9.0% |
| Music in the room | 93.6% | 49.2% | 48.5% | 2.3% | 2.0% |
| TV in the room | 90.3% | 43.7% | 54.5% | 1.9% | 11.2% |

The same test on the 200 speakers used for tuning gives 95.0% of names right and 60.7% named right, so some of the tuning does not carry over to new voices.

### Real meetings

Two meetings of four people from the AMI corpus, 21 and 17 minutes long. Nothing was tuned on them. Everyone is enrolled from about 30 to 75 seconds of their own headset in a later meeting.

| Meeting | Microphone | Names that are right | Named right | Not sure | Wrong name |
|---|---|---|---|---|---|
| ES2002a | Headsets, mixed | 95.4% | 83.9% | 12.1% | 4.0% |
| ES2002a | One microphone on the table | 97.4% | 74.4% | 23.6% | 1.9% |
| ES2004a | Headsets, mixed | 95.8% | 87.5% | 8.7% | 3.8% |
| ES2004a | One microphone on the table | 97.7% | 74.2% | 24.0% | 1.7% |

About a fifth of the speech in these meetings is two people at once. It is left out of the table. On the table microphone Hemi put it down to one of the people talking 59% to 68% of the time and to someone else 1% of the time or less.

### Why so much is "not sure", and how it changes as people talk

In the sample groups each person speaks for about 14 seconds in a conversation of a minute and a half, because the public recordings hold no more per speaker. Of the speech left unnamed there, 59% sat in a voice Hemi had heard for under three seconds, which is too little for it to give a name. A looser rule for those short voices named 2 to 5 points more speech but always added wrong names, so it was not kept.

Real conversations give Hemi more to go on. Hearing only the start of the two real meetings through the table microphone (`meetings.py AMI_FOLDER 1 2 3 5 10`):

| Heard so far | Names that are right | Named right, ES2002a | Named right, ES2004a |
|---|---|---|---|
| 1 minute | none given, 94.2% | 0.0% | 26.5% |
| 2 minutes | 100.0%, 99.2% | 66.0% | 63.6% |
| 3 minutes | 99.4%, 99.7% | 75.8% | 80.0% |
| 5 minutes | 99.5%, 99.7% | 68.6% | 67.4% |
| 10 minutes | 98.9%, 99.9% | 72.5% | 53.1% |
| Whole meeting | 97.4%, 97.7% | 74.4% | 74.2% |

So Hemi names little in the first minute and most speech from about the third minute on. The share then moves between about half and four fifths with who is talking, and does not keep climbing.

### Voice samples that grow, as Siri's do

Apple keeps several voice samples per person and adds to them from speech it is sure about. Tried on 2026-12-30 on fifteen real meetings of four groups (AMI, one table microphone, a copy on Hugging Face at `diarizers-community/ami`): everyone enrolled from 30 seconds of one meeting, the sample grew from a second meeting, using only voices heard for 30 seconds or more that matched their sample at 0.6 or better and beat the next person by 0.25, and the remaining meetings were the test.

| Heard | One sample | Grown, averaged into the sample | Grown, kept as a second sample |
|---|---|---|---|
| First 2 minutes | 76.0% named, 1.5% wrong | 76.9%, 1.5% | 75.6%, 1.4% |
| First 5 minutes | 76.8%, 1.0% | 80.2%, 1.1% | 78.4%, 1.3% |
| Whole meeting | 70.2%, 4.2% | 70.1%, 4.2% | 66.3%, 4.2% |

So a grown sample helps a little early on and not at all over a whole meeting, where Hemi already learns each voice as it listens. It is not built: the gain is small, a stored voiceprint that changes needs the person's agreement to that, and one wrong addition spoils it. These meetings were used to decide, so they are not an unseen test of it.

The larger effect is in the first column. Enrolled through the same microphone that later listens, Hemi named 76% of speech in the first two minutes. Enrolled from headsets, as in the table above, it named 64% to 66% after two minutes and little after one. A sample recorded on the phone that will listen is worth more than a growing one.

## What these results do not show

- **No test on Hemi's own microphone yet.** Scores change with the microphone and the room. Measure again on the Mac, and again on the accessory.
- **The sample groups are harder than a real table in some ways and easier in others.** Every voice was replayed through one loudspeaker and recorded across the room, so they all come from one spot. Each person says only about 15 seconds in a conversation of under two minutes, and Hemi learns each voice from one clip of about 15 seconds. But the speech is read from books and cut into turns, so it lacks laughter, mumbling and real interruptions.
- **The real meetings have four people, all known to Hemi, and no strangers.** A real test with five to seven people is still missing.
- **English only.**

## How it got here

Each round was measured on the 200 tuning speakers.

| Round | Change | Names that are right | Known people named right |
|---|---|---|---|
| 1 | A model splits each segment by voice, then each piece is matched | 72% | 49% |
| 2 | Describe the voice four times a second and find the likeliest path | 86% | 66% |
| 3 | Tune the limits for fewer wrong names | 91% | 60% |
| 4 | Samples made harder: people now cut in on each other | 91% | 56% |
| 5 | Start each conversation with the enrolled voiceprints as first guesses | 92% | 58% |
| 6 | Go over the whole conversation again when it ends, and name more strictly | 95% | 61% |

Tried and dropped, because the whole system did not get better:

- The pyannote segmentation model, for splitting turns and for spotting two people talking at once. It missed many changes of speaker, and it took a stranger in the background for a second speaker. Removing it changed nothing, so it is gone.
- Searching for the exact moment of each change of speaker, and snapping changes to pauses.
- Leaving a turn unnamed when it fits two voices almost equally well.
- Describing an enrolled voice as the average of short windows.
- A small trained add-on (within-speaker whitening) that teaches the voice model to ignore room, noise and background talkers. Trained on 150 speakers and checked on 50 others, it caught 70% of true matches at one false match in a thousand, up from 67%. In the whole system it only moved along the same trade between wrong names and "not sure".
- Three other voice models (ERes2Net, ResNet34, TitaNet large). The first two were as good as CAM++ and about three times slower. TitaNet was worse on these recordings.

## Where the remaining errors come from

On the sample groups, most "not sure" speech sits in small groups of windows that match no voice well. The likely cause, which is not yet measured directly, is someone else audible underneath: a stranger, the TV, or the next person starting. The voice model then describes the blend, and the blend matches nobody. When wrong names were last broken down, in round 2, most came from the half second around a change of speaker and from two voices being taken for one.

The next gains are likely to come from, in order: more speech per person (real conversations are longer, and the real meetings above already do much better), a microphone that can tell direction, and a voice model trained for overlapping speech. Training the voice model itself needs thousands of speakers and a graphics card.

## Run it

The sample groups use the [VOiCES](https://iqtlabs.github.io/voices/) devkit (CC BY 4.0), which is about 30 GB. The real meetings use [AMI](https://groups.inf.ed.ac.uk/ami/corpus/) (CC BY 4.0): put the WAV files named in `meetings.py` in one folder with the `segments` and `corpusResources` folders from the manual annotations. Do not commit either.

```sh
uv run python evals/speakers/run.py VOICES_FOLDER --split train
uv run python evals/speakers/meetings.py AMI_FOLDER
```

Each takes about five minutes on four cores. Tune on `--split train` only. `--split test` and the meetings are for reporting.

## The browser's copy

The online app runs the same model and the same tracker, rewritten in JavaScript (`src/hemi/site/voice-model.js`, `voice-tracker.js`). To check that the copy still behaves like the Python code:

```
cd evals/speakers && npm install && cd ../..
uv run python evals/speakers/run.py VOICES_FOLDER --split train --javascript
```

On 2026-12-29 the tuning conversations gave 95.0% of names right and 60.9% of known people's speech named through the JavaScript code, against 95.0% and 60.7% through Python. A voice described by both from the same recording matched exactly. `evals/site/voices.py` tries the whole path in Chrome: giving a voice sample, storing the voiceprint encrypted, naming that person in a later conversation, leaving a guest unnamed and deleting the voiceprint. Through Chrome's microphone path, which resamples the sound, the voiceprint was 0.82 alike to Python's from the same recording.
