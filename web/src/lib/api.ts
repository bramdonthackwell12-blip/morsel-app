import { supabaseApi } from "./supabaseApi";
import type { Api } from "./types";

// Vite removes the demo branch from production builds.
export const api: Api = import.meta.env.MODE === "demo"
  ? (await import("./demoApi")).demoApi
  : supabaseApi;
