#!/bin/sh
# Xcode runs this on every build. It puts two things inside the app:
#
# 1. The web app's pages, from companion/src/hemi/site. They are the screens.
# 2. Hemi's two models, so the iPhone does not have to download them. The first
#    run downloads about 1.3 GB to the Models folder beside this file. Later
#    runs find it there.
#
# The files are NVIDIA's models, converted for Apple devices by FluidInference
# and kept on Hugging Face. They are too big for the repository, so the Models
# folder is never committed.
#
# To build without them (the app then downloads them itself the first time it
# listens), set HEMI_MODELS=download in Xcode's build settings.
set -eu

here="$(cd "$(dirname "$0")" && pwd)"
models="$here/Models"
hub="https://huggingface.co/FluidInference"
# Fixed versions, so every build gets the same files.
words="$hub/parakeet-unified-en-0.6b-coreml/resolve/d32e972dd4315f1dc3f6be28fb2aab0ab3e80358"
voices="$hub/nemotron-3-diarization-coreml/resolve/25a90f97f254428d4b30374b76af9c74fdee8327"

# The screens are Hemi's web app. Copy its pages into the app that is being
# built, so the app shows them without the internet.
if [ -n "${TARGET_BUILD_DIR:-}" ]; then
    site="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/Site"
    mkdir -p "$site"
    rsync -a --delete --exclude '_headers' "$here/../src/hemi/site/" "$site/"
    echo "The web app's pages are inside the app."
fi

if [ "${HEMI_MODELS:-inside}" = "download" ]; then
    echo "HEMI_MODELS=download: the app will download its models on the iPhone."
    exit 0
fi

# get <address> <place under Models> <size in bytes>
get() {
    to="$models/$2"
    if [ -f "$to" ] && [ "$(wc -c < "$to" | tr -d ' ')" = "$3" ]; then return; fi
    mkdir -p "$(dirname "$to")"
    echo "Getting $2"
    # Carries on from a part-finished file, and tries again if the line drops.
    curl --fail --location --silent --show-error --retry 5 --retry-delay 2 \
        --continue-at - --output "$to.part" "$1"
    if [ "$(wc -c < "$to.part" | tr -d ' ')" != "$3" ]; then
        echo "error: $2 came out the wrong size. Build again to retry." >&2
        rm -f "$to.part"
        exit 1
    fi
    mv "$to.part" "$to"
}

bundle() {
    get "$1/$2/analytics/coremldata.bin" "$3/$2/analytics/coremldata.bin" "$4"
    get "$1/$2/coremldata.bin" "$3/$2/coremldata.bin" "$5"
    get "$1/$2/model.mil" "$3/$2/model.mil" "$6"
    get "$1/$2/weights/weight.bin" "$3/$2/weights/weight.bin" "$7"
}

# Words: Parakeet Unified, the streaming encoder at full size.
bundle "$words" parakeet_unified_encoder_streaming_70_13_13.mlmodelc words 243 515 839255 1177754944
bundle "$words" parakeet_unified_decoder.mlmodelc words 243 560 13102 14429952
bundle "$words" parakeet_unified_joint_decision_single_step.mlmodelc words 243 556 9611 3446978
get "$words/vocab.json" words/vocab.json 15088

# Voices: Nemotron 3 Diarization, the small preset for iPhones.
get "$voices/split/Nemotron3Diarizer_s32_split_w8a8.mlmodelc/analytics/coremldata.bin" \
    voices/Nemotron3Diarizer_s32_split_w8a8.mlmodelc/analytics/coremldata.bin 243
get "$voices/split/Nemotron3Diarizer_s32_split_w8a8.mlmodelc/coremldata.bin" \
    voices/Nemotron3Diarizer_s32_split_w8a8.mlmodelc/coremldata.bin 603
get "$voices/split/Nemotron3Diarizer_s32_split_w8a8.mlmodelc/model.mil" \
    voices/Nemotron3Diarizer_s32_split_w8a8.mlmodelc/model.mil 759102
get "$voices/split/Nemotron3Diarizer_s32_split_w8a8.mlmodelc/weights/weight.bin" \
    voices/Nemotron3Diarizer_s32_split_w8a8.mlmodelc/weights/weight.bin 99237504
get "$voices/learnable_sil_emb.bin" voices/learnable_sil_emb.bin 2048
get "$voices/pre_encode_proj_t.bin" voices/pre_encode_proj_t.bin 2097152

# Inside Xcode: copy them into the app that is being built.
if [ -n "${TARGET_BUILD_DIR:-}" ]; then
    inside="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/Models"
    mkdir -p "$inside"
    rsync -a --delete --exclude '*.part' "$models/" "$inside/"
    echo "Models are inside the app."
fi
