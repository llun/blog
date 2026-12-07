# bird-draw

Draws a bird photo as a coloured-pencil illustration: FLUX.3 klein base plus a
bird LoRA, with the photo as the reference image. The bird keeps the photo's
hue (minus any tint cast by leaves or sky, with a backlit bird's faint colour lifted, then darkened to the repo tone); the paper around it stays neutral.

Needs [uv](https://docs.astral.sh/uv/); the yarn scripts run it in this folder's project.

```sh
yarn bird:draw path/to/BirdGreatTit.jpg --out public/gallery/BirdGreatTit.jpg
yarn bird:draw path/to/photo.jpg --out card.jpg --card --crop
```

`--species` overrides the prompt species (default: derived from the file name,
`BirdGreatTit.jpg` or `great-tit.jpg` -> `great tit`). `--card` draws a
1200x630 share card, `--crop` auto-crops an uncropped photo around the bird.

Writing into `public/gallery/` also runs `yarn optimize-images` to refresh the
WebP and AVIF copies; `--no-sync-copies` skips that.

When a photo is too dull for the bird's colours (overcast sky, deep shade),
pass the existing drawing as the input instead: the model redraws it and keeps
its colours and eyes.

Prompt: `pencil drawing of the {species}, bird in colour, surroundings in soft
graphite on white paper`.

## Model and LoRA

The base model is `black-forest-labs/flux-3-image-klein-base`, gated on Hugging
Face under the FLUX Kommunity licence: accept it on the model page first, then
log in (`hf auth login`) so `huggingface_hub` can download the weights. The
text encoder is `Qwen/Qwen3-VL-4B-Instruct` (config/tokenizer) with the
Comfy-Org bf16 single file.

The LoRA is not in the repo. Put it at
`~/.cache/bird-draw/bird_flux3_v1.safetensors`, or pass `--lora PATH` /
`BIRD_DRAW_LORA=PATH`.

On an M3 Max 36 GB it takes about 13 minutes a drawing at 28 steps and holds
about 20 GB of weights in memory.

## Retraining the LoRA

The LoRA was trained with [ai-toolkit](https://github.com/ostris/ai-toolkit) on
a Colab A100 using `training/bird_flux3.yaml` (rank 64, alpha 32, 2000 steps).
Point `folder_path` at the target drawings and `control_path` at the matching
photos, one `.txt` caption per target image, then run ai-toolkit with that
config. The resulting `.safetensors` is the file the CLI loads.

The vendored inference code under `flux3/` is from ai-toolkit (MIT, see
`flux3/LICENSE`).
