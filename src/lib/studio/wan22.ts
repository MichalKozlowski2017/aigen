/**
 * Wan 2.2 I2V 14B — jedyna ścieżka Wan w Studio.
 * MoE: high noise (kroki 0→2) + low noise (2→4) z LoRA lightx2v 4 kroki,
 * CFG 1, euler/simple, ModelSamplingSD3 shift 5 (jak Comfy-Org video_wan2_2_14B_i2v).
 * Graf: workflows/txt2video-wan.json. Działa na RTX 5080 z PyTorch cu130.
 */

/** Comfy-Org repackaged FP8 — diffusion_models/ */
export const WAN22_I2V_HIGH_NOISE_FP8 =
  "wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors";
export const WAN22_I2V_LOW_NOISE_FP8 =
  "wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors";

/** LoRA lightx2v 4 kroki — loras/ */
export const WAN22_LIGHTX2V_LORA_HIGH =
  "wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors";
export const WAN22_LIGHTX2V_LORA_LOW =
  "wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors";

export const WAN22_HF_COMFY_ORG =
  "https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged";

export const WAN22_FAST_STEPS = 4;
export const WAN22_FAST_CFG = 1;
export const WAN22_FAST_SAMPLER = "euler";
export const WAN22_FAST_SCHEDULER = "simple";
export const WAN22_FAST_SHIFT = 5;
export const WAN22_FAST_LORA_STRENGTH = 1;
/** High noise: kroki 0 → 2 (z 4). */
export const WAN22_FAST_HIGH_END_STEP = 2;
/** Low noise: kroki 2 → 4. */
export const WAN22_FAST_LOW_END_STEP = WAN22_FAST_STEPS;
