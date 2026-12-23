# AIGen + ComfyUI (Legion, RTX 5080)

Repozytorium: [github.com/MichalKozlowski2017/aigen](https://github.com/MichalKozlowski2017/aigen)

Panel Next.js (AIGen) steruje **ComfyUI** na Legionie. Wagi modeli **nie** trafiają do gita.

## Wymagania

- Windows 11 z GPU **NVIDIA RTX 5080** (16 GB VRAM) i 64 GB RAM
- ComfyUI 0.49+ z PyTorch CUDA (Legion: cu130)
- Python 3.11+ (venv ComfyUI)
- Node.js 20+ do panelu

## 1. ComfyUI

```bash
python main.py --listen 127.0.0.1 --port 8188
```

Potrzebne custom nodes:

- **Video Helper Suite** (`VHS_VideoCombine`) – zapis wideo Wan 2.2
- **ComfyUI-Frame-Interpolation** (`RIFE VFI`, `rife47.pth`) – opcja „Smooth” dla Wan 2.2

LTX-2.5, FLUX 3 i MOSS-Image korzystają z węzłów wbudowanych w ComfyUI 0.49.

### Obraz startowy wideo

Dla LTX-2.5 opcjonalny (bez niego film powstaje z samego opisu), dla Wan 2.2 wymagany.

- Upload z panelu **Wideo** (nad promptem → `/api/upload` → Comfy `input`) albo plik z galerii.
- **iPhone:** panel normalizuje JPEG/PNG po stronie przeglądarki (obrót z EXIF, max ok. 2048 px). HEIC: próba dekodowania w Safari, przy błędzie zapisz jako JPEG. **ProRAW/DNG** nie są obsługiwane.

## 2. Zmienne ENV panelu

Skopiuj `.env.example` → `.env.local`:

```env
COMFYUI_URL=http://legion-michala:8188
# STUDIO_PASSWORD=opcjonalne-haslo
# STUDIO_DEFAULT_IMAGE_MODEL=flux3
```

- Bez `STUDIO_PASSWORD` panel jest otwarty.
- Z hasłem chronione są wszystkie strony oraz `/api/*` (sesja cookie).

### Vercel (panel) + Legion (Comfy)

Na Vercel ustaw:

```env
COMFYUI_URL=https://legion-michala.<tailnet>.ts.net/<sekretna-sciezka>
STUDIO_PASSWORD=...
# PIPELINE_LEGION_WORKER — zostaw wyłączone (patrz §6)
```

- **Połączenie:** Tailscale Funnel ze stałym adresem. Sekretna ścieżka jest częścią `COMFYUI_URL`; panel dokleja ją do `/prompt`, `/view`, `/upload/image`, `/models/…`, `/free` i do WebSocketu `/ws`. W Ustawieniach i na pulpicie widać tylko host.
- **Modele:** status „gotowy/brak” z `GET {COMFYUI_URL}/models/{folder}` (nie z dysku Vercel).
- **Galeria (najpierw indeks):** trwały indeks `input/aigen-gallery-index.json` (przeżywa wyczyszczenie `/history` po restarcie; cache ok. 15 s), potem `/history` i `/internal/files/output`, gdy indeks jest pusty. Pliki idą przez `/api/comfy-view`. **Odśwież indeks** w UI czyści cache. Pełny skan: `python scripts/seed-comfy-gallery-index.py` na Legionie.
- **Autostart Legiona:** `scripts/legion/start-comfy-stack.ps1` (Comfy + queue worker + watcher galerii). Szczegóły: `scripts/legion/README.md`.
- `COMFYUI_MODELS_DIR` / `COMFYUI_OUTPUT_DIR` – tylko gdy panel działa na maszynie z Comfy (pobieranie wag, skan katalogu).

## 3. Uruchomienie

```bash
npm ci
COMFYUI_URL=http://legion-michala:8188 npm run dev
```

Otwórz `http://localhost:3000`. Gdy ComfyUI nie odpowiada, pulpit pokazuje **offline**, a generacja zwraca 503.

**Motyw panelu:** domyślnie jasny, przełącznik Jasny/Ciemny w nagłówku (`localStorage`, `aigen-theme`).

## 4. Modele i workflow

- Katalog polecanych wag: `src/lib/studio/models-catalog.json` (strona **Modele**).
- Strona `/models`: zdalnie odpytuje Comfy `/models/diffusion_models`, `/models/text_encoders`, `/models/vae`, `/models/loras`, `/models/latent_upscale_models`, …; lokalnie skanuje `COMFYUI_MODELS_DIR` i pozwala pobrać plik z HF.

| Silnik | Workflow | Domyślnie |
|--------|----------|-----------|
| FLUX 3 Klein | `txt2img-flux3.json` | 16 kroków, cfg 1; „Rozpisz prompt” (Qwen 3.5 9B) włączone |
| MOSS-Image | `txt2img-moss.json` | 25 kroków, cfg 2.5, negatyw |
| Flux.2 Dev | `txt2img-flux2.json` | 20 kroków, guidance 4; licencja niekomercyjna |
| LTX-2.5 | `img2video-ltx25.json` | 1152×768, 24 fps, 5 s; „Rozpisz prompt” (Gemma 4 E2B) włączone |
| Wan 2.2 | `txt2video-wan.json` | 832×480, 16 fps, 5 s, MoE + lightx2v 4 kroki |

Wymagane pliki (folder Comfy → plik):

| Silnik | Pliki |
|--------|-------|
| FLUX 3 | `diffusion_models/flux3-image-klein-int8-convrot`, `text_encoders/qwen3vl_4b_int8_convrot`, `text_encoders/qwen3.5_9b_flux3_prompt_upsampler_w4a8`, `vae/flux2-vae` |
| MOSS | `diffusion_models/moss_image_sft_int8_convrot`, `text_encoders/qwen3.5_9b_int8_convrot`, `vae/flux2-vae_small` |
| Flux.2 Dev | `diffusion_models/flux2_dev_fp8mixed`, `text_encoders/mistral_3_small_flux2_fp8`, `vae/flux2-vae` |
| LTX-2.5 | `diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot`, `text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot`, `text_encoders/gemma4_e2b_it_int8_convrot`, `vae/ltx-2.5-video-vae-bf16`, `vae/ltx-2.5-audio-vae-bf16`, `latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0` |
| Wan 2.2 | `diffusion_models/wan2.2_i2v_{high,low}_noise_14B_fp8_scaled`, `loras/wan2.2_i2v_lightx2v_4steps_lora_v1_{high,low}_noise`, `text_encoders/umt5_xxl_fp8_e4m3fn_scaled`, `vae/wan_2.1_vae` |
| Wan 2.2 post | `upscale_models/RealESRGAN_x2plus.pth`, RIFE `rife47.pth` (węzeł pobiera sam) |

Nie commituj plików `.safetensors` / `.ckpt`.

## 5. Limity (16 GB VRAM, 64 GB RAM)

| Tryb | Czas na Legionie | Uwagi |
|------|------------------|-------|
| FLUX 3, 1024² | ok. 5–20 s | pierwsze zadanie ładuje wagi |
| FLUX 3, 1536² / 2048×1152 | ok. 20 s | domyślna wielkość „Duży” |
| FLUX 3, 2048² | ok. 30–35 s | „Bardzo duży” |
| MOSS, 1024² | ok. 15–20 s | |
| MOSS, 1536² | ok. 40 s | |
| Flux.2 Dev, 1024² | ok. 1 min | |
| LTX-2.5, 1152×768, 4–5 s | ok. 1–1,5 min | z dźwiękiem; 10 s ok. 2,5 min, 20 s ok. 5 min, 30 s (721 klatek) ok. 8 min, jednym przejściem (szczyt 15 GB VRAM); 31–60 s to 2–3 sceny, które zleca i skleja `aigen-queue-worker.py` na Legionie (bez niego panel odmówi) |
| Wan 2.2, 832×480, 81 klatek | ok. 1,5–2 min | dłuższe filmy w odcinkach po 81 klatek |

### LTX-2.5

- Opis albo obraz → wideo z dźwiękiem (`CreateVideo` + `SaveVideo`, mp4 z AAC).
- Rozmiar zaokrąglany do wielokrotności 64 px, max 1536. Czas w pełnych sekundach (1–30), 24 fps, liczba klatek = 24·s + 1.
- Domyślny negatyw: `pc game, console game, video game, cartoon, childish, ugly`.
- Bez obrazu startowego panel usuwa z grafu węzły obrazu (`removeLtxStartImage`) i film powstaje z samego opisu, na tych samych wagach.
- Bez odcinków i bez sklejania – jedno zadanie Comfy.

### Wan 2.2

Graf: 2× `UNETLoader` (high/low noise) → `LoraLoaderModelOnly` (lightx2v 4 kroki) → `ModelSamplingSD3` (shift 5) → `KSamplerAdvanced` high (kroki 0→2) → low (2→4) → `VAEDecode` → `VHS_VideoCombine`. CFG 1, euler/simple. Bez CLIP Vision.

Odcinki (4n+1): domyślnie 81 klatek, przy 720p 65. Następny odcinek startuje z ostatniej klatki poprzedniego (`ImageFromBatch`), nakładka 1 klatka jest pomijana przy sklejaniu. Opcjonalnie RealESRGAN ×2 i RIFE 16→24 fps po sklejeniu.

HF: [Comfy-Org/Wan_2.2_ComfyUI_Repackaged](https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged).

### RAM: zwalnianie przy zmianie obraz ↔ wideo

LTX-2.5 (ok. 37 GB wag) i Wan 2.2 (ok. 35 GB) nie mieszczą się w RAM razem z modelami obrazu. Panel woła Comfy `POST /free` (`unload_models` + `free_memory`) przy zmianie Obraz ↔ Wideo i z przycisku **Zwolnij modele** (nagłówek, Ustawienia). Seria samych obrazów albo samych filmów nie zwalnia modeli.

## 6. Pipeline odcinków (Wan 2.2)

Dotyczy tylko Wan 2.2. LTX-2.5 idzie przez zwykłe `/api/generate`.

**Domyślnie:** Vercel `after()` czeka na pętlę `kickPipelineBackground`, `GET /api/video/pipeline/[id]` robi `advancePipeline`, stan leży w Comfy `input/aigen-pipeline-*.json`. Odpytywanie z przeglądarki (co ok. 2 s) tylko pokazuje status; po zimnym starcie klient wznawia od zapisanego stanu.

**`PIPELINE_LEGION_WORKER=1`:** zostaw **wyłączone** (eksperymentalne: panel tylko czyta, `POST …/register` bez osobnego auth). Niezależny `aigen-queue-worker.py` na Legionie działa bez tej flagi.

Endpointy:

- `POST /api/video/pipeline` – start + kolejka odcinka 0
- `GET /api/video/pipeline/[id]` – status (+ przesunięcie, jeśli nie tryb Legion)
- `POST /api/video/pipeline/[id]/register` – przejęcie przez opcjonalnego workera

## 7. Rozwiązywanie problemów

| Objaw | Co sprawdzić |
|-------|--------------|
| Offline na pulpicie | ComfyUI działa? `COMFYUI_URL` z pełną ścieżką Funnel? `tailscale funnel status` na Legionie |
| 404 z ComfyUI przez Funnel | brak sekretnej ścieżki w `COMFYUI_URL` albo ukośnik na końcu |
| Galeria pusta | indeks (`seed-comfy-gallery-index.py`) i `/history`; lokalnie `COMFYUI_OUTPUT_DIR` |
| Pobieranie zablokowane | tylko panel lokalny z `COMFYUI_MODELS_DIR` |
| LTX: brak węzła albo pliku | ComfyUI ≥ 0.49 i pliki LTX-2.5 z tabeli w §4 |
| LTX: brak pamięci przy długim filmie | zmniejsz rozmiar (np. 960×640) albo czas |
| Wan: brak modelu | para UNET high/low i para LoRA lightx2v 4 kroki |
| Wan stoi po odcinku 1 | `after()` / GET advance / JSON w `input`; **nie** włączaj `PIPELINE_LEGION_WORKER=1` „na zapas” |
