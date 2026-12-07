"""Where the FLUX.3 image-klein weights come from.

Vendored from ostris/ai-toolkit @ e811eda3e4ab1684542eafc63ad3648d8dc532d9
(extensions_built_in/diffusion_models/flux3/src/checkpoints.py), MIT licence.
"""

BASE_REPO = "black-forest-labs/flux-3-image-klein-base"
DIT_FILE = "model.safetensors"
VAE_FILE = "ae.safetensors"
CONFIG_FILE = "config.json"

# Qwen3-VL-4B text encoder: config/tokenizer from the public Qwen repo, weights
# from the Comfy-Org single-file repack (byte-identical to the package's).
QWEN_REPO = "Qwen/Qwen3-VL-4B-Instruct"
QWEN_COMFY_REPO = "Comfy-Org/Qwen3-VL"
QWEN_COMFY_FILE = "text_encoders/qwen3vl_4b_bf16.safetensors"
