# AIGen

**AIGen** to panel Next.js do sterowania **ComfyUI** na Legionie (RTX 5080, 16 GB VRAM, 64 GB RAM). Generuje obrazy i wideo, pokazuje galerię wyników i stan modeli. Wagi modeli nie trafiają do gita.

Szczegółowa konfiguracja: [docs/studio-setup.md](docs/studio-setup.md).

## Silniki

| Rodzaj | Silnik | Uwagi |
|--------|--------|-------|
| Obraz | **FLUX 3 Klein** (domyślny) | 16 kroków, cfg 1, kilka sekund na obraz. Opcja „Rozpisz prompt” (Qwen 3.5 9B) domyślnie włączona |
| Obraz | **MOSS-Image** | 25 kroków, cfg 2.5, z negatywem, ok. 15 s |
| Obraz | **Flux.2 Dev** | Najwolniejszy (ok. 1 min). Licencja tylko do użytku niekomercyjnego |
| Wideo | **LTX-2.5** (domyślny) | Opis albo obraz → wideo **z dźwiękiem**, 24 fps, do 30 s jednym przejściem, do 60 s scenami, rozmiar co 64 px. Tryb „Z ujęć”: każde ujęcie liczone osobno w kilku wersjach, wybrane skleja worker z muzyką (ACE-Step 1.5). Film do 120 ujęć (ok. 10 min i dłużej) dzieli się na sceny; cały scenariusz można wkleić naraz |
| Wideo | **Wan 2.2** | MoE (high + low noise) + lightx2v 4 kroki, 16 fps, 832×480. Dłuższe filmy w odcinkach po 81 klatek, opcjonalnie RealESRGAN ×2 i RIFE |

## Wymagania

- ComfyUI 0.49+ z PyTorch CUDA (Legion: Windows, RTX 5080)
- Custom node Video Helper Suite (`VHS_VideoCombine`) i ComfyUI-Frame-Interpolation (RIFE) dla Wan 2.2
- Node.js 20+

## Szybki start (lokalnie)

```bash
git clone https://github.com/MichalKozlowski2017/aigen.git
cd aigen
cp .env.example .env.local
npm ci
COMFYUI_URL=http://legion-michala:8188 npm run dev
```

Otwórz [http://localhost:3000](http://localhost:3000). Start to ekran tworzenia obrazu; stan laptopa i modeli jest w Ustawieniach.

## Vercel + Tailscale Funnel + Legion

Panel działa na **Vercel**, a ComfyUI na **Legionie**. Łączy je **Tailscale Funnel**: stały adres HTTPS `https://<maszyna>.<tailnet>.ts.net/<sekretna-ścieżka>` wskazujący na `127.0.0.1:8188`, bez otwierania portów w routerze.

1. Na Legionie: ComfyUI na `127.0.0.1:8188` i queue worker. Autostart: [`scripts/legion/`](scripts/legion/README.md) (`start-comfy-stack.ps1`).
2. Funnel ustawia się raz, np. `tailscale funnel --bg --set-path /<sekretna-ścieżka> http://127.0.0.1:8188`. Adres nie zmienia się po restarcie.
3. W Vercel ustaw `COMFYUI_URL` (pełny adres razem ze ścieżką, bez ukośnika na końcu) i `STUDIO_PASSWORD`. **Nie** ustawiaj `COMFYUI_MODELS_DIR` ani `COMFYUI_OUTPUT_DIR`: panel czyta modele (`/models/…`) i galerię (indeks `aigen-gallery-index.json` + historia) przez Funnel.

Panel dokleja ścieżkę z `COMFYUI_URL` do każdego wywołania (HTTP i WebSocket postępu). Postęp idzie przez serwer (`/api/jobs/live`): ComfyUI wysyła kroki tylko do klienta, który zlecił zadanie, a przeglądarce z innej domeny odmawia. Zmierzone czasy etapów leżą na Legionie w `/userdata/aigen-timings.json` i z nich panel liczy, ile zostało. W Ustawieniach adres jest pokazany bez ścieżki.

## Zmienne środowiskowe

| Zmienna | Opis |
|---------|------|
| `COMFYUI_URL` | Adres API ComfyUI: lokalnie `http://127.0.0.1:8188` albo `http://legion-michala:8188`, na Vercel adres Funnel ze ścieżką |
| `STUDIO_PASSWORD` | Opcjonalne hasło; chroni panel i `/api/*` |
| `STUDIO_DEFAULT_IMAGE_MODEL` | `flux3` (domyślnie), `moss` albo `flux2` |
| `STUDIO_FLUX_UNET` / `_CLIP` / `_VAE` / `_WEIGHT_DTYPE` | Opcjonalne nazwy plików Flux.2 Dev |
| `COMFYUI_MODELS_DIR` | **Tylko panel na maszynie z Comfy**: skan dysku i przycisk Pobierz |
| `COMFYUI_OUTPUT_DIR` | **Tylko panel na maszynie z Comfy**: skan galerii z dysku |
| `PIPELINE_LEGION_WORKER` | **Zostaw wyłączone.** Tryb eksperymentalny; `aigen-queue-worker.py` na Legionie działa bez tej flagi |

## Skrypty

| Polecenie | Opis |
|-----------|------|
| `npm run dev` | Serwer deweloperski (port 3000) |
| `npm run build` | Build produkcyjny |
| `npm run start` | Uruchomienie po buildzie |
| `npm run lint` | ESLint |
| `npm run smoke:timeline` | Sprawdza liczenie postępu i czasu ze zdarzeń ComfyUI (bez GPU) |
| `npm run smoke:workflows` | Buduje grafy wszystkich silników i sprawdza parametry (bez GPU) |

Nie commituj plików `.safetensors` / `.ckpt`.

## Licencja

Prywatny projekt Michała Kozłowskiego, użycie na własną odpowiedzialność.
