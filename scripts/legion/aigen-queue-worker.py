"""
Legion queue worker — advances aigen video pipelines without browser/Vercel after().

2026-12: Wan 2.2 MoE (high + low noise, lightx2v 4 kroki) zamiast Wan 2.1.
Wan 2.2: odcinki po 81 klatek. LTX-2.5 powyżej 30 s: sceny z dźwiękiem, których grafy
panel zapisuje gotowe w pliku stanu (graphs); tu tylko zlecamy następną i sklejamy.
Film z osobnych ujęć (film): klipy są już policzone, czekamy na muzykę i sklejamy.
Jeden odcinek = kopia bez re-enkodowania.

Watches ComfyUI/input/aigen-pipeline-*.json (persist from PR #14).
On c0 (…cN-1) success: last-frame → next chunk. On last chunk: ffmpeg stitch
(+ optional RIFE when body.postRife).

Usage:
  python scripts/aigen-queue-worker.py
  python scripts/aigen-queue-worker.py --once
  python scripts/aigen-queue-worker.py --smoke
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(r"C:\Users\mkozl\Sites\ComfyUI")
INPUT = ROOT / "input"
OUTPUT = ROOT / "output"
LOG = ROOT / "logs"
STATE_DIR = ROOT / "user" / "aigen-queue-worker"
FFMPEG = ROOT / "venv" / "Lib" / "site-packages" / "imageio_ffmpeg" / "binaries" / "ffmpeg-win-x86_64-v7.1.exe"
COMFY = "http://127.0.0.1:8188"
CLIENT = "aigen-queue-worker"
# Wan 2.2 I2V 14B MoE (Comfy-Org fp8) + lightx2v 4 kroki — ten sam graf co panel (txt2video-wan.json)
WAN22_HIGH = "wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors"
WAN22_LOW = "wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors"
WAN22_LORA_HIGH = "wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors"
WAN22_LORA_LOW = "wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors"
WAN22_STEPS = 4
WAN22_SPLIT = 2
POLL_S = 4.0
LEASE_MS = 120_000
GALLERY_INDEX = INPUT / "aigen-gallery-index.json"
GALLERY_INDEX_MAX = 1000
GALLERY_INDEX_VERSION = 1
# Panel czyta ten plik przez ComfyUI (/userdata/aigen-machine.json).
METRICS = ROOT / "user" / "default" / "aigen-machine.json"
METRICS_S = 3.0
LHM = "http://127.0.0.1:8085/data.json"  # LibreHardwareMonitor


def log(msg: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    line = f"[{ts}] {msg}"
    print(line, flush=True)
    try:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        with open(STATE_DIR / "worker.log", "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass


def api(method: str, path: str, data: Any = None, timeout: int = 60) -> Any:
    body = None if data is None else json.dumps(data).encode()
    req = urllib.request.Request(
        f"{COMFY}{path}",
        data=body,
        headers={"Content-Type": "application/json"} if body else {},
        method=method,
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read().decode()
        return json.loads(raw) if raw else {}


def queue_busy() -> bool:
    try:
        q = api("GET", "/queue")
        return bool(q.get("queue_running") or q.get("queue_pending"))
    except Exception:
        return True


def list_pipeline_files() -> list[Path]:
    files = [
        *INPUT.glob("aigen-pipeline-*.json"),
        *INPUT.glob("aigen-pipeline-*.txt"),
        *INPUT.glob("aigen-film-*.json"),
    ]
    # Prefer .json when both exist
    by_id: dict[str, Path] = {}
    for p in sorted(files, key=lambda x: x.stat().st_mtime):
        m = re.match(r"aigen-(?:pipeline|film)-(.+)\.(json|txt)$", p.name)
        if not m:
            continue
        pid, ext = m.group(1), m.group(2)
        if pid not in by_id or ext == "json":
            by_id[pid] = p
    return list(by_id.values())


def load_state(path: Path) -> dict[str, Any] | None:
    try:
        raw = path.read_text(encoding="utf-8")
        state = json.loads(raw)
        if not isinstance(state, dict) or not state.get("id") or not state.get("plan"):
            return None
        return state
    except Exception as e:
        log(f"WARN bad_state path={path.name} err={e}")
        return None


def save_state(state: dict[str, Any], path: Path | None = None) -> Path:
    state["updatedAt"] = int(time.time() * 1000)
    name = state.get("durableFilename") or f"aigen-pipeline-{state['id']}.json"
    out = path or (INPUT / name)
    tmp = out.with_suffix(out.suffix + ".tmp")
    payload = json.dumps(state, ensure_ascii=False, indent=2)
    tmp.write_text(payload, encoding="utf-8")
    for attempt in range(20):
        try:
            tmp.replace(out)
            break
        except PermissionError:  # panel akurat czyta ten plik przez ComfyUI
            if attempt == 19:
                raise
            time.sleep(0.25)
    state["durableFilename"] = out.name
    state["durableSavedAt"] = int(time.time() * 1000)
    # mirror local copy
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    (STATE_DIR / f"{state['id']}.json").write_text(payload, encoding="utf-8")
    return out


def _gallery_entry_key(e: dict[str, Any]) -> str:
    return f"{e.get('type') or 'output'}/{e.get('subfolder') or ''}/{e.get('filename')}"


def _normalize_gallery_entry(raw: dict[str, Any], now_ms: int) -> dict[str, Any] | None:
    """Mirror aigen gallery-index.ts normalizeEntry + mtime default."""
    fn = raw.get("filename")
    if not fn or not isinstance(fn, str):
        return None
    typ = raw.get("type") or "output"
    sub = raw.get("subfolder") or ""
    if not isinstance(sub, str):
        sub = str(sub) if sub is not None else ""
    mtime = raw.get("mtimeMs")
    if not isinstance(mtime, (int, float)):
        p = resolve_clip_path(
            {"filename": fn, "subfolder": sub, "type": typ, "fullpath": raw.get("fullpath")}
        )
        if p and p.is_file():
            try:
                mtime = int(p.stat().st_mtime * 1000)
            except OSError:
                mtime = now_ms
        else:
            mtime = now_ms
    return {
        "filename": fn,
        "subfolder": sub,
        "type": typ,
        "mtimeMs": int(mtime),
    }


def load_gallery_index() -> list[dict[str, Any]]:
    if not GALLERY_INDEX.is_file():
        return []
    try:
        data = json.loads(GALLERY_INDEX.read_text(encoding="utf-8"))
    except Exception:
        return []
    if not isinstance(data, dict) or not isinstance(data.get("items"), list):
        return []
    now_ms = int(time.time() * 1000)
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in data["items"]:
        if not isinstance(item, dict):
            continue
        n = _normalize_gallery_entry(item, now_ms)
        if not n:
            continue
        key = _gallery_entry_key(n)
        if key in seen:
            continue
        seen.add(key)
        out.append(n)
    return out


def record_gallery_outputs(refs: list[dict[str, Any]]) -> dict[str, Any]:
    """
    Append/refresh gallery index entries (newest first, max GALLERY_INDEX_MAX).
    Mirrors aigen `recordGalleryOutputs` — local atomic write to input/.
    Best-effort: never raises into the pipeline.
    """
    now_ms = int(time.time() * 1000)
    incoming: list[dict[str, Any]] = []
    for ref in refs:
        if not isinstance(ref, dict):
            continue
        n = _normalize_gallery_entry(ref, now_ms)
        if n:
            incoming.append(n)
    if not incoming:
        return {"ok": True, "count": 0}
    try:
        by_key: dict[str, dict[str, Any]] = {}
        for e in load_gallery_index():
            by_key[_gallery_entry_key(e)] = e
        for e in incoming:
            by_key[_gallery_entry_key(e)] = e
        items = sorted(
            by_key.values(),
            key=lambda x: int(x.get("mtimeMs") or 0),
            reverse=True,
        )[:GALLERY_INDEX_MAX]
        payload = {
            "version": GALLERY_INDEX_VERSION,
            "updatedAt": now_ms,
            "items": items,
        }
        tmp = GALLERY_INDEX.with_suffix(GALLERY_INDEX.suffix + ".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        tmp.replace(GALLERY_INDEX)
        names = ",".join(e["filename"] for e in incoming)
        log(f"GALLERY_INDEX ok count={len(items)} added={names}")
        return {"ok": True, "count": len(items)}
    except Exception as e:
        log(f"GALLERY_INDEX fail err={e}")
        return {"ok": False, "count": 0, "error": str(e)}


def history_job(prompt_id: str) -> dict[str, Any] | None:
    try:
        hist = api("GET", f"/history/{prompt_id}")
    except Exception:
        return None
    return hist.get(prompt_id)


def job_status(prompt_id: str) -> tuple[str, list[dict], dict]:
    """Return (status, media_refs, raw_hist_entry). status: queued|running|success|error|unknown"""
    # Check queue first
    try:
        q = api("GET", "/queue")
        for item in q.get("queue_running") or []:
            # [number, prompt_id, prompt, extra]
            if len(item) > 1 and item[1] == prompt_id:
                return "running", [], {}
        for item in q.get("queue_pending") or []:
            if len(item) > 1 and item[1] == prompt_id:
                return "queued", [], {}
    except Exception:
        pass

    entry = history_job(prompt_id)
    if not entry:
        return "unknown", [], {}
    st = (entry.get("status") or {}).get("status_str") or "unknown"
    refs: list[dict] = []
    for _nid, out in (entry.get("outputs") or {}).items():
        for key in ("gifs", "images", "videos", "audio"):
            for item in out.get(key) or []:
                if not isinstance(item, dict):
                    continue
                fn = item.get("filename")
                if not fn:
                    continue
                refs.append(
                    {
                        "filename": fn,
                        "subfolder": item.get("subfolder") or "",
                        "type": item.get("type") or "output",
                        "fullpath": item.get("fullpath"),
                    }
                )
    if st == "success":
        return "success", refs, entry
    if st in ("error", "interrupted"):
        return "error", refs, entry
    return st, refs, entry


def pick_video(refs: list[dict]) -> dict | None:
    videos = [r for r in refs if re.search(r"\.(mp4|webm|mov)$", r["filename"], re.I)]
    if not videos:
        return None
    preferred = [v for v in videos if re.search(r"video-(wan|ltx)", v["filename"], re.I)]
    return (preferred or videos)[-1]


def pick_tail(refs: list[dict]) -> dict | None:
    tails = [
        r
        for r in refs
        if re.search(r"\.(png|jpe?g|webp)$", r["filename"], re.I)
        and re.search(r"(wan-tail|ltx-tail)", r["filename"], re.I)
    ]
    return tails[-1] if tails else None


def resolve_clip_path(ref: dict) -> Path | None:
    if ref.get("fullpath") and Path(ref["fullpath"]).is_file():
        return Path(ref["fullpath"])
    typ = ref.get("type") or "output"
    sub = ref.get("subfolder") or ""
    base = OUTPUT if typ == "output" else INPUT if typ == "input" else ROOT / "temp"
    p = base / sub / ref["filename"] if sub else base / ref["filename"]
    return p if p.is_file() else None


def probe_duration(mp4: Path) -> float | None:
    r = subprocess.run(
        [str(FFMPEG), "-i", str(mp4)], capture_output=True, text=True
    )
    for line in (r.stderr or "").splitlines():
        if "Duration:" in line:
            part = line.split("Duration:")[1].split(",")[0].strip()
            h, m, s = part.split(":")
            return int(h) * 3600 + int(m) * 60 + float(s)
    return None


def extract_last_frame(mp4: Path, out_name: str, length_hint: int, fps: float) -> str:
    out = INPUT / out_name
    if out.is_file():
        try:
            out.unlink()
        except OSError:
            pass
    dur = probe_duration(mp4) or (length_hint / max(fps, 1.0))
    seek = max(0.0, dur - (1.0 / max(fps, 1.0)) * 1.5)
    attempts = [
        [
            str(FFMPEG),
            "-y",
            "-ss",
            f"{seek:.3f}",
            "-i",
            str(mp4),
            "-frames:v",
            "1",
            "-update",
            "1",
            str(out),
        ],
        [
            str(FFMPEG),
            "-y",
            "-i",
            str(mp4),
            "-vf",
            f"select=eq(n\\,{max(length_hint - 1, 0)})",
            "-vsync",
            "vfr",
            "-frames:v",
            "1",
            "-update",
            "1",
            str(out),
        ],
    ]
    last_err = ""
    for cmd in attempts:
        r = subprocess.run(cmd, capture_output=True, text=True)
        if out.is_file() and out.stat().st_size > 1000:
            return out_name
        last_err = (r.stderr or "")[-300:]
    raise RuntimeError(f"last frame extract failed: {last_err}")


def stitch_overlap(clips: list[Path], out: Path, overlap: int, fps: float) -> Path:
    out.parent.mkdir(parents=True, exist_ok=True)
    if len(clips) == 1:
        shutil.copy2(clips[0], out)
        return out
    if len(clips) == 2:
        a, b = clips[0], clips[1]
        fc = (
            f"[1:v]select=gte(n\\,{overlap}),setpts=PTS-STARTPTS[b];"
            f"[0:v][b]concat=n=2:v=1:a=0[v]"
        )
        cmd = [
            str(FFMPEG),
            "-y",
            "-i",
            str(a),
            "-i",
            str(b),
            "-filter_complex",
            fc,
            "-map",
            "[v]",
            "-r",
            str(int(fps)),
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "18",
            str(out),
        ]
        r = subprocess.run(cmd, capture_output=True, text=True)
        if not out.is_file():
            raise RuntimeError(f"stitch failed: {(r.stderr or '')[-600:]}")
        return out
    # N>2: iterative pairwise
    cur = clips[0]
    tmp_dir = STATE_DIR / "stitch-tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    for i, nxt in enumerate(clips[1:], start=1):
        mid = tmp_dir / f"partial_{i}.mp4"
        stitch_overlap([cur, nxt], mid, overlap, fps)
        cur = mid
    shutil.copy2(cur, out)
    return out


def maybe_rife(src: Path, dest: Path, multiplier: int = 2) -> Path | None:
    """Optional RIFE via Comfy Frame-Interpolation if node present; else skip."""
    try:
        info = api("GET", "/object_info/RIFE VFI")
        if "RIFE VFI" not in info:
            return None
    except Exception:
        return None
    # Keep worker lean: skip RIFE graph here; mark warning. Full RIFE stays in Vercel postprocess.
    log(f"INFO rife_available=1 skip_local_graph src={src.name} (optional post left to aigen)")
    return None


def build_wan_prompt(
    *,
    start_image: str,
    prompt: str,
    negative: str,
    width: int,
    height: int,
    length: int,
    seed: int,
    prefix: str,
    fps: float,
    save_tail: bool,
) -> dict[str, Any]:
    """Wan 2.2 MoE: high noise kroki 0→2, low noise 2→4, CFG 1, euler/simple, shift 5."""

    def sampler(model: str, start: int, end: int, latent: list, first: bool) -> dict[str, Any]:
        return {
            "class_type": "KSamplerAdvanced",
            "inputs": {
                "add_noise": "enable" if first else "disable",
                "noise_seed": seed,
                "steps": WAN22_STEPS,
                "cfg": 1.0,
                "sampler_name": "euler",
                "scheduler": "simple",
                "start_at_step": start,
                "end_at_step": end,
                "return_with_leftover_noise": "enable" if first else "disable",
                "model": [model, 0],
                "positive": ["50", 0],
                "negative": ["50", 1],
                "latent_image": latent,
            },
        }

    g: dict[str, Any] = {
        "37": {"class_type": "UNETLoader", "inputs": {"unet_name": WAN22_HIGH, "weight_dtype": "default"}},
        "57": {"class_type": "UNETLoader", "inputs": {"unet_name": WAN22_LOW, "weight_dtype": "default"}},
        "55": {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {"model": ["37", 0], "lora_name": WAN22_LORA_HIGH, "strength_model": 1.0},
        },
        "58": {
            "class_type": "LoraLoaderModelOnly",
            "inputs": {"model": ["57", 0], "lora_name": WAN22_LORA_LOW, "strength_model": 1.0},
        },
        "54": {"class_type": "ModelSamplingSD3", "inputs": {"model": ["55", 0], "shift": 5}},
        "60": {"class_type": "ModelSamplingSD3", "inputs": {"model": ["58", 0], "shift": 5}},
        "38": {
            "class_type": "CLIPLoader",
            "inputs": {"clip_name": "umt5_xxl_fp8_e4m3fn_scaled.safetensors", "type": "wan"},
        },
        "39": {"class_type": "VAELoader", "inputs": {"vae_name": "wan_2.1_vae.safetensors"}},
        "52": {"class_type": "LoadImage", "inputs": {"image": start_image}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["38", 0]}},
        "7": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["38", 0]}},
        "50": {
            "class_type": "WanImageToVideo",
            "inputs": {
                "positive": ["6", 0],
                "negative": ["7", 0],
                "vae": ["39", 0],
                "start_image": ["52", 0],
                "width": width,
                "height": height,
                "length": length,
                "batch_size": 1,
            },
        },
        "3": sampler("54", 0, WAN22_SPLIT, ["50", 2], True),
        "61": sampler("60", WAN22_SPLIT, WAN22_STEPS, ["3", 0], False),
        "8": {"class_type": "VAEDecode", "inputs": {"samples": ["61", 0], "vae": ["39", 0]}},
        "21": {
            "class_type": "VHS_VideoCombine",
            "inputs": {
                "images": ["8", 0],
                "frame_rate": float(fps),
                "loop_count": 0,
                "filename_prefix": prefix,
                "format": "video/h264-mp4",
                "pingpong": False,
                "save_output": True,
            },
        },
    }
    if save_tail:
        g["22"] = {
            "class_type": "ImageFromBatch",
            "inputs": {"image": ["8", 0], "batch_index": max(0, length - 1), "length": 1},
        }
        tail_prefix = prefix.replace("video-wan-c", "wan-tail-c")
        if tail_prefix == prefix:
            tail_prefix = f"studio/wan-tail-{prefix.split('/')[-1]}"
        g["23"] = {
            "class_type": "SaveImage",
            "inputs": {"images": ["22", 0], "filename_prefix": tail_prefix},
        }
    return g


def enqueue_chunk(state: dict[str, Any], chunk_index: int) -> str:
    body = state.get("body") or {}
    plan = state.get("plan") or {}
    chunks = plan.get("chunks") or []
    chunk = chunks[chunk_index]
    length = int(chunk.get("length") or 33)
    fps = float(plan.get("fps") or body.get("fps") or 16)
    width = int(body.get("width") or 832)
    height = int(body.get("height") or 480)
    seed = body.get("seed")
    if seed is None or int(seed) < 0:
        seed = int(time.time()) % 2_147_483_647
    else:
        seed = int(seed) + chunk_index

    prompt_text = state.get("modelPrompt") or body.get("prompt") or "motion"
    neg = state.get("modelNegative") or body.get("negativePrompt") or "blurry"
    start = state.get("cursorStart") or body.get("startImage") or "start.png"
    prefix = f"studio/video-wan-c{chunk_index}"
    save_tail = chunk_index < (plan.get("chunkCount") or 1) - 1 or bool(
        body.get("ltxSaveTail")
    )

    graph = build_wan_prompt(
        start_image=os.path.basename(str(start)),
        prompt=prompt_text,
        negative=neg,
        width=width,
        height=height,
        length=length,
        seed=seed,
        prefix=prefix,
        fps=fps,
        save_tail=save_tail,
    )
    try:
        res = api(
            "POST",
            "/prompt",
            {"prompt": graph, "client_id": f"{CLIENT}-{state['id'][:8]}"},
        )
    except urllib.error.HTTPError as e:
        raise RuntimeError(e.read().decode()[:800]) from e
    pid = res["prompt_id"]
    state["chunkIndex"] = chunk_index
    state["currentPromptId"] = pid
    state["status"] = "running"
    state["progress"] = {
        "percent": int((chunk_index / max(plan.get("chunkCount") or 1, 1)) * 90 + 2),
        "phase": f"chunk {chunk_index + 1}/{plan.get('chunkCount')} · Comfy",
        "queuePending": 0,
        "queueRunning": True,
    }
    log(
        f"ENQUEUE id={state['id'][:8]} chunk={chunk_index} prompt={pid} "
        f"length={length} wan22-moe steps={WAN22_STEPS}"
    )
    return pid


def finish_stitch(state: dict[str, Any]) -> None:
    plan = state.get("plan") or {}
    body = state.get("body") or {}
    fps = float(plan.get("fps") or body.get("fps") or 16)
    overlap = int(plan.get("overlap") or 1)
    clips_meta = state.get("clips") or []
    paths: list[Path] = []
    for ref in clips_meta:
        p = resolve_clip_path(ref)
        if not p:
            raise RuntimeError(f"missing clip file {ref}")
        paths.append(p)

    state["status"] = "stitching"
    state["currentPromptId"] = None
    state["progress"] = {
        "percent": 92,
        "phase": "stitch",
        "queuePending": 0,
        "queueRunning": False,
    }
    save_state(state)

    out_name = f"video-wan-stitched_{state['id'][:8]}_00001.mp4"
    out = OUTPUT / "studio" / out_name
    stitch_overlap(paths, out, overlap, fps)

    warnings: list[str] = []
    final = out
    if body.get("postRife"):
        rife_out = OUTPUT / "studio" / out_name.replace(".mp4", "_rife.mp4")
        r = maybe_rife(out, rife_out)
        if r:
            final = r
        else:
            warnings.append("RIFE skipped on Legion worker (optional)")

    ref = {
        "filename": final.name,
        "subfolder": "studio",
        "type": "output",
        "fullpath": str(final),
    }
    state["outputs"] = [ref]
    state["status"] = "completed"
    state["advancingUntil"] = None
    state["postProcessWarnings"] = warnings
    state["progress"] = {
        "percent": 100,
        "phase": "gotowe (stitched)",
        "queuePending": 0,
        "queueRunning": False,
    }
    save_state(state)
    record_gallery_outputs([ref])
    log(f"DONE id={state['id'][:8]} stitched={final}")


PREVIOUS_CLIP = "{{PREVIOUS_CLIP}}"
SCENE_FADE_S = 0.4
LOST_AFTER_S = 20.0
_lost_since: dict[str, float] = {}


def enqueue_scene(state: dict[str, Any], index: int) -> None:
    graph = json.loads(json.dumps(state["graphs"][index]))
    if index > 0:
        clip = state["clips"][index - 1]
        name = "/".join(p for p in (clip.get("subfolder"), clip["filename"]) if p)
        for node in graph.values():
            if node.get("inputs", {}).get("file") == PREVIOUS_CLIP:
                node["inputs"]["file"] = f"{name} [output]"
    # Postęp ComfyUI wysyła tylko do tego client_id, a słucha go przeglądarka.
    client = (state.get("body") or {}).get("clientId") or f"{CLIENT}-{state['id'][:8]}"
    try:
        res = api("POST", "/prompt", {"prompt": graph, "client_id": client})
    except urllib.error.HTTPError as e:
        raise RuntimeError(e.read().decode()[:800]) from e
    state["chunkIndex"] = index
    state["currentPromptId"] = res["prompt_id"]
    state["status"] = "running"
    log(f"ENQUEUE id={state['id'][:8]} scene={index} prompt={res['prompt_id']} ltx")


def scene_stitch_cmd(
    clips: list[Path], out: Path, chunks: list[dict[str, Any]], overlap: int, fps: float,
    recipe: dict[str, Any] | None,
) -> list[str]:
    """Z każdej następnej sceny wypada wspólny początek; dźwięk przenika się tuż przed cięciem."""
    n = len(clips)
    f: list[str] = []
    for i in range(n):
        cut = f"trim=start_frame={overlap}," if i else ""
        f.append(f"[{i}:v]{cut}setpts=PTS-STARTPTS[v{i}]")
        # Dźwięk LTX kończy się ułamek sekundy przed obrazem, stąd koniec o klatkę wcześniej.
        end = (int(chunks[i]["length"]) - 1) / fps
        start = (overlap - 1) / fps - SCENE_FADE_S if i else 0.0
        f.append(f"[{i}:a]atrim={start:.5f}:{end:.5f},asetpts=PTS-STARTPTS[a{i}]")
    f.append("".join(f"[v{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=0[v]")
    last = "a0"
    for i in range(1, n):
        f.append(f"[{last}][a{i}]acrossfade=d={SCENE_FADE_S}[x{i}]")
        last = f"x{i}"
    cmd = [str(FFMPEG), "-y"]
    for c in clips:
        cmd += ["-i", str(c)]
    cmd += ["-filter_complex", ";".join(f), "-map", "[v]", "-map", f"[{last}]", "-map_metadata", "-1"]
    if recipe:
        cmd += ["-metadata", "aigen=" + json.dumps(recipe, ensure_ascii=False), "-movflags", "use_metadata_tags"]
    return cmd + [
        "-r", str(int(fps)), "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", str(out),
    ]


def finish_scenes(state: dict[str, Any], path: Path) -> None:
    plan = state["plan"]
    clips = [resolve_clip_path(ref) for ref in state["clips"]]
    if not all(clips):
        raise RuntimeError("missing scene file")
    state["status"] = "stitching"
    state["currentPromptId"] = None
    save_state(state, path)
    out = OUTPUT / "studio" / f"video-ltx-scenes_{state['id'][:8]}.mp4"
    tmp = STATE_DIR / out.name
    r = subprocess.run(
        scene_stitch_cmd(clips, tmp, plan["chunks"], int(plan["overlap"]), float(plan["fps"]), state.get("recipe")),
        capture_output=True, text=True, encoding="utf-8", errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if r.returncode != 0:
        # Przyczyna jest w pierwszej linii, dalej są już tylko jej skutki.
        raise RuntimeError(f"Nie udało się skleić ujęć: {r.stderr.strip()[:300]}")
    shutil.move(str(tmp), str(out))
    ref = {"filename": out.name, "subfolder": "studio", "type": "output"}
    state["outputs"] = [ref]
    state["status"] = "completed"
    save_state(state, path)
    record_gallery_outputs([ref])
    log(f"DONE id={state['id'][:8]} scenes={len(clips)} file={out.name}")


def prompt_lost(prompt_id: str) -> bool:
    """Nie ma go w kolejce ani w historii: anulowany przed startem albo restart ComfyUI."""
    try:
        q = api("GET", "/queue")
        rows = (q.get("queue_running") or []) + (q.get("queue_pending") or [])
        known = any(len(r) > 1 and r[1] == prompt_id for r in rows)
        known = known or prompt_id in api("GET", f"/history/{prompt_id}")
    except Exception:
        known = True  # brak odpowiedzi to nie brak zadania
    if known:
        _lost_since.pop(prompt_id, None)
        return False
    return time.time() - _lost_since.setdefault(prompt_id, time.time()) > LOST_AFTER_S


def fail_film(state: dict[str, Any], path: Path, reason: str) -> bool:
    state["status"] = "failed"
    state["error"] = reason[:500]
    save_state(state, path)
    log(f"FAIL id={state['id'][:8]} {reason[:300]}")
    return True


def advance_scenes(state: dict[str, Any], path: Path) -> bool:
    """Film LTX ze scen. Od pierwszego zlecenia ten plik zapisuje tylko worker."""
    if (state.get("advancingUntil") or 0) > int(time.time() * 1000):
        return False
    clips = state.setdefault("clips", [])
    try:
        pid = state.get("currentPromptId")
        if pid:
            status, refs, _entry = job_status(pid)
            if status == "error":
                return fail_film(state, path, f"Scena {state['chunkIndex'] + 1} nie policzyła się")
            if status != "success":
                if prompt_lost(pid):
                    return fail_film(state, path, "Zadanie zniknęło z kolejki ComfyUI")
                return False
            # LoadVideo dopisuje do wyników plik wejściowy, dlatego tylko type=output.
            video = pick_video([r for r in refs if r["type"] == "output"])
            if not video:
                return fail_film(state, path, f"Scena {state['chunkIndex'] + 1} bez pliku mp4")
            clips.append({k: video[k] for k in ("filename", "subfolder", "type")})
            state["currentPromptId"] = None
            save_state(state, path)
        if len(clips) == int(state["plan"]["chunkCount"]):
            finish_scenes(state, path)
        else:
            enqueue_scene(state, len(clips))
            save_state(state, path)
        return True
    except Exception as e:
        log(f"ERROR scenes id={state['id'][:8]}\n{traceback.format_exc()}")
        return fail_film(state, path, str(e))


CUT_FADE_S = 0.06
# Średnia głośność (dB). LTX oddaje klipy od -52 do -12 dB, więc wyrównujemy je przed sklejeniem.
SHOT_LEVEL_DB = -23.0
MUSIC_LEVEL_DB = -22.0
MUSIC_ALONE_DB = -17.0


def level_gain(file: Path, target_db: float, seconds: int) -> float:
    """O ile dB zmienić głośność: ciszy nie rozdmuchujemy, a szczyty zostają poniżej zera."""
    r = subprocess.run(
        [str(FFMPEG), "-t", str(seconds), "-i", str(file), "-vn", "-af", "volumedetect", "-f", "null", "-"],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    found = dict(re.findall(r"(mean|max)_volume: (-?[\d.]+) dB", r.stderr or ""))
    if len(found) < 2:
        return 0.0
    return max(-30.0, min(target_db - float(found["mean"]), 12.0, -1.0 - float(found["max"])))


# Windows przyjmuje polecenia do 32 767 znaków, a 100 klipów naraz to dwa razy tyle.
FILM_GROUP = 10
MUSIC_CROSSFADE_S = 3


def run_ffmpeg(args: list[str]) -> None:
    r = subprocess.run(
        [str(FFMPEG), "-y", "-v", "error", *args],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if r.returncode != 0:
        # Przyczyna jest w pierwszej linii, dalej są już tylko jej skutki.
        raise RuntimeError(f"Nie udało się skleić ujęć: {r.stderr.strip()[:300]}")


def film_group_args(clips: list[Path], seconds: list[int], gains: list[float] | None, out: Path, fps: int) -> list[str]:
    """Kilka ujęć w jeden plik: ostre cięcia, każde ujęcie co do klatki, dźwięk bez kompresji."""
    n = len(clips)
    f = [f"[{i}:v]trim=end_frame={s * fps},setpts=PTS-STARTPTS[v{i}]" for i, s in enumerate(seconds)]
    f.append("".join(f"[v{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=0[v]")
    if gains:
        for i, s in enumerate(seconds):
            f.append(
                f"[{i}:a]aresample=48000,aformat=channel_layouts=stereo,volume={gains[i]:.1f}dB,apad,atrim=0:{s},"
                f"asetpts=PTS-STARTPTS,afade=t=in:d={CUT_FADE_S},afade=t=out:st={s - CUT_FADE_S}:d={CUT_FADE_S}[a{i}]"
            )
        f.append("".join(f"[a{i}]" for i in range(n)) + f"concat=n={n}:v=0:a=1[a]")
    args = [x for c in clips for x in ("-i", str(c))] + ["-filter_complex", ";".join(f), "-map", "[v]"]
    if gains:
        args += ["-map", "[a]", "-c:a", "pcm_s16le"]
    return args + ["-map_metadata", "-1", "-r", str(fps), "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", str(out)]


def film_mix_args(
    parts: Path, sound: bool, tracks: list[tuple[Path, float, int, int]], recipe: Path | None, out: Path,
) -> list[str]:
    """
    Łączy gotowe części bez ponownej kompresji obrazu i podkłada muzykę, która ścisza się pod
    głosami. Utwór to (plik, zmiana głośności, od której sekundy, ile sekund); sąsiednie się przenikają.
    """
    f = []
    for i, (_file, gain, at, length) in enumerate(tracks):
        first, last = i == 0, i == len(tracks) - 1
        fade_in = "d=0.4" if first else f"d={MUSIC_CROSSFADE_S}:curve=qsin"
        fade_out = 2 if last else MUSIC_CROSSFADE_S
        f.append(
            f"[{i + 1}:a]aresample=48000,aformat=channel_layouts=stereo,volume={gain:.1f}dB,apad,atrim=0:{length},"
            f"asetpts=PTS-STARTPTS,afade=t=in:{fade_in},afade=t=out:st={max(0, length - fade_out)}:d={fade_out}"
            f"{'' if last else ':curve=qsin'},adelay={at * 1000}:all=1[m{i}]"
        )
    if tracks:
        names = "".join(f"[m{i}]" for i in range(len(tracks)))
        f.append(f"{names}amix=inputs={len(tracks)}:normalize=0[music]" if len(tracks) > 1 else "[m0]anull[music]")
    if sound and tracks:
        f.append("[0:a]asplit[s1][s2]")
        f.append("[music][s2]sidechaincompress=threshold=0.05:ratio=4:attack=40:release=500[under]")
        f.append("[s1][under]amix=inputs=2:normalize=0,alimiter=limit=0.89:level=disabled[a]")
    args = ["-f", "concat", "-safe", "0", "-i", str(parts)]
    for file, *_ in tracks:
        args += ["-i", str(file)]
    if recipe:
        args += ["-f", "ffmetadata", "-i", str(recipe)]
    if f:
        args += ["-filter_complex", ";".join(f)]
    args += ["-map", "0:v"]
    if sound or tracks:
        args += ["-map", "[a]" if sound and tracks else "0:a" if sound else "[music]", "-c:a", "aac", "-b:a", "192k"]
    args += ["-map_metadata", str(len(tracks) + 1) if recipe else "-1", "-movflags", "use_metadata_tags"]
    return args + ["-c:v", "copy", str(out)]


def stitch_film(
    clips: list[Path], seconds: list[int], sound: bool, tracks: list[tuple[Path, int, int]],
    out: Path, recipe: dict[str, Any] | None, work: Path, fps: int = 24,
) -> None:
    """Skleja film partiami w katalogu `work`. Utwory: (plik, od której sekundy, ile sekund)."""
    parts = []
    for start in range(0, len(clips), FILM_GROUP):
        group, secs = clips[start:start + FILM_GROUP], seconds[start:start + FILM_GROUP]
        gains = [level_gain(c, SHOT_LEVEL_DB, s) for c, s in zip(group, secs)] if sound else None
        parts.append(work / f"part{len(parts):03d}.mov")
        run_ffmpeg(film_group_args(group, secs, gains, parts[-1], fps))
    listing = work / "parts.txt"
    # Same nazwy: ffmpeg szuka ich obok listy, więc ścieżka nie wymaga ucieczki znaków.
    listing.write_text("".join(f"file '{p.name}'\n" for p in parts), encoding="utf-8")
    meta = None
    if recipe:
        # Przepis długiego filmu nie zmieściłby się w poleceniu.
        meta = work / "recipe.txt"
        value = re.sub(r"([=;#\\\n])", r"\\\1", json.dumps(recipe, ensure_ascii=False))
        meta.write_bytes(f";FFMETADATA1\naigen={value}\n".encode("utf-8"))
    music_db = MUSIC_LEVEL_DB if sound else MUSIC_ALONE_DB
    mixed = [(file, level_gain(file, music_db, length), at, length) for file, at, length in tracks]
    run_ffmpeg(film_mix_args(listing, sound, mixed, meta, out))


def finish_film(state: dict[str, Any], path: Path, music_refs: list[dict[str, Any]]) -> None:
    film = state["film"]
    clips = [resolve_clip_path(ref) for ref in film["clips"]]
    if not all(clips):
        raise RuntimeError("Brakuje pliku jednego z ujęć")
    state["status"] = "stitching"
    state["currentPromptId"] = None
    # Po restarcie w trakcie sklejania muzyka ma się znaleźć.
    film["music"] = music_refs
    save_state(state, path)
    seconds = [int(c["durationSec"]) for c in film["clips"]]
    music = [resolve_clip_path(ref) for ref in music_refs]
    if not all(music):
        raise RuntimeError("Brakuje pliku z muzyką")
    spans = [(int(p["at"]), int(p["seconds"])) for p in film.get("musicParts") or [{"at": 0, "seconds": sum(seconds)}]]
    out = OUTPUT / "studio" / f"video-ltx-film_{state['id'][:8]}.mp4"
    work = STATE_DIR / f"film-{state['id'][:8]}"
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    try:
        started = time.time()
        stitch_film(
            clips, seconds, bool(film.get("sound")), [(m, *span) for m, span in zip(music, spans)],
            work / out.name, state.get("recipe"), work,
        )
        shutil.move(str(work / out.name), str(out))
    finally:
        shutil.rmtree(work, ignore_errors=True)
    ref = {"filename": out.name, "subfolder": "studio", "type": "output"}
    state["outputs"] = [ref]
    state["status"] = "completed"
    save_state(state, path)
    record_gallery_outputs([ref])
    log(
        f"DONE id={state['id'][:8]} shots={len(clips)} music={len(music)} "
        f"stitch={time.time() - started:.0f}s file={out.name}"
    )


def advance_film(state: dict[str, Any], path: Path) -> bool:
    if (state.get("advancingUntil") or 0) > int(time.time() * 1000):
        return False
    film = state["film"]
    try:
        music = film.get("music") or []
        if isinstance(music, dict):  # stan zapisany przez workera sprzed długich filmów
            music = [music]
        pid = state.get("currentPromptId")
        if pid:
            music = []
            for part in film.get("musicParts") or [{"promptId": pid}]:
                status, refs, _entry = job_status(part["promptId"])
                if status == "error":
                    return fail_film(state, path, "Muzyka się nie policzyła")
                if status != "success":
                    return prompt_lost(part["promptId"]) and fail_film(
                        state, path, "Muzyka zniknęła z kolejki ComfyUI"
                    )
                ref = next((r for r in refs if re.search(r"\.(flac|wav|mp3|opus)$", r["filename"], re.I)), None)
                if not ref:
                    return fail_film(state, path, "Muzyka bez pliku dźwiękowego")
                music.append(ref)
        finish_film(state, path, music)
        return True
    except Exception as e:
        log(f"ERROR film id={state['id'][:8]}\n{traceback.format_exc()}")
        return fail_film(state, path, str(e))


PANEL_GRACE_S = 30.0
_ready_since: dict[str, float] = {}


def advance_one(state: dict[str, Any], path: Path) -> bool:
    """Advance one pipeline. Returns True if state changed meaningfully."""
    if state.get("status") in ("completed", "failed"):
        return False
    if state.get("graphs"):
        return advance_scenes(state, path)
    if state.get("film"):
        return advance_film(state, path)

    now = int(time.time() * 1000)
    lease = state.get("advancingUntil") or 0
    if lease > now:
        return False

    plan = state.get("plan") or {}
    chunk_count = int(plan.get("chunkCount") or 1)
    clips = state.setdefault("clips", [])

    # Resume stitch
    if state.get("status") == "stitching" and not state.get("currentPromptId"):
        if lease <= now and len(clips) >= 1:
            finish_stitch(state)
            return True
        return False

    # Stuck without prompt — enqueue next if we have clips for current index
    if not state.get("currentPromptId"):
        if (
            len(clips) == state.get("chunkIndex", 0) + 1
            and state.get("chunkIndex", 0) < chunk_count - 1
            and state.get("cursorSource")
            and lease <= now
        ):
            state["advancingUntil"] = now + LEASE_MS
            save_state(state, path)
            try:
                enqueue_chunk(state, int(state["chunkIndex"]) + 1)
                state["advancingUntil"] = None
                save_state(state, path)
            except Exception as e:
                state["status"] = "failed"
                state["error"] = str(e)[:500]
                state["advancingUntil"] = None
                save_state(state, path)
                log(f"FAIL enqueue_next id={state['id'][:8]} err={e}")
            return True
        if state.get("status") == "queued" and len(clips) == 0 and lease <= now:
            state["advancingUntil"] = now + LEASE_MS
            save_state(state, path)
            try:
                enqueue_chunk(state, 0)
                state["advancingUntil"] = None
                save_state(state, path)
            except Exception as e:
                state["status"] = "failed"
                state["error"] = str(e)[:500]
                state["advancingUntil"] = None
                save_state(state, path)
            return True
        return False

    pid = state["currentPromptId"]
    status, refs, _entry = job_status(pid)
    if status in ("queued", "running", "unknown"):
        return False  # bez zapisu: nadpisalibyśmy to, co panel zmienił w tej chwili
    # Panel prowadzi film, dopóki żyje. Przejmujemy, gdy gotowy odcinek czeka za długo.
    if time.time() - _ready_since.setdefault(pid, time.time()) < PANEL_GRACE_S:
        return False
    _ready_since.pop(pid, None)

    if status == "error":
        state["status"] = "failed"
        state["error"] = f"Chunk {state.get('chunkIndex')} failed in Comfy"
        state["currentPromptId"] = None
        save_state(state, path)
        log(f"FAIL chunk id={state['id'][:8]} prompt={pid}")
        return True

    # success
    state["advancingUntil"] = now + LEASE_MS
    save_state(state, path)
    video = pick_video(refs)
    if not video:
        state["status"] = "failed"
        state["error"] = f"Chunk {state.get('chunkIndex')} without mp4"
        state["advancingUntil"] = None
        save_state(state, path)
        return True

    idx = int(state.get("chunkIndex") or 0)
    already = len(clips) > idx and clips[idx].get("filename") == video["filename"]
    clip_ref = {
        "filename": video["filename"],
        "subfolder": video.get("subfolder") or "",
        "type": video.get("type") or "output",
        "fullpath": video.get("fullpath"),
    }
    if not already and len(clips) <= idx:
        clips.append(clip_ref)
        state["clips"] = clips
        record_gallery_outputs([clip_ref])

    is_last = idx >= chunk_count - 1
    if is_last:
        finish_stitch(state)
        return True

    # Need next start frame
    body = state.get("body") or {}
    fps = float(plan.get("fps") or body.get("fps") or 16)
    length = int((plan.get("chunks") or [{}])[idx].get("length") or 33)
    tail = pick_tail(refs)
    if tail:
        # Ensure tail is in input/
        tp = resolve_clip_path(tail)
        if tp and tp.parent != INPUT:
            dest_name = f"wan_worker_tail_{state['id'][:8]}_c{idx}.png"
            shutil.copy2(tp, INPUT / dest_name)
            state["cursorStart"] = dest_name
            state["cursorSource"] = {
                "filename": dest_name,
                "subfolder": "",
                "type": "input",
            }
        else:
            state["cursorStart"] = tail["filename"]
            state["cursorSource"] = {
                "filename": tail["filename"],
                "subfolder": tail.get("subfolder") or "",
                "type": tail.get("type") or "output",
            }
    else:
        vp = resolve_clip_path(video)
        if not vp:
            state["status"] = "failed"
            state["error"] = "Cannot resolve chunk mp4 for last-frame extract"
            state["advancingUntil"] = None
            save_state(state, path)
            return True
        name = f"wan_worker_last_{state['id'][:8]}_c{idx}.png"
        extract_last_frame(vp, name, length, fps)
        state["cursorStart"] = name
        state["cursorSource"] = {
            "filename": name,
            "subfolder": "",
            "type": "input",
        }

    state["currentPromptId"] = None
    save_state(state, path)
    try:
        enqueue_chunk(state, idx + 1)
        state["advancingUntil"] = None
        save_state(state, path)
        log(f"ADVANCE id={state['id'][:8]} c{idx}->c{idx+1}")
    except Exception as e:
        state["status"] = "failed"
        state["error"] = str(e)[:500]
        state["advancingUntil"] = None
        save_state(state, path)
        log(f"FAIL advance id={state['id'][:8]} err={e}")
    return True


def read_gpu() -> dict[str, float] | None:
    out = subprocess.run(
        [
            "nvidia-smi",
            "--query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total",
            "--format=csv,noheader,nounits",
        ],
        capture_output=True,
        text=True,
        timeout=5,
        check=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ).stdout
    load, temp, used, total = (float(v) for v in out.splitlines()[0].split(","))
    return {"load": load, "temp": temp, "memUsedMb": used, "memTotalMb": total}


def read_cpu() -> dict[str, float | None]:
    with urllib.request.urlopen(LHM, timeout=3) as r:
        stack = [json.loads(r.read().decode("utf-8"))]
    found: dict[str, float] = {}
    while stack:
        node = stack.pop()
        stack.extend(node.get("Children") or [])
        if not re.match(r"^/(intel|amd)cpu/", node.get("SensorId") or ""):
            continue
        value = re.search(r"\d+(?:[.,]\d+)?", str(node.get("Value") or ""))
        if value:
            found[f"{node.get('Type')}|{node.get('Text')}"] = float(value.group().replace(",", "."))
    temp = found.get("Temperature|CPU Package", found.get("Temperature|Core Max"))
    return {"load": found.get("Load|CPU Total"), "temp": temp}


def write_metrics() -> None:
    """Brak odczytu zapisujemy jako null: panel ma pokazać brak, a nie starą wartość."""
    # "film": 2 mówi panelowi, że ten worker sklei długi film z kilkoma utworami.
    data: dict[str, Any] = {"cpu": None, "gpu": None, "film": 2}
    for key, read in (("cpu", read_cpu), ("gpu", read_gpu)):
        try:
            data[key] = read()
        except Exception:
            pass
    data["at"] = int(time.time() * 1000)
    tmp = METRICS.with_suffix(".tmp")
    tmp.write_text(json.dumps(data), encoding="utf-8")
    os.replace(tmp, METRICS)


def metrics_loop() -> None:
    while True:
        try:
            write_metrics()
        except OSError:
            pass  # ComfyUI akurat czyta plik; następny zapis za chwilę
        time.sleep(METRICS_S)


def tick() -> int:
    changed = 0
    for path in list_pipeline_files():
        state = load_state(path)
        if not state:
            continue
        if state.get("status") in ("completed", "failed"):
            continue
        try:
            if advance_one(state, path):
                changed += 1
        except Exception:
            log(f"ERROR tick path={path.name}\n{traceback.format_exc()}")
            try:
                state["status"] = "failed"
                state["error"] = "worker exception — see worker.log"
                save_state(state, path)
            except Exception:
                pass
    return changed


def run_smoke() -> int:
    """2-odcinkowy pipeline Wan 2.2 bez UI (17 klatek na odcinek)."""
    smoke_id = str(uuid.uuid4())
    img = "txt2img-flux2_00010_.png"
    if not (INPUT / img).is_file():
        # fallback any png in input
        pngs = list(INPUT.glob("*.png"))
        if not pngs:
            log("SMOKE=fail REASON=no_start_image")
            return 1
        img = pngs[0].name

    length = 17

    state = {
        "id": smoke_id,
        "status": "queued",
        "createdAt": int(time.time() * 1000),
        "updatedAt": int(time.time() * 1000),
        "engine": "wan",
        "body": {
            "kind": "video",
            "prompt": (
                "The car drives through the city and leaves, smooth natural motion, "
                "photorealistic, static camera, medium shot"
            ),
            "negativePrompt": "blurry, low quality, watermark, deformed",
            "width": 832,
            "height": 480,
            "seed": 42,
            "fps": 16,
            "startImage": img,
            "videoEngine": "wan",
            "postRife": False,
            "ltxSaveTail": True,
        },
        "plan": {
            "chunks": [
                {"index": 0, "length": length, "uniqueFrames": length},
                {"index": 1, "length": length, "uniqueFrames": length},
            ],
            "chunkCount": 2,
            "totalUniqueFrames": length * 2 - 1,
            "effectiveDurationSec": (length * 2 - 1) / 16.0,
            "fps": 16,
            "overlap": 1,
            "maxPerChunk": length,
            "chunked": True,
        },
        "chunkIndex": 0,
        "currentPromptId": None,
        "clips": [],
        "cursorStart": img,
        "cursorSource": None,
        "outputs": [],
        "error": None,
        "progress": {"percent": 0, "phase": "queued (legion worker smoke)"},
        "durableFilename": f"aigen-pipeline-{smoke_id}.json",
    }
    path = save_state(state)
    log(f"SMOKE start id={smoke_id} path={path.name} length={length}")

    t0 = time.time()
    deadline = t0 + 900
    while time.time() < deadline:
        tick()
        st = load_state(path)
        if not st:
            log("SMOKE=fail REASON=state_lost")
            return 1
        if st.get("status") == "completed":
            outs = st.get("outputs") or []
            outp = outs[0].get("fullpath") if outs else ""
            elapsed = int(time.time() - t0)
            log(
                f"SMOKE=ok id={smoke_id} TIME_S={elapsed} OUTPUT={outp} "
                f"CLIPS={len(st.get('clips') or [])}"
            )
            summary = {
                "SMOKE": "ok",
                "id": smoke_id,
                "TIME_S": elapsed,
                "clips": st.get("clips"),
                "outputs": outs,
                "engine": "wan22-moe",
                "length": length,
                "steps": WAN22_STEPS,
            }
            (LOG / "aigen-queue-worker-smoke.json").write_text(
                json.dumps(summary, indent=2), encoding="utf-8"
            )
            media = Path(
                r"C:\Users\mkozl\AppData\Local\Cursor\AgentStores\cursor_agent_stores"
                r"\bc-491057d9-18b9-40c1-923a-5ab6e4446530\files\media\wan-tests"
                r"\queue-worker-smoke"
            )
            media.mkdir(parents=True, exist_ok=True)
            (media / "summary.json").write_text(
                json.dumps(summary, indent=2), encoding="utf-8"
            )
            if outp and Path(outp).is_file():
                shutil.copy2(outp, media / "stitched.mp4")
            for i, c in enumerate(st.get("clips") or []):
                cp = resolve_clip_path(c)
                if cp:
                    shutil.copy2(cp, media / f"c{i}.mp4")
            return 0
        if st.get("status") == "failed":
            log(f"SMOKE=fail REASON={st.get('error')}")
            (LOG / "aigen-queue-worker-smoke.json").write_text(
                json.dumps(st, indent=2), encoding="utf-8"
            )
            return 1
        time.sleep(POLL_S)

    log("SMOKE=fail REASON=timeout")
    return 1


def main() -> int:
    ap = argparse.ArgumentParser(description="AIGen Legion Comfy queue worker")
    ap.add_argument("--once", action="store_true", help="Single tick then exit")
    ap.add_argument("--smoke", action="store_true", help="Run 2-chunk smoke then exit")
    ap.add_argument("--poll", type=float, default=POLL_S, help="Poll interval seconds")
    ap.add_argument("--metrics-for", type=float, metavar="S", help="Only write machine metrics for S seconds")
    args = ap.parse_args()
    if args.metrics_for:
        threading.Thread(target=metrics_loop, daemon=True).start()
        time.sleep(args.metrics_for)
        return 0
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    LOG.mkdir(parents=True, exist_ok=True)

    try:
        api("GET", "/system_stats")
    except Exception as e:
        log(f"FATAL comfy_unreachable err={e}")
        return 2

    if args.smoke:
        return run_smoke()

    log(f"START worker poll={args.poll}s input={INPUT}")
    (STATE_DIR / "pid.txt").write_text(str(os.getpid()), encoding="utf-8")
    if args.once:
        n = tick()
        log(f"ONCE changed={n}")
        return 0

    # Osobny wątek, bo sklejanie filmu blokuje pętlę na długo.
    threading.Thread(target=metrics_loop, daemon=True).start()
    while True:
        try:
            tick()
        except Exception:
            log(f"ERROR loop\n{traceback.format_exc()}")
        time.sleep(args.poll)


if __name__ == "__main__":
    raise SystemExit(main())
