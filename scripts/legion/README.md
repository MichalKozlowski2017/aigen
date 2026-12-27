# Legion: autostart ComfyUI + queue worker

Skrypty PowerShell pod Windows (Legion, RTX 5080). Skopiuj folder `scripts/legion/` do ComfyUI albo wołaj z repo z `-ComfyRoot`.

## Szybki start (jeden skrypt)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\legion\start-comfy-stack.ps1 -ComfyRoot "C:\Users\mkozl\Sites\ComfyUI"
```

Robi:

1. ComfyUI na `127.0.0.1:8188` (jeśli nie działa).
2. `aigen-queue-worker.py` (jeśli plik istnieje; czyści nieaktualny PID po restarcie) i watcher indeksu galerii.

Skrypt niczego nie publikuje. Panel na Vercel łączy się przez **Tailscale Funnel**, ustawiony raz:

```powershell
tailscale funnel --bg --set-path /<sekretna-sciezka> http://127.0.0.1:8188
tailscale funnel status
```

`COMFYUI_URL` w Vercel = `https://<maszyna>.<tailnet>.ts.net/<sekretna-sciezka>` (bez ukośnika na końcu). Adres jest stały, więc po restarcie Legiona nic nie trzeba zmieniać.

## Autostart po restarcie

```powershell
powershell -ExecutionPolicy Bypass -File scripts\legion\install-startup-shortcut.ps1 -ComfyRoot "C:\Users\mkozl\Sites\ComfyUI"
```

Albo ręcznie: Harmonogram zadań → Przy logowaniu → ta sama komenda `start-comfy-stack.ps1`.

## Queue worker (`aigen-queue-worker.py`)

Przesuwa długie filmy **Wan 2.2** (odcinki po 81 klatek) bez przeglądarki: po odcinku zapisuje ostatnią klatkę, kolejkuje następny, na końcu skleja ffmpeg. Graf jest taki sam jak w panelu (`txt2video-wan.json`): 2× UNET (high/low noise) + LoRA lightx2v 4 kroki, `KSamplerAdvanced` 0→2 i 2→4, CFG 1, euler/simple, shift 5. Bez CLIP Vision i bez CodeFormer.

- Film z jednego odcinka jest kopiowany bez ponownego kodowania.
- **LTX-2.5** generuje całe wideo jednym zadaniem (z dźwiękiem) i nie przechodzi przez workera.
- **Film z ujęć**: worker czeka na utwory i skleja wybrane klipy po 10 naraz (jedno polecenie ze 100 plikami jest za długie dla Windows), potem łączy części bez ponownego kodowania. Powyżej 3 minut muzyka składa się z kilku utworów, które przechodzą w siebie przez 3 s.
- Worker zapisuje w metrykach `film: 2`. Bez tego panel nie przyjmie długiego filmu, więc przy zmianach najpierw podmień workera, potem wdróż panel.
- Test: `python scripts\aigen-queue-worker.py --smoke` (2 odcinki po 17 klatek).

## Tłumacz (Bielik)

`aigen_translate/` to rozszerzenie ComfyUI, które tłumaczy opisy PL → EN Bielikiem 11B v3 z lokalnej Ollamy. Skopiuj folder do `ComfyUI\custom_nodes\` i zrestartuj ComfyUI. Panel woła `/aigen/translate` pod `COMFYUI_URL`, więc Ollama nie musi być dostępna z internetu.

- Model: `ollama pull SpeakLeash/bielik-11b-v3.0-instruct:Q4_K_M` (6,7 GB, Apache 2.0). Inny: zmienna `AIGEN_TRANSLATE_MODEL`.
- Gdy ComfyUI generuje, Bielik liczy na procesorze (wolniej, ale nie zabiera pamięci karty).
- Gdy laptop, Ollama albo rozszerzenie nie działa, panel używa MyMemory.

## Galeria po restarcie

`/history` Comfy jest puste po restarcie. Trwały indeks:

- plik Comfy: `input/aigen-gallery-index.json`
- **panel** dopisuje wyniki po zadaniach (`/api/jobs`) i po sklejeniu odcinków
- **queue worker** dopisuje przez `aigen-gallery-index-watcher.py` (start z `start-queue-worker.ps1`)
- pełny skan dysku: `python scripts/seed-comfy-gallery-index.py --comfy-url http://127.0.0.1:8188`

Panel czyta **najpierw indeks** (krótki cache), potem historię i `/internal/files`, gdy indeks jest pusty.

### Odświeżenie indeksu

1. W panelu: Galeria → **Odśwież indeks**.
2. Pełny skan `output/` (gdy brakuje starych plików): seed na Legionie jak wyżej.
3. Opcjonalnie: `python scripts/legion/patch-queue-worker-gallery.py --comfy-root …` (lepiej watcher, bo nie zmienia workera).
