/**
 * Opis dłuższy niż to jest gotowym scenariuszem i idzie do LTX dosłownie.
 * Mały model rozwijający opis gubił w takich tekstach podział na sekundy,
 * a potem powtarzał całość, więc film grał scenę dwa razy.
 */
export const LTX_EXPAND_MAX_CHARS = 600;

export const isLtxScript = (prompt: string | null | undefined): boolean =>
  (prompt?.trim().length ?? 0) > LTX_EXPAND_MAX_CHARS;
