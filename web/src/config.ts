import { DEFAULT_FUNCTIONS_BASE_URL } from "../../shared/constants";

export const FUNCTIONS_BASE_URL =
  import.meta.env.VITE_FUNCTIONS_BASE_URL ?? DEFAULT_FUNCTIONS_BASE_URL;
