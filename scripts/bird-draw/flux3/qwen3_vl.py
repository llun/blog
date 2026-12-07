"""Qwen3-VL-4B text encoder loading for FLUX.3 conditioning.

Vendored from ostris/ai-toolkit @ e811eda3e4ab1684542eafc63ad3648d8dc532d9
(toolkit/models/v2/text_encoders/qwen3_vl.py), MIT licence. Only the text-only
inference path is kept: the toolkit mixin, vision-tower patching and the other
encoder variants are dropped.
"""

import torch
from safetensors.torch import load_file
from transformers import AutoConfig, AutoProcessor, Qwen3VLForConditionalGeneration

from .checkpoints import QWEN_REPO

# the Comfy-Org repack keeps the language tower directly under ``model.``
_COMFY_PREFIXES = (
    ("model.layers.", "model.language_model.layers."),
    ("model.embed_tokens.", "model.language_model.embed_tokens."),
    ("model.norm.", "model.language_model.norm."),
    ("visual.", "model.visual."),
)


def convert_state_dict_on_load(state_dict):
    """Accept the older comfy key layout next to the transformers one, and
    materialize the tied ``lm_head`` the single-file repack omits."""
    out = {}
    for key, value in state_dict.items():
        for comfy_prefix, hf_prefix in _COMFY_PREFIXES:
            if key.startswith(comfy_prefix):
                key = hf_prefix + key[len(comfy_prefix) :]
                break
        out[key] = value
    embed = out.get("model.language_model.embed_tokens.weight")
    if embed is not None and "lm_head.weight" not in out:
        out["lm_head.weight"] = embed
    return out


def load_qwen3vl_text_encoder(weights_path, dtype=torch.bfloat16):
    """Text-only Qwen3-VL-4B: config/tokenizer from the public repo, weights
    from a single-file repack. Returns ``(model, processor)``."""
    from accelerate import init_empty_weights

    config = AutoConfig.from_pretrained(QWEN_REPO)
    with init_empty_weights(include_buffers=False):
        model = Qwen3VLForConditionalGeneration(config)
    model.model.visual = None  # text-only conditioning -- drop the vision tower

    state_dict = convert_state_dict_on_load(load_file(weights_path))
    state_dict = {
        k: v for k, v in state_dict.items() if not k.startswith("model.visual.")
    }
    model.load_state_dict(state_dict, strict=False, assign=True)
    model.tie_weights()
    leftover = [n for n, p in model.named_parameters() if p.is_meta]
    if leftover:
        raise RuntimeError(f"Qwen3-VL load left meta parameters: {leftover[:8]}")
    model.to(dtype=dtype).eval().requires_grad_(False)

    processor = AutoProcessor.from_pretrained(QWEN_REPO)
    processor.tokenizer.padding_side = "right"
    return model, processor
