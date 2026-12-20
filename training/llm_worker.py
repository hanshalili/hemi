"""Prepare, fine-tune, and run Hemi's local SmolLM2 adapter."""

import argparse
from contextlib import redirect_stdout
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import sys


ROOT = Path(__file__).resolve().parents[1]
MODEL_HOME = ROOT / ".signal" / "model"
MODEL_PATH = MODEL_HOME / "smollm2-4bit"
MODEL_REPO = "HuggingFaceTB/SmolLM2-135M-Instruct"
MODEL_REVISION = "12fd25f77366fa6b3b4b768ec3050bf629380bac"
MODEL_FILES = [
    "config.json", "generation_config.json", "tokenizer*.json", "vocab.json",
    "merges.txt", "special_tokens_map.json", "model.safetensors", "README.md",
]
MAX_CONTEXT = 1024
MAX_MOVE_TENTHS = 200
MAX_REQUEST = 16384


def check_model():
    if not (MODEL_PATH / "model.safetensors").is_file():
        raise ValueError("Model weights are missing. Run training/llm_worker.py prepare first.")


def prepare():
    if (MODEL_PATH / "model.safetensors").is_file():
        print(f"SmolLM2 is ready at {MODEL_PATH}")
        return

    from huggingface_hub import snapshot_download
    from mlx_lm import convert

    MODEL_HOME.mkdir(parents=True, exist_ok=True)
    source = snapshot_download(
        MODEL_REPO,
        revision=MODEL_REVISION,
        allow_patterns=MODEL_FILES,
        token=False,
    )
    with TemporaryDirectory(dir=MODEL_HOME) as directory:
        converted = Path(directory) / "converted"
        convert(
            source,
            mlx_path=str(converted),
            quantize=True,
            q_group_size=64,
            q_bits=4,
            trust_remote_code=False,
        )
        if not MODEL_PATH.exists():
            converted.rename(MODEL_PATH)
    check_model()
    print(f"SmolLM2 is ready at {MODEL_PATH}")


def train(dataset, output, iterations):
    check_model()
    dataset = dataset.resolve()
    output = output.resolve()
    for name in ("train.jsonl", "valid.jsonl"):
        path = dataset / name
        if not path.is_file() or not path.stat().st_size:
            raise ValueError(f"Dataset is missing {name} or has no rows")
    if (output / "adapters.safetensors").exists():
        raise ValueError("Adapter output must be a new directory")
    if not 1 <= iterations <= 500:
        raise ValueError("Training iterations must be between 1 and 500")

    from mlx_lm.lora import CONFIG_DEFAULTS, run

    settings = {
        **CONFIG_DEFAULTS,
        "model": str(MODEL_PATH),
        "data": str(dataset),
        "adapter_path": str(output),
        "train": True,
        "mask_prompt": True,
        "num_layers": 8,
        "iters": iterations,
        "save_every": iterations,
        "steps_per_eval": iterations,
        "steps_per_report": 10,
        "val_batches": 8,
        "batch_size": 2,
        "learning_rate": 2e-4,
        "max_seq_length": MAX_CONTEXT,
        "trust_remote_code": False,
    }
    run(SimpleNamespace(**settings))
    if not (output / "adapters.safetensors").is_file():
        raise RuntimeError("Training finished without an adapter checkpoint")


def allowed_completions(tokenizer):
    """Build a token trie for the same JSON format used in supervised training."""
    root = {}
    for tenths in range(-MAX_MOVE_TENTHS, MAX_MOVE_TENTHS + 1):
        move = tenths / 10
        directions = ["NO SIGNAL"]
        if tenths:
            directions.append("LONG" if tenths > 0 else "SHORT")
        for direction in directions:
            text = f'{{"movePct":{move:.1f},"signal":"{direction}"}}'
            branch = root
            for token in tokenizer.encode(text, add_special_tokens=False):
                branch = branch.setdefault(token, {})
            branch[None] = {"movePct": move, "signal": direction}
    return root


def load_predictor(adapter):
    check_model()
    adapter = adapter.resolve()
    if not (adapter / "adapters.safetensors").is_file():
        raise ValueError("Adapter checkpoint is missing")

    import mlx.core as mx
    from mlx_lm import load
    from mlx_lm.models.cache import make_prompt_cache

    model, tokenizer = load(
        str(MODEL_PATH),
        adapter_path=str(adapter),
        tokenizer_config={"trust_remote_code": False},
        trust_remote_code=False,
    )
    model.eval()
    completions = allowed_completions(tokenizer)

    def predict(messages):
        if (not isinstance(messages, list) or not 1 <= len(messages) <= 2
                or any(not isinstance(item, dict) for item in messages)):
            raise ValueError("Expected a user message with an optional system message")
        if [item.get("role") for item in messages] not in (["user"], ["system", "user"]):
            raise ValueError("Expected a user message with an optional system message")
        if any(not isinstance(item.get("content"), str) for item in messages):
            raise ValueError("Message content must be plain text")
        tokens = tokenizer.apply_chat_template(
            messages, tokenize=True, add_generation_prompt=True, return_dict=False,
        )
        if not tokens or len(tokens) > MAX_CONTEXT - 32:
            raise ValueError("Prompt is too long for the model context")

        cache = make_prompt_cache(model)
        next_input = mx.array(tokens, dtype=mx.uint32)[None, :]
        branch = completions
        while None not in branch:
            logits = model(next_input, cache=cache)[0, -1]
            candidates = list(branch)
            candidate_logits = logits[mx.array(candidates)]
            index = int(mx.argmax(candidate_logits).item())
            if not mx.isfinite(candidate_logits[index]).item():
                raise ValueError("Model produced non-finite logits")
            token = candidates[index]
            next_input = mx.array([[token]], dtype=mx.uint32)
            branch = branch[token]
        return branch[None]

    return predict


def predict_stream(adapter):
    with redirect_stdout(sys.stderr):
        predict = load_predictor(adapter)
    for line in sys.stdin:
        request_id = None
        try:
            if len(line) > MAX_REQUEST:
                raise ValueError("Inference request exceeds the input limit")
            request = json.loads(line)
            if not isinstance(request, dict):
                raise ValueError("Expected an inference request object")
            request_id = request.get("id")
            if not isinstance(request_id, (str, int)) or isinstance(request_id, bool):
                request_id = None
                raise ValueError("Inference request needs an ID")
            with redirect_stdout(sys.stderr):
                result = predict(request.get("messages"))
            print(json.dumps({"id": request_id, **result}, allow_nan=False), flush=True)
        except (ValueError, RuntimeError, TypeError) as error:
            print(json.dumps({"id": request_id, "error": str(error)}), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True, dest="command")
    commands.add_parser("prepare", help="Download and locally quantize the public base model")
    fit = commands.add_parser("train", help="Fit a new adapter on local settled outcomes")
    fit.add_argument("--dataset", type=Path, required=True)
    fit.add_argument("--output", type=Path, required=True)
    fit.add_argument("--iters", type=int, default=80)
    infer = commands.add_parser("predict", help="Read JSONL requests and emit predictions")
    infer.add_argument("--adapter", type=Path, required=True)
    args = parser.parse_args()

    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"] = "1"
    os.environ["HF_HOME"] = str(MODEL_HOME / "downloads")
    os.environ["TOKENIZERS_PARALLELISM"] = "false"
    if args.command == "prepare":
        prepare()
        return
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    if args.command == "train":
        train(args.dataset, args.output, args.iters)
    else:
        predict_stream(args.adapter)


if __name__ == "__main__":
    try:
        main()
    except (ImportError, OSError, RuntimeError, ValueError) as error:
        print(f"Hemi trainer: {error}", file=sys.stderr)
        sys.exit(1)
